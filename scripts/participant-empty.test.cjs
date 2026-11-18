const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{test}=require('node:test');
test('switching to a joined empty activity clears prior content and loads participant empty states',async()=>{
 let definition;const user={id:'member',name:'成员'},app={globalData:{sessionToken:'fixture',userInfo:user}},activity={id:'joined',name:'加入的活动',role:'participant',status:'collecting',materialCount:0};
 const api={call:async command=>command==='activity.get'?activity:command==='materials.list'?{items:[],hasMore:false}:null};
 vm.runInNewContext(fs.readFileSync(require.resolve('../miniprogram/pages/co-create/index.js'),'utf8'),{Page:p=>definition=p,require:()=>api,getApp:()=>app,wx:{setStorageSync(){},setNavigationBarTitle(){},pageScrollTo(){}},setTimeout:()=>1,clearTimeout(){}});
 const p={...definition,data:structuredClone(definition.data),stack:[],visiblePage:true,setData(patch){Object.assign(this.data,patch)}};
 p.setData({user,activity:{id:'owned',role:'owner'},article:{id:'old-article'},materials:[{id:'old-material'}],hasMore:true});p.setActivity(activity);
 assert.equal(p.data.article,null);assert.equal(p.data.materials.length,0);assert.equal(p.data.hasMore,false);assert.equal(p.data.activity.manager,false);
 await p.loadStream();assert.equal(p.data.screen,'stream');assert.equal(p.data.loading,false);assert.equal(p.data.error,'');assert.equal(p.data.materials.length,0);
 await p.loadArticle();assert.equal(p.data.screen,'article');assert.equal(p.data.article,null);assert.equal(p.data.loading,false);assert.equal(p.data.error,'');assert.equal(p.data.activity.manager,false);
});
