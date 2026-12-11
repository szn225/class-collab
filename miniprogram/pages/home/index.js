const {call,peek}=require('../../utils/v2')
const {articlePage,refreshToolEntries}=require('../../utils/tool-entries')
Page({
 data:{user:null,avatarBroken:false,entries:{},layoutPreview:false},
 onShow(){this.hubVisible=true;this.setData({layoutPreview:getApp().globalData.environment==='develop'});this.refresh();refreshToolEntries(this,call);this.prepareLotteryList()},
 onHide(){this.hubVisible=false;clearTimeout(this.lotteryWarmup)},
 onUnload(){this.entryRequest=null;this.onHide()},
 onIdentityChanged(){this.refresh();if(this.hubVisible)this.prepareLotteryList()},
 prepareLotteryList(){
  clearTimeout(this.lotteryWarmup)
  const session=getApp().globalData.sessionToken
  if(!session||this.data.entries.lottery?.visible===false||peek('lottery.list'))return
  this.lotteryWarmup=setTimeout(()=>{
   if(getApp().globalData.sessionToken===session&&!peek('lottery.list'))call('lottery.list').catch(()=>{})
  },350)
 },
 refresh(){const state=getApp().globalData;const user=state.sessionToken?state.userInfo:null;if(this.avatarUrl!==user?.avatarUrl){this.avatarUrl=user?.avatarUrl;this.setData({avatarBroken:false})}this.setData({user});if(user?.hasAvatar&&(!user.avatarUrl||user.avatarExpiresAt<Date.now()+300000)&&!this.refreshingProfile){this.refreshingProfile=true;const token=state.sessionToken;call('me').then(u=>{if(getApp().globalData.sessionToken!==token)return;getApp().setUserInfo(u);this.avatarUrl=u.avatarUrl;this.setData({user:u,avatarBroken:false})}).catch(()=>{}).finally(()=>{this.refreshingProfile=false})}},
 avatarError(){this.setData({avatarBroken:true})},
 account(){wx.navigateTo({url:'/pages/account/index'})},
 signIn(){wx.navigateTo({url:'/pages/login/index'})},
 incentive(){wx.navigateTo({url:"/packages/incentive/pages/manager/index"})},
 lottery(){wx.navigateTo({url:"/packages/lottery/pages/manager/index"})},
 checkin(){wx.navigateTo({url:"/packages/checkin/pages/assistant/index"})},
 article(){wx.navigateTo({url:articlePage})},
 onShareAppMessage(){return {title:'慧共创',path:'/pages/home/index'}}
})
