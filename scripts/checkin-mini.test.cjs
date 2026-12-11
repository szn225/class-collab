const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const ts=require('../backend/node_modules/typescript');require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {execute}=require('../backend/src/lib/v2/domain.ts'),{initialState,hash}=require('../backend/src/lib/v2/model.ts');
process.env.AUTH_SECRET='checkin-mini-fixture-only-'.repeat(3)
function setup(transport,timers={}){let definition,n=0,loss='',lastReportRound;const s=initialState(),now=Date.now(),context={now,sessionHash:hash('owner')};execute(s,'auth.login',{}, {now,identity:'owner',sessionToken:'owner',source:'owner'});execute(s,'profile.update',{name:'陈老师',requestId:'profile_mini_test'},context);const app={globalData:{sessionToken:'owner'}};const requests=[];let calls=0;const call=async(command,body={},operation)=>{if(transport)return transport(command,body,operation);calls++;requests.push({command,body,operation});if(command==='checkin.report')lastReportRound=body.round;const result=execute(s,command,{requestId:operation||'mini_test_call_'+(++n),...body},context);if(loss===command){loss='';throw Object.assign(new Error('连接中断，结果未确认'),{uncertain:true})}return structuredClone(result)};const ctx=new Proxy({draw:(_,cb)=>cb?.()},{get:(target,key)=>target[key]||(()=>{})});const wx={showModal:o=>o.success({confirm:true}),pageScrollTo(){},showToast(){},navigateTo(o){app.navigation=o.url;o.success?.({})},createCanvasContext:()=>ctx};const loadPage=name=>{vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram/packages/checkin/pages/'+name+'/index.js'),'utf8'),{Page:p=>definition=p,require:name=>name.endsWith('/points-support')?require('../miniprogram/utils/points-support'):name.includes('screen-theme')?require('../miniprogram/utils/screen-theme'):name.includes('signature')?require('../miniprogram/packages/checkin/utils/signature'):name.includes('/pdf')?require('../miniprogram/packages/checkin/utils/pdf'):({call,requestId:()=>('mini_operation_'+(++n))}),wx,getApp:()=>app,setTimeout:()=>1,clearTimeout(){},...timers});return definition};loadPage('assistant');const p={...definition,data:structuredClone(definition.data),alive:true,visible:true,epoch:0,history:[],session:'owner',strokes:[],canvasSize:{width:300,height:500}};p.setData=function(patch,cb){for(const [key,value]of Object.entries(patch)){const fields=key.split('.');if(fields.length===2)this.data[fields[0]][fields[1]]=value;else this.data[key]=value}cb?.()};p.data.loggedIn=true;p.data.form={name:'正式签到',description:'',names:'张晓\n李悦',pointsEnabled:true,points:'3'};p.data.draftNames=['张晓','李悦'];p.createCheckin=()=>p.run(()=>p.performCreate());const signaturePage=()=>{
 const page=loadPage('signature');
 return {...page,data:structuredClone(page.data),alive:true,setData:p.setData,strokes:[],canvasSize:{width:300,height:500},inputRect:{left:0,top:0,width:300,height:500},
  channel:{emit(){}}
 };
};
const openSignature=()=>{
 const page=signaturePage();
 wx.navigateBack=()=>{};
 let start;
 page.getOpenerEventChannel=()=>page.channel;
 page.channel.on=(event,listener)=>{if(event==='start')start=listener};
 wx.navigateTo=options=>{
  assert.equal(options.url,'/packages/checkin/pages/signature/index');
  page.onLoad();
  options.success({eventChannel:{emit:(event,data)=>{assert.equal(event,'start');start(data)}}});
  page.channel.emit=(event,result)=>{page.delivery=options.events[event](result)};
  options.complete();
 };
 p.data.screen='manage';
 p.selectPerson({currentTarget:{dataset:{id:p.data.current.people[0].id}}});
 page.data.canvasReady=true;
 return page;
};
return {p,s,app,wx,requests,signaturePage,openSignature,setLoss:c=>loss=c,round:()=>lastReportRound,calls:()=>calls}}
test('creation response loss retries one operation with one fee and keeps form',async()=>{const {p,s,requests,setLoss}=setup();setLoss('checkin.create');await p.createCheckin();assert.ok(p.data.error);assert.equal(p.data.form.name,'正式签到');assert.equal(s.checkins.length,1);await p.createCheckin();assert.equal(p.data.screen,'created');assert.equal(s.checkins.length,1);assert.equal(s.users[0].balance,10);const creates=requests.filter(r=>r.command==='checkin.create');assert.equal(creates[0].operation,creates[1].operation)});
test('real signature persists before success; uncertain retry reuses ink/id and awards once',async()=>{const {p,s,setLoss,requests,openSignature}=setup();await p.createCheckin();const page=openSignature();page.data.hasInk=true;page.strokes=[[[.1,.2],[.3,.7],[.8,.1]]];setLoss('checkin.sign');await page.submitSignature();assert.equal(p.data.screen,'manage');assert.equal(page.data.hasInk,true);assert.equal(page.strokes.length,1);await page.submitSignature();assert.equal(p.data.screen,'signed');assert.equal(s.checkins[0].rounds[0].records.length,1);const signs=requests.filter(r=>r.command==='checkin.sign');assert.equal(signs[0].operation,signs[1].operation);assert.equal(p.data.current.signed,1)});
test('stale round cannot misattribute a signature and refreshes the management list',async()=>{const {p,s,openSignature}=setup();await p.createCheckin();const page=openSignature();page.data.hasInk=true;page.strokes=[[[.1,.2],[.3,.7]]];const current=s.checkins[0];const context={now:Date.now(),sessionHash:hash('owner')};execute(s,'checkin.status',{checkinId:current.id,revision:current.revision,ended:true,requestId:'external_end_round'},context);execute(s,'checkin.round',{checkinId:current.id,revision:current.revision,requestId:'external_new_round'},{now:Date.now(),sessionHash:hash('owner')});await page.submitSignature();await page.delivery;assert.equal(p.data.screen,'manage');assert.equal(p.data.current.round,2);assert.match(p.data.error,/轮次/);assert.equal(current.rounds[1].records.length,0)});
test('switching account erases private data and old pending operations',async()=>{const {p,app}=setup();await p.createCheckin();app.globalData.sessionToken='';p.onIdentityChanged();assert.equal(p.data.loggedIn,false);assert.equal(p.data.current,null);assert.equal(p.data.items.length,0);assert.equal(p.data.password,'')});
test('selected historical round survives entering PDF preview',async()=>{const {p,round}=setup();await p.createCheckin();await p.mutate('checkin.status',{ended:true});await p.mutate('checkin.round');await p.loadReport(1);assert.equal(p.data.report.round,1);await p.go({currentTarget:{dataset:{screen:'pdf'}}});assert.equal(round(),1);assert.equal(p.data.report.round,1)});

