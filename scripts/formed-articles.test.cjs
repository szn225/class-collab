const fs=require('node:fs'),assert=require('node:assert/strict'),{test}=require('node:test');
test('home and my page do not expose a regular co-creation entry',()=>{
 const homeTemplate=fs.readFileSync(require.resolve('../miniprogram/pages/home/index.wxml'),'utf8');
 const homeLogic=fs.readFileSync(require.resolve('../miniprogram/pages/home/index.js'),'utf8');
 const accountTemplate=fs.readFileSync(require.resolve('../miniprogram/pages/account/index.wxml'),'utf8');
 const accountLogic=fs.readFileSync(require.resolve('../miniprogram/pages/account/index.js'),'utf8');
 assert.doesNotMatch(homeTemplate,/活动文章共创|coCreate/);assert.doesNotMatch(homeLogic,/coCreate|activities\.list/);
 assert.doesNotMatch(accountTemplate,/共创文章|openArticles/);assert.doesNotMatch(accountLogic,/articleCount|openArticles/);
});
