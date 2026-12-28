"""Neutral multi-lane acquisition fixtures; no network or credentials."""
import copy
from datetime import datetime, timezone, timedelta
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
        self.fixture = fixture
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

    def test_browser_cache_topology_never_waives_browser_tests(self):
        for j in self.jobs:
            j['steps']=[{'name':k,'status':'completed','conclusion':'success'}
                        for k in sorted(inspector.BROWSER_CACHED[j['name']])]
        unit=next(j for j in self.jobs if j['name']=='unit')
        next(t for t in unit['steps'] if t['name']==inspector.SAVE_CACHE)['conclusion']='skipped'
        browser=next(j for j in self.jobs if j['name']=='browser-core')
        next(t for t in browser['steps'] if t['name']==inspector.BROWSER_SAVE)['conclusion']='skipped'
        self.assertEqual(inspector.inspect(self.repo,102,'push',self.get)['decision'],'parallel-receipts-verified')
        test=next(t for t in browser['steps'] if t['name']=='Run npm run test:browser:core')
        test['conclusion']='skipped'
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)
        test['conclusion']='success'
        browser['steps']=[t for t in browser['steps'] if t['name']!=inspector.BROWSER_RESTORE]
        with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)

    def test_hermetic_topology_requires_executed_receipt_and_both_unit_steps(self):
        from unittest.mock import patch
        for j in self.jobs:
            j['steps']=[{'name':k,'status':'completed','conclusion':'success'}
                        for k in sorted(inspector.HERMETIC_UNIT[j['name']])]
        unit=next(j for j in self.jobs if j['name']=='unit')
        artifact=next(a for a in self.artifacts if a['name']=='ci-lane-unit-102-1')
        with self.assertRaisesRegex(ValueError,'Unit receipt and executed topology differ'):
            inspector.inspect(self.repo,102,'push',self.get)
        with zipfile.ZipFile(io.BytesIO(self.archives[artifact['id']])) as z:
            r=json.loads(z.read('velour-lane-receipt.json'))
        r.update(schema=3,hermetic={'execution':'executed','test_count':43})
        self.pack(artifact,r)
        with patch.object(inspector.h,'verify_receipt',return_value=True) as verify:
            result=inspector.inspect(self.repo,102,'push',self.get)
            self.assertEqual(result['hermetic_unit'],r['hermetic'])
            verify.assert_called_once_with(self.repo,r['source'],r['hermetic'])
            step=next(t for t in unit['steps'] if t['name']==inspector.HERMETIC_STEP)
            step['conclusion']='skipped'
            with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)
            step['conclusion']='success'
            unit['steps']=[t for t in unit['steps'] if t['name']!=inspector.REMAINING_STEP]
            with self.assertRaises(ValueError):inspector.inspect(self.repo,102,'push',self.get)

    def test_browser_distribution_receipt_requires_both_lanes_and_source_policy(self):
        from unittest.mock import patch
        for j in self.jobs:
            j['steps']=[{'name':k,'status':'completed','conclusion':'success'}
                        for k in sorted(inspector.BROWSER_CONTENT[j['name']])]
        original_git=c.git
        def git(repo,*args):
            if args == ("show",self.source["checkout"]["commit"]+":"+c.WORKFLOW):
                return b"Record browser distribution inputs"
            return original_git(repo,*args)
        with patch.object(c,'git',side_effect=git), patch.object(inspector.h,'verify_receipt',return_value=True), patch.object(inspector.b,'verify',return_value=True) as verify:
            for a in self.artifacts:
                with zipfile.ZipFile(io.BytesIO(self.archives[a['id']])) as z:r=json.loads(z.read('velour-lane-receipt.json'))
                r['source']['workflow_sha256']=c.sha(b"Record browser distribution inputs")
                if r['lane']=='unit':
                    r.update(schema=3,hermetic={'execution':'executed','test_count':43})
                self.pack(a,r)
            with self.assertRaisesRegex(ValueError,'Browser receipt and source policy differ'):
                inspector.inspect(self.repo,102,'push',self.get)
            for a in self.artifacts:
                with zipfile.ZipFile(io.BytesIO(self.archives[a['id']])) as z:r=json.loads(z.read('velour-lane-receipt.json'))
                if r['lane'] in inspector.b.LANES:
                    r.update(schema=3,browser_distribution={'observed':r['lane']})
                    self.pack(a,r)
            result=inspector.inspect(self.repo,102,'push',self.get)
            self.assertEqual(set(result['browser_distributions']),inspector.b.LANES)
            self.assertEqual(verify.call_count,2)
            self.assertFalse(result['skip_authorized'])
            self.assertFalse(result['deploy_authorized'])
            browser=next(j for j in self.jobs if j['name']=='browser-core')
            browser['steps']=[t for t in browser['steps'] if t['name']!=inspector.b.STEP]
            with self.assertRaises(ValueError):
                inspector.inspect(self.repo,102,'push',self.get)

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

    def pair_fixture(self):
        # Build a separate PR attempt from the independently generated Git
        # fixture; each lane has a distinct archive and run/job identity.
        f = self.fixture
        f.merged['head']['ref']='change'
        run = copy.deepcopy(f.pr['run'])
        run.update(created_at='2026-01-01T00:00:00Z', updated_at='2026-01-01T00:02:01Z')
        source = c.receipt_from_archive(f.pr['archive'], f.pr['artifact'], run)['source']
        jobs = copy.deepcopy(self.jobs)
        for j in jobs:
            j.update(id=j['id']+100,run_id=101)
        artifacts = copy.deepcopy(self.artifacts)
        for a in artifacts:
            lane = a['name'].removeprefix('ci-lane-').removesuffix('-102-1')
            a.update(id=a['id']+100,name=f'ci-lane-{lane}-101-1')
            a['workflow_run'].update(id=101,head_sha=run['head_sha'])
            self.pack(a,{'schema':2,'lane':lane,'source':source,
                'toolchain':{k:f.toolchain[k] for k in (*p.LANES[lane],*inspector.ENV)}})
        def get(endpoint):
            if endpoint=='pulls/7':value=f.merged
            elif endpoint=='actions/runs/101':value=run
            elif endpoint=='actions/runs/101/attempts/1/jobs?per_page=100':
                value={'total_count':len(jobs),'jobs':jobs}
            elif endpoint=='actions/runs/101/artifacts?per_page=100':
                value={'total_count':len(artifacts),'artifacts':artifacts}
            elif endpoint.startswith('actions/artifacts/'):
                ident=int(endpoint.split('/')[2])
                a=next((a for a in artifacts if a['id']==ident),None)
                if a is None:return self.get(endpoint)
                if endpoint.endswith('/zip'):return self.archives[ident]
                value=a
            else:return self.get(endpoint)
            return json.dumps(value).encode()
        return run,artifacts,get

    def test_pair_exact_squash_and_lane_evidence_is_shadow_only(self):
        run,artifacts,get=self.pair_fixture()
        r=inspector.pair(self.repo,7,101,102,get,lambda repo:self.fixture.target)
        self.assertEqual(r['decision'],'parallel-same-tree-shadow-candidate')
        self.assertEqual(r['tested_tree'],self.fixture.tree)
        self.assertEqual(r['target'],self.fixture.target)
        self.assertEqual(len(r['pr']['artifacts']),6)
        self.assertEqual(len(r['push']['artifacts']),6)
        self.assertEqual(set(r['lane_observations']),set(p.LANES))
        self.assertTrue(all(v=={'observed_equal':True,'differing_fields':[]}
                            for v in r['lane_observations'].values()))
        self.assertEqual(r['measured_savings_seconds'],0)
        self.assertIs(r['skip_authorized'],False)
        self.assertIs(r['deploy_authorized'],False)

    def test_pair_rejects_missing_pr_association_and_wrong_target(self):
        run,artifacts,get=self.pair_fixture()
        f=self.fixture
        for bad in ([{'number':8,'base':{'sha':f.base},'head':{'sha':f.head}}],
                    run['pull_requests']*2):
            original=run['pull_requests']
            run['pull_requests']=bad
            with self.assertRaises(ValueError):
                inspector.pair(self.repo,7,101,102,get,lambda repo:f.target)
            run['pull_requests']=original
        with self.assertRaises(ValueError):
            inspector.pair(self.repo,7,101,102,get,lambda repo:f.base)

    def test_pair_rejects_toolchain_drift(self):
        run,artifacts,get=self.pair_fixture()
        a=artifacts[0]
        with zipfile.ZipFile(io.BytesIO(self.archives[a['id']])) as z:
            r=json.loads(z.read('velour-lane-receipt.json'))
        r['toolchain']['ImageVersion']='different'
        self.pack(a,r)
        result=inspector.pair(self.repo,7,101,102,get,lambda repo:self.fixture.target)
        lane=r['lane']
        self.assertEqual(result['decision'],'full-check')
        self.assertEqual(result['reason'],'observed lane toolchain drift')
        self.assertEqual(result['lane_observations'][lane],
                         {'observed_equal':False,'differing_fields':['ImageVersion']})
        self.assertEqual(sum(v['observed_equal'] for v in result['lane_observations'].values()),5)
        self.assertIs(result['skip_authorized'],False)
        self.assertIs(result['deploy_authorized'],False)
        self.assertEqual(result['measured_savings_seconds'],0)
        self.assertNotIn('different',json.dumps(result))
        values=iter([self.fixture.target,self.fixture.head])
        with self.assertRaisesRegex(ValueError,'main changed'):
            inspector.pair(self.repo,7,101,102,get,lambda repo:next(values))

    def test_pair_rejects_rerun_after_first_acquisition(self):
        run,artifacts,get=self.pair_fixture()
        reads=0
        def drift(endpoint):
            nonlocal reads
            if endpoint=='actions/runs/101':
                reads+=1
                if reads==3:return json.dumps({**run,'run_attempt':2}).encode()
            return get(endpoint)
        with self.assertRaisesRegex(ValueError,'Run changed during pair'):
            inspector.pair(self.repo,7,101,102,drift,lambda repo:self.fixture.target)

    def test_pair_rejects_main_advancing_during_acquisition(self):
        run,artifacts,get=self.pair_fixture()
        values=iter([self.fixture.target,self.fixture.head])
        with self.assertRaisesRegex(ValueError,'main changed'):
            inspector.pair(self.repo,7,101,102,get,lambda repo:next(values))

    def test_pair_independent_commit_association_only_on_empty_run_list(self):
        run,artifacts,get=self.pair_fixture()
        f=self.fixture
        run['pull_requests']=[]
        associated={**f.merged,'merged_at':'2026-01-01T00:02:00Z'}
        path=f'commits/{f.head}/pulls?per_page=100'
        values=[associated]
        def lookup(endpoint):
            if endpoint==path:return json.dumps(values).encode()
            return get(endpoint)
        result=inspector.pair(self.repo,7,101,102,lookup,lambda repo:f.target)
        self.assertEqual(result['decision'],'parallel-same-tree-shadow-candidate')
        self.assertIs(result['skip_authorized'],False)
        for bad in ([],[associated,associated],[{**associated,'merge_commit_sha':f.base}]):
            values[:]=bad
            with self.assertRaises(ValueError):
                inspector.pair(self.repo,7,101,102,lookup,lambda repo:f.target)
        values[:]=[associated]
        run['head_branch']='other'
        with self.assertRaises(ValueError):
            inspector.pair(self.repo,7,101,102,lookup,lambda repo:f.target)
        run['head_branch']='change'
        run['pull_requests']=[{'number':8,'base':{'sha':f.base},'head':{'sha':f.head}}]
        with self.assertRaises(ValueError):
            inspector.pair(self.repo,7,101,102,lookup,lambda repo:f.target)


    def docs_preflight_fixture(self):
        f=self.fixture
        f.git('checkout','--detach',f.base)
        f.write('docs/guide.md','neutral documentation fixture\n')
        f.git('add','docs/guide.md')
        f.git('commit','-m','docs fixture')
        f.head=f.git('rev-parse','HEAD')
        f.tree=f.git('rev-parse','HEAD^{tree}')
        f.tested=f.git('commit-tree',f.tree,'-p',f.base,'-p',f.head,'-m','fixture merge')
        f.target=f.git('commit-tree',f.tree,'-p',f.base,'-m','fixture squash')
        f.git('update-ref','refs/remotes/origin/main',f.target)
        f.merged['head']['sha']=f.head
        f.merged.update(merge_commit_sha=f.target,merged_at='2026-01-01T00:02:05Z')
        f.pr=f.evidence('pull_request',f.tested,f.head,101)
        run,artifacts,get=self.pair_fixture()
        return run,artifacts,get

    def test_source_preflight_proves_fresh_exact_markdown_without_main_ci(self):
        run,artifacts,get=self.docs_preflight_fixture()
        f=self.fixture
        def pr_only(endpoint):
            if endpoint.startswith('actions/runs/102'):
                self.fail('preflight must not require a push run')
            return get(endpoint)
        result=inspector.source_preflight(self.repo,7,101,pr_only,lambda repo:f.target,
            lambda:datetime(2026,1,1,0,3,tzinfo=timezone.utc))
        self.assertEqual(result['decision'],'parallel-pr-source-verified')
        self.assertEqual(result['target'],f.target)
        self.assertEqual(result['tested_tree'],f.tree)
        self.assertEqual(len(result['pr']['artifacts']),6)
        for key in ('skip_authorized','deploy_authorized','immutable_runtime_inputs_verified'):
            self.assertIs(result[key],False)
        self.assertEqual(result['measured_savings_seconds'],0)

    def test_source_preflight_rejects_stale_future_or_postmerge_completion(self):
        run,artifacts,get=self.docs_preflight_fixture()
        f=self.fixture
        current=datetime(2026,1,1,0,3,tzinfo=timezone.utc)
        for bad in (current+timedelta(minutes=30),current-timedelta(minutes=2)):
            with self.assertRaisesRegex(ValueError,'Stale, future or post-merge'):
                inspector.source_preflight(self.repo,7,101,get,lambda repo:f.target,lambda:bad)
        f.merged['merged_at']='2026-01-01T00:01:59Z'
        with self.assertRaisesRegex(ValueError,'post-merge'):
            inspector.source_preflight(self.repo,7,101,get,lambda repo:f.target,lambda:current)

    def test_source_preflight_rechecks_age_and_main(self):
        run,artifacts,get=self.docs_preflight_fixture()
        f=self.fixture
        current=datetime(2026,1,1,0,3,tzinfo=timezone.utc)
        times=iter([current,current+timedelta(minutes=30)])
        with self.assertRaisesRegex(ValueError,'Stale'):
            inspector.source_preflight(self.repo,7,101,get,lambda repo:f.target,lambda:next(times))
        targets=iter([f.target,f.head])
        with self.assertRaisesRegex(ValueError,'main changed'):
            inspector.source_preflight(self.repo,7,101,get,lambda repo:next(targets),lambda:current)

    def test_source_preflight_rejects_css_and_missing_receipt(self):
        run,artifacts,get=self.pair_fixture()
        f=self.fixture
        now=lambda:datetime(2026,1,1,0,3,tzinfo=timezone.utc)
        with self.assertRaisesRegex(ValueError,'Markdown scope'):
            inspector.source_preflight(self.repo,7,101,get,lambda repo:f.target,now)
        run,artifacts,get=self.docs_preflight_fixture()
        artifacts.pop()
        with self.assertRaises(ValueError):
            inspector.source_preflight(self.repo,7,101,get,lambda repo:f.target,now)

    def test_markdown_scope_rejects_executable_symlink_deletion_and_nonmarkdown(self):
        self.docs_preflight_fixture()
        f=self.fixture
        inspector.markdown_scope(self.repo,f.base,f.target)
        for fault in ('executable','symlink','delete','nonmarkdown'):
            with self.subTest(fault=fault):
                f.git('checkout','--detach',f.head)
                path=f.repo/'docs/guide.md'
                if fault=='executable':
                    path.chmod(0o755)
                elif fault=='symlink':
                    path.unlink()
                    path.symlink_to('../package-lock.json')
                elif fault=='delete':
                    path.unlink()
                else:
                    f.write('docs/fixture.py','# not markdown\n')
                f.git('add','-A')
                f.git('commit','-m',fault)
                bad=f.git('rev-parse','HEAD')
                with self.assertRaises(ValueError):
                    inspector.markdown_scope(self.repo,f.head,bad)
