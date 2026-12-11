const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{test}=require('node:test')
const source=file=>fs.readFileSync(require('node:path').join(__dirname,'../miniprogram',file),'utf8')
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const tick=()=>new Promise(r=>setImmediate(r))
const tap=id=>({currentTarget:{dataset:{id}}})
test('only simultaneous reads share transport, with isolated results and sessions',async()=>{
 const requests=[],app={globalData:{baseUrl:'https://fixture.invalid',sessionToken:'A'},clearSession(){this.globalData.sessionToken=''}}
 const m={exports:{}};vm.runInNewContext(source('utils/v2.js'),{module:m,getApp:()=>app,wx:{request:o=>requests.push(o)},Date,Math,Promise,Error})
 const call=m.exports.call,finish=(i,data={items:[]})=>requests[i].success({statusCode:200,data:{ok:true,data}})
 const a=call('materials.list',{activityId:'1'}),b=call('materials.list',{activityId:'1'});assert.equal(requests.length,1);finish(0)
 const [one,two]=await Promise.all([a,b]);one.items.push('changed');assert.equal(two.items.length,0)
 const c=call('materials.list',{activityId:'1'});assert.equal(requests.length,2);finish(1);await c
 const old=call('activity.get',{activityId:'1'});const rejected=assert.rejects(old,/账号已切换/);app.globalData.sessionToken='B';const current=call('activity.get',{activityId:'1'});assert.equal(requests.length,4);finish(2);finish(3);await rejected;await current
 const write1=call('material.send',{},'operation'),write2=call('material.send',{},'operation');assert.equal(requests.length,6);finish(4);finish(5);await Promise.all([write1,write2])
 const failed=call('me'),failure=assert.rejects(failed,/网络连接/);requests[6].fail({errMsg:'offline'});await failure;const retry=call('me');assert.equal(requests.length,8);finish(7);await retry
 // A write invalidates an outstanding read so its post-write refresh cannot reuse an old snapshot.
 const before=call('article.get',{activityId:'1'}),write=call('article.save');const after=call('article.get',{activityId:'1'});assert.equal(requests.length,11);finish(8);finish(9);finish(10);await Promise.all([before,write,after])
})

test('management snapshots are scoped to session and service; revision probes and pre-write results do not replace them',async()=>{
 const requests=[],app={globalData:{baseUrl:'https://fixture.invalid',sessionToken:'A'}}
 const m={exports:{}}
 vm.runInNewContext(source('utils/v2.js'),{module:m,getApp:()=>app,wx:{request:o=>requests.push(o)}})
 const {call,peek}=m.exports,params={projectId:'first'}
 const finish=(index,data)=>requests[index].success({statusCode:200,data:{ok:true,data}})
 const detail=call('incentive.get',params)
 finish(0,{id:'first',revision:1})
 await detail
 const probe=call('incentive.get',{...params,ifRevision:1})
 finish(1,{revision:1,unchanged:true})
 await probe
 assert.equal(peek('incentive.get',params).value.id,'first')
 assert.equal(peek('incentive.get',{...params,ifRevision:1}),undefined)
 app.globalData.sessionToken='B'
 assert.equal(peek('incentive.get',params),undefined)
 app.globalData.sessionToken='A'
 app.globalData.baseUrl='https://other.invalid'
 assert.equal(peek('incentive.get',params),undefined)
 app.globalData.baseUrl='https://fixture.invalid'
 const pending=call('incentive.get',params),write=call('incentive.rename',params)
 finish(2,{id:'first',revision:1})
 finish(3,{id:'first',revision:2})
 await Promise.all([pending,write])
 assert.equal(peek('incentive.get',params),undefined)
})

function managerFixture(page){
 let definition
 const app={globalData:{sessionToken:'A',baseUrl:'https://fixture.invalid'}},calls=[],cached=new Map()
 const api={
  call(command,data){const request=deferred();calls.push({command,data,...request});return request.promise},
  peek(command,data){return cached.get(JSON.stringify([command,data]))}
 }
 vm.runInNewContext(source(page),{Page:value=>definition=value,getApp:()=>app,
  require:name=>name.endsWith('/points-support')?require('../miniprogram/utils/points-support'):api,
  wx:{pageScrollTo(){}},setTimeout:()=>1,clearTimeout(){}})
 const p={...definition,data:structuredClone(definition.data),alive:true,visible:true,epoch:0,session:'A',history:[],
  setData(patch){Object.assign(this.data,patch)}}
 p.data.loggedIn=true
 return {p,calls,cached}
}

