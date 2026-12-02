// Run after `npm --prefix backend run build`. Only traced deployment files are
// copied, so untracked local dependencies cannot hide a serverless-only failure.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process')
const root=path.resolve(__dirname,'..')
async function runtime(bundle){
 const fixture=JSON.parse(fs.readFileSync(path.join(bundle,'fixture.json')))
 let state=fixture.state,revision=0
 global.fetch=async(url,options)=>{
  const name=String(url).split('/').at(-1)
  // NEXT_PUBLIC_* can be inlined by Next at build time; intercept by RPC path.
  // This function returns fixtures only and never invokes a network transport.
  assert.ok(new URL(String(url)).pathname.startsWith('/rest/v1/rpc/'),'Unexpected transport')
  if(name==='hui_read')return Response.json({state,revision})
  assert.equal(name,'hui_commit');const body=JSON.parse(options.body)
  assert.equal(body.expected_revision,revision);state=body.next_state;revision++
  return Response.json(true)
 }
 const {routeModule}=await require(path.join(bundle,'.next/server/app/api/v2/[...path]/route.js'))
 const send=(token,body)=>routeModule.userland.POST(new Request('https://fixture.invalid/api/v2/checkin/export',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)}),{params:{path:['checkin','export']}})
 assert.equal((await send('invalid',{checkinId:fixture.id,round:1})).status,401)
 assert.equal((await send('fixture-owner',{checkinId:'missing',round:1})).status,404)
 const response=await send('fixture-owner',{checkinId:fixture.id,round:1})
 assert.equal(response.status,200,'Packaged export must succeed')
 assert.equal(response.headers.get('content-type'),'application/pdf')
 assert.ok(response.headers.get('content-disposition').includes(encodeURIComponent('第1轮.pdf')))
 const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.subarray(0,5).toString(),'%PDF-')
 assert.ok(bytes.length>2000);assert.deepEqual(state.checkins,fixture.state.checkins,'Export must not alter attendance data')
 fs.writeFileSync(path.join(bundle,'export.pdf'),bytes)
 console.log(JSON.stringify({status:response.status,bytes:bytes.length,selectedRound:1,pdf:path.join(bundle,'export.pdf')}))
}
async function main(){
 if(process.argv[2]==='--runtime')return runtime(process.argv[3])
 const backend=path.join(root,'backend'),route=path.join(backend,'.next/server/app/api/v2/[...path]/route.js')
 const trace=JSON.parse(fs.readFileSync(route+'.nft.json')),bundle=fs.mkdtempSync('/private/tmp/checkin-pdf-bundle-')
 for(const file of [route,...trace.files.map(f=>path.resolve(path.dirname(route),f))]){
  const relative=path.relative(backend,file);assert.ok(!relative.startsWith('..'))
  const target=path.join(bundle,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(file,target)
 }
 const ts=require('../backend/node_modules/typescript')
 require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
 const {execute}=require('../backend/src/lib/v2/domain.ts'),{initialState,hash}=require('../backend/src/lib/v2/model.ts')
 const state=initialState(),now=Date.now(),context={now,sessionHash:hash('fixture-owner')};let sequence=0
 execute(state,'auth.login',{}, {now,identity:'fixture',sessionToken:'fixture-owner',source:'fixture'})
 const call=(name,body={})=>execute(state,name,{requestId:'fixture_request_'+(++sequence),...body},context)
 call('profile.update',{name:'样例管理者'})
 const item=call('checkin.create',{name:'PDF 导出回归样例',names:['张晓','李悦'],points:2,confirmPrice:2})
 call('checkin.sign',{checkinId:item.id,round:1,personId:item.people[0].id,signatureRatio:.6,strokes:[[[.1,.2],[.8,.2]],[[.2,.5],[.7,.5]],[[.45,.2],[.45,.8]],[[.1,.8],[.8,.8]]]})
 call('checkin.status',{checkinId:item.id,revision:state.checkins[0].revision,ended:true})
 call('checkin.round',{checkinId:item.id,revision:state.checkins[0].revision})
 fs.writeFileSync(path.join(bundle,'fixture.json'),JSON.stringify({state,id:item.id}))
 const result=spawnSync(process.execPath,[__filename,'--runtime',bundle],{cwd:bundle,encoding:'utf8',env:{PATH:process.env.PATH,AUTH_SECRET:'fixture-secret-'.repeat(4),NEXT_PUBLIC_SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-key'},maxBuffer:1024*1024})
 process.stdout.write(result.stdout);process.stderr.write(result.stderr)
 assert.equal(result.status,0,'Traced runtime export failed')
}
main().catch(e=>{console.error(e);process.exitCode=1})
