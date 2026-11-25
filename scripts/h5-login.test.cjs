const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module')
const root=path.resolve(__dirname,'..'),ts=require(path.join(root,'backend/node_modules/typescript'))
require.extensions['.ts']=(m,filename)=>m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename)
const {execute}=require('../backend/src/lib/v2/domain.ts'),{initialState,hash}=require('../backend/src/lib/v2/model.ts')
process.env.AUTH_SECRET=process.env.AUTH_SECRET||'x'.repeat(32)
const {h5Identity,privateHash}=require('../backend/src/lib/v2/identity.ts')
const now=Date.UTC(2026,10,25,4),s=initialState();let n=0,passes=0
const check=(name,fn)=>{fn();passes++;console.log('PASS '+name)}
function h5login(deviceId,t){return execute(s,'auth.h5Login',{}, {now,identity:h5Identity(deviceId),sessionToken:t,source:'h5-'+deviceId})}

check('h5Identity hashes device id through AUTH_SECRET',()=>{assert.equal(h5Identity('h5_dev_0123456789abcdef'),privateHash('h5:h5_dev_0123456789abcdef'))})
check('h5Identity rejects malformed device ids',()=>{assert.throws(()=>h5Identity('short'),e=>e.status===400);assert.throws(()=>h5Identity('bad chars!'),e=>e.status===400)})
check('h5Login creates a user with empty name and grants gift once',()=>{const r=h5login('h5_dev_aaaa000000000001','t-h5-1');assert.ok(r.token);assert.equal(r.user.name,'');assert.equal(r.user.balance,12);assert.equal(s.ledger.filter(l=>l.kind==='gift'&&l.userId===r.user.id).length,1)})
check('same device id restores identity without a second gift',()=>{const again=h5login('h5_dev_aaaa000000000001','t-h5-2');const first=s.users[0];assert.equal(again.user.id,first.id);assert.equal(s.ledger.filter(l=>l.kind==='gift'&&l.userId===first.id).length,1)})
check('different device id creates a distinct identity',()=>{const a=h5login('h5_dev_aaaa000000000001','t-h5-3'),b=h5login('h5_dev_bbbb000000000002','t-h5-4');assert.notEqual(a.user.id,b.user.id)})
check('h5 user must set a display name before creating or joining',()=>{const u=h5login('h5_dev_cccc000000000003','t-h5-5');const ctx={now,sessionHash:hash('t-h5-5')};assert.throws(()=>execute(s,'activity.create',{name:'活动',requestId:'req_'+n},ctx),e=>e.status===400)})
console.log('PASS count: '+passes)
