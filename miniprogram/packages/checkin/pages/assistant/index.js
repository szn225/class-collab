const signature = require('../../utils/signature')
const {pdfData,fileFailure} = require('../../utils/pdf')
const {call,requestId,networkFailure}=require('../../../../utils/v2')
const titles={home:'签到统计助手',create:'创建签到项',join:'凭密码进入',created:'创建成功',manage:'签到项管理',people:'人员名单',onsite:'现场签到',signature:'现场签字',signed:'签到成功',stats:'记录与统计',collaborators:'协同管理',pdf:'导出预览'}
const stamp=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):''
const confirm=(title,content)=>new Promise(resolve=>wx.showModal({title,content,success:r=>resolve(r.confirm),fail:()=>resolve(false)}))
const decorate=item=>({...item,date:stamp(item.firstSignedAt),people:(item.people||[]).map(p=>({...p,time:stamp(p.signedAt)}))})
const peopleFor=(people,query,prioritizePending=true)=>{const matches=people.filter(p=>p.name.includes(query.trim()));return prioritizePending?matches.filter(p=>!p.signed).concat(matches.filter(p=>p.signed)):matches}
Page({
 data:{titles,screen:'home',filter:'all',items:[],createdCount:0,managedCount:0,current:null,form:{type:'single',name:'',names:'',points:'0'},password:'',query:'',searchOpen:false,visiblePeople:[],selectedPerson:null,canvasReady:false,hasInk:false,totalPoints:0,draftNames:[],busy:false,loading:false,error:'',loggedIn:false,profileName:'',balance:0,price:2,insufficientPoints:false,namesPlaceholder:'每行一人姓名，重名请备注，例如：\n张晓\n李悦\n王晨\n张晓（行政部）',report:null,reportPeople:[],roundTabs:[]},
 onLoad(){this.history=[];this.alive=true;this.visible=true;this.epoch=0;this.session=getApp().globalData.sessionToken;this.setData({loggedIn:!!this.session});if(this.session){const user=getApp().globalData.userInfo;if(user)this.setData({profileName:user.name||'',balance:user.balance||0});this.refresh()}},
 onShow(){this.visible=true;const token=getApp().globalData.sessionToken;if(token!==this.session){this.onIdentityChanged();return}if(token&&this.data.screen!=='signature')this.refresh();if(this.data.screen==='signed')this.startSuccessAnimation();this.schedulePoll()},
 onHide(){this.visible=false;this.endStroke();clearTimeout(this.pollTimer);this.stopSuccessAnimation()},
 onUnload(){this.stopInkRenderer();this.alive=false;this.epoch++;clearTimeout(this.pollTimer);this.stopSuccessAnimation()},
 onIdentityChanged(){this.refreshing=false;this.epoch++;this.session=getApp().globalData.sessionToken;this.stopSuccessAnimation();clearTimeout(this.pollTimer);this.pendingCreate=null;this.pendingSign=null;this.pendingDelete=null;this.stopInkRenderer();this.strokes=[];this.history=[];this.setData({screen:'home',insufficientPoints:false,items:[],createdCount:0,managedCount:0,current:null,report:null,reportPeople:[],visiblePeople:[],selectedPerson:null,password:'',query:'',searchOpen:false,hasInk:false,busy:false,error:'',loading:false,loggedIn:!!this.session,profileName:'',balance:0,form:{type:'single',name:'',names:'',points:'0'}});if(this.session)this.refresh()},
 login(){wx.navigateTo({url:'/pages/login/index'})},
 async run(fn){if(this.data.busy)return;const epoch=this.epoch;this.setData({busy:true,error:''});try{return await fn()}catch(e){if(this.alive&&epoch===this.epoch){this.setData({error:e.message||'操作未完成，请重试'});if(e.code==='BALANCE')this.setData({insufficientPoints:true,error:''});if(['CHECKIN_ROUND','CHECKIN_SIGNED','CHECKIN_ENDED'].includes(e.code)){this.pendingSign=null;this.strokes=[];this.history=['home','manage'];this.setData({screen:'onsite',hasInk:false});try{this.setCurrent(await call('checkin.get',{checkinId:this.data.current.id}))}catch{}}if(e.code==='CHECKIN_FORBIDDEN'||e.code==='CHECKIN_NOT_FOUND'){this.history=[];this.setData({screen:'home',current:null,report:null,reportPeople:[],visiblePeople:[],selectedPerson:null});this.strokes=[]}}}finally{if(this.alive&&epoch===this.epoch){this.setData({busy:false});this.schedulePoll()}}},
 async refresh(){
  if(!this.session||this.refreshing||this.data.loading||this.data.busy)return;
  const screen=this.data.screen,target=this.data.current?.id,epoch=this.epoch,view=this.viewVersion||0;
  if(!['home','manage','onsite','people','stats','collaborators','pdf'].includes(screen))return;
  this.refreshing=true;this.setData({loading:screen==='home'&&!this.data.items.length&&!this.data.profileName,error:''});
  const current=()=>this.alive&&epoch===this.epoch&&view===(this.viewVersion||0)&&screen===this.data.screen;
  try{
   if(screen==='home'){
    const listTask=call('checkin.list').then(list=>{if(current())this.setData({items:list.items.map(decorate),createdCount:list.items.filter(i=>i.role==='created').length,managedCount:list.items.filter(i=>i.role==='managed').length,price:list.price,loading:false})});
    const userTask=call('me').then(user=>{if(current())this.setData({profileName:user.name||'',balance:user.balance})});
    await Promise.all([listTask,userTask]);
   }else if(target&&['stats','pdf'].includes(screen)){await this.loadReport(this.data.report?.round)}
   else if(target){const item=await call('checkin.get',{checkinId:target});if(current()&&this.data.current?.id===target)this.setCurrent(item)}
  }catch(e){if(current()){this.setData({error:e.message});if(e.code==='CHECKIN_FORBIDDEN'||e.code==='CHECKIN_NOT_FOUND'){this.history=[];this.setData({screen:'home',current:null,visiblePeople:[],report:null,reportPeople:[]})}}}
  finally{if(epoch===this.epoch&&this.alive){this.refreshing=false;this.setData({loading:false});this.schedulePoll()}}
 },
 schedulePoll(){clearTimeout(this.pollTimer);if(this.alive&&this.visible&&this.session&&['home','manage','onsite','people','stats','collaborators'].includes(this.data.screen))this.pollTimer=setTimeout(()=>this.refresh(),10000)},
 async onPullDownRefresh(){try{await this.refresh()}finally{wx.stopPullDownRefresh()}},
 navigate(screen){if(this.data.busy)return;this.stopSuccessAnimation();clearTimeout(this.pollTimer);this.viewVersion=(this.viewVersion||0)+1;this.reportRequest=(this.reportRequest||0)+1;this.history.push(this.data.screen);if(screen==='signature'){this.strokes=[];this.pendingSign=null;this.inkDistance=0;this.stopInkRenderer()}this.setData({screen,error:'',...(screen==='signature'?{hasInk:false,canvasReady:false}:{})},()=>{if(screen==='signature')this.prepareCanvas()});wx.pageScrollTo({scrollTop:0,duration:0});this.schedulePoll()},
 async go(e){if(this.data.busy||this.data.loading)return;const screen=e.currentTarget.dataset.screen;if(!this.session)return this.login();if(['create','join'].includes(screen)&&!this.data.profileName){this.toast('请先填写用于协同管理的显示姓名');return wx.navigateTo({url:'/pages/login/index?profile=1'})}if(['onsite','people'].includes(screen)){this.setData({query:'',searchOpen:false});this.updatePeople('')}this.navigate(screen);if(['onsite','people','manage','collaborators'].includes(screen))await this.run(async()=>this.setCurrent(await call('checkin.get',{checkinId:this.data.current.id})));if(['stats','pdf'].includes(screen))await this.run(()=>this.loadReport(screen==='pdf'?this.data.report?.round:undefined))},
 async back(){if(this.data.busy)return;if(this.data.screen==='signature'&&this.data.hasInk&&!await confirm('退出签字？','退出后本次未提交的笔迹将清除。'))return;this.backNow()},
 backNow(){this.stopSuccessAnimation();if(this.history.length){this.viewVersion=(this.viewVersion||0)+1;this.reportRequest=(this.reportRequest||0)+1;this.stopInkRenderer();this.setData({screen:this.history.pop(),error:''});wx.pageScrollTo({scrollTop:0,duration:0});if(this.data.current&&this.data.screen!=='signature')this.refresh();return}wx.navigateBack({fail:()=>wx.reLaunch({url:'/pages/home/index'})})},
 async home(){if(this.data.busy)return;if(this.data.screen==='signature'&&this.data.hasInk&&!await confirm('返回首页？','本次未提交的笔迹将清除。'))return;this.stopSuccessAnimation();wx.reLaunch({url:'/pages/home/index'})},
 filterItems(e){this.setData({filter:e.currentTarget.dataset.filter})},
 openItem(e){return this.run(async()=>{const item=await call('checkin.get',{checkinId:e.currentTarget.dataset.id});this.setCurrent(item);this.stopSuccessAnimation();this.history.push('home');this.setData({screen:'manage'})})},
 setCurrent(item){if(this.data.current?.id!==item.id)this.setData({report:null,reportPeople:[],totalPoints:0});const current=decorate(item);this.setData({current,visiblePeople:peopleFor(current.people,this.data.query,this.data.screen!=='people'),roundTabs:[{number:'all',label:'总计'},...current.rounds.slice().reverse().map(r=>({number:r.number,label:'第 '+r.number+' 轮'}))]})},
 setType(e){if(this.data.busy)return;this.pendingCreate=null;this.setData({'form.type':e.currentTarget.dataset.type})},
 inputForm(e){this.pendingCreate=null;this.setData({['form.'+e.currentTarget.dataset.field]:e.detail.value})},
 async reviewCreate(){
  if(this.data.busy)return;
  const f=this.data.form,names=f.names.split(/\n/).map(s=>s.trim()).filter(Boolean);
  if(!f.name.trim()||!names.length)return this.toast('请填写签到项名称和人员名单');
  if(names.length>500||names.some(n=>n.length>40))return this.toast('最多 500 人，每个姓名最多 40 字');
  if(new Set(names).size!==names.length)return this.toast('重名请加部门或编号区分');
  if(f.type==='multi'&&(!/^\d+$/.test(f.points)||Number(f.points)>999))return this.toast('请输入 0–999 的整数积分');
  this.setData({'form.name':f.name.trim(),draftNames:names});
  const token=getApp().globalData.sessionToken;
  return this.run(async()=>{
   // An uncertain result must replay the original operation even if it already
   // consumed the remaining balance. The server returns its original receipt.
   if(this.pendingCreate)return this.performCreate();
   const user=await call('me');this.setData({balance:user.balance});
   if(user.balance<this.data.price){this.setData({insufficientPoints:true});return}
   if(!await confirm('确定创建？','你当前可用点数 '+user.balance+' 点，\n本次创建将消耗 '+this.data.price+' 个点数，\n是否确定创建？'))return;
   if(!this.alive||getApp().globalData.sessionToken!==token)return;
   return this.performCreate();
  });
 },
 closePointsPrompt(){this.setData({insufficientPoints:false})},
 supportError(){this.toast('客服暂未接通，请稍后重试')},
 async performCreate(){const f=this.data.form;if(!this.pendingCreate)this.pendingCreate={id:requestId(),body:{name:f.name,names:this.data.draftNames,type:f.type,points:f.type==='multi'?Number(f.points):0,confirmPrice:this.data.price}};const op=this.pendingCreate,item=await call('checkin.create',op.body,op.id);this.pendingCreate=null;this.setCurrent(item);this.history=['home'];this.setData({screen:'created',filter:'created',insufficientPoints:false,items:[decorate(item),...this.data.items.filter(i=>i.id!==item.id)],createdCount:this.data.items.filter(i=>i.role==='created'&&i.id!==item.id).length+1});try{const user=await call('me');this.setData({balance:user.balance})}catch{}},
 passwordInput(e){this.setData({password:e.detail.value.trim()})},
 joinCheckin(){if(!/^\d{6}$/.test(this.data.password))return this.toast('请输入 6 位管理密码');return this.run(async()=>{const item=await call('checkin.join',{code:this.data.password});this.setCurrent(item);this.history=['home'];this.setData({screen:'manage',password:''})})},
 copyCode(){wx.setClipboardData({data:this.data.current.code})},
 mutate(command,body={}){return this.run(async()=>{const current=this.data.current,item=await call(command,{checkinId:current.id,revision:current.revision,...body});this.setCurrent(item)})},
 async toggleEnded(){const ended=!this.data.current.ended;if(await confirm(ended?'结束签到？':'重新开启签到？',ended?'结束后停止签字，已有记录仍保留。':'重新开启后可继续当前轮次签到。'))return this.mutate('checkin.status',{ended})},
 deleteCheckin(){
  if(this.data.busy||this.data.screen!=='collaborators'||!this.data.current?.owner)return;
  const current=this.data.current,token=getApp().globalData.sessionToken;
  if(this.pendingDelete?.body.checkinId!==current.id)this.pendingDelete=null;
  return this.run(async()=>{
   if(!this.pendingDelete){
    const body={checkinId:current.id,revision:current.revision,confirmDelete:true};
    if(!await confirm('永久清除本项目？','确定清除「'+current.name+'」？所有人员名单、签字笔迹和各轮签到记录将永久删除，所有协同管理者也将无法访问，且无法恢复。'))return;
    if(!this.alive||token!==getApp().globalData.sessionToken)return;
    this.pendingDelete={id:requestId(),body};
   }
   const op=this.pendingDelete;
   try{await call('checkin.delete',op.body,op.id)}catch(e){if(!e.uncertain)this.pendingDelete=null;throw e}
   this.pendingDelete=null;this.pendingSign=null;this.epoch++;this.refreshing=false;this.stopInkRenderer();this.viewVersion=(this.viewVersion||0)+1;this.reportRequest=(this.reportRequest||0)+1;this.history=[];
   const items=this.data.items.filter(item=>item.id!==current.id);
   this.setData({screen:'home',busy:false,loading:false,current:null,selectedPerson:null,visiblePeople:[],report:null,reportPeople:[],totalPoints:0,items,createdCount:items.filter(i=>i.role==='created').length,managedCount:items.filter(i=>i.role==='managed').length,error:''});
   wx.pageScrollTo({scrollTop:0,duration:0});this.toast('本项目已清除');this.schedulePoll();
  });
 },
 async newRound(){if(await confirm('开始下一轮？','本轮记录将完整保留，下一轮所有人员恢复待签到。'))return this.mutate('checkin.round')},
 async rotateCode(){if(await confirm('更换管理密码？','原密码立即失效，已加入的管理者仍可访问；如需取消权限，请移除管理者。'))return this.mutate('checkin.code.rotate')},
 async removeMember(e){if(await confirm('移除协同管理者？','移除后该账号不能查看资料或继续签到。'))return this.mutate('checkin.member.remove',{userId:e.currentTarget.dataset.id})},
 addPerson(){if(this.data.busy)return;wx.showModal({title:'添加参与人员',editable:true,placeholderText:'输入姓名，重名时加部门或编号',success:r=>{if(r.confirm&&r.content?.trim())this.mutate('checkin.people.add',{names:[r.content.trim()]})}})},
 async removePerson(e){if(this.data.screen!=='people'||!this.data.current.owner||this.data.current.ended)return;if(await confirm('移除待签到人员？','只从本轮名单移除，历史轮次不受影响。'))return this.mutate('checkin.people.remove',{personId:e.currentTarget.dataset.id})},
 toggleSearch(){if(this.data.screen!=='onsite')return;const searchOpen=!this.data.searchOpen;this.setData({searchOpen,...(!searchOpen?{query:''}:{})});if(!searchOpen){this.updatePeople('');if(wx.hideKeyboard)wx.hideKeyboard()}},
 search(e){this.setData({query:e.detail.value});this.updatePeople(e.detail.value)},
 updatePeople(query){this.setData({visiblePeople:peopleFor(this.data.current.people,query,this.data.screen!=='people')})},
 selectPerson(e){if(this.data.busy||this.data.screen!=='onsite'||this.data.current.ended)return;const p=this.data.current.people.find(p=>p.id===e.currentTarget.dataset.id);if(!p||p.signed)return;this.setData({selectedPerson:p});this.navigate('signature')},
 onPageScroll(e){this.pageScrollTop=e.scrollTop||0},
 prepareCanvas(){
  this.ctx=null;this.setData({canvasReady:false});
  wx.createSelectorQuery().in(this).select('#signature').fields({node:true,size:true,rect:true}).selectViewport().scrollOffset().exec(result=>{
   const rect=result&&result[0],scroll=result&&result[1];
   if(this.data.screen!=='signature'||!this.alive)return;
   if(!rect||!rect.node||rect.width<=0||rect.height<=0){this.setData({error:'签字画布未就绪，请点击清空重写重新加载'});return}
   this.canvasSize={width:rect.width,height:rect.height};this.pageScrollTop=scroll?.scrollTop||0;
   this.canvasRect={left:rect.left+(scroll?.scrollLeft||0),top:rect.top+this.pageScrollTop};
   this.canvasNode=rect.node;const ratio=wx.getSystemInfoSync().pixelRatio||1;this.canvasNode.width=Math.round(rect.width*ratio);this.canvasNode.height=Math.round(rect.height*ratio);this.ctx=this.canvasNode.getContext('2d');this.ctx.scale(ratio,ratio);this.strokeActive=false;this.setData({canvasReady:true});
  })
 },
 point(t){return signature.localPoint(t,this.canvasSize,this.canvasRect,this.pageScrollTop)},
 stopInkRenderer(){this.inkEpoch=(this.inkEpoch||0)+1;clearTimeout(this.inkTimer);this.inkTimer=null;this.inkQueue=[];this.inkDrawing=false;this.strokeActive=false},
 queueInk(from,to){
  this.inkQueue=this.inkQueue||[];this.inkQueue.push([from,to]);
  if(!this.inkTimer&&!this.inkDrawing)this.inkTimer=setTimeout(()=>this.flushInk(),16)
 },
 flushInk(){
  this.inkTimer=null;
  if(!this.ctx||this.inkDrawing||!this.inkQueue?.length||this.data.screen!=='signature')return;
  const epoch=this.inkEpoch,segments=this.inkQueue.splice(0),size=this.canvasSize,ctx=this.ctx;this.inkDrawing=true;
  ctx.strokeStyle='#263B37';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();for(const [a,b]of segments){ctx.moveTo(a[0]*size.width,a[1]*size.height);ctx.lineTo(b[0]*size.width,b[1]*size.height)}ctx.stroke();
  if(epoch!==this.inkEpoch)return;this.inkDrawing=false;if(this.inkQueue.length)this.inkTimer=setTimeout(()=>this.flushInk(),16)
 },
 startStroke(e){
  if(!this.ctx||!this.data.canvasReady||this.data.busy||!e.touches?.length)return;
  const point=this.point(e.touches[0]);if(!point)return;
  if(this.strokes?.length&&this.strokes[this.strokes.length-1].length===1)this.strokes.pop();
  if((this.strokes||[]).length>=100)return this.toast('笔画较多，请清空后重新签字');
  this.pendingSign=null;this.activeStroke=[point];this.strokes=this.strokes||[];this.strokes.push(this.activeStroke);this.strokeActive=true;
 },
 moveStroke(e){
  if(!this.strokeActive||this.data.busy||!e.touches?.length)return;
  const point=this.point(e.touches[0]);if(!point)return;const previous=this.activeStroke[this.activeStroke.length-1],size=this.canvasSize;
  const distance=Math.hypot((point[0]-previous[0])*size.width,(point[1]-previous[1])*size.height);if(distance<.5)return;
  this.activeStroke.push(point);this.queueInk(previous,point);this.inkDistance=(this.inkDistance||0)+distance;
  if(!this.data.hasInk&&this.inkDistance>=6)this.setData({hasInk:true});
  if(this.strokes.reduce((n,s)=>n+s.length,0)>=1800){this.strokes=signature.compact(this.strokes);this.activeStroke=this.strokes[this.strokes.length-1]}
 },
 endStroke(){this.strokeActive=false;clearTimeout(this.inkTimer);this.inkTimer=null;this.flushInk()},
 clearSignature(){
  if(this.data.busy)return;this.stopInkRenderer();if(this.ctx){this.ctx.clearRect(0,0,this.canvasSize.width,this.canvasSize.height)}
  this.strokes=[];this.pendingSign=null;this.inkDistance=0;this.setData({hasInk:false});if(!this.ctx)this.prepareCanvas()
 },
 submitSignature(){
  if(this.data.busy||!this.data.hasInk)return;
  const strokes=(this.strokes||[]).filter(s=>s.length>=2);
  if(!this.canvasSize||signature.length(strokes,this.canvasSize)<6)return this.toast('请在签字区域完整书写姓名');
  this.endStroke();
  return this.run(async()=>{if(!this.pendingSign)this.pendingSign={id:requestId(),body:{checkinId:this.data.current.id,round:this.data.current.round,personId:this.data.selectedPerson.id,signatureRatio:this.canvasSize.width/this.canvasSize.height,strokes:JSON.parse(JSON.stringify(strokes))}};const op=this.pendingSign;const result=await call('checkin.sign',op.body,op.id);this.pendingSign=null;this.stopInkRenderer();this.setCurrent(result.item);this.history=['home','manage'];this.setData({screen:'signed',error:''},()=>this.startSuccessAnimation())})
 },
 async loadReport(round){
  const current=this.data.current,selected=round??(current.type==='multi'?'all':current.round),request=this.reportRequest=(this.reportRequest||0)+1,view=this.viewVersion||0;
  const report=await call('checkin.report',{checkinId:current.id,round:selected});
  if(this.data.current?.id!==current.id||request!==this.reportRequest||view!==(this.viewVersion||0))return;
  if(report.rounds)this.setCurrent({...this.data.current,rounds:report.rounds,round:report.rounds[report.rounds.length-1]?.number||this.data.current.round});
  const people=report.people.map(p=>({id:p.id,name:p.name,initial:p.initial,signed:p.signed,signedAt:p.signedAt,points:p.points,count:p.count||0,time:stamp(p.signedAt)}));
  this.setData({report:{name:report.name,round:report.round,startedAt:report.startedAt,signed:report.signed,total:report.total,totalPoints:report.totalPoints,rate:report.total?Math.round(report.signed/report.total*100):0},reportPeople:people,totalPoints:report.totalPoints})
 },
 changeReportRound(e){const round=e.currentTarget.dataset.round;if(this.data.report?.round===round)return;return this.run(()=>this.loadReport(round))},
 exportPdf(){return this.run(async()=>{
  const app=getApp(),token=app.globalData.sessionToken,round=this.data.report?.round||this.data.current.round;
  const current=()=>{if(!this.alive||token!==app.globalData.sessionToken)throw new Error('账号已切换，请重新导出')};
  const data=await new Promise((resolve,reject)=>wx.request({url:app.globalData.baseUrl+'/api/v2/checkin/export',method:'POST',header:{Authorization:'Bearer '+token,'Content-Type':'application/json'},data:{checkinId:this.data.current.id,round},responseType:'arraybuffer',timeout:60000,success:r=>{try{resolve(pdfData(r))}catch(e){reject(e)}},fail:e=>reject(networkFailure(e))}));
  current();
  const path=wx.env.USER_DATA_PATH+'/checkin-'+Date.now()+'.pdf';
  await new Promise((resolve,reject)=>wx.getFileSystemManager().writeFile({filePath:path,data,success:resolve,fail:e=>reject(fileFailure(e,'PDF 保存失败，请检查设备存储空间后重试'))}));
  current();
  await new Promise((resolve,reject)=>wx.openDocument({filePath:path,fileType:'pdf',showMenu:true,success:resolve,fail:e=>reject(fileFailure(e,'PDF 已导出，但打开失败，请重试'))}));
 })},
 stopSuccessAnimation(){this.successEpoch=(this.successEpoch||0)+1;clearTimeout(this.successTimer);this.successTimer=null},
 startSuccessAnimation(){
  this.stopSuccessAnimation();
  if(this.data.screen!=='signed'||!this.visible||!this.alive)return;
  const epoch=this.successEpoch,ctx=wx.createCanvasContext('success-mark',this),start=Date.now();
  const ease=t=>1-Math.pow(1-Math.max(0,Math.min(1,t)),3);
  const frame=()=>{
   if(epoch!==this.successEpoch||this.data.screen!=='signed')return;
   const elapsed=Date.now()-start,ring=ease(elapsed/850),check=ease((elapsed-580)/550);
   ctx.clearRect(0,0,155,155);ctx.setLineCap('round');ctx.setLineJoin('round');
   ctx.setStrokeStyle('#245D50');ctx.setLineWidth(5);ctx.beginPath();
   ctx.arc(77.5,77.5,62,-Math.PI/2,-Math.PI/2+Math.PI*2*ring);ctx.stroke();
   if(check>0){
    const a={x:48,y:78},b={x:69,y:98},c={x:108,y:55};
    const first=Math.hypot(b.x-a.x,b.y-a.y),second=Math.hypot(c.x-b.x,c.y-b.y),length=(first+second)*check;
    ctx.setStrokeStyle('#245D50');ctx.setLineWidth(7);ctx.beginPath();ctx.moveTo(a.x,a.y);
    if(length<=first)ctx.lineTo(a.x+(b.x-a.x)*length/first,a.y+(b.y-a.y)*length/first);
    else{ctx.lineTo(b.x,b.y);const t=(length-first)/second;ctx.lineTo(b.x+(c.x-b.x)*t,b.y+(c.y-b.y)*t)}
    ctx.stroke();
   }
   ctx.draw(false,()=>{if(elapsed<1130&&epoch===this.successEpoch&&this.data.screen==='signed')this.successTimer=setTimeout(frame,16)});
  };
  frame();
 },
 toast(title){wx.showToast({title,icon:'none'})}
})
