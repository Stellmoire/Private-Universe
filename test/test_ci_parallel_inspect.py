"""Neutral multi-lane acquisition fixtures; no network or credentials."""
import copy
import io
import json
import unittest
import zipfile

from ops import ci_parallel as p, ci_provenance as c
from ops import ci_parallel_inspect as inspector
import test_ci_provenance


class ParallelInspect(unittest.TestCase):
    def setUp(self):
        # Reuse the existing neutral Git fixture, without inheriting its suite.
        fixture = test_ci_provenance.Provenance('test_exact_squash_tree_is_only_shadow_candidate')
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.repo = fixture.repo
        self.source = c.receipt_from_archive(fixture.push['archive'], fixture.push['artifact'], fixture.push['run'])['source']
        self.run = copy.deepcopy(fixture.push['run'])
        self.run.update(created_at='2026-01-01T00:00:00Z', updated_at='2026-01-01T00:02:01Z')
        self.jobs = []
        self.artifacts = []
        self.archives = {}
        for lane in [*p.LANES, 'checks']:
            self.jobs.append({'name':lane,'id':1000+len(self.jobs),'run_id':102,'run_attempt':1,
                'status':'completed','conclusion':'success','started_at':'2026-01-01T00:00:05Z',
                'completed_at':'2026-01-01T00:02:00Z','steps':[
                    {'name':k,'status':'completed','conclusion':'success'} for k in sorted(inspector.REQUIRED[lane])]})
            if lane=='checks': continue
            receipt={'schema':2,'lane':lane,'source':self.source,
                'toolchain':{k:fixture.toolchain[k] for k in (*p.LANES[lane],'RUNNER_OS','RUNNER_ARCH','ImageOS','ImageVersion')}}
            artifact={'id':2000+len(self.artifacts),'expired':False,'name':f'ci-lane-{lane}-102-1',
                'workflow_run':{'id':102,'repository_id':c.REPO_ID,'head_repository_id':c.REPO_ID,'head_sha':self.run['head_sha']}}
            self.artifacts.append(artifact)
            self.pack(artifact,receipt)

    def pack(self,a,r):
        b=io.BytesIO()
        with zipfile.ZipFile(b,'w') as z:z.writestr('velour-lane-receipt.json',json.dumps(r))
        self.archives[a['id']]=b.getvalue()
        a.update(size_in_bytes=len(b.getvalue()),digest='sha256:'+c.sha(b.getvalue()))

    def get(self,endpoint):
        if endpoint=='actions/runs/102': value=self.run
        elif endpoint=='actions/runs/102/attempts/1/jobs?per_page=100':value={'total_count':len(self.jobs),'jobs':self.jobs}
        elif endpoint=='actions/runs/102/artifacts?per_page=100':value={'total_count':len(self.artifacts),'artifacts':self.artifacts}
        else:
            ident=int(endpoint.split('/')[2])
            if endpoint.endswith('/zip'):return self.archives[ident]
            value=next(a for a in self.artifacts if a['id']==ident)
        return json.dumps(value).encode()

    def test_exact_run(self):
        result=inspector.inspect(self.repo,102,'push',self.get)
        self.assertEqual(result['decision'],'parallel-receipts-verified')
        self.assertEqual(result['checkout'],self.source['checkout'])
        self.assertEqual(len(result['artifacts']),6)
        self.assertEqual(result['wall_seconds'],120)
        self.assertIs(result['skip_authorized'],False)
        self.assertIs(result['deploy_authorized'],False)

    def test_failed_or_missing_steps(self):
        for fault in ('failed','skipped','missing','duplicate'):
            with self.subTest(fault=fault):
                original=copy.deepcopy(self.jobs)
                if fault=='missing':self.jobs[0]['steps'].pop()
                elif fault=='duplicate':self.jobs[0]['steps'].append(self.jobs[0]['steps'][0])
                else:self.jobs[0]['steps'][0]['conclusion']=fault
                with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)
                self.jobs=original

    def test_missing_and_corrupt_artifacts(self):
        a=self.artifacts.pop()
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)
        self.artifacts.append(a)
        self.archives[a['id']]+=b'bad'
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)

    def test_divergent_source(self):
        a=self.artifacts[0]
        with zipfile.ZipFile(io.BytesIO(self.archives[a['id']])) as z:r=json.loads(z.read('velour-lane-receipt.json'))
        r['source']['ref']='refs/heads/other'
        self.pack(a,r)
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)

    def test_rerun_during_acquisition_rejected(self):
        reads=0
        def get(endpoint):
            nonlocal reads
            if endpoint=='actions/runs/102':
                reads+=1
                if reads==2:
                    return json.dumps({**self.run,'run_attempt':2}).encode()
            return self.get(endpoint)
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',get)

    def test_stale_job_attempt_rejected(self):
        self.jobs[0]['run_attempt']=2
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)

    def test_optimized_topology_preserves_all_mandatory_steps(self):
        for j in self.jobs:
            j['steps']=[{'name':k,'status':'completed','conclusion':'success'}
                        for k in sorted(inspector.OPTIMIZED[j['name']])]
        unit=next(j for j in self.jobs if j['name']=='unit')
        next(t for t in unit['steps'] if t['name']==inspector.SAVE_CACHE)['conclusion']='skipped'
        self.assertEqual(inspector.inspect(self.repo,102,'push',self.get)['decision'],'parallel-receipts-verified')
        browser=next(j for j in self.jobs if j['name']=='browser-core')
        browser['steps']=[t for t in browser['steps'] if t['name']!=inspector.SHELL]
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)

    def test_prior_attempt_receipts_never_satisfy_current_attempt(self):
        # Exercise the actual selector through inspect without rewriting
        # fixture receipt identity: attempt 1 must reject a future receipt.
        a=copy.deepcopy(self.artifacts[0])
        a.update(id=9876,name=a['name'][:-1]+'2')
        self.artifacts.append(a)
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)
        self.artifacts.pop()
        self.assertEqual(inspector.inspect(self.repo,102,'push',self.get)['decision'],'parallel-receipts-verified')

    def test_complete_second_attempt_ignores_historical_artifacts(self):
        original=copy.deepcopy(self.artifacts[0])
        original['id']=9999
        self.run['run_attempt']=2
        for j in self.jobs:j['run_attempt']=2
        for a in self.artifacts:
            with zipfile.ZipFile(io.BytesIO(self.archives[a['id']])) as z:
                r=json.loads(z.read('velour-lane-receipt.json'))
            r['source']['attempt']=2
            a['name']=a['name'][:-1]+'2'
            self.pack(a,r)
        self.artifacts.append(original)
        def get(endpoint):
            return self.get(endpoint.replace('/attempts/2/','/attempts/1/'))
        result=inspector.inspect(self.repo,102,'push',get)
        self.assertEqual(result['attempt'],2)
        self.assertEqual(len(result['artifacts']),6)
        self.assertNotIn(9999,[a['id'] for a in result['artifacts'].values()])
        self.artifacts.pop(0)
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',get)
