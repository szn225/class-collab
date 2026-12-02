const signature = require('../../utils/signature')
const {pdfData,fileFailure} = require('../../utils/pdf')
const {call,requestId,networkFailure}=require('../../../../utils/v2')
const titles={home:'签到统计助手',create:'创建签到项',join:'凭密码进入',created:'创建成功',manage:'签到项管理',people:'人员名单',onsite:'现场签到',signature:'现场签字',signed:'签到成功',stats:'记录与统计',collaborators:'协同管理',pdf:'导出预览',lottery:'大屏与抽奖',lotterySettings:'抽奖设置'}
const stamp=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):''
const confirm=(title,content)=>new Promise(resolve=>wx.showModal({title,content,success:r=>resolve(r.confirm),fail:()=>resolve(false)}))
const decorate=item=>({...item,date:stamp(item.firstSignedAt),people:(item.people||[]).map(p=>({...p,time:stamp(p.signedAt)}))})
const peopleFor=(people,query,prioritizePending=true)=>{const matches=people.filter(p=>p.name.includes(query.trim()));return prioritizePending?matches.filter(p=>!p.signed).concat(matches.filter(p=>p.signed)):matches}
Page({
 data:{titles,screen:'home',filter:'all',items:[],createdCount:0,managedCount:0,current:null,form:{type:'single',name:'',names:'',points:'0'},password:'',query:'',searchOpen:false,visiblePeople:[],personEditor:null,selectedPerson:null,canvasReady:false,hasInk:false,totalPoints:0,draftNames:[],busy:false,loading:false,error:'',loggedIn:false,profileName:'',balance:0,price:2,insufficientPoints:false,namesPlaceholder:'每行一人姓名，重名请备注，例如：\n张晓\n李悦\n王晨\n张晓（行政部）',report:null,reportPeople:[],roundTabs:[],lottery:null,lotteryDraft:[],lotteryRoundIndex:0,lotteryTotal:0,lotteryLinkTools:false,lotteryHistoryOpen:false},
 onLoad(){this.history=[];this.alive=true;this.visible=true;this.epoch=0;this.session=getApp().globalData.sessionToken;this.setData({loggedIn:!!this.session});if(this.session){const user=getApp().globalData.userInfo;if(user)this.setData({profileName:user.name||'',balance:user.balance||0});this.refresh()}},
 onShow(){this.visible=true;const token=getApp().globalData.sessionToken;if(token!==this.session){this.onIdentityChanged();return}if(token&&this.data.screen!=='signature')this.refresh();if(this.data.screen==='signed')this.startSuccessAnimation();this.schedulePoll()},
 onHide(){this.visible=false;this.endStroke();clearTimeout(this.pollTimer);this.stopSuccessAnimation()},
 onUnload(){this.stopInkRenderer();this.alive=false;this.epoch++;clearTimeout(this.pollTimer);this.stopSuccessAnimation()},
 onIdentityChanged(){this.refreshing=false;this.epoch++;this.session=getApp().globalData.sessionToken;this.stopSuccessAnimation();clearTimeout(this.pollTimer);this.pendingCreate=null;this.pendingSign=null;this.pendingDelete=null;this.pendingLotteryEnable=null;this.pendingLotteryRotate=null;this.pendingLotterySave=null;this.stopInkRenderer();this.strokes=[];this.history=[];this.setData({screen:'home',lottery:null,lotteryDraft:[],lotteryLinkTools:false,lotteryHistoryOpen:false,insufficientPoints:false,items:[],createdCount:0,managedCount:0,current:null,report:null,reportPeople:[],visiblePeople:[],personEditor:null,selectedPerson:null,password:'',query:'',searchOpen:false,hasInk:false,busy:false,error:'',loading:false,loggedIn:!!this.session,profileName:'',balance:0,form:{type:'single',name:'',names:'',points:'0'}});if(this.session)this.refresh()},
 login(){wx.navigateTo({url:'/pages/login/index'})},
 async run(fn){if(this.data.busy)return;const epoch=this.epoch;this.setData({busy:true,error:''});try{return await fn()}catch(e){if(this.alive&&epoch===this.epoch){this.setData({error:e.message||'操作未完成，请重试'});if(e.code==='BALANCE')this.setData({insufficientPoints:true,error:''});if(['CHECKIN_ROUND','CHECKIN_SIGNED','CHECKIN_ENDED'].includes(e.code)){this.pendingSign=null;this.strokes=[];this.history=['home','manage'];this.setData({screen:'onsite',hasInk:false});try{this.setCurrent(await call('checkin.get',{checkinId:this.data.current.id}))}catch{}}if(e.code==='CHECKIN_FORBIDDEN'||e.code==='CHECKIN_NOT_FOUND'){this.history=[];this.setData({screen:'home',current:null,report:null,reportPeople:[],visiblePeople:[],personEditor:null,selectedPerson:null});this.strokes=[]}}}finally{if(this.alive&&epoch===this.epoch){this.setData({busy:false});this.schedulePoll()}}},
 async refresh(){
  if(!this.session||this.refreshing||this.data.loading||this.data.busy||this.data.personEditor)return;
  const screen=this.data.screen,target=this.data.current?.id,epoch=this.epoch,view=this.viewVersion||0;
  if(!['home','manage','onsite','people','stats','collaborators','pdf','lottery','lotterySettings'].includes(screen))return;
  this.refreshing=true;this.setData({loading:screen==='home'&&!this.data.items.length&&!this.data.profileName,error:''});
  const current=()=>this.alive&&epoch===this.epoch&&view===(this.viewVersion||0)&&screen===this.data.screen;
  try{
   if(screen==='home'){
    const listTask=call('checkin.list').then(list=>{if(current())this.setData({items:list.items.map(decorate),createdCount:list.items.filter(i=>i.role==='created').length,managedCount:list.items.filter(i=>i.role==='managed').length,price:list.price,loading:false})});
    const userTask=call('me').then(user=>{if(current())this.setData({profileName:user.name||'',balance:user.balance})});
    await Promise.all([listTask,userTask]);
   }else if(target&&['stats','pdf'].includes(screen)){await this.loadReport(this.data.report?.round)}
   else if(target&&['lottery','lotterySettings'].includes(screen)){await this.loadLottery(current)}
   else if(target){const item=await call('checkin.get',{checkinId:target});if(current()&&this.data.current?.id===target)this.setCurrent(item)}
  }catch(e){if(current()){this.setData({error:e.message});if(e.code==='CHECKIN_FORBIDDEN'||e.code==='CHECKIN_NOT_FOUND'){this.history=[];this.setData({screen:'home',current:null,visiblePeople:[],report:null,reportPeople:[]})}}}
  finally{if(epoch===this.epoch&&this.alive){this.refreshing=false;this.setData({loading:false});this.schedulePoll()}}
 },
 schedulePoll(){clearTimeout(this.pollTimer);if(this.alive&&this.visible&&this.session&&['home','manage','onsite','people','stats','collaborators','lottery','lotterySettings'].includes(this.data.screen))this.pollTimer=setTimeout(()=>this.refresh(),10000)},
 async onPullDownRefresh(){try{await this.refresh()}finally{wx.stopPullDownRefresh()}},
 navigate(screen){if(this.data.busy)return;this.stopSuccessAnimation();clearTimeout(this.pollTimer);this.viewVersion=(this.viewVersion||0)+1;this.reportRequest=(this.reportRequest||0)+1;this.history.push(this.data.screen);if(screen==='signature'){this.strokes=[];this.pendingSign=null;this.inkDistance=0;this.stopInkRenderer()}this.setData({screen,error:'',...(screen==='signature'?{hasInk:false,canvasReady:false}:{})},()=>{if(screen==='signature')this.prepareCanvas()});wx.pageScrollTo({scrollTop:0,duration:0});this.schedulePoll()},
 async go(e){if(this.data.busy||this.data.loading)return;const screen=e.currentTarget.dataset.screen;if(!this.session)return this.login();if(['create','join'].includes(screen)&&!this.data.profileName){this.toast('请先填写用于协同管理的显示姓名');return wx.navigateTo({url:'/pages/login/index?profile=1'})}this.navigate(screen);if(['onsite','people'].includes(screen)){this.setData({query:'',searchOpen:false});this.updatePeople('')}if(['onsite','people','manage','collaborators'].includes(screen))await this.run(async()=>this.setCurrent(await call('checkin.get',{checkinId:this.data.current.id})));if(['stats','pdf'].includes(screen))await this.run(()=>this.loadReport(screen==='pdf'?this.data.report?.round:undefined))},
 async openLottery(){
  if(this.data.busy||!this.data.current)return;
  this.setData({lottery:null,lotteryLinkTools:false,lotteryHistoryOpen:false});
  this.navigate('lottery');
  return this.run(()=>this.loadLottery());
 },
 async enableLottery(){
  if(this.data.busy||this.data.screen!=='lottery'||!this.data.current?.owner||!this.data.lottery||this.data.lottery.enabled)return;
  const checkinId=this.data.current.id,session=this.session;
  const lottery=await this.run(async()=>{
   const state=await call('checkin.lottery.get',{checkinId});
   if(state.enabled)return state;
   if(!state.owner){this.toast('请由签到项创建者开通大屏与抽奖');return;}
   const difference=Number((state.balance-state.price).toFixed(1));
   if(difference<0){
    wx.showModal({title:'点数不足',content:'开通需 '+state.price+' 点，当前余额 '+state.balance+' 点，还差 '+(-difference)+' 点。',showCancel:false,confirmText:'知道了'});
    return;
   }
   const allowed=await new Promise(resolve=>wx.showModal({
    title:'开通大屏与抽奖？',
    content:'开通需 '+state.price+' 点，当前余额 '+state.balance+' 点，开通后剩余 '+difference+' 点。同一签到项只扣一次。',
    confirmText:'确认开通',cancelText:'取消',success:result=>resolve(result.confirm),fail:()=>resolve(false)
   }));
   if(!allowed||!this.alive||session!==this.session||this.data.current?.id!==checkinId)return;
   if(this.pendingLotteryEnable?.checkinId!==checkinId||this.pendingLotteryEnable.price!==state.price)this.pendingLotteryEnable={checkinId,price:state.price,id:requestId()};
   const result=await call('checkin.lottery.enable',{checkinId,confirmPrice:state.price},this.pendingLotteryEnable.id);
   this.pendingLotteryEnable=null;
   return result;
  });
  if(!lottery?.enabled||!this.alive||session!==this.session||this.data.current?.id!==checkinId)return;
  if(lottery.owner){
   const app=getApp(),user=app.globalData.userInfo;
   if(user)app.setUserInfo({...user,balance:lottery.balance});
   this.setData({balance:lottery.balance});
  }
  this.setLottery(lottery);
 },
 async loadLottery(current=()=>true){
  const checkinId=this.data.current.id;
  const lottery=await call('checkin.lottery.get',{checkinId});
  if(current()&&this.data.current?.id===checkinId)this.setLottery(lottery);
 },
 setLottery(lottery){
  const newlyLocked=this.data.screen==='lotterySettings'&&lottery.locked&&!this.data.lottery?.locked;
  const awards=(lottery.awards||[]).map(award=>({...award,time:stamp(award.winners[award.winners.length-1]?.drawnAt),winnerNames:award.winners.map(w=>w.name).join('、')}));
  this.setData({lottery:{...lottery,awards,drawn:awards.reduce((sum,award)=>sum+award.winners.length,0),totalPrizes:awards.reduce((sum,award)=>sum+award.limit,0)}});
  if(newlyLocked)this.loadLotteryDraft();
 },
 openLotterySettings(){
  if(this.data.busy||!this.data.lottery?.enabled)return;
  this.navigate('lotterySettings');
  this.loadLotteryDraft();
 },
 loadLotteryDraft(){
  const {lottery}=this.data;
  this.lotteryVersion=lottery.version;this.pendingLotterySave=null;
  this.setData({lotteryRoundIndex:Math.max(0,lottery.rounds.findIndex(round=>round.number===lottery.round))});
  this.setLotteryDraft(lottery.awards.map(({id,name,limit})=>({key:id,name,limit:String(limit)})));
 },
 setLotteryDraft(lotteryDraft){
  this.setData({lotteryDraft,lotteryTotal:lotteryDraft.reduce((sum,award)=>sum+(Number(award.limit)||0),0)});
 },
 lotteryRound(e){this.setData({lotteryRoundIndex:Number(e.detail.value)})},
 lotteryField(e){
  const {index,field}=e.currentTarget.dataset;
  this.setLotteryDraft(this.data.lotteryDraft.map((award,i)=>i===Number(index)?{...award,[field]:e.detail.value}:award));
 },
 lotteryAdd(){
  if(this.data.lottery.locked||this.data.lotteryDraft.length>=20)return;
  this.setLotteryDraft([...this.data.lotteryDraft,{key:requestId(),name:'',limit:'1'}]);
 },
 lotteryMenu(e){
  if(this.data.lottery.locked)return;
  const i=Number(e.currentTarget.dataset.index),draft=this.data.lotteryDraft.slice();
  const actions=[...(i>0?[{label:'上移',to:i-1}]:[]),...(i<draft.length-1?[{label:'下移',to:i+1}]:[]),{label:'删除奖项',to:-1}];
  wx.showActionSheet({itemList:actions.map(action=>action.label),success:r=>{
   const [award]=draft.splice(i,1),to=actions[r.tapIndex].to;
   if(to>=0)draft.splice(to,0,award);
   this.setLotteryDraft(draft);
  }});
 },
 saveLottery(){
  return this.run(async()=>{
   const {current,lottery,lotteryDraft,lotteryRoundIndex}=this.data;
   if(!current.owner||lottery.locked)return;
   const awards=lotteryDraft.map(award=>({name:award.name.trim(),limit:Number(award.limit)}));
   if(!awards.length||awards.some(award=>!award.name||!Number.isSafeInteger(award.limit)||award.limit<1))throw new Error('请填写每个奖项的名称和正整数人数');
   const body={checkinId:current.id,round:lottery.rounds[lotteryRoundIndex].number,awards,version:this.lotteryVersion};
   if(JSON.stringify(body)!==JSON.stringify(this.pendingLotterySave?.body))this.pendingLotterySave={body,id:requestId()};
   const result=await call('checkin.lottery.save',body,this.pendingLotterySave.id);
   this.pendingLotterySave=null;this.setLottery(result);this.backNow();this.toast('抽奖设置已保存');
  });
 },
 copyCheckinScreen(){
  return this.run(async()=>{
   const link=await call('checkin.lottery.link',{checkinId:this.data.current.id});
   const base=getApp().globalData.baseUrl.replace(/\/$/,'');
   wx.setClipboardData({data:base+'/checkin-screen.html#host='+encodeURIComponent(link.credential)});
  });
 },
 toggleLotteryLinkTools(){this.setData({lotteryLinkTools:!this.data.lotteryLinkTools})},
 toggleLotteryHistory(){this.setData({lotteryHistoryOpen:!this.data.lotteryHistoryOpen})},
 async rotateCheckinScreen(){
  if(this.data.busy||!this.data.current?.owner)return;
  return this.run(async()=>{
   const checkinId=this.data.current.id,session=this.session;
   if(!await confirm('更换大屏链接？','旧链接及通过旧链接打开的大屏将失效。此操作无需再次付费。'))return;
   if(!this.alive||session!==this.session||this.data.current?.id!==checkinId)return;
   if(this.pendingLotteryRotate?.checkinId!==checkinId)this.pendingLotteryRotate={checkinId,id:requestId()};
   try{
    const lottery=await call('checkin.lottery.rotate',{checkinId},this.pendingLotteryRotate.id);
    this.pendingLotteryRotate=null;this.setLottery(lottery);
   }catch(error){if(!error.uncertain)this.pendingLotteryRotate=null;throw error}
   this.setData({lotteryLinkTools:false});this.toast('新链接已生成，请重新复制');
  });
 },
 async back(){if(this.data.busy)return;if(this.data.screen==='people'&&this.data.personEditor)return this.closePersonEditor();if(this.data.screen==='signature'&&this.data.hasInk&&!await confirm('退出签字？','退出后本次未提交的笔迹将清除。'))return;this.backNow()},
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
   const [user,rule]=await Promise.all([call('me'),call('checkin.list')]);this.setData({balance:user.balance,price:rule.price});
   if(rule.enabled===false)throw new Error('创建签到项暂未开放');
   if(user.balance<this.data.price){this.setData({insufficientPoints:true});return}
   if(!await confirm('确定创建？','你当前可用点数 '+user.balance+' 点，\n本次创建将消耗 '+this.data.price+' 个点数，\n是否确定创建？'))return;
   if(!this.alive||getApp().globalData.sessionToken!==token)return;
   return this.performCreate();
  });
 },
 closePointsPrompt(){this.setData({insufficientPoints:false})},
 supportError(){this.toast('客服暂未接通，请稍后重试')},
 async performCreate(){const f=this.data.form;if(!this.pendingCreate)this.pendingCreate={id:requestId(),body:{name:f.name,names:this.data.draftNames,type:f.type,points:f.type==='multi'?Number(f.points):0,confirmPrice:this.data.price}};const op=this.pendingCreate;let item;try{item=await call('checkin.create',op.body,op.id)}catch(e){if(!e.uncertain&&e.status<500&&e.code!=='CONFLICT')this.pendingCreate=null;throw e}this.pendingCreate=null;this.setCurrent(item);this.history=['home'];this.setData({screen:'created',filter:'created',insufficientPoints:false,items:[decorate(item),...this.data.items.filter(i=>i.id!==item.id)],createdCount:this.data.items.filter(i=>i.role==='created'&&i.id!==item.id).length+1});try{const user=await call('me');this.setData({balance:user.balance})}catch{}},
 passwordInput(e){this.setData({password:e.detail.value.trim()})},
 joinCheckin(){if(!/^\d{6}$/.test(this.data.password))return this.toast('请输入 6 位管理密码');return this.run(async()=>{const item=await call('checkin.join',{code:this.data.password});this.setCurrent(item);this.history=['home'];this.setData({screen:'manage',password:''})})},
 copyCode(){wx.setClipboardData({data:this.data.current.code})},
 mutate(command,body={}){return this.run(async()=>{const current=this.data.current,epoch=this.epoch,item=await call(command,{checkinId:current.id,revision:current.revision,...body});if(!this.alive||epoch!==this.epoch||this.data.current?.id!==current.id)return;this.setCurrent(item);return item})},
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
 editPerson(e){
  if(this.data.busy||!this.data.current?.owner)return;
  const person=this.data.current.people.find(p=>p.id===e.currentTarget.dataset.id);
  if(person)this.setData({personEditor:{id:person.id,name:person.name,signed:person.signed},error:''});
 },
 editPersonName(e){this.setData({'personEditor.name':e.detail.value})},
 closePersonEditor(){if(!this.data.busy){this.setData({personEditor:null,error:''});this.schedulePoll()}},
 async savePerson(){
  const editor=this.data.personEditor;
  if(this.data.busy||!editor||!this.data.current?.owner)return;
  const name=editor.name.trim();
  if(!name)return this.setData({error:'请输入姓名'});
  const person=this.data.current.people.find(p=>p.id===editor.id);
  if(!person)return this.setData({error:'人员已不在当前名单中'});
  if(await this.mutate('checkin.people.edit',{personId:person.id,name,note:person.note||''}))this.closePersonEditor();
 },
 async revokeSignature(e){
  const {id,name}=e.currentTarget.dataset,round=this.data.report?.round,projectId=this.data.current?.id;
  if(!id||round==='all'||!this.data.current?.owner||this.data.busy)return;
  if(!await confirm('撤销 '+name+' 的签到？','本次签到将从统计移除，已同步的积分也会撤销。'))return;
  return this.run(async()=>{
   const current=await call('checkin.get',{checkinId:projectId});
   if(this.data.current?.id!==projectId||this.data.report?.round!==round)return;
   const result=await call('checkin.sign.revoke',{checkinId:projectId,revision:current.revision,round,recordId:id,confirm:true});
   this.setCurrent(result.item);await this.loadReport(round);
  });
 },
 async removePerson(){
  const {current,personEditor,screen,busy}=this.data;
  if(busy||screen!=='people'||!personEditor||!current.owner||current.ended)return;
  const person=current.people.find(p=>p.id===personEditor.id);
  if(!person||person.signed||current.people.length<=1)return;
  if(!await confirm('移除 '+person.name+'？','只从本轮名单移除，历史签到记录会保留。'))return;
  if(this.data.personEditor?.id!==person.id||this.data.current?.id!==current.id)return;
  if(await this.mutate('checkin.people.remove',{personId:person.id}))this.closePersonEditor();
 },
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
  const people=report.people.map(p=>({id:p.id,name:p.name,initial:p.initial,signed:p.signed,signedAt:p.signedAt,recordId:p.recordId,points:p.points,count:p.count||0,time:stamp(p.signedAt)}));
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