test('check-in management paints summary while detail loads; backing out never applies the late roster',async()=>{
 const {p,calls}=managerFixture('packages/checkin/pages/assistant/index.js')
 const first={id:'first',name:'上午签到',revision:3,role:'created',signed:1,total:2}
 const second={id:'second',name:'下午签到',revision:2,role:'created',signed:0,total:2}
 p.applyHomeList({items:[first,second],price:2})
 const opened=p.openItem(tap(first.id))
 assert.equal(p.data.screen,'manage')
 assert.equal(p.data.current.name,'上午签到')
 assert.equal(p.data.detailReady,false)
 assert.equal(calls[0].data.ifRevision,undefined)
 p.backNow()
 assert.equal(p.data.screen,'home')
 const reopened=p.openItem(tap(second.id))
 assert.equal(calls[2].command,'checkin.get')
 calls[0].resolve({...first,rounds:[],people:[{id:'old',name:'上午成员'}]})
 calls[1].resolve({items:[first,second],price:2})
 await opened
 assert.equal(p.data.current.id,second.id)
 assert.equal(p.data.visiblePeople.length,0)
 calls[2].resolve({...second,rounds:[],people:[{id:'new',name:'下午成员'}]})
 await reopened
 assert.equal(p.data.detailReady,true)
 assert.equal(p.data.visiblePeople[0].id,'new')
})