test('detail refresh uses one scoped request and statistics gets fresh round tabs without list/profile reads',async()=>{
 const commands=[],item={id:'performance',round:1,people:[],rounds:[{number:1}]};
 const {p}=setup(async command=>{commands.push(command);if(command==='checkin.get')return item;if(command==='checkin.report')return {name:'统计',round:'all',signed:0,total:0,totalPoints:0,people:[],rounds:[{number:1},{number:2}]};throw Error('Unexpected request '+command)});
 p.setCurrent(item);p.data.screen='manage';await p.refresh();assert.deepEqual(commands,['checkin.get']);
 commands.length=0;p.data.screen='stats';await p.refresh();assert.deepEqual(commands,['checkin.report']);assert.deepEqual(Array.from(p.data.roundTabs,r=>r.number),['all',2,1]);
});
test('home list becomes usable while a slower profile read is still pending',async()=>{
 const pending={},f=setup(command=>new Promise(resolve=>pending[command]=resolve));const loading=f.p.refresh();assert.equal(f.p.data.loading,true);
 pending['checkin.list']({price:2,items:[{id:'a',role:'created'}]});await new Promise(r=>setImmediate(r));
 assert.equal(f.p.data.items.length,1);assert.equal(f.p.data.loading,false);
 pending.me({name:'老师',balance:10});await loading;assert.equal(f.p.data.profileName,'老师');
});
test('home loads name, balance and activities in one request when the list includes the viewer',async()=>{
 const commands=[],{p}=setup(async command=>{
  commands.push(command);
  return {price:2,viewer:{name:'老师',balance:10},items:[{id:'a',role:'created'}]};
 });
 await p.refresh();
 assert.deepEqual(commands,['checkin.list']);
 assert.equal(p.data.profileName,'老师');assert.equal(p.data.balance,10);assert.equal(p.data.items.length,1);
});

test('large check-in lists render 60 people first, with search covering the whole roster',()=>{
 const {p}=setup(),people=Array.from({length:500},(_,i)=>({id:'p'+i,name:'姓名 '+String(i).padStart(3,'0')}))
 p.setCurrent({id:'large',people,rounds:[{number:1}]})
 assert.equal(p.data.visiblePeople.length,60)
 assert.equal(p.data.morePeople,true)
 p.showMorePeople()
 assert.equal(p.data.visiblePeople.length,120)
 p.setRosterQuery('499')
 assert.deepEqual(Array.from(p.data.visiblePeople,person=>person.id),['p499'])
 assert.equal(p.data.morePeople,false)
})

test('attendance reports retain full totals while rendering the roster in batches',async()=>{
 const people=Array.from({length:500},(_,i)=>({id:'p'+i,name:'姓名 '+i,count:1,points:2}))
 const {p}=setup(async()=>({name:'报表',round:'all',total:500,signed:500,totalPoints:1000,people}))
 p.setCurrent({id:'large',people,rounds:[{number:1}]})
 p.data.screen='stats'
 await p.loadReport('all')
 assert.equal(p.data.report.total,500)
 assert.equal(p.data.report.totalPoints,1000)
 assert.equal(p.data.reportPeople.length,60)
 p.showMoreReportPeople()
 assert.equal(p.data.reportPeople.length,120)
 await p.loadReport('all')
 assert.equal(p.data.reportPeople.length,120)
})

