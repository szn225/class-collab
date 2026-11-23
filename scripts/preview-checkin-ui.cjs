// Static review only: render existing WXML, demo data and WXSS in a browser.
// Does not emulate native canvas, keyboard, routing or backend behavior.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),mini=path.join(root,'miniprogram');
const dir=path.join(root,'docs/checkin-ui-review-2026-11-21');
const source=path.join(mini,'packages/checkin/pages/assistant');
fs.mkdirSync(dir,{recursive:true});
let definition;
vm.runInNewContext(fs.readFileSync(path.join(source,'index.js'),'utf8'),{Page:p=>definition=p,require:()=>({})});
// Offline-only preview fixtures come from the same domain commands as production.
const ts=require(path.join(root,'backend/node_modules/typescript'));
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {execute}=require(path.join(root,'backend/src/lib/v2/domain.ts')),{initialState,hash}=require(path.join(root,'backend/src/lib/v2/model.ts'));
const state=initialState(),now=Date.UTC(2026,10,21,1,30);let request=0;
execute(state,'auth.login',{}, {now,identity:'offline-preview',sessionToken:'offline-preview',source:'offline'});
const ctx={now,sessionHash:hash('offline-preview')},command=(name,b={})=>execute(state,name,{requestId:'offline_preview_'+(++request),...b},ctx);
command('profile.update',{name:'陈老师'});
let item=command('checkin.create',{name:'AI 学习交流会',description:'一起交流，让学习发生',type:'multi',names:['张晓','李悦','王晨','陈曦','刘洋','赵宁','林悦','周然'],points:2,confirmPrice:2});
for(const person of item.people.slice(0,5))command('checkin.sign',{checkinId:item.id,personId:person.id,round:1,signatureRatio:.6,strokes:[[[.1,.2],[.3,.7],[.8,.1]]]});
item=command('checkin.get',{checkinId:item.id});
const report=command('checkin.report',{checkinId:item.id,round:1});
report.rate=report.total?Math.round(report.signed/report.total*100):0;
const data={...structuredClone(definition.data),loggedIn:true,balance:10,items:[item],current:item,visiblePeople:item.people.filter(p=>!p.signed).concat(item.people.filter(p=>p.signed)),report,reportPeople:report.people.map(p=>({...p,time:'2026/11/21 09:30'})),roundTabs:[{number:'all',label:'总计'},{number:1,label:'第 1 轮'}]};