test('score management paints summary, retries detail, and on reopening uses a fresh roster snapshot',async()=>{
 const {p,calls,cached}=managerFixture('packages/incentive/pages/manager/index.js')
 const summary={id:'first',name:'课堂积分',revision:3,owner:true,count:1}
 const detail={...summary,people:[{id:'p',name:'学生',score:8}],recordPeople:[]}
 p.setItems([summary])
 const opened=p.openRow(tap(summary.id))
 assert.equal(p.data.screen,'score')
 assert.equal(p.data.item.name,'课堂积分')
 assert.equal(p.data.detailReady,false)
 assert.equal(p.data.detailLoading,true)
 assert.equal(calls[0].data.ifRevision,undefined)
 calls[0].reject(Error('网络较慢'))
 await opened
 assert.equal(p.data.detailLoading,false)
 assert.equal(p.data.error,'网络较慢')
 const retry=p.refresh(true)
 calls[1].resolve(detail)
 await retry
 assert.equal(p.data.people[0].score,8)
 assert.equal(p.data.detailReady,true)
 const returning=p.back()
 calls[2].resolve({items:[summary]})
 await returning
 cached.set(JSON.stringify(['incentive.get',{projectId:summary.id}]),{value:detail})
 const reopened=p.openRow(tap(summary.id))
 assert.equal(p.data.detailReady,true)
 assert.equal(p.data.people[0].name,'学生')
 assert.equal(calls[3].data.ifRevision,3)
 calls[3].resolve({revision:3,unchanged:true})
 await reopened
})
function pageFixture(){
 let definition;const calls=[],app={globalData:{sessionToken:'A',baseUrl:'https://fixture.invalid'},setUserInfo(){}}
 const api={call:(command,data)=>{const d=deferred();calls.push({command,data,...d});return d.promise}}
 const wx={setNavigationBarTitle(){},pageScrollTo(){},showToast(){}}
 vm.runInNewContext(source('pages/co-create/index.js'),{Page:d=>definition=d,require:name=>name.endsWith('/points-support')?require('../miniprogram/utils/points-support'):name.endsWith('ai-article')?{renderArticle:()=>''}:api,getApp:()=>app,wx,Date,Math,Promise,setTimeout:()=>1,clearTimeout(){}})
 const p={...definition,data:structuredClone(definition.data),stack:[],allActivities:[{id:'1',name:'活动',role:'owner',status:'collecting'}],visiblePage:true,setData(patch){Object.assign(this.data,patch)}};p.data.user={id:'u'}
 return {p,calls,app,wx}
}
test('material lists use thumbnails, and ask for originals only when a photo is opened',async()=>{
 const {p,calls,app,wx}=pageFixture(),previews=[]
 wx.previewImage=value=>previews.push(value)
 const opened=p.openActivity({currentTarget:{dataset:{id:'1'}}})
 await tick()
 assert.equal(calls[1].data.imageMode,'thumbnail')
 const path='a/photo.jpg',thumbnailUrl='/api/material-image?signature=test'
 calls[0].resolve({id:'1',role:'owner',status:'collecting',revision:1})
 calls[1].resolve({items:[{id:'material',text:'文字先显示',images:[{path,thumbnailUrl}]}]})
 await opened
 assert.equal(p.data.materials[0].text,'文字先显示')
 assert.equal(p.data.materials[0].images[0].displayUrl,app.globalData.baseUrl+thumbnailUrl)
 assert.equal(p.data.materials[0].images[0].url,undefined)
 assert.equal(calls.length,2)
 const event={currentTarget:{dataset:{id:'material',path}}}
 const preview=p.previewMaterialPhoto(event)
 assert.equal(calls[2].command,'materials.preview')
 assert.equal(calls[2].data.materialId,'material')
 calls[2].resolve({images:[{path,url:'https://storage.fixture.invalid/original.jpg'}]})
 await preview
 assert.equal(previews[0].current,'https://storage.fixture.invalid/original.jpg')
 const late=p.previewMaterialPhoto(event)
 p.to('settings')
 calls[3].resolve({images:[{path,url:'https://storage.fixture.invalid/late.jpg'}]})
 await late
 assert.equal(previews.length,1)
})
test('activity opens immediately with two parallel reads; late results cannot overwrite another view or account',async()=>{
 const {p,calls,app}=pageFixture();const opened=p.openActivity({currentTarget:{dataset:{id:'1'}}});assert.equal(p.data.screen,'stream');assert.equal(p.data.busy,false);await tick()
 assert.equal(calls.map(c=>c.command).join(','),'activity.get,materials.list')
 calls[0].resolve({id:'1',role:'owner',status:'collecting',revision:1});calls[1].resolve({items:[],hasMore:false});await opened;assert.equal(p.data.loading,false)
 const old=p.loadStream(false);p.to('settings');calls[2].resolve({id:'1',role:'participant',status:'paused'});calls[3].resolve({items:[{id:'old',images:[]}],hasMore:false});await old;assert.equal(p.data.screen,'settings');assert.equal(p.data.activity.role,'owner');assert.equal(p.data.materials.length,0)
 const first=p.loadArticle();const second=p.loadArticle();calls[5].resolve({id:'new',body:'新',images:[]});await second;calls[4].resolve({id:'old',body:'旧',images:[]});await first;assert.equal(p.data.article.id,'new')
 const switched=p.loadStream();app.globalData.sessionToken='B';p.onIdentityChanged();calls[6].resolve({id:'1',role:'owner',status:'collecting'});calls[7].resolve({items:[],hasMore:false});await switched;assert.equal(p.data.user,null);assert.equal(p.data.activity,null);assert.equal(p.data.loading,false)
})
test('the material feed paints before a slower activity detail and late materials cannot revive a failed refresh',async()=>{
 const {p,calls}=pageFixture()
 const opened=p.openActivity(tap('1'))
 await tick()
 const result={items:[{id:'material',text:'首屏资料',images:[]}],hasMore:false}
 calls[1].resolve(result)
 await tick()
 assert.equal(p.data.materials[0].text,'首屏资料')
 assert.equal(p.data.loading,false)
 assert.equal(p.data.refreshing,true)
 calls[0].resolve({id:'1',role:'owner',status:'collecting',revision:1})
 await opened
 assert.equal(p.data.refreshing,false)
 const failed=p.loadStream(false)
 const failure=assert.rejects(failed,/超时/)
 calls[2].reject(Error('超时'))
 await failure
 calls[3].resolve({items:[{id:'late',images:[]}],hasMore:false})
 await tick()
 assert.equal(p.data.refreshing,false)
 assert.equal(p.data.materials[0].id,'material')
})
test('bootstrap reads run in parallel and an old failing view cannot redirect the current view',async()=>{
 const {p,calls}=pageFixture();const restoring=p.restore();assert.equal(calls.map(c=>c.command).join(','),'me,activities.list');calls[0].resolve({id:'u',name:'姓名'});calls[1].resolve([]);await restoring;assert.equal(p.data.loading,false)
 p.setActivity({id:'1',role:'owner',status:'collecting'});const old=p.loadStream();p.to('create');calls[2].reject(Object.assign(Error('权限改变'),{status:403,command:'activity.get'}));calls[3].resolve({items:[]});await old;assert.equal(p.data.screen,'create');assert.equal(p.data.error,'')
})
test('content stays usable without loading banner during refresh; first load and empty loaded views settle correctly',async()=>{
 const {p,calls}=pageFixture();p.setActivity({id:'1',role:'owner',status:'collecting'});
 const first=p.loadArticle();assert.equal(p.data.loading,true);assert.equal(p.data.refreshing,false);calls[0].resolve(null);await first;assert.equal(p.data.loading,false);assert.equal(p.data.refreshing,false);
 const again=p.loadArticle();assert.equal(p.data.loading,false);assert.equal(p.data.refreshing,true);calls[1].resolve(null);await again;assert.equal(p.data.refreshing,false);
 p.data.article={id:'saved',body:'已有正文'};const refresh=p.loadArticle();assert.equal(p.data.loading,false);assert.equal(p.data.article.id,'saved');calls[2].reject(Error('暂时断网'));await assert.rejects(refresh,/暂时断网/);assert.equal(p.data.loading,false);assert.equal(p.data.refreshing,false);assert.equal(p.data.article.id,'saved');
 const settings=p.settings();await tick();assert.equal(p.data.screen,'settings');assert.equal(p.data.loading,false);assert.equal(p.data.refreshing,true);calls[3].resolve({id:'1',role:'owner',status:'collecting'});await settings;assert.equal(p.data.refreshing,false);
})

