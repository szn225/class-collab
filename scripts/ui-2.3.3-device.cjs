// Real navigation + local isolated fixture. No auth request or production writes.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const automator=require('/private/tmp/hui-grades-verify/node_modules/miniprogram-automator')
const out=path.resolve(__dirname,'../docs/device-test/release-2.3.3'),pause=ms=>new Promise(r=>setTimeout(r,ms))
async function main(){
 fs.mkdirSync(out,{recursive:true});const mini=await automator.launch({cliPath:'/Applications/wechatwebdevtools.app/Contents/MacOS/cli',projectPath:path.resolve(__dirname,'../miniprogram'),port:9444,trustProject:true,timeout:45000})
 const errors=[];let original,backup
 mini.on('exception',e=>errors.push(e))
 async function current(route){for(let i=0;i<100;i++){const p=await mini.currentPage();if(p?.path===route){await p.waitFor(350);return p}await pause(150)}throw Error('Did not reach '+route)}
 async function shot(name){await pause(250);await mini.screenshot({path:path.join(out,name+'.png')})}
 try{
  let p=await mini.reLaunch('/pages/home/index');await p.waitFor(1200)
  original=await mini.evaluate(()=>({token:wx.getStorageSync('hui.session'),user:wx.getStorageSync('hui.user')}))
  backup=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'hui233-state-')),'original.local.json');fs.writeFileSync(backup,JSON.stringify(original),{mode:0o600})
  await mini.mockWxMethod('request',{statusCode:503,data:{ok:false,error:'Isolated native UI test'}})
  await mini.evaluate(()=>getApp().clearSession())
  await p.callMethod('refresh');await shot('home')
  await mini.reLaunch('/pages/co-create/index');p=await current('pages/co-create/index');await shot('co-create');await p.callMethod('navigate',{currentTarget:{dataset:{screen:'create'}}});await shot('co-create-form')
  assert.deepEqual(errors,[])
  console.log('PASS native home, AI layout and creation screens')
 }catch(e){try{await shot('failure')}catch{}throw e}
 finally{
  let restored=false
  try{if(original){await mini.evaluate((s)=>{if(s.token&&s.user)getApp().setSession(s.token,s.user);else getApp().clearSession()},original);restored=true}}finally{if(restored&&backup)fs.rmSync(path.dirname(backup),{recursive:true});await mini.restoreWxMethod('request');await mini.reLaunch('/pages/home/index');await mini.disconnect()}
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})
