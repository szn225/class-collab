const fs=require('node:fs'),assert=require('node:assert/strict')
const vm=require('node:vm');let component,home='',back=0,event='';vm.runInNewContext(fs.readFileSync('miniprogram/components/app-nav/index.js','utf8'),{Component:d=>component=d,wx:{reLaunch:r=>home=r.url,navigateBack:()=>back++}})
const ctx={data:{customBack:false},triggerEvent:n=>event=n};component.methods.onHome.call(ctx);assert.equal(home,'/pages/home/index');component.methods.onBack.call(ctx);assert.equal(back,1);ctx.data.customBack=true;component.methods.onBack.call(ctx);assert.equal(event,'back');assert.equal(back,1)
console.log('PASS home/back/internal navigation')

let homePage;const homeApp={globalData:{sessionToken:'',userInfo:null}}
vm.runInNewContext(fs.readFileSync('miniprogram/pages/home/index.js','utf8'),{Page:p=>homePage=p,require:()=>({call:async()=>[]}),getApp:()=>homeApp})
const homeCtx={setData(d){this.data={...this.data,...d}},data:{}}
homePage.refresh.call(homeCtx);assert.equal(homeCtx.data.user,null)
homeApp.globalData={sessionToken:'fixture-session',userInfo:{id:'u1',name:'测试用户'}};homePage.refresh.call(homeCtx);assert.equal(homeCtx.data.user.id,'u1')
homeApp.globalData={sessionToken:'',userInfo:{id:'stale'}};homePage.refresh.call(homeCtx);assert.equal(homeCtx.data.user,null)
console.log('PASS home account status follows shared session and cannot show a stale signed-out identity')

for(const icon of ['filter','chevron-up','chevron-down','settings','chevron'])assert.ok(fs.existsSync('miniprogram/assets/ui/'+icon+'.svg'))
console.log('PASS local vector assets for supplemental controls')
