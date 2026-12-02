const grades=require('../../utils/grades')
const {call}=require('../../utils/v2')
Page({
 data:{user:null,avatarBroken:false},
 onShow(){this.refresh()},
 onIdentityChanged(){this.refresh()},
 refresh(){grades.stopDemo();const state=getApp().globalData;const user=state.sessionToken?state.userInfo:null;if(this.avatarUrl!==user?.avatarUrl){this.avatarUrl=user?.avatarUrl;this.setData({avatarBroken:false})}this.setData({user});if(user?.hasAvatar&&(!user.avatarUrl||user.avatarExpiresAt<Date.now()+300000)&&!this.refreshingProfile){this.refreshingProfile=true;const token=state.sessionToken;call('me').then(u=>{if(getApp().globalData.sessionToken!==token)return;getApp().setUserInfo(u);this.avatarUrl=u.avatarUrl;this.setData({user:u,avatarBroken:false})}).catch(()=>{}).finally(()=>{this.refreshingProfile=false})}},
 avatarError(){this.setData({avatarBroken:true})},
 account(){wx.navigateTo({url:'/pages/account/index'})},
 signIn(){wx.navigateTo({url:'/pages/login/index'})},
 incentive(){wx.navigateTo({url:"/packages/incentive/pages/manager/index"})},
 checkin(){wx.navigateTo({url:"/packages/checkin/pages/assistant/index"})},
 grades(){grades.stopDemo();wx.navigateTo({url:grades.count()>0?'/packages/grades/pages/dashboard/index':'/packages/grades/pages/record/index'})},
 onShareAppMessage(){return {title:'慧共创',path:'/pages/home/index'}}
})
