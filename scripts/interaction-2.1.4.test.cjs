const fs=require('node:fs'),assert=require('node:assert/strict')
const vm=require('node:vm');let component,home='',back=0,event='';vm.runInNewContext(fs.readFileSync('miniprogram/components/app-nav/index.js','utf8'),{Component:d=>component=d,wx:{reLaunch:r=>home=r.url,navigateBack:()=>back++}})
const ctx={data:{customBack:false},triggerEvent:n=>event=n};component.methods.onHome.call(ctx);assert.equal(home,'/pages/home/index');component.methods.onBack.call(ctx);assert.equal(back,1);ctx.data.customBack=true;component.methods.onBack.call(ctx);assert.equal(event,'back');assert.equal(back,1)
console.log('PASS home/back/internal navigation')
