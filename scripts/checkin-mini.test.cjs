const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const ts=require('../backend/node_modules/typescript');require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {execute}=require('../backend/src/lib/v2/domain.ts'),{initialState,hash}=require('../backend/src/lib/v2/model.ts');
process.env.AUTH_SECRET='checkin-mini-fixture-only-'.repeat(3)
function setup(transport){let definition,n=0,loss='',lastReportRound;const s=initialState(),now=Date.now(),context={now,sessionHash:hash('owner')};execute(s,'auth.login',{}, {now,identity:'owner',sessionToken:'owner',source:'owner'});execute(s,'profile.update',{name:'陈老师',requestId:'profile_mini_test'},context);const app={globalData:{sessionToken:'owner'}};const requests=[];let calls=0;const call=async(command,body={},operation)=>{if(transport)return transport(command,body,operation);calls++;requests.push({command,body,operation});if(command==='checkin.report')lastReportRound=body.round;const result=execute(s,command,{requestId:operation||'mini_test_call_'+(++n),...body},context);if(loss===command){loss='';throw Object.assign(new Error('连接中断，结果未确认'),{uncertain:true})}return structuredClone(result)};const ctx=new Proxy({draw:(_,cb)=>cb?.()},{get:(target,key)=>target[key]||(()=>{})});const wx={showModal:o=>o.success({confirm:true}),pageScrollTo(){},showToast(){},navigateTo(o){app.navigation=o.url},createCanvasContext:()=>ctx};const loadPage=name=>{vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram/packages/checkin/pages/'+name+'/index.js'),'utf8'),{Page:p=>definition=p,require:name=>name.includes('signature')?require('../miniprogram/packages/checkin/utils/signature'):name.includes('/pdf')?require('../miniprogram/packages/checkin/utils/pdf'):({call,requestId:()=>('mini_operation_'+(++n))}),wx,getApp:()=>app,setTimeout:()=>1,clearTimeout(){}});return definition};loadPage('assistant');const p={...definition,data:structuredClone(definition.data),alive:true,visible:true,epoch:0,history:[],session:'owner',strokes:[],canvasSize:{width:300,height:500}};p.setData=function(patch,cb){for(const [key,value]of Object.entries(patch)){const fields=key.split('.');if(fields.length===2)this.data[fields[0]][fields[1]]=value;else this.data[key]=value}cb?.()};p.data.loggedIn=true;p.data.form={name:'正式签到',description:'',names:'张晓\n李悦',pointsEnabled:true,points:'3'};p.data.draftNames=['张晓','李悦'];p.createCheckin=()=>p.run(()=>p.performCreate());const signaturePage=()=>{
 const page=loadPage('signature');
 return {...page,data:structuredClone(page.data),alive:true,setData:p.setData,strokes:[],canvasSize:{width:300,height:500},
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
 const {p,s,requests}=setup();p.data.screen='create';s.users[0].balance=1;await p.reviewCreate();assert.equal(p.data.insufficientPoints,true);assert.equal(p.data.screen,'create');assert.equal((s.checkins||[]).length,0);assert.ok(!requests.some(r=>r.command==='checkin.create'));assert.equal(p.data.form.name,'正式签到');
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

test('handwriting accepts canvas and page coordinates, rejects non-finite touches and requires movement',()=>{
 const p=setup().signaturePage();p.ctx={};p.data.canvasReady=true;p.canvasRect={left:20,top:100};p.inkQueue=[];p.inkEpoch=0;
 p.startStroke({touches:[{pageX:50,pageY:150}]});assert.equal(p.data.hasInk,false);
 p.moveStroke({touches:[{pageX:150,pageY:250}]});assert.equal(p.data.hasInk,true);assert.equal(p.strokes[0].length,2);
 assert.ok(p.strokes.flat().flat().every(Number.isFinite));assert.equal(p.point({x:NaN,y:NaN}),null);
 assert.equal(p.point({clientX:150,clientY:200})[1],.2);
 assert.deepEqual(p.point({x:800,y:20,clientX:170,clientY:350}),[.5,.5]);
 p.canvasScroll={scrollLeft:10,scrollTop:40};
 assert.deepEqual(p.point({x:800,y:20,pageX:180,pageY:390}),[.5,.5]);
});
test('signature resize ignores an outdated measurement and redraws at the new canvas dimensions',()=>{
 const {wx,signaturePage}=setup(),p=signaturePage(),measurements=[],drawn=[];
 const query={in(){return this},select(){return this},fields(){return this},selectViewport(){return this},scrollOffset(){return this},
  exec(cb){measurements.push(cb)}};
 wx.createSelectorQuery=()=>query;
 wx.getWindowInfo=()=>({pixelRatio:2.5});
 p.strokes=[[[.2,.25],[.8,.75]]];
 p.drawInk=segments=>drawn.push(segments);
 p.onReady();p.onResize();
 const ctx={setTransform(...args){this.transform=args}};
 const node={getContext:()=>ctx};
 measurements[1]([{node,width:701.2,height:240.8,left:40,top:70},{}]);
 measurements[0]([{node,width:320,height:500,left:0,top:0},{}]);
 assert.equal(p.canvasSize.width,701.2);
 assert.equal(node.width,1753);
 assert.equal(node.height,602);
 assert.equal(ctx.transform[0],1753/701.2);
 assert.equal(ctx.transform[3],602/240.8);
 assert.equal(drawn.length,1);
 assert.deepEqual(p.point({clientX:390.6,clientY:190.4}),[.5,.5]);
});
test('each 2D ink segment starts at the previous point and clearing cancels queued segments',()=>{
 const p=setup().signaturePage(),commands=[];p.ctx={beginPath(){commands.push('begin')},moveTo(x,y){commands.push(['move',x,y])},lineTo(x,y){commands.push(['line',x,y])},stroke(){commands.push('stroke')},clearRect(){commands.push('clear')}};
 p.data.canvasReady=true;p.inkEpoch=0;p.inkQueue=[];
 p.startStroke({touches:[{x:30,y:50}]});p.moveStroke({touches:[{x:60,y:100}]});p.moveStroke({touches:[{x:90,y:150}]});p.endStroke();
 assert.deepEqual(commands.slice(0,5),['begin',['move',30,50],['line',60,100],['move',60,100],['line',90,150]]);
 p.startStroke({touches:[{x:20,y:30}]});p.moveStroke({touches:[{x:50,y:80}]});p.clearSignature();p.flushInk();assert.equal(commands[commands.length-1],'clear');assert.equal(p.data.hasInk,false);assert.equal(p.strokes.length,0);assert.equal(p.inkQueue.length,0);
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

test('lottery settings save through the check-in page and retain the operation across a lost response',async()=>{
 const {p,s,requests,setLoss,wx}=setup();
 await p.createCheckin();
 p.data.screen='manage';
 let prompts=0;
 wx.showModal=options=>{prompts++;assert.match(options.content,/3 点/);options.success({confirm:false});};
 await p.openLottery();
 assert.equal(p.data.screen,'lottery');
 assert.equal(prompts,0);
 assert.equal(p.data.lottery.enabled,false);
 assert.equal(p.data.lottery.displayTotal,2);
 p.openLotterySettings();
 assert.equal(p.data.screen,'lottery');
 await p.enableLottery();
 assert.equal(prompts,1);
 assert.equal(p.data.screen,'lottery');
 assert.equal(s.users[0].balance,10);
 assert.ok(!s.checkins[0].screenAccess);
 s.users[0].balance=2;
 wx.showModal=options=>{assert.equal(options.showCancel,false);assert.match(options.content,/还差 1 点/);};
 await p.enableLottery();
 assert.equal(p.data.screen,'lottery');
 assert.ok(!s.checkins[0].screenAccess);
 s.users[0].balance=10;
 wx.showModal=options=>{prompts++;options.success({confirm:true});};
 setLoss('checkin.lottery.enable');
 await p.enableLottery();
 assert.equal(p.data.screen,'lottery');
 assert.equal(s.users[0].balance,7);
 await p.enableLottery();
 assert.equal(prompts,2);
 assert.equal(s.users[0].balance,7);
 assert.equal(p.data.screen,'lottery');
 assert.equal(p.data.lottery.enabled,true);
 p.backNow();
 await p.openLottery();
 assert.equal(prompts,2);
 assert.equal(s.users[0].balance,7);
 p.openLotterySettings();
 p.lotteryAdd();
 p.lotteryField({currentTarget:{dataset:{index:0,field:'name'}},detail:{value:'一等奖'}});
 setLoss('checkin.lottery.save');
 await p.saveLottery();
 assert.equal(p.data.screen,'lotterySettings');
 assert.equal(s.checkins[0].lottery.awards.length,1);
 await p.saveLottery();
 assert.equal(p.data.screen,'lottery');
 assert.equal(p.data.lottery.totalPrizes,1);
 assert.equal(p.data.lottery.awards[0].name,'一等奖');
 const saves=requests.filter(r=>r.command==='checkin.lottery.save');
 assert.equal(saves.length,2);
 assert.equal(saves[0].operation,saves[1].operation);
});
