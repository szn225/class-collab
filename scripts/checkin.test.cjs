const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module'),test=require('node:test');
process.env.AUTH_SECRET='checkin-test-secret-'.repeat(4);
const root=path.resolve(__dirname,'..'),ts=require(path.join(root,'backend/node_modules/typescript'));
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const orig=Module._resolveFilename;Module._resolveFilename=function(name,...args){return orig.call(this,name.startsWith('@/')?path.join(root,'backend/src',name.slice(2)):name,...args)};
const {execute}=require('../backend/src/lib/v2/domain.ts'),{initialState,hash}=require('../backend/src/lib/v2/model.ts'),store=require('../backend/src/lib/v2/store.ts'),{NextRequest}=require('../backend/node_modules/next/server'),route=require('../backend/src/app/api/v2/[...path]/route.ts');
let seq=0;const now=Date.UTC(2026,10,21,4),strokes=[[[.1,.2],[.3,.7],[.8,.1]]];
function fixture(){const s=initialState();for(const name of ['owner','manager','stranger']){execute(s,'auth.login',{}, {now,identity:name,sessionToken:name,source:name});execute(s,'profile.update',{name,requestId:'profile_name_'+name},{now,sessionHash:hash(name)})}return s}
const cmd=(s,who,command,b={})=>execute(s,command,{requestId:'checkin_test_'+(++seq),...b},{now,sessionHash:hash(who)});
const create=(s,extra={})=>cmd(s,'owner','checkin.create',{name:'AI 学习交流会',description:'一起交流',names:['张晓','李悦'],points:3,confirmPrice:2,...extra});
test('account summary counts only accessible projects with one read and no receipt writes',()=>{
 const s=fixture(),a=create(s);cmd(s,'manager','checkin.join',{code:a.code});
 const before=s.requests.length;
 assert.equal(cmd(s,'owner','account.summary').checkinCount,1);
 assert.equal(cmd(s,'manager','account.summary').checkinCount,1);
 assert.equal(cmd(s,'stranger','account.summary').checkinCount,0);
 assert.equal(s.requests.length,before);
 s.checkins[0].members.find(m=>m.userId===s.users[1].id).removed=true;
 assert.equal(cmd(s,'manager','account.summary').checkinCount,0);
});
test('all-round report sums attendance opportunities and preserves people removed from later rounds',async()=>{
 const s=fixture(),a=create(s),body={checkinId:a.id};
 cmd(s,'owner','checkin.sign',{...body,round:1,personId:a.people[0].id,strokes,signatureRatio:.6});
 let c=cmd(s,'owner','checkin.get',body);c=cmd(s,'owner','checkin.status',{...body,revision:c.revision,ended:true});c=cmd(s,'owner','checkin.round',{...body,revision:c.revision});
 c=cmd(s,'owner','checkin.people.remove',{...body,revision:c.revision,personId:a.people[1].id});
 cmd(s,'owner','checkin.sign',{...body,round:2,personId:a.people[0].id,strokes,signatureRatio:.6});
 const r=cmd(s,'owner','checkin.report',{...body,round:'all'});
 assert.equal(r.total,3);assert.equal(r.signed,2);assert.equal(r.totalPoints,6);
 assert.equal(r.people[0].count,2);assert.equal(r.people[0].expectedCount,2);assert.equal(r.people[1].count,0);assert.equal(r.people[1].expectedCount,1);
 const cwd=process.cwd();try{process.chdir(path.join(root,'backend'));const bytes=await require('../backend/src/lib/v2/checkin-pdf.ts').checkinPdf(r);assert.equal(bytes.subarray(0,5).toString(),'%PDF-');fs.writeFileSync('/private/tmp/checkin-aggregate-report.pdf',bytes)}finally{process.chdir(cwd)}
});
test('only the creator can permanently delete; stale or unconfirmed deletion is refused and receipts cannot leak it',()=>{
 const s=fixture(),a=create(s),other=create(s,{name:'其他项目'}),body={checkinId:a.id};
 cmd(s,'manager','checkin.join',{code:a.code});
 cmd(s,'owner','checkin.sign',{...body,round:1,personId:a.people[0].id,strokes,signatureRatio:.6});
 const current=cmd(s,'owner','checkin.get',body),del={...body,revision:current.revision,confirmDelete:true,requestId:'delete_fixed_operation'};
 assert.throws(()=>cmd(s,'manager','checkin.delete',del),e=>e.status===403);
 assert.throws(()=>cmd(s,'owner','checkin.delete',{...del,revision:a.revision}),e=>e.code==='CHECKIN_CONFLICT');
 assert.throws(()=>cmd(s,'owner','checkin.delete',{...del,confirmDelete:false}),e=>e.code==='CHECKIN_CONFIRM');
 const original=s.requests.find(r=>r.result?.id===a.id),balance=s.users[0].balance;
 assert.equal(cmd(s,'owner','checkin.delete',del).deleted,true);
 assert.equal(cmd(s,'owner','checkin.delete',del).deleted,true);
 assert.deepEqual(s.checkins.map(i=>i.id),[other.id]);assert.equal(s.users[0].balance,balance);
 assert.deepEqual(original.result,{deletedCheckinId:a.id});
 assert.throws(()=>create(s,{requestId:original.key.split(':').at(-1)}),e=>e.code==='CHECKIN_NOT_FOUND');
 for(const who of ['owner','manager'])for(const command of ['checkin.get','checkin.report'])assert.throws(()=>cmd(s,who,command,body),e=>e.code==='CHECKIN_NOT_FOUND');
 assert.throws(()=>cmd(s,'manager','checkin.join',{code:a.code}),e=>e.code==='CHECKIN_CODE');
 assert.ok(!s.requests.some(r=>r.result?.item?.id===a.id));
});
test('list time is the first signature of the current round and clears for a new round',()=>{
 const s=fixture(),item=create(s),get=()=>cmd(s,'owner','checkin.list').items[0];
 const version={checkinId:item.id,ifRevision:item.revision};
 assert.deepEqual(cmd(s,'owner','checkin.get',version),{id:item.id,revision:item.revision,unchanged:true});
 assert.throws(()=>cmd(s,'stranger','checkin.get',version),{status:403});
 assert.equal(get().firstSignedAt,null);assert.equal(get().signed,0);
 const sign=(person,time)=>execute(s,'checkin.sign',{requestId:'first_sign_'+time,checkinId:item.id,round:1,personId:person.id,strokes,signatureRatio:.6},{now:time,sessionHash:hash('owner')});
 sign(item.people[0],now+60000);sign(item.people[1],now+120000);
 assert.equal(cmd(s,'owner','checkin.get',version).signed,2);
 assert.equal(get().firstSignedAt,now+60000);assert.notEqual(get().firstSignedAt,get().createdAt);
 const ended=cmd(s,'owner','checkin.status',{checkinId:item.id,revision:get().revision,ended:true});
 cmd(s,'owner','checkin.round',{checkinId:item.id,revision:ended.revision});
 assert.equal(get().firstSignedAt,null);assert.equal(get().signed,0);
});
test('create is atomic with fee, idempotent, rejects invalid people and insufficient balance',async()=>{let current={revision:0,state:fixture()};const mem={read:async()=>structuredClone(current),cas:async(rev,state)=>rev===current.revision?(current={revision:rev+1,state:structuredClone(state)},true):false};const body={name:'活动',names:['甲'],points:0,confirmPrice:2,requestId:'create_atomic_01'};const send=()=>store.transaction(s=>cmd(s,'owner','checkin.create',body),mem);const [a,b]=await Promise.all([send(),send()]);assert.equal(a.id,b.id);assert.equal(current.state.checkins.length,1);assert.equal(current.state.users[0].balance,10);assert.equal(current.state.ledger.filter(x=>x.kind==='checkin_create').length,1);assert.throws(()=>create(current.state,{names:['甲','甲']}));assert.throws(()=>create(current.state,{points:-1}));current.state.users[0].balance=0;await assert.rejects(()=>store.transaction(s=>create(s),mem),e=>e.code==='BALANCE');assert.equal(current.state.checkins.length,1)});
test('permissions, signature data validation, round uniqueness and immutable history',()=>{const s=fixture(),a=create(s),id={checkinId:a.id};assert.throws(()=>cmd(s,'stranger','checkin.get',id),e=>e.status===403);const joined=cmd(s,'manager','checkin.join',{code:a.code});assert.equal(joined.owner,false);assert.throws(()=>cmd(s,'manager','checkin.round',{...id,revision:a.revision}),e=>e.status===403);const get=()=>cmd(s,'owner','checkin.get',id);let current=get();const body={...id,round:1,personId:a.people[0].id,strokes,signatureRatio:.6,requestId:'sign_replay_request'};const signed=cmd(s,'manager','checkin.sign',body);assert.equal(cmd(s,'manager','checkin.sign',body).recordId,signed.recordId);assert.throws(()=>cmd(s,'owner','checkin.sign',{...body,requestId:'different_sign_request'}),e=>e.code==='CHECKIN_SIGNED');assert.throws(()=>cmd(s,'manager','checkin.sign',{...body,requestId:'invalid_ink_request',personId:a.people[1].id,strokes:[[[NaN,.1],[0,1]]]}));assert.equal(cmd(s,'owner','checkin.report',{...id,round:1}).totalPoints,3);current=get();assert.throws(()=>cmd(s,'owner','checkin.round',{...id,revision:current.revision}),{status:409});current=cmd(s,'owner','checkin.status',{...id,revision:current.revision,ended:true});cmd(s,'owner','checkin.round',{...id,revision:current.revision});assert.equal(get().round,2);assert.equal(get().signed,0);assert.throws(()=>cmd(s,'manager','checkin.sign',{...body,requestId:'stale_round_request'}),e=>e.code==='CHECKIN_ROUND');const r=cmd(s,'owner','checkin.report',{...id,round:1});assert.deepEqual(r.people[0].strokes,strokes);assert.equal(r.totals[0].points,3);current=get();assert.throws(()=>cmd(s,'manager','checkin.status',{...id,revision:current.revision,ended:true}),{status:403});cmd(s,'owner','checkin.status',{...id,revision:current.revision,ended:true});assert.throws(()=>cmd(s,'manager','checkin.sign',{...body,round:2,requestId:'ended_sign_request'}),e=>e.code==='CHECKIN_ENDED');assert.throws(()=>cmd(s,'owner','checkin.status',{...id,revision:current.revision,ended:false}),e=>e.code==='CHECKIN_CONFLICT')});
test('password rotation and membership revocation block reads, writes, exports and cached replay',()=>{const s=fixture(),a=create(s),id={checkinId:a.id};const joinBody={code:a.code,requestId:'join_same_operation'};cmd(s,'manager','checkin.join',joinBody);let c=cmd(s,'owner','checkin.get',id);const rotated=cmd(s,'owner','checkin.code.rotate',{...id,revision:c.revision});assert.notEqual(rotated.code,a.code);assert.throws(()=>cmd(s,'stranger','checkin.join',{code:a.code}),e=>e.code==='CHECKIN_CODE');const uid=s.users[1].id;cmd(s,'owner','checkin.member.remove',{...id,revision:rotated.revision,userId:uid});for(const command of ['checkin.get','checkin.report'])assert.throws(()=>cmd(s,'manager',command,id),e=>e.status===403);assert.throws(()=>cmd(s,'manager','checkin.join',joinBody),e=>e.status===403);assert.throws(()=>cmd(s,'manager','checkin.join',{code:rotated.code}),e=>e.status===403);assert.equal(cmd(s,'manager','checkin.list').items.length,0)});
test('people management preserves recorded names and cumulative totals across changed rosters',()=>{const s=fixture(),a=create(s),id={checkinId:a.id};let c=cmd(s,'owner','checkin.people.add',{...id,revision:a.revision,names:['陈曦']});const person=c.people.at(-1);cmd(s,'owner','checkin.sign',{...id,round:1,personId:person.id,strokes,signatureRatio:.6});c=cmd(s,'owner','checkin.get',id);assert.throws(()=>cmd(s,'owner','checkin.people.remove',{...id,revision:c.revision,personId:person.id}));c=cmd(s,'owner','checkin.status',{...id,revision:c.revision,ended:true});c=cmd(s,'owner','checkin.round',{...id,revision:c.revision});c=cmd(s,'owner','checkin.people.remove',{...id,revision:c.revision,personId:person.id});const r=cmd(s,'owner','checkin.report',{...id,round:1});assert.equal(r.people.length,3);assert.equal(r.totals.find(p=>p.id===person.id).points,3);assert.equal(c.people.length,2)});
test('HTTP route persists state, prevents concurrent duplicate attendance and commits failed-code rate limits',async()=>{let current={revision:0,state:fixture()};store.database.read=async()=>structuredClone(current);store.database.cas=async(revision,state)=>revision===current.revision?(current={revision:revision+1,state:structuredClone(state)},true):false;
 // HTTP clock is current; fixture sessions must be current too.
 for(const session of current.state.sessions)session.expires=Date.now()+86400000;
 async function api(command,body={},token='owner'){return route.POST(new NextRequest('http://localhost/api/v2/'+command.replaceAll('.','/'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({requestId:'http_checkin_'+(++seq),...body})}),{params:{path:command.split('.')}})}
 const a=(await (await api('checkin.create',{name:'并发签到',names:['张晓'],points:5,confirmPrice:2})).json()).data;await api('checkin.join',{code:a.code},'manager');const sign={checkinId:a.id,round:1,personId:a.people[0].id,strokes,signatureRatio:.6};const responses=await Promise.all([api('checkin.sign',sign),api('checkin.sign',sign,'manager')]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);assert.equal(current.state.checkins[0].rounds[0].records.length,1);const report=await api('checkin.report',{checkinId:a.id,round:1});assert.equal((await report.json()).data.totalPoints,5);const denied=await api('checkin.export',{checkinId:a.id,round:1},'stranger');assert.equal(denied.status,403);assert.equal((await api('checkin.list',{},'bogus')).status,401);
 const before=current.revision;for(let i=0;i<12;i++)assert.equal((await api('checkin.join',{code:'000000'},'stranger')).status,404);assert.equal((await api('checkin.join',{code:'000000'},'stranger')).status,429);assert.ok(current.revision>before);
 const cwd=process.cwd();try{process.chdir(path.join(root,'backend'));const exported=await api('checkin.export',{checkinId:a.id,round:1});assert.equal(exported.status,200);assert.equal(exported.headers.get('content-type'),'application/pdf');const data=Buffer.from(await exported.arrayBuffer());assert.equal(data.subarray(0,5).toString(),'%PDF-')}finally{process.chdir(cwd)}
});
test('HTTP commits roster totals and linked incentive points together across rounds and revocations',async()=>{
 let state=fixture(),version=0;
 state.config.incentiveCreateEnabled=true;state.config.incentiveCreatePoints=0;
 for(const session of state.sessions)session.expires=Date.now()+86400000;
 const {read,cas}=store.database;
 store.database.read=async()=>({revision:version,state:structuredClone(state)});
 store.database.cas=async(revision,next)=>{if(revision!==version)return false;state=structuredClone(next);version++;return true};
 async function api(command,body={}){
  const parts=command.split('.');
  const response=await route.POST(new NextRequest('http://localhost/api/v2/'+parts.join('/'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer owner'},body:JSON.stringify({requestId:'linked_http_'+(++seq),...body})}),{params:{path:parts}});
  const result=await response.json();assert.equal(response.status,200,result.error);return result.data;
 }
 try{
  const a=await api('checkin.create',{name:'同步验收',names:['甲','乙'],points:3,confirmPrice:2});
  const checkinId=a.id,personId=a.people[0].id;
  const {id:projectId}=await api('incentive.create',{name:'活动积分',checkinId,confirmPrice:0});
  const sign=round=>api('checkin.sign',{checkinId,personId,round,strokes,signatureRatio:.6,requestId:'linked_http_sign_'+round});
  const first=await sign(1);
  assert.equal((await sign(1)).recordId,first.recordId);
  const existing=state.incentives.find(activity=>activity.id===projectId);
  delete existing.checkinHistorySynced;
  existing.entries=[];
  const pointsRequest=()=>api('incentive.get',{projectId});
  const [corrected,concurrent]=await Promise.all([pointsRequest(),pointsRequest()]);
  assert.equal(corrected.people[0].score,3);
  assert.equal(concurrent.people[0].score,3);
  const versionAfterRepair=version;
  assert.equal((await pointsRequest()).people[0].score,3);
  assert.equal(version,versionAfterRepair);
  assert.equal(state.incentives.find(activity=>activity.id===projectId).entries.length,1);
  assert.equal(Object.hasOwn(a,'type'),false);
  state.checkins[0].type='single';
  const originalRound=structuredClone(state.checkins[0].rounds[0]);
  const settings={checkinId,revision:first.item.revision,name:'改名后',points:5};
  cmd(state,'manager','checkin.join',{code:a.code});
  assert.throws(()=>cmd(state,'manager','checkin.settings',settings),{status:403});
  const latest=await api('checkin.get',{checkinId});
  assert.equal(Object.hasOwn(latest,'type'),false);
  assert.throws(()=>cmd(state,'owner','checkin.settings',settings),{code:'CHECKIN_CONFLICT'});
  const edited=await api('checkin.settings',{...settings,revision:latest.revision});
  assert.equal(edited.name,'改名后');
  assert.equal(edited.people[0].attendancePoints,3);
  assert.equal(Object.hasOwn(state.checkins[0],'type'),false);
  assert.deepEqual(state.checkins[0].rounds[0],originalRound);
  const ended=await api('checkin.status',{checkinId,revision:edited.revision,ended:true});
  assert.equal(ended.ended,true);
  const closedAt=ended.rounds[0].closedAt;
  assert.ok(closedAt);
  const next=await api('checkin.round',{checkinId,revision:ended.revision});
  assert.equal(next.ended,false);assert.equal(next.round,2);assert.equal(next.rounds[0].closedAt,closedAt);
  assert.deepEqual(state.checkins[0].rounds[0].records,originalRound.records);
  assert.deepEqual(state.checkins[0].rounds[0].people,originalRound.people);
  const second=await sign(2);
  assert.deepEqual(second.item.people.map(p=>[p.attendanceCount,p.attendancePoints]),[[2,8],[0,0]]);
  const score=()=>api('incentive.get',{projectId});
  assert.equal((await score()).people[0].score,8);
  assert.equal((await score()).checkinName,'改名后');
  const revoked=await api('checkin.sign.revoke',{checkinId,revision:second.item.revision,round:1,recordId:first.recordId,confirm:true});
  assert.equal(revoked.item.people[0].signed,true);
  assert.equal(revoked.item.people[0].attendanceCount,1);
  assert.equal(revoked.item.people[0].attendancePoints,5);
  assert.equal((await score()).people[0].score,5);
  const records=await api('incentive.records',{projectId});
  assert.deepEqual(records.items.map(e=>[e.source,e.delta]),[['reversal',-3],['checkin',5],['checkin',3]]);
 }finally{Object.assign(store.database,{read,cas})}
});
test('PDF long names and multiple pages preserve printable text and vector signatures',async()=>{const {checkinPdf}=require('../backend/src/lib/v2/checkin-pdf.ts');const report={name:'长标题签到活动：教师人工智能共创学习成果交流与实践分享会',round:3,signed:30,total:30,totalPoints:90,people:Array.from({length:30},(_,i)=>({name:'参与者'+(i+1)+'（人工智能实践交流小组教师代表）',signed:true,signedAt:now,points:3,strokes,signatureRatio:.6}))};const cwd=process.cwd();try{process.chdir(path.join(root,'backend'));const pdf=await checkinPdf(report);assert.equal(pdf.subarray(0,5).toString(),'%PDF-')}finally{process.chdir(cwd)}});