test('people views put pending names first after signing, refreshing and filtering without changing the original roster',async()=>{
 const {p,s}=setup();p.data.draftNames=['甲老师','乙老师','丙老师','丁老师'];await p.createCheckin();
 const id=p.data.current.id,context={now:Date.now(),sessionHash:hash('owner')},people=p.data.current.people;
 for(const person of [people[0],people[2]])execute(s,'checkin.sign',{requestId:'ordering_sign_'+person.id,checkinId:id,round:1,personId:person.id,strokes:[[[.1,.2],[.3,.7]]],signatureRatio:.6},context);
 p.setCurrent(execute(s,'checkin.get',{checkinId:id},context));
 const names=()=>Array.from(p.data.visiblePeople,v=>v.name);
 assert.deepEqual(names(),['乙老师','丁老师','甲老师','丙老师']);
 assert.deepEqual(Array.from(p.data.current.people,v=>v.name),['甲老师','乙老师','丙老师','丁老师']);
 p.search({detail:{value:'老师'}});assert.deepEqual(names(),['乙老师','丁老师','甲老师','丙老师']);
 execute(s,'checkin.sign',{requestId:'ordering_final_sign',checkinId:id,round:1,personId:people[1].id,strokes:[[[.1,.2],[.3,.7]]],signatureRatio:.6},context);
 p.setCurrent(execute(s,'checkin.get',{checkinId:id},context));assert.deepEqual(names(),['丁老师','甲老师','乙老师','丙老师']);
});

test('personnel roster keeps the current round order and each new round snapshots its roster',async()=>{
 const {p,s}=setup();p.data.draftNames=['甲老师','乙老师'];await p.createCheckin();
 const id=p.data.current.id,context={now:Date.now(),sessionHash:hash('owner')},first=s.checkins[0].rounds[0];
 execute(s,'checkin.people.add',{requestId:'roster_add_case',checkinId:id,revision:s.checkins[0].revision,names:['丙老师']},context);
 execute(s,'checkin.status',{requestId:'roster_end_case',checkinId:id,revision:s.checkins[0].revision,ended:true},context);
 execute(s,'checkin.round',{requestId:'roster_next_case',checkinId:id,revision:s.checkins[0].revision},context);
 const second=s.checkins[0].rounds[1];assert.deepEqual(second.people.map(person=>person.name),['甲老师','乙老师','丙老师']);
 execute(s,'checkin.people.remove',{requestId:'roster_remove_case',checkinId:id,revision:s.checkins[0].revision,personId:second.people[1].id},context);
 assert.deepEqual(first.people.map(person=>person.name),['甲老师','乙老师','丙老师']);
 p.data.screen='people';p.setCurrent(execute(s,'checkin.get',{checkinId:id},context));assert.deepEqual(Array.from(p.data.visiblePeople,person=>person.name),['甲老师','丙老师']);
});

test('roster edit saves a name and removes only after confirmation',async()=>{
 const {p,wx}=setup();
 await p.createCheckin();
 await p.go({currentTarget:{dataset:{screen:'people'}}});
 const first=p.data.current.people[0];
 p.editPerson({currentTarget:{dataset:{id:first.id}}});
 assert.equal(p.data.personEditor.name,first.name);
 p.editPersonName({detail:{value:'张老师'}});
 await p.savePerson();
 assert.equal(p.data.personEditor,null);
 assert.equal(p.data.current.people[0].name,'张老师');
 p.editPerson({currentTarget:{dataset:{id:first.id}}});
 wx.showModal=o=>o.success({confirm:false});
 await p.removePerson();
 assert.equal(p.data.current.total,2);
 wx.showModal=o=>o.success({confirm:true});
 await p.removePerson();
 assert.equal(p.data.current.total,1);
 assert.equal(p.data.personEditor,null);
});

test('management add dialog saves a participant only while the round is open',async()=>{
 const {p,requests}=setup();
 await p.createCheckin();await p.go({currentTarget:{dataset:{screen:'manage'}}});
 p.addPerson();
 assert.equal(p.data.personEditor.adding,true);
 await p.savePerson();assert.equal(p.data.error,'请输入姓名');
 p.editPersonName({detail:{value:' 周老师 '}});
 await p.savePerson();
 assert.equal(p.data.personEditor,null);
 assert.ok(p.data.visiblePeople.some(person=>person.name==='周老师'));
 await p.endRound();
 p.addPerson();
 assert.equal(p.data.personEditor,null);
 assert.equal(requests.filter(request=>request.command==='checkin.people.add').length,1);
});

test('management search filters cards without altering attendance counts',async()=>{
 const {p}=setup();await p.createCheckin();await p.go({currentTarget:{dataset:{screen:'manage'}}});
 p.search({detail:{value:'张'}});assert.equal(p.data.visiblePeople.length,1);
 p.clearSearch();assert.equal(p.data.query,'');assert.equal(p.data.visiblePeople.length,2);assert.equal(p.data.current.total,2);
});

test('multi-round statistics default to total, expose every round newest first, and keep export selection',async()=>{
 const {p,round}=setup();await p.createCheckin();await p.mutate('checkin.status',{ended:true});await p.mutate('checkin.round');await p.loadReport();assert.equal(p.data.report.round,'all');assert.equal(p.data.report.total,4);assert.equal(p.data.report.rate,0);
 assert.deepEqual(Array.from(p.data.roundTabs,r=>r.number),['all',2,1]);
 await p.changeReportRound({currentTarget:{dataset:{round:1}}});assert.equal(round(),1);
 await p.changeReportRound({currentTarget:{dataset:{round:'all'}}});await p.go({currentTarget:{dataset:{screen:'pdf'}}});assert.equal(round(),'all');assert.equal(p.data.report.round,'all');
});