data.selectedPerson=data.current.people.find(p=>!p.signed);
data.totalPoints=data.current.signed*data.current.points;
data.form={type:'single',name:'AI 学习交流会',description:'一起交流，让学习发生',names:'张晓\n李悦\n王晨',pointsEnabled:false,points:'2'};
data.draftNames=['张晓','李悦','王晨'];
const escape=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const evaluate=(s,c)=>Function('c','with(c){return ('+s+')}')(c);
const interpolate=(s,c)=>String(s??'').replace(/{{([\s\S]*?)}}/g,(_,expr)=>escape(evaluate(expr,c)));
const tree={children:[]},stack=[tree];
const tokens=fs.readFileSync(path.join(source,'index.wxml'),'utf8').match(/<[^>]+>|[^<]+/g);
for(const token of tokens){
 if(token.startsWith('</')){stack.pop();continue}
 if(!token.startsWith('<')){stack.at(-1).children.push(token);continue}
 const tag=token.match(/^<([\w-]+)/)?.[1];if(!tag)continue;
 const attrs={};for(const m of token.matchAll(/([\w:-]+)="([^"]*)"/g))attrs[m[1]]=m[2];
 if(/\bwx:else\b/.test(token))attrs['wx:else']='';
 const n={tag,attrs,children:[]};stack.at(-1).children.push(n);
 if(!token.endsWith('/>'))stack.push(n);
}
const condition=(s,c)=>evaluate(s.replace(/^{{|}}$/g,''),c);
const catalog=require(path.join(mini,'assets/ui/icons/catalog'));
function render(nodes,c){let html='',matched=false;
 for(const n of nodes){
  if(typeof n==='string'){html+=interpolate(n,c);continue}
  const a=n.attrs;
  if(a['wx:for']){for(const [index,item] of condition(a['wx:for'],c).entries()){
   const clone={...n,attrs:{...a}};delete clone.attrs['wx:for'];html+=render([clone],{...c,[a['wx:for-item']||'item']:item,index});
  }continue}
  if(a['wx:if']){matched=!!condition(a['wx:if'],c);if(!matched)continue}
  else if(a['wx:elif']){if(matched)continue;matched=!!condition(a['wx:elif'],c);if(!matched)continue}
  else if('wx:else' in a){if(matched)continue;matched=true}
  else matched=false;
  if(n.tag==='app-nav'){html+=`<header><span class="back">‹　⌂</span><strong>${interpolate(a.title,c)}</strong><span class="capsule">•••　◉</span></header>`;continue}
  if(n.tag==='canvas'&&a.id==='success-mark'){
   html+=`<svg class="success-mark" viewBox="0 0 155 155" aria-label="签到成功"><circle class="preview-success-ring" cx="77.5" cy="77.5" r="62" transform="rotate(-90 77.5 77.5)"/><path class="preview-success-check" d="M48 78 L69 98 L108 55"/></svg>`;continue;
  }
  if(n.tag==='ui-icon'){
   const name=catalog.aliases[a.name]||a.name,tone=a.tone||'default',file=path.join(mini,`assets/ui/icons/${name}-${tone}.svg`);
   const size=a.size||'22px';html+=`<img class="icon" width="${parseInt(size)}" height="${parseInt(size)}" src="data:image/svg+xml;base64,${fs.readFileSync(file).toString('base64')}">`;continue;
  }
  if(n.tag==='image'&&a.src?.startsWith('/assets/')){
   const file=path.join(mini,a.src),mime=file.endsWith('.svg')?'image/svg+xml':'image/png';
   html+=`<img class="${interpolate(a.class||'',c)}" style="object-fit:contain" src="data:${mime};base64,${fs.readFileSync(file).toString('base64')}">`;continue;
  }
  const tag={view:'div',text:'span',block:'section',switch:'span',canvas:'div'}[n.tag]||n.tag;
  let attr='';for(const k of ['class','style','placeholder','value','type','maxlength'])if(k in a)attr+=` ${k}="${interpolate(a[k],c)}"`;
  if(a.disabled&&condition(a.disabled,c))attr+=' disabled';
  if(n.tag==='switch')attr+=' class="switch"';
  if(n.tag==='block')attr+=' style="display:contents"';
  html+=`<${tag}${attr}>${render(n.children,c)}</${tag}>`;
 }
 return html;
}
const tokensCss=fs.readFileSync(path.join(mini,'styles/tokens.wxss'),'utf8').replace('page,.token-scope','html');
const globalCss=fs.readFileSync(path.join(mini,'app.wxss'),'utf8').replace(/@import[^;]+;/g,'').replace(/\bpage\b/g,'body').replaceAll('view,','div,').replaceAll('image,','img,');
const pageCss=fs.readFileSync(path.join(source,'index.wxss'),'utf8').replace(/^page\{/gm,'body{').replaceAll('>view','>div').replaceAll(' view',' div').replaceAll(' text',' span').replaceAll('>text','>span').replaceAll('ui-icon','img.icon');
const shim=`.round-tabs{scrollbar-width:none}.round-tabs::-webkit-scrollbar{display:none}.preview-success-ring,.preview-success-check{fill:none;stroke:#245D50;stroke-linecap:round;stroke-linejoin:round}.preview-success-ring{stroke-width:5;stroke-dasharray:390;stroke-dashoffset:390;animation:preview-draw .85s ease-out forwards}.preview-success-check{stroke-width:7;stroke-dasharray:88;stroke-dashoffset:88;animation:preview-draw .55s .58s ease-out forwards}@keyframes preview-draw{to{stroke-dashoffset:0}}*{box-sizing:border-box}body{margin:0}button{font-family:inherit;border:0;cursor:pointer}input,textarea{font-family:inherit;box-sizing:border-box}textarea{resize:none}header{height:56px;display:flex;align-items:center;justify-content:center;position:sticky;top:0;background:var(--ui-bg);border-bottom:1px solid var(--ui-line-soft);z-index:10;font-size:18px}.back{position:absolute;left:12px;font-size:24px;color:var(--ui-green)}.capsule{position:absolute;right:8px;border:1px solid var(--ui-line);border-radius:18px;font-size:13px;padding:4px 8px;background:#fff}.icon{display:inline-block;flex:none;vertical-align:middle}.switch{display:block;width:48px;height:28px;border-radius:20px;background:var(--ui-line);flex:none}.switch:after{content:'';display:block;width:24px;height:24px;border-radius:50%;background:white;margin:2px}.signature-area{min-height:510px}.signature-canvas{pointer-events:none}`;
const screens=Object.keys(data.titles);
for(const screen of screens){
 const c={...data,screen};
 if(screen==='create')c.form={...data.form,name:'',description:'',names:''};
 fs.writeFileSync(path.join(dir,screen+'.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${c.titles[screen]}</title><style>${tokensCss}${globalCss}${pageCss}${shim}</style><body>${render(tree.children,c)}</body></html>`);
}
// Two home states for layout review; fixtures never write business data.
for(const empty of [false,true]){
 const c={...data,screen:'home',filter:'all',items:empty?[]:[
  {...item,id:'preview-1',name:'AI 学习培训',signed:0,total:6,rate:0,round:2},
  {...item,id:'preview-2',name:'市区实践活动',type:'single',date:'2026/11/21 09:00',signed:8,total:15,rate:53},
  {...item,id:'preview-3',name:'AI 学习培训',date:'2026/11/21 09:00',ended:true,signed:19,total:20,rate:95}
 ]};
 fs.writeFileSync(path.join(dir,empty?'home-empty.html':'home-list.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>签到统计助手</title><style>${tokensCss}${globalCss}${pageCss}${shim}</style><body>${render(tree.children,c)}</body></html>`);
}
for(const type of ['single','multi']){
 const c={...data,screen:'create',form:{type,name:'',names:'',points:'0'}};
 fs.writeFileSync(path.join(dir,'create-'+type+'.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokensCss}${globalCss}${pageCss}${shim}</style><body>${render(tree.children,c)}</body></html>`);
}
// Statistics examples use real offline domain reports for all three layouts.
for(let round=2;round<=8;round++){
 const live=command('checkin.get',{checkinId:item.id});command('checkin.round',{checkinId:item.id,revision:live.revision});
 command('checkin.sign',{checkinId:item.id,personId:item.people[0].id,round,signatureRatio:.6,strokes:[[[.1,.2],[.3,.7]]]});
}
const multi=command('checkin.get',{checkinId:item.id});
for(const mode of ['total','round','single']){
 const round=mode==='total'?'all':8,report=command('checkin.report',{checkinId:item.id,round});report.rate=Math.round(report.signed/report.total*100);
 const c={...data,screen:'stats',current:{...multi,type:mode==='single'?'single':'multi'},report,reportPeople:report.people.map(p=>({...p,time:p.signedAt?'2026/11/21 09:30':''})),roundTabs:[{number:'all',label:'总计'},...multi.rounds.slice().reverse().map(r=>({number:r.number,label:'第 '+r.number+' 轮'}))]};
 fs.writeFileSync(path.join(dir,'stats-'+mode+'.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokensCss}${globalCss}${pageCss}${shim}</style><body>${render(tree.children,c)}</body></html>`);
}
{
 const c={...data,screen:'onsite',searchOpen:true};
 fs.writeFileSync(path.join(dir,'onsite-search.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokensCss}${globalCss}${pageCss}${shim}</style><body>${render(tree.children,c)}</body></html>`);
}
const cards=screens.map((screen,i)=>`<article><h2>${String(i+1).padStart(2,'0')} · ${data.titles[screen]}</h2><iframe title="${data.titles[screen]}" src="${screen}.html"></iframe></article>`).join('');
fs.writeFileSync(path.join(dir,'index.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>签到统计助手 · 共创基线 UI 预览</title><style>*{box-sizing:border-box}body{margin:0;background:#EAEDE6;color:#263B37;font-family:-apple-system,'PingFang SC',sans-serif;padding:32px}h1{font-size:26px;margin:0 0 10px}p{font-size:15px;color:#65736B;margin:0 0 28px}.grid{display:grid;grid-template-columns:repeat(3,390px);gap:28px 24px}h2{font-size:16px;margin:0 0 12px}iframe{width:390px;height:844px;border:1px solid #DDE3DA;border-radius:16px;background:#FBF9F5;display:block}</style><h1>签到统计助手 · 共创基线</h1><p>保留现有结构与流程 · 暖白 / 松绿 / 白色表面 · 浏览器静态预览，非真机截图；离线样例仅用于预览，运行小程序使用真实数据</p><div class="grid">${cards}</div></html>`);
console.log('Generated '+screens.length+' screens in '+dir);
