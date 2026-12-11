const {call,peek}=require('../../utils/v2')
const {articlePage,refreshToolEntries}=require('../../utils/tool-entries')
const {version:packageVersion}=require('../../config/release')
Page({
 data:{view:'main',entries:{},checkinCount:null,incentiveCount:null,lotteryCount:null,articleCount:null,summaryLoading:false,releaseVersion:packageVersion,section:'',ledger:[],pointsLoading:false,pointsError:'',hasMorePoints:false,user:null,avatarBroken:false,busy:false,error:''},
 onLoad(options={}){
  const patch={}
  try{
   const mini=wx.getAccountInfoSync?.()?.miniProgram
   if(mini?.envVersion==='release'&&mini.version)patch.releaseVersion=mini.version
  }catch{}
  if(options.section==='points')Object.assign(patch,{view:'points',section:'points'})
  if(Object.keys(patch).length)this.setData(patch)
 },
 toggle(e){const section=e.currentTarget.dataset.section,next=this.data.section===section?'':section;this.setData({section:next})},
 async loadPoints(reset=false){const token=getApp().globalData.sessionToken;if(!token||this.data.pointsLoading)return;const epoch=this.pointsEpoch=(this.pointsEpoch||0)+1;this.setData({pointsLoading:true,pointsError:''});try{const result=await call('points.list',{offset:reset?0:this.data.ledger.length});if(token!==getApp().globalData.sessionToken||epoch!==this.pointsEpoch)return;const items=result.items.map(x=>({...x,time:new Date(x.at).toLocaleString(),label:({lottery_create:'创建抽奖活动',incentive_create:'创建积分项',checkin_create:'创建签到项',checkin_screen_enable:'开通大屏与抽奖',screen_theme_unlock:'解锁大屏风格',gift:'新用户赠送',freeze:'AI任务预扣',settle:'AI任务结算',refund:'失败返还',adjust:'运营补充'})[x.kind]||'点数变动'}));getApp().setUserInfo(result.user);this.setData({user:result.user,ledger:reset?items:[...this.data.ledger,...items],hasMorePoints:items.length===30})}catch(e){if(token===getApp().globalData.sessionToken&&epoch===this.pointsEpoch)this.setData({pointsError:e.message||'点数明细加载失败，请重试'})}finally{if(token===getApp().globalData.sessionToken&&epoch===this.pointsEpoch)this.setData({pointsLoading:false})}},
 retryPoints(){return this.loadPoints(!this.data.ledger.length)},
 morePoints(){if(this.data.hasMorePoints)return this.loadPoints(false)},
 pointDetail(e){const item=this.data.ledger[Number(e.currentTarget.dataset.index)];if(!item)return;wx.showModal({title:item.label,content:`流水号：${item.id}\n可用变动：${item.amount}\n冻结变动：${item.frozen}\n变动前：${item.before}\n变动后：${item.after}\n${item.reason||''}`,showCancel:false})},
 openSettings(){this.setData({view:'settings',section:'',error:''});this.refresh()},
 openPoints(){this.setData({view:'points',section:'points'});this.loadPoints(true)},
 openCheckins(){wx.navigateTo({url:'/packages/checkin/pages/assistant/index'})},
 openIncentives(){wx.navigateTo({url:'/packages/incentive/pages/manager/index'})},
 openLotteries(){wx.navigateTo({url:'/packages/lottery/pages/manager/index'})},
 openArticles(){wx.navigateTo({url:articlePage+'?filter=formed'})},
 async loadSummary(){
  const app=getApp(),token=app.globalData.sessionToken,epoch=this.summaryEpoch=(this.summaryEpoch||0)+1;
  if(!token){this.summaryScope='';this.setData({checkinCount:0,incentiveCount:0,lotteryCount:0,articleCount:0,summaryLoading:false});return}
  const counts=result=>({checkinCount:result?.checkinCount??null,incentiveCount:result?.incentiveCount??null,lotteryCount:result?.lotteryCount??null,articleCount:result?.articleCount??null})
  const scope=JSON.stringify([app.globalData.baseUrl,token]);
  if(this.summaryScope!==scope){this.summaryScope=scope;this.setData(counts(peek?.('account.summary')?.value))}
  this.setData({summaryLoading:true});
  try{const result=await call('account.summary');if(token!==app.globalData.sessionToken||epoch!==this.summaryEpoch)return;
   app.setUserInfo(result.user);this.setData({...this.profileFields(),...counts(result)});
  }catch{if(token===app.globalData.sessionToken&&epoch===this.summaryEpoch)this.setData(counts(null))}
  finally{if(token===app.globalData.sessionToken&&epoch===this.summaryEpoch)this.setData({summaryLoading:false})}
 },
 onUnload(){this.entryRequest=null;this.summaryEpoch=(this.summaryEpoch||0)+1;this.pointsEpoch=(this.pointsEpoch||0)+1},

 home(){wx.reLaunch({url:'/pages/home/index'})},
 supportError(){wx.showToast({title:'客服暂未接通，请稍后重试',icon:'none'})},
 editProfile(){wx.navigateTo({url:'/pages/login/index?profile=1'})},
 avatarError(){this.setData({avatarBroken:true})},
 signIn(){wx.navigateTo({url:'/pages/login/index'})},
 onIdentityChanged(){
  this.summaryEpoch=(this.summaryEpoch||0)+1;this.summaryScope='';this.pointsEpoch=(this.pointsEpoch||0)+1
  this.setData({view:'main',checkinCount:null,incentiveCount:null,lotteryCount:null,articleCount:null,summaryLoading:false,
   section:'',ledger:[],pointsLoading:false,pointsError:'',hasMorePoints:false})
  this.refresh()
  this.loadSummary()
 },
 onShow(){
  this.refresh()
  if(this.data.view==='points')return this.loadPoints(true)
  if(this.data.view==='main'){refreshToolEntries(this,call);this.loadSummary()}
 },
 profileFields(){
  const user=getApp().globalData.userInfo
  const avatarChanged=this.avatarUrl!==user?.avatarUrl
  this.avatarUrl=user?.avatarUrl
  return {user:user||null,...(avatarChanged?{avatarBroken:false}:{})}
 },
 refresh(){this.setData(this.profileFields())},
 async run(fn){if(this.data.busy)return;this.setData({busy:true,error:''});try{await fn()}catch(e){this.setData({error:e.message||'操作失败，请重试'})}finally{this.setData({busy:false});this.refresh()}},
 back(){if(this.data.view!=='main'){const fromPoints=this.data.view==='points';this.setData({view:'main',section:''});if(fromPoints)this.onShow();return}wx.navigateBack({fail:()=>wx.reLaunch({url:'/pages/home/index'})})},
 logout(){wx.showModal({title:'退出账号',content:'退出后可使用同一微信重新登录。',success:r=>{if(r.confirm)this.run(async()=>{await call('auth.logout');getApp().clearSession()})}})},
})