test('delete requires confirmation, preserves canceled items, and retries an uncertain receipt safely',async()=>{
 const {p,s,wx,setLoss,requests}=setup();await p.createCheckin();p.data.screen='settings';
 wx.showModal=o=>o.success({confirm:false});await p.deleteCheckin();assert.equal(s.checkins.length,1);assert.equal(p.data.screen,'settings');
 wx.showModal=o=>o.success({confirm:true});setLoss('checkin.delete');await p.deleteCheckin();assert.equal(s.checkins.length,0);assert.equal(p.data.screen,'settings');
 await p.deleteCheckin();assert.equal(p.data.screen,'home');assert.equal(p.data.current,null);assert.equal(p.data.items.length,0);assert.equal(p.data.busy,false);
 const deletes=requests.filter(r=>r.command==='checkin.delete');assert.equal(deletes[0].operation,deletes[1].operation);
});

test('unified creation starts with one round and accepts zero or positive points; owners can edit settings and start another round',async()=>{
 for(const points of [0,9]){
  const {p,s,wx,requests}=setup();
  p.data.screen='create';p.data.form.points=String(points);
  await p.reviewCreate();assert.equal(p.data.screen,'created');
  assert.equal(s.checkins[0].rounds.length,1);assert.equal(s.checkins[0].points,points);
  assert.equal(Object.hasOwn(requests.find(r=>r.command==='checkin.create').body,'type'),false);
  assert.equal(Object.hasOwn(s.checkins[0],'type'),false);
  await p.go({currentTarget:{dataset:{screen:'manage'}}});
  await p.loadReport();assert.equal(p.data.report.round,1);
  p.openSettings();assert.equal(p.data.screen,'settings');
  p.inputSettings({currentTarget:{dataset:{field:'name'}},detail:{value:'新签到主题'}});
  p.inputSettings({currentTarget:{dataset:{field:'points'}},detail:{value:'6'}});
  await p.saveSettings();assert.equal(p.data.screen,'manage');
  assert.equal(p.data.current.name,'新签到主题');assert.equal(p.data.current.points,6);
  wx.showModal=o=>{assert.match(o.title,/第 1 轮/);assert.match(o.content,/2 人未签到/);o.success({confirm:false})};
  await p.newRound();assert.equal(p.data.current.round,1);
  await p.endRound();assert.equal(p.data.current.ended,false);
  wx.showModal=o=>{assert.match(o.content,/2 人未签到/);o.success({confirm:true})};
  await p.endRound();assert.equal(p.data.current.ended,true);
  await p.newRound();assert.equal(p.data.current.round,2);assert.equal(p.data.current.ended,false);
 }
});
test('a fully attended round closes before the only prompt and starts the next round only on confirmation',async()=>{
 for(const startNext of [false,true]){
  const {p,s,wx,requests}=setup();
  await p.createCheckin();await p.go({currentTarget:{dataset:{screen:'manage'}}});
  const checkin=s.checkins[0],context={now:Date.now(),sessionHash:hash('owner')};
  for(const person of checkin.rounds[0].people)execute(s,'checkin.sign',{
   requestId:'sign_complete_'+person.id,checkinId:checkin.id,round:1,personId:person.id,
   strokes:[[[.1,.2],[.3,.7]]],signatureRatio:.6
  },context);
  await p.refresh();
  const prompts=[];
  wx.showModal=options=>{
   prompts.push(options.title);
   assert.equal(p.data.current.ended,true);
   options.success({confirm:startNext});
  };
  await p.endRound();
  assert.deepEqual(prompts,['开启下一轮签到？']);
  assert.equal(p.data.current.round,startNext?2:1);
  assert.equal(p.data.current.ended,!startNext);
  assert.equal(requests.filter(request=>request.command==='checkin.round').length,Number(startNext));
 }
});
test('insufficient points keep the form and offer native customer service without creating',async()=>{
 const {p,s,requests}=setup();p.data.screen='create';s.users[0].balance=1;await p.reviewCreate();assert.deepEqual(p.data.pointsNotice,{host:false,price:2,balance:1});assert.equal(p.data.screen,'create');assert.equal((s.checkins||[]).length,0);assert.ok(!requests.some(r=>r.command==='checkin.create'));assert.equal(p.data.form.name,'正式签到');
});
test('canceling creation costs nothing; uncertain creation retries its receipt with zero balance',async()=>{
 const a=setup();a.wx.showModal=o=>o.success({confirm:false});await a.p.reviewCreate();assert.equal((a.s.checkins||[]).length,0);
 const {p,s,setLoss}=setup();s.users[0].balance=2;setLoss('checkin.create');await p.reviewCreate();assert.equal(s.users[0].balance,0);assert.equal(s.checkins.length,1);await p.reviewCreate();assert.equal(p.data.screen,'created');assert.equal(s.checkins.length,1);assert.equal(s.users[0].balance,0);
});