test('activity list becomes usable before a slower profile response and snapshots paint before refresh',async()=>{const {p,calls}=pageFixture();const restoring=p.restore();calls[1].resolve([{id:'1',name:'活动',role:'owner',status:'collecting'}]);await tick();assert.equal(p.data.activities.length,1);assert.equal(p.data.loading,false);calls[0].resolve({id:'u',name:'用户'});await restoring;p.setActivity({id:'1',role:'owner',status:'collecting'});const first=p.loadArticle();calls[2].resolve({id:'saved',body:'正文',images:[]});await first;p.to('stream');p.setData({article:null});const next=p.loadArticle();assert.equal(p.data.article.id,'saved');assert.equal(p.data.loading,false);calls[3].resolve({id:'new',body:'更新正文',images:[]});await next;assert.equal(p.data.article.id,'new')});

test('material selection paints the first 30 rows before older pages and preserves choices',async()=>{
 const {p,calls}=pageFixture()
 const rows=Array.from({length:65},(_,i)=>({id:'m'+i,userId:'u',name:'老师',images:[],createdAt:i}))
 p.setActivity({id:'1',role:'owner',status:'collecting'})
 const loading=p.loadMaterials()
 calls[0].resolve({items:rows.slice(35),hasMore:true,revision:7})
 await tick()
 assert.equal(p.data.displayMaterials.length,30)
 assert.equal(p.data.loading,false)
 assert.equal(p.data.materialsComplete,false)
 p.checkMaterial({currentTarget:{dataset:{id:'m64'}}})
 p.selectAllMaterials()
 assert.deepEqual(Array.from(p.data.checked),['m64'])
 assert.equal(calls[1].data.offset,30)
 calls[1].resolve({items:rows.slice(5,35),hasMore:true,revision:7})
 await tick()
 assert.equal(calls[2].data.offset,60)
 calls[2].resolve({items:rows.slice(0,5),hasMore:false,revision:7})
 await loading
 assert.equal(p.data.displayMaterials.length,65)
 assert.deepEqual(Array.from(p.data.checked),['m64'])
 p.selectAllMaterials()
 assert.equal(p.data.checked.length,65)
})

test('leaving material selection stops outstanding pagination from requesting more rows',async()=>{
 const {p,calls}=pageFixture()
 p.setActivity({id:'1',role:'owner',status:'collecting'})
 const loading=p.loadMaterials()
 calls[0].resolve({items:[{id:'new',images:[]}],hasMore:true})
 await tick()
 p.to('settings')
 calls[1].resolve({items:[{id:'old',images:[]}],hasMore:true})
 await loading
 assert.equal(calls.length,2)
 assert.equal(p.data.screen,'settings')
 assert.equal(p.data.materials[0].id,'new')
})

test('home and account reuse fresh tool entries within the same server scope',async()=>{
 const app={globalData:{baseUrl:'https://first.invalid'}},m={exports:{}}
 vm.runInNewContext(source('utils/tool-entries.js'),{module:m,getApp:()=>app,Date})
 const page=()=>({data:{entries:{}},setData(patch){Object.assign(this.data,patch)}})
 let requests=0
 const call=async(command,options)=>{
  assert.equal(command,'public.home.entries')
  assert.equal(options.formatVersion,2)
  return {entries:[{id:'article',name:'版本 '+(++requests),visible:true},{id:'grades',name:'旧版入口',visible:true}]}
 }
 const home=page(),account=page()
 await m.exports.refreshToolEntries(home,call)
 await m.exports.refreshToolEntries(account,call)
 assert.equal(requests,1)
 assert.equal(account.data.entries.article.name,'版本 1')
 assert.equal('grades' in home.data.entries,false)
 assert.equal('grades' in account.data.entries,false)
 app.globalData.baseUrl='https://second.invalid'
 await m.exports.refreshToolEntries(home,call)
 assert.equal(requests,2)
 assert.equal(home.data.entries.article.name,'版本 2')
})
