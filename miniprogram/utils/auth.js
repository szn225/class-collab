const {call}=require('./v2')
function isLoggedIn(){const app=getApp();return !!(app.globalData.sessionToken&&app.globalData.userInfo?.id)}
async function login(){
 const result=await new Promise((resolve,reject)=>wx.login({success:resolve,fail:reject}))
 if(!result.code)throw new Error('微信登录未完成，请重试')
 const session=await call('auth.login',{code:result.code})
 getApp().setSession(session.token,session.user)
 return session.user
}
module.exports={isLoggedIn,login}