test('PDF export writes a real binary PDF then opens the selected historical round',async()=>{
 const {p,wx}=setup();await p.createCheckin();p.data.report={round:1};p.data.current.round=2;
 const bytes=Uint8Array.from(Buffer.from('%PDF-1.7\nfixture')).buffer,steps=[];
 wx.env={USER_DATA_PATH:'/device'};
 wx.request=o=>{assert.equal(o.data.round,1);assert.equal(o.responseType,'arraybuffer');o.success({statusCode:200,data:bytes})};
 wx.getFileSystemManager=()=>({writeFile(o){steps.push('write');assert.equal(o.data,bytes);assert.match(o.filePath,/\.pdf$/);o.success()}});
 wx.openDocument=o=>{steps.push('open');assert.equal(o.fileType,'pdf');assert.equal(o.showMenu,true);o.success()};
 await p.exportPdf();assert.deepEqual(steps,['write','open']);assert.equal(p.data.error,'');assert.equal(p.data.busy,false);
});
test('PDF binary error responses preserve permission and rate-limit messages without opening a file',async()=>{
 for(const [status,code,message]of [[429,'RATE','操作太频繁，请稍后再试'],[403,'CHECKIN_FORBIDDEN','没有签到管理权限']]){
  const {p,wx}=setup();await p.createCheckin();let writes=0;
  wx.request=o=>o.success({statusCode:status,data:Uint8Array.from(Buffer.from(JSON.stringify({ok:false,error:message,code}))).buffer});
  wx.getFileSystemManager=()=>({writeFile(){writes++}});
  await p.exportPdf();assert.equal(p.data.error,message);assert.equal(writes,0);assert.equal(p.data.busy,false);
 }
});
test('PDF invalid payload, save failures and viewer failures report the failing stage',async()=>{
 for(const stage of ['payload','save','open']){
  const {p,wx}=setup();await p.createCheckin();let opens=0;
  wx.env={USER_DATA_PATH:'/device'};
  wx.request=o=>o.success({statusCode:200,data:Uint8Array.from(Buffer.from(stage==='payload'?'unexpected response':'%PDF-1.7\nfixture')).buffer});
  wx.getFileSystemManager=()=>({writeFile(o){stage==='save'?o.fail({errMsg:'writeFile:fail no space'}):o.success()}});
  wx.openDocument=o=>{opens++;o.fail({errMsg:'openDocument:fail'})};
  await p.exportPdf();assert.match(p.data.error,stage==='payload'?/内容无效/:stage==='save'?/保存失败/:/打开失败/);assert.equal(opens,stage==='open'?1:0);assert.equal(p.data.busy,false);
 }
});
test('PDF export does not open private data after account changes while saving',async()=>{
 const {p,wx,app}=setup();await p.createCheckin();let opens=0;
 wx.env={USER_DATA_PATH:'/device'};wx.request=o=>o.success({statusCode:200,data:Uint8Array.from(Buffer.from('%PDF-1.7\nfixture')).buffer});
 wx.getFileSystemManager=()=>({writeFile(o){app.globalData.sessionToken='another-account';o.success()}});wx.openDocument=()=>opens++;
 await p.exportPdf();assert.equal(opens,0);assert.match(p.data.error,/账号已切换/);
});

test('missing display name opens profile setup; returning with a name unlocks creation',async()=>{const {p,app}=setup();await p.go({currentTarget:{dataset:{screen:'create'}}});assert.equal(app.navigation,'/pages/login/index?profile=1');assert.equal(p.data.screen,'home');await p.refresh();assert.equal(p.data.profileName,'陈老师');await p.go({currentTarget:{dataset:{screen:'create'}}});assert.equal(p.data.screen,'create')});

test('handwriting accepts viewport and page coordinates, rejects non-finite touches and requires movement',()=>{
 const p=setup().signaturePage();p.ctx={};p.data.canvasReady=true;p.inputRect={left:20,top:100,...p.canvasSize};p.inkQueue=[];p.inkEpoch=0;
 p.startStroke({touches:[{pageX:50,pageY:150}]});assert.equal(p.data.hasInk,false);
 p.moveStroke({touches:[{pageX:150,pageY:250}]});assert.equal(p.data.hasInk,true);assert.equal(p.strokes[0].length,2);
 assert.ok(p.strokes.flat().flat().every(Number.isFinite));assert.equal(p.point({x:NaN,y:NaN}),null);
 assert.equal(p.point({clientX:150,clientY:200})[1],.2);
 assert.deepEqual(p.point({x:150,y:250,clientX:170,clientY:350}),[.5,.5]);
 assert.deepEqual(p.point({x:150,y:250,clientX:190,clientY:420}),[.5667,.64]);
 p.canvasScroll={scrollLeft:10,scrollTop:40};
 assert.deepEqual(p.point({pageX:180,pageY:390}),[.5,.5]);
});
test('signature resize ignores an outdated measurement and redraws at the new canvas dimensions',()=>{
 const retries=[];
 const {wx,signaturePage}=setup(undefined,{setTimeout:fn=>retries.push(fn)}),p=signaturePage(),measurements=[],drawn=[];
 const query={in(){return this},select(){return this},fields(){return this},boundingClientRect(){return this},selectViewport(){return this},scrollOffset(){return this},
  exec(cb){measurements.push(cb)}};
 wx.createSelectorQuery=()=>query;
 wx.getWindowInfo=()=>({pixelRatio:2.5});
 p.strokes=[[[.2,.25],[.8,.75]]];
 p.drawInk=segments=>drawn.push(segments);
 p.onReady();p.onResize();
 const ctx={clearRect(){},setTransform(...args){this.transform=args}};
 const node={getContext:()=>ctx};
 const rect={width:701.2,height:240.8,left:40,top:70};
 measurements[1]([{node,...rect},rect,{}]);
 retries.shift()();
 measurements[2]([{node,...rect},rect,{}]);
 measurements[0]([{node,width:320,height:500,left:0,top:0},{width:320,height:500,left:0,top:0},{}]);
 assert.equal(p.canvasSize.width,701.2);
 assert.equal(node.width,1753);
 assert.equal(node.height,602);
 assert.equal(ctx.transform[0],1753/701.2);
 assert.equal(ctx.transform[3],602/240.8);
 assert.equal(drawn.length,1);
 assert.deepEqual(p.point({clientX:390.6,clientY:190.4}),[.5,.5]);
});
test('iPad view input ignores conflicting native canvas coordinates within the same stroke',()=>{
 const p=setup().signaturePage()
 p.ctx={beginPath(){},moveTo(){},lineTo(){},stroke(){}}
 p.data.canvasReady=true
 p.inputRect={left:20,top:70,...p.canvasSize}
 p.canvasScroll={scrollTop:40}
 p.startStroke({touches:[{identifier:1,x:293,y:417,clientX:50,clientY:170,pageX:50,pageY:210}]})
 p.moveStroke({touches:[{identifier:1,clientX:80,clientY:220}]})
 p.moveStroke({touches:[{identifier:1,pageX:110,pageY:310}]})
 assert.deepEqual(Array.from(p.strokes[0]),[[.1,.2],[.2,.3],[.3,.4]])
 p.endStroke()
 p.startStroke({touches:[{identifier:2,x:60,y:120}]})
 assert.equal(p.strokes.length,1)
 const template=fs.readFileSync(path.join(__dirname,'../miniprogram/packages/checkin/pages/signature/index.wxml'),'utf8')
 assert.doesNotMatch(template,/<canvas[^>]+catchtouch/)
 assert.match(template,/<view id="signature-input"[^>]+catchtouchstart/)
})

