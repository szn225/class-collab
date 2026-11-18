// Explicitly authorized one-off cutover. Backups contain private data and stay ignored.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{parseEnv}=require('node:util');
const root=path.resolve(__dirname,'../..'),env=parseEnv(fs.readFileSync(path.join(root,'backend/.env.local'),'utf8')),base=env.NEXT_PUBLIC_SUPABASE_URL,key=env.SUPABASE_SERVICE_ROLE_KEY,dir=path.join(root,'backend/operations-backup-2026-11-18.local');
const headers={'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+key},hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function req(url,options={}){const r=await fetch(base+url,{...options,headers:{...headers,...options.headers},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Database/storage request failed: '+r.status+' '+url.split('?')[0]);return r}
async function rpc(name,body){return(await req('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(body)})).json()}
async function rows(table){const result=[];for(let offset=0;;offset+=1000){const batch=await(await req('/rest/v1/'+table+'?select=*',{headers:{Range:offset+'-'+(offset+999)}})).json();result.push(...batch);if(batch.length<1000)return result}}
async function main(){assert.ok(base&&key);fs.mkdirSync(dir,{recursive:true,mode:0o700});const mode=process.argv[2]||'inspect';
const row=await rpc('hui_read',{}),s=row.state;assert.ok(s?.config);const active=s.tasks.filter(t=>['queued','vision','writing','review'].includes(t.stage));
const summary={revision:row.revision,users:s.users.length,activities:s.activities.length,materials:s.activities.reduce((n,a)=>n+a.materials.length,0),versions:s.activities.reduce((n,a)=>n+a.versions.length,0),uploads:s.uploads.filter(u=>u.purpose!=='avatar').length,avatarUploads:s.uploads.filter(u=>u.purpose==='avatar').length,tasks:s.tasks.length,activeTasks:active.length,ledger:s.ledger.length,frozenUsers:s.users.filter(u=>u.frozen).length};
if(mode==='inspect'){console.log(JSON.stringify(summary));return}
if(mode==='backup'){
 assert.equal(active.length,0,'Active AI tasks: stop cutover');assert.equal(summary.frozenUsers,0,'Frozen balances: stop cutover');
 const legacy={};for(const table of ['Topic','Member','Material','Article'])legacy[table]=await rows(table);
 const gradeHashes={};for(const table of ['hui_grade_students','hui_grade_workspaces','hui_grade_exams','hui_grade_plans','hui_grade_operations'])gradeHashes[table]=hash(await rows(table));
 const stateHash=hash(row);fs.writeFileSync(path.join(dir,'snapshot.json'),JSON.stringify({row,legacy,gradeHashes,summary,at:new Date().toISOString()}),{mode:0o600});
 const paths=[...new Set(s.uploads.filter(u=>u.purpose!=='avatar'&&!u.deleted).map(u=>u.path))],manifest=[];
 for(const object of paths){const r=await fetch(base+'/storage/v1/object/hui-materials/'+object,{headers,signal:AbortSignal.timeout(30000)});if(r.status===404){manifest.push({path:object,missing:true});continue}assert.ok(r.ok,'Failed image backup');const bytes=Buffer.from(await r.arrayBuffer()),file=hash(object)+'.bin';fs.writeFileSync(path.join(dir,file),bytes,{mode:0o600});manifest.push({path:object,file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')})}
 fs.writeFileSync(path.join(dir,'files.json'),JSON.stringify(manifest),{mode:0o600});console.log(JSON.stringify({backedUp:true,...summary,legacyCounts:Object.fromEntries(Object.entries(legacy).map(([k,v])=>[k,v.length])),files:manifest.length,stateHash}));return
}

if(mode==='backup-legacy'){
 const backup=JSON.parse(fs.readFileSync(path.join(dir,'snapshot.json'),'utf8')),manifest=[];
 for(const m of backup.legacy.Material){if(m.type!=='image'||!m.imageUrl)continue;let url;try{url=new URL(m.imageUrl)}catch{continue}const prefix='/storage/v1/object/public/materials/';if(url.origin!==new URL(base).origin||!url.pathname.startsWith(prefix))continue;const object=decodeURIComponent(url.pathname.slice(prefix.length));assert.ok(object&&!object.includes('..'));const r=await req('/storage/v1/object/materials/'+object),bytes=Buffer.from(await r.arrayBuffer()),file='legacy-'+hash(object)+'.bin';fs.writeFileSync(path.join(dir,file),bytes,{mode:0o600});manifest.push({path:object,file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')})}
 fs.writeFileSync(path.join(dir,'legacy-files.json'),JSON.stringify(manifest),{mode:0o600});console.log(JSON.stringify({legacyImagesBackedUp:manifest.length}));return
}
if(mode==='reset'){
 const backup=JSON.parse(fs.readFileSync(path.join(dir,'snapshot.json'),'utf8')),fileManifest=JSON.parse(fs.readFileSync(path.join(dir,'files.json'),'utf8')),legacyFiles=JSON.parse(fs.readFileSync(path.join(dir,'legacy-files.json'),'utf8'));
 assert.equal(hash(row),hash(backup.row),'Live data changed since backup; stop and take a fresh backup');assert.equal(active.length,0);assert.equal(summary.frozenUsers,0);
 for(const f of [...fileManifest,...legacyFiles])if(!f.missing)assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,f.file))).digest('hex'),f.sha256);
 const preserved={users:hash(s.users),sessions:hash(s.sessions),ledger:hash(s.ledger),config:hash(s.config),configHistory:hash(s.configHistory)},next=structuredClone(s),isBusiness=x=>/:(activity\.|material\.|materials\.|task\.|article\.|articles\.|invite\.|member\.)/.test(x);
 for(const field of ['activities','quotes','tasks','cache'])next[field]=[];
 next.uploads=s.uploads.filter(u=>u.purpose==='avatar');next.requests=s.requests.filter(r=>!isBusiness(r.key));next.rates=s.rates.filter(r=>! /^(create|invite|quote|task|qr):/.test(r.key));next.audit=s.audit.filter(r=>! /^(activity|material|materials|task|article|articles|invite|member)\./.test(r.action));
 assert.equal(await rpc('hui_commit',{expected_revision:row.revision,next_state:next}),true,'CAS conflict, no data cleared');
 for(const table of ['Article','Material','Member','Topic']){const before=await rows(table);assert.equal(hash(before),hash(backup.legacy[table]),'Legacy rows changed');for(const batch of Array.from({length:Math.ceil(before.length/100)},(_,i)=>before.slice(i*100,i*100+100)))await req('/rest/v1/'+table+'?id=in.('+batch.map(x=>encodeURIComponent(x.id)).join(',')+')',{method:'DELETE'})}
 for(const [bucket,files] of [['hui-materials',fileManifest],['materials',legacyFiles]]){const paths=files.filter(f=>!f.missing).map(f=>f.path);if(paths.length)await req('/storage/v1/object/'+bucket,{method:'DELETE',body:JSON.stringify({prefixes:paths})})}
 const after=(await rpc('hui_read',{})).state;
 for(const [field,digest] of Object.entries(preserved))assert.equal(hash(after[field]),digest,'Preserved field changed: '+field);
 for(const field of ['activities','quotes','tasks','cache'])assert.equal(after[field].length,0);assert.ok(after.uploads.every(u=>u.purpose==='avatar'));
 for(const table of Object.keys(backup.gradeHashes))assert.equal(hash(await rows(table)),backup.gradeHashes[table],'Grade data changed');
 for(const table of ['Topic','Member','Material','Article'])assert.equal((await rows(table)).length,0);
 const report={at:new Date().toISOString(),deleted:backup.summary,legacyDeleted:Object.fromEntries(Object.entries(backup.legacy).map(([k,v])=>[k,v.length])),preservedAccounts:after.users.length,preservedLedger:after.ledger.length,preservedAvatars:after.uploads.length,gradeHashesUnchanged:true,configUnchanged:true,backupDirectory:dir};fs.writeFileSync(path.join(dir,'reset-report.json'),JSON.stringify(report,null,2),{mode:0o600});console.log(JSON.stringify(report));return
}
throw Error('Unknown mode');}
main().catch(e=>{console.error(e.message);process.exitCode=1});
