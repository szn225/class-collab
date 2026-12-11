// Additional 2.3 UI checks. In-memory activity fixtures; no API writes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const automator=require('/private/tmp/hui-grades-verify/node_modules/miniprogram-automator')
const out=path.resolve(__dirname,'../docs/device-test/release-2.3.2')
async function main(){
 const mini=await automator.launch({cliPath:'/Applications/wechatwebdevtools.app/Contents/MacOS/cli',projectPath:process.env.HUI_DEVICE_PROJECT||path.resolve(__dirname,'../miniprogram'),port:Number(process.env.HUI_AUTOMATION_PORT||9438),trustProject:true,timeout:45000}),id='ui23_'+Date.now().toString(36),errors=[]
 mini.on('exception',e=>errors.push(e));
 try{
  await mini.mockWxMethod('request',{statusCode:503,data:{ok:false,error:'隔离 UI 验收不访问服务端'}})
  const page=await mini.reLaunch('/pages/co-create/index');await page.waitFor(500)
  await page.callMethod('to','create');assert.equal(await page.$('textarea[data-field="description"]'),null)
  await page.callMethod('toggleSection',{currentTarget:{dataset:{section:'activityDescription'}}});assert.ok(await page.$('textarea[data-field="description"]'))
  await page.setData({description:'保留已填说明'});await page.callMethod('toggleSection',{currentTarget:{dataset:{section:'activityDescription'}}});assert.equal(await page.$('textarea[data-field="description"]'),null);assert.equal(await page.data('description'),'保留已填说明')
  await page.callMethod('to','generate');assert.equal(await page.$('textarea[data-field="focus"]'),null)
  await page.callMethod('toggleSection',{currentTarget:{dataset:{section:'generation'}}});assert.ok(await page.$('textarea[data-field="focus"]'))
  await page.setData({focus:'保留生成重点',toneIndex:2});await page.callMethod('toggleSection',{currentTarget:{dataset:{section:'generation'}}});assert.equal(await page.$('textarea[data-field="focus"]'),null);assert.equal(await page.data('focus'),'保留生成重点');assert.equal(await page.data('toneIndex'),2)
  console.log('PASS optional description and generation settings start collapsed; values survive folding')
  const fixture={id:'render_only',name:'UI验收活动',status:'collecting',statusText:'收集中',role:'owner',roleText:'发起人',manager:true,owner:true,writable:true,memberCount:2,announcement:'活动资料收集中'}
  await page.setData({activity:fixture,user:{id,name:'验收用户'},materials:[{id:'m1',name:'成员 A',initial:'A',own:false,time:'10:24',text:'接力赛最后一棒完成交接。',images:[]}],article:{id:'a1',title:'校园运动会',body:'活动文章正文',paragraphs:['同学们完成了接力比赛。'],images:[],imageUrls:[],status:'final',statusText:'已定稿',revision:1},quote:{price:5,balance:12,texts:1,images:0,visionEnabled:false},task:{stage:'succeeded',stageText:'已完成',progress:100,price:5}})
  assert.equal(parseFloat(await (await page.$('.page')).style('font-size')),17);
  for(const screen of ['stream','materials','generate','quote','article','share','settings','members']){await page.callMethod('to',screen);await page.waitFor(250);if(screen==='stream'){assert.equal(parseFloat(await (await page.$('.bubble')).style('font-size')),17);assert.equal(parseFloat(await (await page.$('.message-meta')).style('font-size')),15)}if(screen==='share'){assert.equal(await page.$('input[data-field="publishUrl"]'),null);await page.callMethod('toggleSection',{currentTarget:{dataset:{section:'publication'}}});assert.ok(await page.$('input[data-field="publishUrl"]'));await page.callMethod('toggleSection',{currentTarget:{dataset:{section:'publication'}}})}if(screen==='generate'){assert.equal(parseFloat(await (await page.$('.field')).style('font-size')),17)}await mini.screenshot({path:path.join(out,'collab-'+screen+'.png')})}
  await page.setData({activity:{...fixture,role:'participant',roleText:'参与者',manager:false,owner:false}});await page.callMethod('to','stream');await page.waitFor(200)
  assert.equal((await page.$$('.activity-tabs button')).length,2)
  await mini.screenshot({path:path.join(out,'collab-participant.png')})
  console.log('PASS co-create native layouts render; participant has only materials feed and article tabs (fixtures, no AI task submitted)')
  assert.deepEqual(errors,[]);console.log('Native UI 2.3.2 supplemental checks passed')
 }catch(e){const p=await mini.currentPage();console.log('Failure route:',p?.path);await mini.screenshot({path:path.join(out,'supplement-failure.png')});throw e
 }finally{
  await mini.restoreWxMethod('request');await mini.reLaunch('/pages/home/index');await mini.disconnect()
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})