test('writing waits for the iPad input and canvas to settle on the same geometry twice',()=>{
 const retries=[]
 const {wx,signaturePage}=setup(undefined,{setTimeout:fn=>retries.push(fn)}),p=signaturePage(),callbacks=[]
 const query={in(){return this},select(){return this},fields(){return this},boundingClientRect(){return this},
  selectViewport(){return this},scrollOffset(){return this},exec(fn){callbacks.push(fn)}}
 wx.createSelectorQuery=()=>query
 let screenTop=24
 wx.getWindowInfo=()=>({windowWidth:1194,windowHeight:834,pixelRatio:2,screenTop})
 const rect={width:1194,height:834,top:0,left:0},oldRect={...rect,top:60}
 const canvas={getContext:()=>({setTransform(){},clearRect(){}})}
 p.onReady()
 callbacks[0]([{...rect,node:canvas},oldRect,{}])
 retries.shift()()
 callbacks[1]([{...oldRect,node:canvas},oldRect,{}])
 assert.equal(p.data.canvasReady,false)
 p.startStroke({touches:[{clientX:35,clientY:80}]})
 assert.equal(p.strokes.length,0)
 retries.shift()()
 callbacks[2]([{...rect,node:canvas},rect,{}])
 assert.equal(p.data.canvasReady,false)
 retries.shift()()
 callbacks[3]([{...rect,node:canvas},rect,{}])
 assert.equal(p.data.canvasReady,true)
 p.startStroke({touches:[{clientX:597,clientY:417}]})
 assert.equal(p.strokes.length,1)
 assert.deepEqual(p.strokes[0][0],[.5,.5])
 p.endStroke()
 screenTop=0
 p.startStroke({touches:[{clientX:160,clientY:100}]})
 assert.equal(p.data.canvasReady,false)
 assert.equal(p.strokes.length,1)
})

test('each 2D ink segment starts at the previous point and clearing cancels queued segments',()=>{
 const p=setup().signaturePage(),commands=[];p.ctx={beginPath(){commands.push('begin')},moveTo(x,y){commands.push(['move',x,y])},lineTo(x,y){commands.push(['line',x,y])},stroke(){commands.push('stroke')},clearRect(){commands.push('clear')}};
 p.data.canvasReady=true;p.inkEpoch=0;p.inkQueue=[];
 p.startStroke({touches:[{clientX:30,clientY:50}]});p.moveStroke({touches:[{clientX:60,clientY:100}]});p.moveStroke({touches:[{clientX:90,clientY:150}]});p.endStroke();
 assert.deepEqual(commands.slice(0,5),['begin',['move',30,50],['line',60,100],['move',60,100],['line',90,150]]);
 p.startStroke({touches:[{clientX:20,clientY:30}]});p.moveStroke({touches:[{clientX:50,clientY:80}]});p.clearSignature();p.flushInk();assert.equal(commands[commands.length-1],'clear');assert.equal(p.data.hasInk,false);assert.equal(p.strokes.length,0);assert.equal(p.inkQueue.length,0);
});

test('single tap cannot submit; uncertain creation followed by refresh keeps the server balance',async()=>{
 const {p,s,setLoss,openSignature}=setup();await p.refresh();setLoss('checkin.create');await p.createCheckin();await p.refresh();await p.createCheckin();assert.equal(p.data.balance,s.users[0].balance);
 const page=openSignature();page.data.hasInk=true;page.strokes=[[[.5,.5],[.5,.5]]];await page.submitSignature();assert.equal(p.data.screen,'manage');assert.equal(s.checkins[0].rounds[0].records.length,0);
});

