const {call}=require('../../utils/v2')
const grades=require('../../utils/grades')
const {summarize}=require('../../utils/conflict-summary')
Page({
 data:{view:'main',checkinCount:null,incentiveCount:null,summaryLoading:false,summaryError:'',releaseVersion:require('../../config/release').version,section:'',ledger:[],pointsLoading:false,pointsError:'',hasMorePoints:false,user:null,avatarBroken:false,consent:false,busy:false,error:'',students:[],backups:[],active:'',guestStudents:[],sync:{},name:'',studentName:'',conflict:false},
 onLoad(options){if(options.section==='points')this.setData({view:'points',section:'points'})},
 toggle(e){const section=e.currentTarget.dataset.section,next=this.data.section===section?'':section;this.setData({section:next});if(next==='points')this.loadPoints(true)},
 async loadPoints(reset=false){const token=getApp().globalData.sessionToken;if(!token||this.data.pointsLoading)return;const epoch=this.pointsEpoch=(this.pointsEpoch||0)+1;this.setData({pointsLoading:true,pointsError:''});try{const result=await call('points.list',{offset:reset?0:this.data.ledger.length});if(token!==getApp().globalData.sessionToken||epoch!==this.pointsEpoch)return;const items=result.items.map(x=>({...x,time:new Date(x.at).toLocaleString(),label:({incentive_create:'创建积分项',checkin_create:'创建签到项',checkin_screen_enable:'开通大屏与抽奖',gift:'新用户赠送',freeze:'AI任务预扣',settle:'AI任务结算',refund:'失败返还',adjust:'运营补充'})[x.kind]||'点数变动'}));getApp().setUserInfo(result.user);this.setData({user:result.user,ledger:reset?items:[...this.data.ledger,...items],hasMorePoints:items.length===30})}catch(e){if(token===getApp().globalData.sessionToken&&epoch===this.pointsEpoch)this.setData({pointsError:e.message||'点数明细加载失败，请重试'})}finally{if(token===getApp().globalData.sessionToken&&epoch===this.pointsEpoch)this.setData({pointsLoading:false})}},
 retryPoints(){return this.loadPoints(!this.data.ledger.length)},
 morePoints(){if(this.data.hasMorePoints)return this.loadPoints(false)},
 pointDetail(e){const item=this.data.ledger[Number(e.currentTarget.dataset.index)];if(!item)return;wx.showModal({title:item.label,content:`流水号：${item.id}\n可用变动：${item.amount}\n冻结变动：${item.frozen}\n变动前：${item.before}\n变动后：${item.after}\n${item.reason||''}`,showCancel:false})},
 openSettings(){this.setData({view:'settings',section:'',error:''})},
 openPoints(){this.setData({view:'points',section:'points'});this.loadPoints(true)},
 openCheckins(){wx.navigateTo({url:'/packages/checkin/pages/assistant/index'})},
 openIncentives(){wx.navigateTo({url:'/packages/incentive/pages/manager/index'})},
 async loadSummary(){
  const app=getApp(),token=app.globalData.sessionToken,epoch=this.summaryEpoch=(this.summaryEpoch||0)+1;
  if(!token){this.summaryScope='';this.setData({checkinCount:0,incentiveCount:0,summaryLoading:false,summaryError:''});return}
  if(this.summaryScope!==token){this.summaryScope=token;this.setData({checkinCount:null,incentiveCount:null})}
  this.setData({summaryLoading:true,summaryError:''});
  try{const result=await call('account.summary');if(token!==app.globalData.sessionToken||epoch!==this.summaryEpoch)return;
   app.setUserInfo(result.user);this.refresh();this.setData({checkinCount:result.checkinCount,incentiveCount:result.incentiveCount??null});
  }catch(e){if(token===app.globalData.sessionToken&&epoch===this.summaryEpoch)this.setData({checkinCount:null,incentiveCount:null,summaryError:e.message||'项目数量读取失败'})}
  finally{if(token===app.globalData.sessionToken&&epoch===this.summaryEpoch)this.setData({summaryLoading:false})}
 },
 onUnload(){this.summaryEpoch=(this.summaryEpoch||0)+1},

 home(){wx.reLaunch({url:'/pages/home/index'})},
 supportError(){wx.showToast({title:'客服暂未接通，请稍后重试',icon:'none'})},
 editProfile(){wx.navigateTo({url:'/pages/login/index?profile=1'})},
 avatarError(){this.setData({avatarBroken:true})},
 signIn(){wx.navigateTo({url:'/pages/login/index'})},
 onIdentityChanged(){this.summaryEpoch=(this.summaryEpoch||0)+1;this.summaryScope='';this.pointsEpoch=(this.pointsEpoch||0)+1;this.setData({view:'main',checkinCount:null,incentiveCount:null,summaryLoading:false,summaryError:'',section:'',ledger:[],pointsLoading:false,pointsError:'',hasMorePoints:false});this.refresh();this.loadSummary()},
 onShow(){grades.stopDemo();this.refresh();this.loadSummary();const token=getApp().globalData.sessionToken;if(token){grades.refreshStudents().then(()=>{if(getApp().globalData.sessionToken===token)this.refresh()}).catch(e=>{if(token===getApp().globalData.sessionToken)this.setData({error:e.message||'更新失败，请重试'})});if(this.data.section==='points')this.loadPoints(true)}},
 refresh(){const user=getApp().globalData.userInfo;if(this.avatarUrl!==user?.avatarUrl){this.avatarUrl=user?.avatarUrl;this.setData({avatarBroken:false})}const r=grades.students(),doc=grades.read(),conflictSummary=doc.conflict?summarize(doc.values,doc.conflict.values):null;this.setData({user:getApp().globalData.userInfo||null,name:getApp().globalData.userInfo?.name||'',students:r.students,active:r.active,guestStudents:grades.guestInfo(),sync:grades.status(),conflictSummary,backups:grades.conflictBackups()})},
 async run(fn){if(this.data.busy)return;this.setData({busy:true,error:''});try{await fn()}catch(e){this.setData({error:e.message||'操作失败，请重试'})}finally{this.setData({busy:false});this.refresh()}},
 input(e){this.setData({[e.currentTarget.dataset.field]:e.detail.value})},
 consent(e){this.setData({consent:e.detail.value.length>0})},
 login(){this.run(async()=>{if(!this.data.consent)throw new Error('请先阅读并同意隐私说明');await require('../../utils/auth').login();await grades.refreshStudents()})},
 saveName(){this.run(async()=>{const user=await call('profile.update',{name:this.data.name});getApp().setUserInfo(user)})},
 addStudent(){this.run(async()=>{grades.addStudent(this.data.studentName);this.setData({studentName:''})})},
 selectStudent(e){if(this.data.busy)return;grades.selectStudent(e.currentTarget.dataset.id);this.refresh()},
 importGuest(e){const id=e.currentTarget.dataset.id,student=this.data.students.find(s=>s.id===this.data.active),source=this.data.guestStudents.find(s=>s.id===id);wx.showModal({title:'导入本机游客记录',content:'将「'+source.name+'」的 '+source.count+' 条考试及复盘资料导入「'+student.name+'」。原游客记录会保留；不会自动开启云同步。',success:r=>{if(r.confirm)this.run(async()=>{grades.importGuest(id)})}})},
 enableSync(){wx.showModal({title:'开启当前学生云端同步',content:'将当前学生的成绩、复盘、草稿和设置保存到你的账号，供其他设备读取。仅对当前学生生效。',success:r=>{if(r.confirm)this.run(()=>grades.enableSync())}})},
 syncNow(){this.run(()=>grades.sync())},
 stopSync(){grades.stopSync();this.refresh()},
 resolveConflict(e){if(this.data.busy)return;const scope=grades.scopeKey(),choice=e.currentTarget.dataset.choice;wx.showModal({title:choice==='local'?'使用本机版本':'使用云端版本',content:'将以所选版本作为当前学生的完整资料。包括删除在内的差异都按所选版本处理；双方内容会先保存在本机冲突备份中。',success:r=>{if(r.confirm&&scope===grades.scopeKey())this.run(()=>grades.resolveConflict(choice))}})},
 restoreBackup(e){const id=e.currentTarget.dataset.id;wx.showActionSheet({itemList:['恢复当时的本机版本','恢复当时的云端版本'],success:r=>wx.showModal({title:'恢复冲突备份',content:'恢复后将暂停当前学生的云端同步。请核对资料，再决定是否重新开启同步。',success:confirm=>{if(confirm.confirm)this.run(async()=>grades.restoreConflictBackup(id,r.tapIndex===0?'local':'remote'))}})})},
 grades(){wx.navigateTo({url:'/packages/grades/pages/dashboard/index'})},
 back(){if(this.data.view!=='main'){this.setData({view:'main',section:''});return}wx.navigateBack({fail:()=>wx.reLaunch({url:'/pages/home/index'})})},
 logout(){wx.showModal({title:'退出账号',content:'当前账号的本机数据保留在独立空间，游客和其他账号无法读取。',success:r=>{if(r.confirm)this.run(async()=>{await call('auth.logout');getApp().clearSession()})}})},
})
