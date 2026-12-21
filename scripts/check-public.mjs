import {execFileSync} from 'node:child_process';
import {readFileSync,lstatSync} from 'node:fs';
const files=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const denied=/(^|\/)(?:data|private|uploads|node_modules|coverage|\.test-tmp|\.pw-browsers)(?:\/|$)|\.(?:png|jpe?g|gif|webp|mp[34]|wav|ogg|sqlite(?:3)?|db|log|pem|key)(?:$|[-.])|(^|\/)\.env(?:$|\.(?!example$))/i;
const secrets=[/\b\d{7,16}:[A-Za-z0-9_-]{30,}\b/,/\b(?:ghp_|github_pat_|gho_|ghs_|ghr_|ghu_)[A-Za-z0-9_]{20,}\b/,/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/];
let rejected=0;
for(const file of files){
  if(denied.test(file)||!lstatSync(file).isFile()){rejected++;continue;}
  const bytes=readFileSync(file);
  if(bytes.includes(0)||bytes.length>2*1024*1024){rejected++;continue;}
  const content=bytes.toString('utf8');
  if(secrets.some(rule=>rule.test(content)))rejected++;
}
const lock=JSON.parse(readFileSync('package-lock.json','utf8'));
for(const dep of Object.values(lock.packages)){if(dep.resolved&&(!dep.integrity||new URL(dep.resolved).hostname!=='registry.npmjs.org'||new URL(dep.resolved).protocol!=='https:'))rejected++;}
if(rejected){console.error('Public boundary check rejected '+rejected+' tracked file(s); inspect privately.');process.exitCode=1;}
else console.log('Public boundary check: PASS ('+files.length+' tracked files)');