test('a late report cannot replace the round selected by a newer request',async()=>{
 const pending={};const {p}=setup((command,body)=>new Promise(resolve=>pending[body.round]=resolve));p.data.current={id:'one',round:2,rounds:[{number:1},{number:2}]};
 const old=p.loadReport(1),latest=p.loadReport(2);pending[2]({round:2,people:[],totalPoints:0,totals:[]});await latest;pending[1]({round:1,people:[],totalPoints:0,totals:[]});await old;assert.equal(p.data.report.round,2);
});
test('a background read cannot roll back a newer check-in revision',async()=>{
 let deliver;
 const {p}=setup(command=>{
  assert.equal(command,'checkin.get');
  return new Promise(resolve=>{deliver=resolve});
 });
 p.data.screen='manage';
 const old={id:'project',round:1,revision:1,ended:false,people:[],rounds:[{number:1}]};
 p.setCurrent(old);
 const refreshing=p.refresh();
 p.setCurrent({...old,revision:2,ended:true});
 deliver(old);
 await refreshing;
 assert.equal(p.data.current.revision,2);
 assert.equal(p.data.current.ended,true);
});
test('statistics never sends stored signature coordinates to the native view',async()=>{
 const people=Array.from({length:40},(_,i)=>({id:String(i),name:'参与者'+i,initial:'参',signed:true,signedAt:Date.now(),points:2,signatureRatio:.6,strokes:[Array.from({length:2000},()=>[.1234,.5678])]}));
 const {p}=setup(async()=>({name:'统计容量',round:1,people,total:40,signed:40,totalPoints:80,totals:[]}));p.data.current={id:'large',round:1,rounds:[{number:1}]};await p.loadReport();assert.equal(p.data.reportPeople.length,40);assert.ok(p.data.reportPeople.every(person=>!('strokes' in person)));assert.ok(Buffer.byteLength(JSON.stringify(p.data))<50000);
});

