const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
function setup(transport){
 let definition,url;const app={globalData:{sessionToken:'owner'},setUserInfo(user){this.globalData.userInfo=user}},calls=[];
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram/pages/account/index.js'),'utf8'),{Page:d=>definition=d,getApp:()=>app,wx:{navigateTo:o=>url=o.url},require:n=>n.endsWith('/v2')?{call:async c=>{calls.push(c);return transport(c)}}:n.endsWith('/release')?{version:'test'}:{}});
 const p={...definition,data:structuredClone(definition.data),setData(patch){Object.assign(this.data,patch)}};
 return {p,app,calls,url:()=>url}
}
test('my page fetches tool counts in one request and opens assistants',async()=>{
 let checkinCount=2;const f=setup(()=>({user:{id:'owner',balance:10},checkinCount,incentiveCount:3,lotteryCount:4,articleCount:5}));
 await f.p.loadSummary();assert.equal(f.p.data.checkinCount,2);assert.equal(f.p.data.incentiveCount,3);assert.equal(f.p.data.lotteryCount,4);assert.equal(f.p.data.articleCount,5);assert.equal(f.p.data.user.balance,10);assert.deepEqual(f.calls,['account.summary']);
 f.p.openCheckins();assert.equal(f.url(),'/packages/checkin/pages/assistant/index');checkinCount=1;await f.p.loadSummary();assert.equal(f.p.data.checkinCount,1);
 f.p.openIncentives();assert.equal(f.url(),'/packages/incentive/pages/manager/index');
 f.p.openLotteries();assert.equal(f.url(),'/packages/lottery/pages/manager/index');
});
test('late counts cannot overwrite a newer summary or another account',async()=>{
 const resolves=[];const f=setup(()=>new Promise(resolve=>resolves.push(resolve)));
 const first=f.p.loadSummary(),second=f.p.loadSummary();resolves[1]({user:{id:'owner'},checkinCount:1,incentiveCount:4});await second;resolves[0]({user:{id:'owner'},checkinCount:2,incentiveCount:5});await first;assert.equal(f.p.data.checkinCount,1);assert.equal(f.p.data.incentiveCount,4);
 const third=f.p.loadSummary();f.app.globalData.sessionToken='';await f.p.loadSummary();resolves[2]({user:{id:'owner'},checkinCount:99,incentiveCount:99});await third;assert.equal(f.p.data.checkinCount,0);assert.equal(f.p.data.incentiveCount,0);assert.equal(f.p.data.summaryLoading,false);
});
test('failed summaries show unknown and unloaded pages ignore pending results',async()=>{
 const f=setup(()=>{throw new Error('offline')});await f.p.loadSummary();assert.equal(f.p.data.checkinCount,null);assert.equal(f.p.data.incentiveCount,null);assert.equal(f.p.data.summaryLoading,false);
 let resolve;const g=setup(()=>new Promise(r=>resolve=r));const pending=g.p.loadSummary();g.p.onUnload();resolve({user:{id:'owner'},checkinCount:1});await pending;assert.equal(g.p.data.checkinCount,null);
});