test('the free check-in display recovers first link creation after response loss',async()=>{
 const {p,s,wx,app,setLoss}=setup();
 app.globalData.baseUrl='https://example.invalid';
 await p.createCheckin();
 p.data.screen='manage';
 await p.openDisplay();
 assert.equal(p.data.display.ready,true);
 assert.equal(p.data.display.enabled,false);
 let copied;
 wx.setClipboardData=options=>{copied=options.data};
 wx.showModal=()=>{throw Error('Free links do not require a point confirmation')};
 setLoss('checkin.lottery.enable');
 await p.copyCheckinScreen();
 assert.equal(copied,undefined);
 assert.equal(s.users[0].balance,10);
 await p.copyCheckinScreen();
 assert.match(copied,/checkin-screen.html#host=/);
 assert.equal(p.data.display.enabled,true);
 assert.equal(s.users[0].balance,10);
 assert.equal(s.checkins[0].lottery,undefined);
});

test('the check-in entry transfers the full roster once and opens the newly created draw',async()=>{
 const {p,s,requests,setLoss,app,wx}=setup();
 await p.createCheckin();
 p.data.screen='manage';
 p.openSettings();
 assert.equal(p.data.screen,'settings');
 p.setData({display:{displayRound:99}});
 s.config.lotteryCreateEnabled=true;
 s.config.lotteryCreatePoints=0;
 wx.showModal=()=>{throw Error('A free activity must not require confirmation')};
 setLoss('lottery.createFromCheckin');
 await p.openIndependentLottery();
 assert.match(p.data.error,/未确认/);
 assert.equal(s.lotteries.length,1);
 assert.equal(app.navigation,undefined);
 await Promise.all([p.openIndependentLottery(),p.openIndependentLottery()]);
 const item=s.lotteries[0];
 assert.equal(item.source.scope,'all');
 assert.equal(item.name,p.data.current.name);
 assert.equal(item.people.length,2);
 assert.equal(s.checkins[0].rounds[0].records.length,0);
 assert.equal(s.lotteries.length,1);
 assert.equal(app.navigation,'/packages/lottery/pages/manager/index?lotteryId='+item.id);
 const creates=requests.filter(request=>request.command==='lottery.createFromCheckin');
 assert.equal(creates.length,2);
 assert.equal(creates[0].operation,creates[1].operation);
 assert.equal(s.users[0].balance,10);
});

test('the check-in entry confirms paid creation and reopens an existing result if navigation fails',async()=>{
 const {p,s,wx,app}=setup();
 await p.createCheckin();
 p.data.screen='manage';
 p.openSettings();
 assert.equal(p.data.screen,'settings');
 p.setData({display:{displayRound:99}});
 s.config.lotteryCreateEnabled=true;
 s.config.lotteryCreatePoints=3;
 let prompts=0;
 wx.showModal=options=>{prompts++;assert.match(options.content,/2 人.*3 点/);options.success({confirm:prompts>1})};
 await p.openIndependentLottery();
 assert.equal(s.lotteries?.length??0,0);
 wx.navigateTo=options=>options.fail();
 await p.openIndependentLottery();
 assert.equal(s.lotteries.length,1);
 assert.match(p.data.error,/已创建/);
 wx.navigateTo=options=>{app.navigation=options.url;options.success()};
 await p.openIndependentLottery();
 assert.equal(prompts,2);
 assert.equal(s.lotteries.length,1);
 assert.equal(s.users[0].balance,7);
 assert.match(app.navigation,/lotteryId=/);
 const firstNavigation=app.navigation;
 s.config.lotteryCreateEnabled=false;
 s.users[0].balance=0;
 await p.openIndependentLottery();
 assert.equal(app.navigation,firstNavigation);
 assert.equal(prompts,2);
 assert.equal(s.lotteries.length,1);
});

test('collaborators see enabled screens and copy links with no link-management controls',async()=>{
 const {p,s,wx,requests,app}=setup();
 app.globalData.baseUrl='https://example.invalid';
 await p.createCheckin();
 p.data.screen='manage';
 const project=p.data.current;
 p.setCurrent({...project,owner:false,screenEnabled:false});
 await p.openDisplay();
 assert.equal(p.data.screen,'display');
 assert.ok(requests.some(request=>request.command==='checkin.lottery.get'));
 s.checkins[0].screenAccess={generation:'test-screen',hash:'fixture',paidAt:Date.now()};
 p.setCurrent({...project,owner:false,screenEnabled:true});
 await p.openDisplay();
 assert.equal(p.data.screen,'display');
 assert.equal(p.data.display.enabled,true);
 let copied;
 wx.setClipboardData=options=>{copied=options.data};
 await p.copyCheckinScreen();
 assert.match(copied,/checkin-screen.html#host=/);
 await p.rotateCheckinScreen();
 assert.ok(!requests.some(request=>request.command==='checkin.lottery.rotate'));
 const template=fs.readFileSync(path.join(__dirname,'../miniprogram/packages/checkin/pages/assistant/index.wxml'),'utf8');
 assert.match(template,/class="ui-display-entry"/);
 assert.match(template,/owner="{{current.owner}}" busy="{{busy}}"/);
});


test('iPad canvas coordinates stay aligned across safe areas, scroll and high pixel densities',()=>{
 const signature=require('../miniprogram/packages/checkin/utils/signature');
 for(const size of [{width:1194,height:834},{width:1366,height:1024},{width:744,height:1133},{width:507,height:768}]){
  const p=setup().signaturePage();p.canvasSize=size;p.inputRect={left:45,top:24,...size};p.canvasScroll={scrollTop:80};
  assert.deepEqual(p.point({x:999,y:999,clientX:45+size.width*.5,clientY:24+size.height*.5}),[.5,.5]);
  assert.deepEqual(signature.localPoint({clientX:45,clientY:24},p.inputRect),[0,0]);
  assert.deepEqual(p.point({clientX:45+size.width*.5,clientY:24+size.height*.5}),[.5,.5]);
  assert.deepEqual(p.point({pageX:45+size.width*.5,pageY:104+size.height*.5}),[.5,.5]);
  assert.equal(signature.localPoint({clientX:1,clientY:2},{...size}),null);
 }
});

test('signature remeasures after iPad layout settles and ignores measurements while hidden',()=>{
 const retries=[];
 const {wx,signaturePage}=setup(undefined,{setTimeout:fn=>retries.push(fn)}),p=signaturePage(),ticks=[],measurements=[];
 wx.nextTick=fn=>ticks.push(fn);
 const query={in(){return this},select(){return this},fields(){return this},boundingClientRect(){return this},selectViewport(){return this},scrollOffset(){return this},exec(fn){measurements.push(fn)}};
 wx.createSelectorQuery=()=>query;
 wx.getWindowInfo=()=>({pixelRatio:2});
 const ctx={setTransform(...values){this.values=values},clearRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
 const node={getContext:()=>ctx};
 const result=rect=>[{node,...rect},rect,{}];
 const wide={width:1194,height:834,left:0,top:0},narrow={width:507,height:768,left:0,top:24};
 p.onReady();
 assert.equal(measurements.length,0);
 p.onResize();ticks[0]();ticks[1]();
 assert.equal(measurements.length,1);
 measurements[0](result(wide));
 retries.shift()();
 measurements[1](result(wide));
 assert.equal(node.width,2388);
 assert.equal(node.height,1668);
 p.strokes=[[[.1,.2],[.3,.4]]];p.data.hasInk=true;
 p.onHide();p.onShow();ticks.at(-1)();
 p.onHide();
 measurements[2](result(narrow));
 assert.equal(p.data.canvasReady,false);
 p.onShow();ticks.at(-1)();
 measurements[3](result(narrow));
 retries.shift()();
 measurements[4](result(narrow));
 assert.equal(node.width,1014);
 assert.equal(node.height,1536);
 assert.deepEqual(ctx.values,[2,0,0,2,0,0]);
 assert.equal(p.data.hasInk,true);
 assert.deepEqual(p.point({x:187,y:1200,clientX:253.5,clientY:408}),[.5,.5]);
});

test('a second finger or palm cannot redirect the active signature stroke',()=>{
 const p=setup().signaturePage();p.ctx={beginPath(){},moveTo(){},lineTo(){},stroke(){}};p.data.canvasReady=true;
 p.startStroke({touches:[{identifier:4,clientX:30,clientY:50}]});
 p.startStroke({touches:[{identifier:9,clientX:250,clientY:480},{identifier:4,clientX:30,clientY:50}]});
 p.moveStroke({touches:[{identifier:9,clientX:250,clientY:480},{identifier:4,clientX:60,clientY:100}]});
 assert.equal(p.strokes.length,1);
 assert.deepEqual(Array.from(p.strokes[0],point=>Array.from(point)),[[.1,.1],[.2,.2]]);
 p.endStroke({changedTouches:[{identifier:9}]});
 assert.equal(p.strokeActive,true);
 p.moveStroke({touches:[{identifier:9,clientX:250,clientY:480}]});
 assert.equal(p.strokes[0].length,2);
 p.endStroke({changedTouches:[{identifier:4}]});
 assert.equal(p.strokeActive,false);
});
