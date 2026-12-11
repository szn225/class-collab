import { homeEntrySettings, presentationDefaults, validateHomeEntries, validateScreenThemes } from './presentation'
import { executeLottery, LOTTERY_READS, replayLottery } from './lottery'
import { executeIncentive, INCENTIVE_READS, incentiveProjectsFor, replayIncentive, syncCheckin } from './incentive'
import { pointRule, toolPointActions } from './point-rules'
import { executeCheckin, CHECKIN_READS } from './checkin'
import { writingMessages } from './writing-input'
import { layoutDefaults } from './layout'
import { billingDefaults, quoteBilling, settlement, pointUnits } from './billing'
import { ADMIN_READ_COMMANDS, adminRead } from './admin'
import { articleForRole, imageDefaults, imageLimits, State, Row, id, token, hash, ensure, text, userView, activeTask, audit, rate, record, member, manage, writable, activityView, articleChanged, AppError } from './model'
function stableShareToken(a:Row,cachedToken?:unknown){if(!a.shareToken){a.shareToken=typeof cachedToken==='string'&&a.shareHash===hash(cachedToken)?cachedToken:token()}if(!a.shareHash)a.shareHash=hash(a.shareToken);return a.shareToken}
function aiConfig(s:State){
 const {homeEntries,screenThemes,...config}=s.config
 return config
}
function writingPreferences(value:unknown){
 ensure(value&&typeof value==='object'&&!Array.isArray(value),'生成要求格式无效')
 const {length,tone,focus}=value as Row
 ensure([500,800,1200].includes(length),'篇幅选项无效')
 ensure(['自然温暖','正式纪实','轻松活泼'].includes(tone),'语气选项无效')
 return {length,tone,focus:text(focus,500)}
}
export interface Context { now:number; sessionHash?:string; identity?:string; sessionToken?:string; adminLogin?:boolean; source?:string }
export function authenticate(s:State,c:Context,admin=false) {
 const session=s.sessions.find(x=>x.hash===c.sessionHash&&x.expires>c.now&&!x.revoked&&x.admin===admin)
 ensure(session,'请重新登录',401,'LOGIN');
 if(admin)return {id:session.userId,admin:true}
 const u=s.users.find(x=>x.id===session.userId);ensure(u&&u.state==='active','账号不可用',403,'DISABLED');return u
}
export function execute(s:State,command:string,b:Row,c:Context):any {
 const now=c.now
 if(command==='public.home.entries'){
  const entries=homeEntrySettings(s)
  // 旧版小程序会在配置缺失时默认显示成绩入口。
  return {entries:b.formatVersion===2?entries:[...entries,{id:'grades',visible:false}]}
 }
 if(command==='auth.login'||command==='auth.h5Login') {
  ensure(c.identity&&c.sessionToken,'身份验证失败',401)
  rate(s,'login:'+c.source,30,3600000,now)
  let u=s.users.find(x=>x.identity===c.identity)
  if(!u){u={id:id(),identity:c.identity,name:'',state:'active',balance:0,frozen:0,createdAt:now,aiPaused:false,giftClaimed:true};s.users.push(u);record(s,u,s.config.gift,0,'gift','gift:'+u.id,now,'新用户一次性赠点')}
  ensure(u.state==='active','账号已停用',403);s.sessions=s.sessions.filter(x=>x.expires>now)
  s.sessions.push({hash:hash(c.sessionToken),userId:u.id,admin:false,expires:now+30*86400000})
  return {token:c.sessionToken,user:userView(u)}
 }
 if(command==='admin.login') {
  ensure(c.adminLogin&&c.sessionToken,'管理员登录失败',401);rate(s,'admin-login:'+c.source,8,3600000,now)
  s.sessions.push({hash:hash(c.sessionToken),userId:'platform-admin',admin:true,expires:now+8*3600000});audit(s,'platform-admin','login','platform','管理员登录',now);return {token:c.sessionToken}
 }
 const admin=command.startsWith('admin.');const u=authenticate(s,c,admin)
 if(command==='lottery.close'||command.startsWith('lottery.legacy.'))throw new AppError('接口不存在',404)
 if(command==='checkin.lottery.save')throw new AppError('请从小程序的现场抽奖助手设置奖项',410,'LOTTERY_MOVED')
 if(command==='auth.logout'||command==='admin.logout'){s.sessions=s.sessions.filter(x=>x.hash!==c.sessionHash);return {loggedOut:true}}
 if(command==='me')return userView(u)
 // Mutating requests are deduplicated in the same transaction as their effect.
 const readOnly=['account.summary','account.articles','me','activities.list','activity.get','invite.preview','members.list','materials.list','materials.preview','articles.list','article.get','tasks.get','points.list','service.capabilities',...ADMIN_READ_COMMANDS,...CHECKIN_READS,...INCENTIVE_READS,...LOTTERY_READS]
 const mutation=!readOnly.includes(command)
 let requestKey=''
 if(mutation){ensure(typeof b.requestId==='string'&&/^[a-zA-Z0-9_-]{12,100}$/.test(b.requestId),'缺少有效操作标识');requestKey=u.id+':'+command+':'+b.requestId;const old=s.requests.find(x=>x.key===requestKey);if(old){ensure(old.bodyHash===hash(JSON.stringify(b)),'重复请求参数不同',409);if(command.startsWith('lottery.'))return replayLottery(s,command,old.result,u);if(command.startsWith('incentive.'))return replayIncentive(s,old.result,u);if(command.startsWith('checkin.')){ensure(!old.result?.revokedCheckinId,'该签到记录已撤销，请重新签到',409,'CHECKIN_SIGNED');ensure(!old.result?.deletedCheckinId,'签到项已清除',404,'CHECKIN_NOT_FOUND');if(command==='checkin.delete'&&old.result?.deleted){ensure(old.result.ownerId===u.id,'没有清除权限',403,'CHECKIN_FORBIDDEN');return old.result}}if(command.startsWith('checkin.')&&command!=='checkin.create'){const itemId=b.checkinId||old.result.id;const checkin=s.checkins?.find(x=>x.id===itemId);ensure(checkin?.members.some((m:Row)=>m.userId===u.id&&!m.removed),'没有签到管理权限',403,'CHECKIN_FORBIDDEN')}return old.result}}
 const run=():any=>{
 if(command.startsWith('lottery.'))return executeLottery(s,command,b,u,now)
 if(command.startsWith('incentive.'))return executeIncentive(s,command,b,u,now)
 if(command.startsWith('checkin.')){
  const result=executeCheckin(s,command,b,u,now)
  if(mutation)syncCheckin(s,command,b,result,u,now)
  return result
 }
 if(admin)return adminCommand(s,command,b,c,u)
 if(command==='service.capabilities')return {checkin:true,checkinCreatePoints:pointRule(s,'checkinCreate').price,incentive:true,checkinPdf:true,aiLayout:true,bundledGeneration:true,wholePointBilling:true,profileAvatar:true,automaticMemberReading:true,publicArticleReader:true,explicitMaterialSelection:true,configurableActivityImages:true,version:'2026-11-23.1'}
 if(command==='profile.avatar.prepare'){
  rate(s,'avatar:'+u.id,10,3600000,now)
  const size=Number(b.size);ensure(Number.isSafeInteger(size)&&size>0&&size<=1048576,'头像不能超过 1 MB');ensure(['image/jpeg','image/png','image/webp'].includes(b.mime),'仅支持 JPEG、PNG、WebP 头像')
  const reservations=s.uploads.filter(x=>!x.deleted&&(x.used||x.expires>now)),bytes=(items:Row[])=>items.reduce((n,x)=>n+x.size,0)
  ensure(bytes(reservations.filter(x=>x.userId===u.id))+size<=s.config.maxUserStorageBytes,'个人图片容量已满');ensure(bytes(reservations)+size<=s.config.maxPlatformStorageBytes,'平台图片容量暂不足')
  const upload={id:id(),purpose:'avatar',activityId:null,userId:u.id,path:`profiles/${u.id}/${id()}.${b.mime==='image/png'?'png':b.mime==='image/webp'?'webp':'jpg'}`,size,mime:b.mime,complete:false,used:false,expires:now+7200000};s.uploads.push(upload);return upload
 }
 if(command==='profile.avatar.complete'){
  const upload=s.uploads.find(x=>x.id===b.uploadId&&x.purpose==='avatar'&&x.userId===u.id&&!x.deleted&&x.expires>now);ensure(upload,'头像凭证已失效，请重新选择',409,'AVATAR_EXPIRED');upload.complete=true;return {id:upload.id}
 }
 if(command==='profile.update'){
  ensure(b.name!==undefined||b.avatarUploadId!==undefined||b.profileSetupDone===true,'请填写个人资料')
  if(b.name!==undefined)u.name=text(b.name,30,true)
  if(b.avatarUploadId!==undefined){
   const upload=s.uploads.find(x=>x.id===b.avatarUploadId&&x.purpose==='avatar'&&x.userId===u.id&&x.complete&&!x.deleted&&(x.expires>now||x.used&&x.path===u.avatarPath));ensure(upload,'头像尚未上传完成或已失效，请重新选择',409)
   const old=s.uploads.find(x=>x.path===u.avatarPath&&x.purpose==='avatar'&&x.userId===u.id)
   if(old&&old.id!==upload.id){old.used=false;old.expires=now+3600000}
   upload.complete=true;upload.used=true;u.avatarPath=upload.path
  }
  if(b.profileSetupDone===true)u.profileSetupDone=true
  return userView(u)
 }
 if(command==='points.list')return {user:userView(u),items:s.ledger.filter(x=>x.userId===u.id).slice().reverse().slice(Number(b.offset)||0,(Number(b.offset)||0)+30)}
 if(command==='account.summary')return {
  user:userView(u),
  checkinCount:(s.checkins||[]).filter(a=>a.members.some((m:Row)=>m.userId===u.id&&!m.removed)).length,
  incentiveCount:incentiveProjectsFor(s,u).length,
  lotteryCount:(s.lotteries??[]).filter(a=>a.ownerId===u.id).length,
  articleCount:s.activities.filter(a=>a.members.some((m:Row)=>m.userId===u.id&&!m.removed)&&
    a.versions.some((v:Row)=>v.id===a.finalId&&v.status==='final')).length
 }
 if(command==='account.articles')return s.activities.flatMap(a=>{const m=a.members.find((m:Row)=>m.userId===u.id&&!m.removed),v=m?a.versions.find((v:Row)=>v.id===a.finalId&&v.status==='final'):null;if(!m||!v)return [];return [{activityId:a.id,activityName:a.name,title:v.title,revision:v.revision,status:v.status}]}).reverse()
 if(command==='activities.list')return s.activities.filter(a=>a.members.some((m:Row)=>m.userId===u.id&&!m.removed)).map(a=>activityView(a,u.id,s)).reverse()
 if(command==='activity.create'){
  ensure(u.name,'请先填写显示姓名');rate(s,'create:'+u.id,5,3600000,now);ensure(s.activities.filter(a=>a.ownerId===u.id).length<s.config.maxActivities,'活动数量达到上限')
  const a={id:id(),name:text(b.name,80,true),description:text(b.description,2000),...(b.writingPreferences===undefined?{}:{writingPreferences:writingPreferences(b.writingPreferences)}),announcement:'',ownerId:u.id,status:'collecting',createdAt:now,revision:1,
   inviteCode:newInvite(s),aiPaused:false,members:[{userId:u.id,role:'owner',ai:true,joinedAt:now}],materials:[],versions:[],finalId:null,shareHash:null,shareVersion:null}
  s.activities.push(a);return activityView(a,u.id,s)
 }
 if(command==='invite.preview'||command==='activity.join'){
  rate(s,'invite:'+u.id,30,3600000,now);const a=s.activities.find(x=>x.inviteCode===b.inviteCode);ensure(a,'邀请不存在或已失效',404,'INVITE')
  const m=a.members.find((m:Row)=>m.userId===u.id),joined=!!m&&!m.removed
  if(command==='invite.preview')return {ownerName:s.users.find(x=>x.id===a.ownerId)?.name||'微信用户',id:a.id,name:a.name,description:a.description,status:a.status,joined,requiresManualCode:!!m?.removed&&b.entry!=='manual',memberCount:a.members.filter((m:Row)=>!m.removed).length}
  ensure(!m?.removed||b.entry==='manual','你已被移出该活动，请联系管理员获取邀请码，在小程序中手动输入后重新加入',409,'REJOIN_CODE_REQUIRED');ensure(u.name,'请先填写显示姓名');if(!joined){writable(a);if(m){Object.assign(m,{removed:false,role:'participant',ai:false,joinedAt:now});audit(s,u.id,'activity.rejoin',a.id,'手动输入邀请码重新加入',now)}else a.members.push({userId:u.id,role:'participant',ai:false,joinedAt:now})}return activityView(a,u.id,s)
 }
 const a=s.activities.find(x=>x.id===b.activityId);ensure(a,'活动不存在',404);const m=member(a,u.id)
 if(command==='activity.delete'){
  manage(a,u.id,true);ensure(b.confirm===true,'请再次确认删除活动',400);ensure(!s.tasks.some(t=>t.activityId===a.id&&activeTask(t)),'活动有生成任务正在处理，请完成后再删除',409,'TASK_BUSY');s.activities=s.activities.filter(x=>x.id!==a.id);s.quotes=s.quotes.filter(x=>x.activityId!==a.id);s.cache=s.cache.filter(x=>x.activityId!==a.id);for(const upload of s.uploads)if(upload.activityId===a.id&&!upload.deleted){upload.used=false;upload.expires=now-1}for(const task of s.tasks)if(task.activityId===a.id){delete task.input;delete task.snapshot;task.results={}}audit(s,u.id,command,a.id,'发起人确认删除活动',now);return {deleted:true}
 }
 if(command==='activity.get')return activityView(a,u.id,s)
 if(command==='activity.update'){
  manage(a,u.id);if(b.status!==undefined){manage(a,u.id,true);ensure(['collecting','paused','archived'].includes(b.status),'状态无效');a.status=b.status}
  if(b.name!==undefined||b.description!==undefined||b.announcement!==undefined||b.writingPreferences!==undefined){writable(a);if(b.name!==undefined)a.name=text(b.name,80,true);if(b.description!==undefined)a.description=text(b.description,2000);if(b.announcement!==undefined)a.announcement=text(b.announcement,1000);if(b.writingPreferences!==undefined)a.writingPreferences=writingPreferences(b.writingPreferences);a.revision++}
  return activityView(a,u.id,s)
 }
 if(command==='invite.reset'){manage(a,u.id,true);writable(a);a.inviteCode=newInvite(s);audit(s,u.id,command,a.id,'重置邀请',now);return {inviteCode:a.inviteCode}}
 if(command==='members.list')return a.members.filter((x:Row)=>!x.removed).map((x:Row)=>({userId:x.userId,name:s.users.find(y=>y.id===x.userId)?.name||'待认领成员',avatarPath:s.users.find(y=>y.id===x.userId)?.avatarPath,role:x.role,ai:x.ai,joinedAt:x.joinedAt}))
 if(command==='member.update'){
  manage(a,u.id,true);writable(a);const target=a.members.find((x:Row)=>x.userId===b.userId);ensure(target&&target.role!=='owner','不能修改发起人');
  if(b.remove===true){target.removed=true;target.ai=false}else{ensure(['participant','collaborator'].includes(b.role),'成员角色无效');target.role=b.role;target.ai=b.role==='collaborator'&&b.ai===true;target.removed=false}
  audit(s,u.id,command,b.userId,'活动角色或授权变更',now);return {updated:true}
 }
 if(command==='materials.list'){
  const all=a.materials.filter((x:Row)=>!x.withdrawn);const offset=Math.max(0,Number(b.offset)||0);ensure(offset<100000,'分页无效');const items=all.slice(Math.max(0,all.length-offset-30),all.length-offset)
  return {items:items.map((x:Row)=>({...x,avatarPath:s.users.find(u=>u.id===x.userId)?.avatarPath,images:x.images.map((path:string)=>({path})),state:m.role==='participant'?undefined:x.state})),hasMore:all.length>offset+30,revision:a.revision}
 }
 if(command==='materials.preview'){
  const material=a.materials.find((item:Row)=>item.id===b.materialId&&!item.withdrawn)
  ensure(material,'资料不存在或已撤回',404)
  return {images:material.images.map((path:string)=>({path}))}
 }
 if(command==='upload.prepare'){
  ensure(a.status==='collecting','当前活动不接受新资料',409);rate(s,'upload:'+u.id,60,3600000,now)
  const size=Number(b.size);ensure(Number.isSafeInteger(size)&&size>0&&size<=s.config.maxImageBytes,'图片大小超限');ensure(['image/jpeg','image/png','image/webp'].includes(b.mime),'仅支持 JPEG、PNG、WebP 图片')
  const reservations=s.uploads.filter(x=>!x.deleted&&(x.used||x.expires>now));ensure(reservations.filter(x=>x.activityId===a.id).length<imageLimits(s).maxActivityImages,`每个活动最多上传${imageLimits(s).maxActivityImages}张图片，上传中的图片也占用名额`,409,'ACTIVITY_IMAGE_LIMIT');const bytes=(items:Row[])=>items.reduce((n,x)=>n+(x.used?x.size:s.config.maxImageBytes),0);ensure(bytes(reservations.filter(x=>x.activityId===a.id))+s.config.maxImageBytes<=s.config.maxStorageBytes,'活动图片容量已满');ensure(bytes(reservations.filter(x=>x.userId===u.id))+s.config.maxImageBytes<=s.config.maxUserStorageBytes,'个人图片容量已满');ensure(bytes(reservations)+s.config.maxImageBytes<=s.config.maxPlatformStorageBytes,'平台图片容量暂不足')
  const upload={id:id(),activityId:a.id,userId:u.id,path:`${a.id}/${id()}.${b.mime==='image/png'?'png':b.mime==='image/webp'?'webp':'jpg'}`,size,mime:b.mime,complete:false,used:false,expires:now+7200000};s.uploads.push(upload);return upload
 }
 if(command==='upload.complete'){const upload=s.uploads.find(x=>x.id===b.uploadId&&x.userId===u.id&&x.activityId===a.id&&!x.deleted);ensure(upload&&upload.expires>now,'上传凭证已失效');ensure(a.status==='collecting','活动已暂停，资料尚未提交',409);upload.complete=true;return {id:upload.id,path:upload.path}}
 if(command==='material.send'){
  ensure(a.status==='collecting','当前活动不接受新资料',409);rate(s,'send:'+u.id,120,3600000,now);ensure(a.materials.length<s.config.maxMaterials,'资料数量达到上限')
  const content=text(b.text,s.config.maxText);ensure(Array.isArray(b.uploadIds)&&b.uploadIds.length<=imageLimits(s).maxImages,`每次最多上传${imageLimits(s).maxImages}张图片`);ensure(new Set(b.uploadIds).size===b.uploadIds.length,'图片重复')
  const uploads=b.uploadIds.map((uploadId:string)=>{const f=s.uploads.find(x=>x.id===uploadId&&x.activityId===a.id&&x.userId===u.id&&x.complete&&!x.used&&!x.deleted&&x.expires>now);ensure(f,'图片不可用，请重新选择');return f})
  if(uploads.length)ensure(s.uploads.filter(x=>x.activityId===a.id&&!x.deleted&&x.used).length+uploads.length<=imageLimits(s).maxActivityImages,`每个活动最多上传${imageLimits(s).maxActivityImages}张图片`,409,'ACTIVITY_IMAGE_LIMIT')
  ensure(content||uploads.length,'请输入文字或图片');const item={id:id(),userId:u.id,name:u.name,text:content,images:uploads.map((x:Row)=>x.path),state:'auto',createdAt:now,withdrawn:false};a.materials.push(item);uploads.forEach((x:Row)=>{x.used=true;x.materialId=item.id});a.revision++;return {id:item.id}
 }
 if(command==='material.withdraw'){writable(a);const material=a.materials.find((x:Row)=>x.id===b.materialId);ensure(material&&material.userId===u.id,'只能撤回自己的资料',403);material.withdrawn=true;material.text='';material.images=[];a.revision++;return {withdrawn:true}}
 if(command==='materials.select'){manage(a,u.id);writable(a);ensure(['auto','include','exclude'].includes(b.state)&&Array.isArray(b.ids)&&b.ids.length<=500,'选材参数无效');for(const materialId of b.ids){const material=a.materials.find((x:Row)=>x.id===materialId&&!x.withdrawn);ensure(material,'资料已不存在');material.state=b.state}a.revision++;return {revision:a.revision}}
 if(command==='task.quote'&&b.kind==='layout'){
  aiPermission(s,a,u);rate(s,'quote:'+u.id,30,3600000,now)
  const article=a.versions[a.versions.length-1];ensure(article&&article.id===b.articleId,'文章已更新，请刷新后重新排版',409,'VERSION_CONFLICT')
  const config:Row={...billingDefaults,...layoutDefaults,...aiConfig(s),usageBillingEnabled:true};config.maxOutput=config.layoutMaxOutput;config.pointStep=1
  const snapshot={name:a.name,article:{title:article.title,body:article.body,images:article.images.map((x:Row)=>({path:x.path,caption:x.caption||''})),layout:article.layout?{summary:article.layout.summary}:undefined},materials:[]}
  const q:Row={id:id(),kind:'layout',activityId:a.id,userId:u.id,ownerId:a.ownerId,revision:a.revision,articleId:article.id,configVersion:s.config.billingVersion??s.config.version,config,createdAt:now,expires:now+300000,snapshot,visionEnabled:false,uncached:[],length:article.body.length,model:process.env.WRITING_MODEL||'deepseek-flash',focus:text(b.focus,500),price:0}
  const inputBound=Buffer.byteLength(JSON.stringify(snapshot),'utf8')+12000+article.images.length*5000
  q.costBoundCents=Math.max(1,Math.ceil((inputBound*config.writingInputCentsPerMillion+config.maxOutput*config.writingOutputCentsPerMillion)/1000000))
  Object.assign(q,quoteBilling(q,inputBound));s.quotes.push(q)
  return {id:q.id,kind:'layout',price:q.price,estimatedPoints:q.estimatedPoints,billingMode:q.billingMode,billingRates:q.billingRates,images:article.images.length,texts:1,balance:s.users.find(x=>x.id===a.ownerId)?.balance,expires:q.expires}
 }
 if(command==='task.quote'){
  ensure(b.kind===undefined||b.kind==='writing','任务类型无效');ensure(b.withLayout===undefined||typeof b.withLayout==='boolean','排版选项无效');ensure(b.billingVersion===undefined||b.billingVersion===1,'计费协议版本无效')
  aiPermission(s,a,u);ensure(b.tone===undefined||['自然温暖','正式纪实','轻松活泼'].includes(b.tone),'语气选项无效');rate(s,'quote:'+u.id,30,3600000,now);ensure(['smart','specified'].includes(b.mode),'选材方式无效');let materials:Row[]
  if(b.materialIds!==undefined){ensure(Array.isArray(b.materialIds)&&b.materialIds.length>0&&b.materialIds.length<=s.config.maxMaterials&&b.materialIds.every((id:unknown)=>typeof id==='string')&&new Set(b.materialIds).size===b.materialIds.length,'请选择有效资料');materials=a.materials.filter((x:Row)=>!x.withdrawn&&b.materialIds.includes(x.id));ensure(materials.length===b.materialIds.length,'所选资料已撤回或不存在，请重新选择',409)}else materials=a.materials.filter((x:Row)=>!x.withdrawn&&x.state!=='exclude'&&(b.mode==='smart'||x.state==='include'))
  ensure(materials.length,'没有可用资料，请先指定素材');const images=materials.flatMap((x:Row)=>x.images)
  ensure(images.length<=s.config.maxTaskImages,'图片超出本次任务上限，请调整选材');ensure(materials.reduce((n:number,x:Row)=>n+x.text.length,0)<=s.config.maxInput,'文字超出单次上限，请调整选材')
  const visionEnabled=s.config.visionEnabled===true;ensure(visionEnabled||!images.length||materials.some((x:Row)=>x.text.trim())||a.description.trim(),'暂未启用识图，请补充活动说明或图片文字说明');const uncached=visionEnabled?images.filter((p:string)=>!s.cache.some(x=>x.path===p&&x.activityId===a.id&&x.model===process.env.VISION_MODEL)):[];const price=s.config.writing+uncached.length*s.config.perImage
  const q:Row={id:id(),withLayout:b.withLayout===true,activityId:a.id,userId:u.id,ownerId:a.ownerId,revision:a.revision,configVersion:s.config.billingVersion??s.config.version,config:{...billingDefaults,...layoutDefaults,...structuredClone(aiConfig(s)),usageBillingEnabled:b.withLayout===true||b.billingVersion===1||s.config.usageBillingEnabled===true,pointStep:1},price,createdAt:now,expires:now+300000,
   snapshot:{name:a.name,description:a.description,materials:structuredClone(materials)},visionEnabled,uncached,mode:b.mode,length:Math.min(1500,Math.max(300,Number(b.length)||800)),tone:text(b.tone,30)||'自然温暖',focus:text(b.focus,500),model:process.env.WRITING_MODEL||'deepseek-flash',visionModel:process.env.VISION_MODEL||''}
  const descriptions:Record<string,string>={};for(const path of images){const cached=s.cache.find(x=>x.path===path&&x.activityId===a.id&&x.model===q.visionModel);if(visionEnabled)descriptions[path]=cached?.description||'x'.repeat(2010)}
  const inputBound=Buffer.byteLength(JSON.stringify(writingMessages(q.snapshot,q.length,q.tone,q.focus,descriptions)),'utf8')+256;
  q.estimatedInputTokens=Math.ceil(Buffer.byteLength(JSON.stringify(writingMessages(q.snapshot,q.length,q.tone,q.focus,descriptions)),'utf8')/2);
  const history=s.tasks.filter(t=>t.stage==='succeeded'&&t.model===q.model&&t.length&&t.usage?.some((u:Row)=>u.kind==='writing'&&Number.isSafeInteger(u.completion_tokens))).slice(-20).map(t=>t.usage.filter((u:Row)=>u.kind==='writing').reduce((n:number,u:Row)=>n+u.completion_tokens,0)/t.length).sort((a:number,b:number)=>a-b);if(history.length>=3)q.estimatedOutputTokens=Math.ceil(q.length*Math.min(4,Math.max(.5,history[Math.floor(history.length/2)])));
  const costBoundCents=Math.max(1,Math.ceil((inputBound*s.config.writingInputCentsPerMillion+s.config.maxOutput*s.config.writingOutputCentsPerMillion)/1000000)+uncached.length*s.config.visionImageMaxCents);q.layoutInputBound=q.withLayout?q.length*9+12000+images.length*5000:0;Object.assign(q,{costBoundCents:costBoundCents+(q.withLayout?Math.ceil((q.layoutInputBound*s.config.writingInputCentsPerMillion+q.config.layoutMaxOutput*s.config.writingOutputCentsPerMillion)/1000000):0)});
  Object.assign(q,quoteBilling(q,inputBound));const plain=quoteBilling({...q,withLayout:false},inputBound),styled=quoteBilling({...q,withLayout:true,layoutInputBound:q.length*9+12000+images.length*5000},inputBound);const layoutExtraPoints=Math.max(0,(styled.estimatedPoints??q.price)-(plain.estimatedPoints??q.price));s.quotes.push(q);return {id:q.id,selectedMaterialIds:materials.map((x:Row)=>x.id),layoutExtraPoints,withLayout:q.withLayout,price:q.price,...('billingMode' in q?{billingMode:q.billingMode,estimatedPoints:q.estimatedPoints,billingRates:q.billingRates}:{}),images:images.length,visionEnabled,pendingImages:uncached.length,texts:materials.filter((x:Row)=>x.text).length,balance:s.users.find(x=>x.id===a.ownerId)?.balance,expires:q.expires}
 }
 if(command==='task.start'){
  aiPermission(s,a,u);const q=s.quotes.find(x=>x.id===b.quoteId&&x.activityId===a.id&&x.userId===u.id);ensure(q&&q.expires>now,'报价已过期，请重新确认',409,'QUOTE')
  const running=s.tasks.find(x=>x.activityId===a.id&&activeTask(x));if(running){ensure((running.kind||'writing')===(q.kind||'writing'),'活动已有另一类 AI 任务正在进行，请稍后再试',409,'TASK_BUSY');return taskView(running)}
  ensure(q.kind!=='layout'||a.versions[a.versions.length-1]?.id===q.articleId,'文章已更新，请重新确认排版',409,'QUOTE');
  ensure(q.revision===a.revision&&q.configVersion===(s.config.billingVersion??s.config.version),'素材或计价规则已变化，请重新确认',409,'QUOTE');ensure(s.config.confirmed&&s.config.enabled,'AI 服务尚未开放或已暂停',409,'AI_PAUSED')
  const owner=s.users.find(x=>x.id===a.ownerId)!;ensure(owner.state==='active'&&!owner.aiPaused,'发起人 AI 权限不可用',403)
  rate(s,'task:'+owner.id,s.config.dailyTasks,86400000,now)
  const today=day(now),month=today.slice(0,7),tasks=s.tasks;ensure(tasks.filter(x=>x.ownerId===owner.id&&activeTask(x)).length<s.config.maxUserConcurrent,'发起人有任务正在进行',409)
  ensure(tasks.filter(activeTask).length<s.config.maxPlatformConcurrent,'平台繁忙，请稍后重试',429)
  ensure(tasks.filter(x=>x.ownerId===owner.id&&day(x.createdAt)===today&&x.stage!=='failed').reduce((n,x)=>n+pointUnits(x.chargedPoints??x.price),0)+pointUnits(q.price)<=pointUnits(s.config.dailyPoints),'今日点数使用达到上限',429)
  const reserve=q.costBoundCents;ensure(reserve<=s.config.taskReserveCents,'本次输入超出单任务成本限额，请减少选材');const budget=(prefix:string)=>budgetUsage(s,prefix)
  ensure(budget(today)+reserve<=s.config.dailyBudget&&(s.config.monthlyBudget===0||budget(month)+reserve<=s.config.monthlyBudget),'平台 AI 预算不足，请稍后再试',429,'BUDGET')
  const task={...structuredClone(q),id:id(),quoteId:q.id,ownerId:a.ownerId,createdAt:now,stage:'queued',reserveCents:reserve,costCents:0,input:q.snapshot,usage:[],results:{},lease:null}
  record(s,owner,-q.price,q.price,'freeze',task.id,now,'AI 任务预扣');s.tasks.push(task);return taskView(task)
 }
 if(command==='tasks.get'){const task=s.tasks.find(x=>x.id===b.taskId&&x.activityId===a.id);ensure(task&&m.role!=='participant','任务不可访问',403);return taskView(task)}
 if(command==='articles.list'){ensure(m.role!=='participant','无版本管理权限',403);return a.versions.map((x:Row)=>({id:x.id,title:x.title,status:x.status,createdAt:x.createdAt,revision:x.revision}))}
 if(command==='article.get'){
  ensure(m.role!=='participant'||!b.versionId||b.versionId===a.finalId,'草稿仅发起人和协作者可见',403)
  const v=b.versionId?a.versions.find((x:Row)=>x.id===b.versionId):articleForRole(a,m.role);if(!v)return null
  return {...v,usedDetails:(v.usedIds||[]).map((mid:string)=>{const x=a.materials.find((x:Row)=>x.id===mid);return x?{id:x.id,name:x.name,text:x.text,withdrawn:x.withdrawn}:{id:mid,text:'资料已不可用'}}),changed:articleChanged(a,v),membersVisible:!!a.finalId,shareEnabled:!!a.shareHash,publishedUrl:a.publishedUrl,publishedAt:a.publishedAt,publishedVersion:a.publishedVersion}
 }
 if(command==='article.save'){
  manage(a,u.id);writable(a);const previous=a.versions[a.versions.length-1];ensure(previous&&previous.revision===b.revision,'文章已被其他管理者修改，请保留修改并刷新',409,'VERSION_CONFLICT')
  const images=Array.isArray(b.images)?b.images:[];ensure(images.length<=s.config.maxTaskImages,'配图数量超限');for(const img of images)ensure(previous.availableImages.includes(img.path),'只能使用当前版本可用图片')
  const v={...structuredClone(previous),layout:undefined,id:id(),title:text(b.title,160,true),body:text(b.body,15000,true),images:images.map((x:Row)=>({path:x.path,caption:text(x.caption,300)})),status:'draft',revision:previous.revision+1,createdAt:now,editorId:u.id};a.versions.push(v);return v
 }
 if(command==='article.restore'){
  manage(a,u.id);writable(a);const source=a.versions.find((x:Row)=>x.id===b.versionId);ensure(source,'版本不存在');const latest=a.versions[a.versions.length-1];ensure(latest.revision===b.revision,'文章已更新，请刷新',409,'VERSION_CONFLICT');const v={...structuredClone(source),id:id(),revision:latest.revision+1,status:'draft',createdAt:now,editorId:u.id};a.versions.push(v);return v
 }
 if(command==='article.finalizePublish'){
  manage(a,u.id);writable(a);const v=a.versions[a.versions.length-1];ensure(v&&v.revision===b.revision,'文章版本已更新，请刷新后重试',409,'VERSION_CONFLICT');v.status='final';v.reviewedRevision=a.revision;a.finalId=v.id;const secret=stableShareToken(a);a.shareVersion=v.id;a.publishedUrl='';a.publishedAt=now;a.publishedVersion=v.id;return {finalId:v.id,enabled:true,...(secret?{token:secret}:{})}
 }
 if(command==='article.finalize'){
  manage(a,u.id);writable(a);const v=a.versions[a.versions.length-1];ensure(v&&v.revision===b.revision,'文章版本已更新',409);ensure(b.reviewed===true,'请确认已核对事实与素材变化');v.status='final';v.reviewedRevision=a.revision;a.finalId=v.id;return {finalId:v.id}
 }
 if(command==='article.visibility'){manage(a,u.id);return {visible:!!a.finalId}}
 if(command==='article.shareLink'){manage(a,u.id);ensure(a.finalId,'请先定稿后分享');const secret=stableShareToken(a,b.cachedToken);if(!a.shareVersion)a.shareVersion=a.finalId;return {token:secret,enabled:true}}
 if(command==='article.share'){
  manage(a,u.id);if(b.enabled===false){a.shareHash=null;a.shareToken=null;a.shareVersion=null;return {enabled:false}}
  ensure(a.finalId,'请先定稿后分享');const secret=token();a.shareToken=secret;a.shareHash=hash(secret);a.shareVersion=a.finalId;return {token:secret,enabled:true}
 }
 if(command==='article.publish'){manage(a,u.id);writable(a);ensure(a.finalId,'请先定稿');const url=text(b.url,1000);ensure(!url||/^https:\/\/mp\.weixin\.qq\.com\//.test(url),'请填写有效公众号文章链接');a.publishedUrl=url;a.publishedAt=now;a.publishedVersion=a.finalId;return {published:true}}
 throw new AppError('操作不存在',404)
 }
 const result=run();if(mutation)s.requests.push({key:requestKey,bodyHash:hash(JSON.stringify(b)),result:command.startsWith('lottery.')?{id:result.id,ownerId:u.id}:result,at:now});return result
}
export function budgetUsage(s:State,prefix:string){return s.tasks.reduce((n,t)=>n+(activeTask(t)?t.reserveCents:day(t.finishedAt||t.createdAt).startsWith(prefix)?t.costCents||0:0),0)}
export function day(now:number){return new Date(now+8*3600000).toISOString().slice(0,10)}
function newInvite(s:State){for(let i=0;i<20;i++){const n=String(100000+parseInt(token().replace(/[^0-9]/g,'').slice(0,8)||'123456',10)%900000);if(!s.activities.some(x=>x.inviteCode===n))return n}throw new AppError('邀请码生成失败，请重试',503)}
function aiPermission(s:State,a:Row,u:Row){ensure(s.users.some(x=>x.id===a.ownerId&&x.state==='active'),'发起人身份尚未核验或账号不可用',403);const m=manage(a,u.id);writable(a);ensure(m.role==='owner'||m.ai,'请先获得发起人的 AI 消费授权',403);ensure(!u.aiPaused&&!a.aiPaused,'AI 权限已暂停',403)}
export function taskView(t:Row){return {id:t.id,activityId:t.activityId,stage:t.stage,kind:t.kind||'writing',withLayout:t.withLayout===true,phase:t.phase,resultVersionId:t.resultVersionId,price:t.price,billingMode:t.billingMode||'fixed',estimatedPoints:t.estimatedPoints,chargedPoints:t.chargedPoints,returnedPoints:t.returnedPoints,billingVerified:t.billingVerified,billingRates:t.billingRates,usageSummary:(t.usage||[]).map((x:Row)=>({kind:x.kind,inputTokens:x.prompt_tokens,outputTokens:x.completion_tokens})),createdAt:t.createdAt,error:t.error,usedIds:t.usedIds,omitted:t.omitted}}
function adminCommand(s:State,command:string,b:Row,c:Context,u:Row):any {
 const now=c.now,reason=()=>text(b.reason,1000,true)
 if(ADMIN_READ_COMMANDS.includes(command))return adminRead(s,command,b,now,prefix=>budgetUsage(s,prefix),day(now))
 if(command==='admin.points'){
  const target=s.users.find(x=>x.id===b.userId);ensure(target,'用户不存在',404);ensure(Number.isSafeInteger(b.delta)&&b.delta!==0,'点数须为非零整数');ensure(target.balance===b.expectedBalance,'余额已变化，请重新核对',409);const why=reason();record(s,target,b.delta,0,'adjust',b.requestId,now,why);audit(s,u.id,command,target.id,why,now);return userView(target)
 }
 if(command==='admin.user'){
  const target=s.users.find(x=>x.id===b.userId);ensure(target,'用户不存在',404);const why=reason();if(b.state!==undefined){ensure(['active','disabled'].includes(b.state),'状态无效');target.state=b.state}if(b.aiPaused!==undefined)target.aiPaused=b.aiPaused===true;audit(s,u.id,command,target.id,why,now);return userView(target)
 }
 if(command==='admin.activity'){const a=s.activities.find(x=>x.id===b.activityId);ensure(a,'活动不存在');a.aiPaused=b.aiPaused===true;audit(s,u.id,command,a.id,reason(),now);return {updated:true}}
 if(command==='admin.configure'){
  const why=reason();ensure(b.values&&typeof b.values==='object','配置参数无效');ensure(b.version===s.config.version,'配置已更新，请重新加载',409);const candidate:Row={...billingDefaults,...layoutDefaults,...imageDefaults,...presentationDefaults,...s.config,...imageLimits(s),homeEntries:homeEntrySettings(s)}
  for(const action of toolPointActions){
   const key=`${action}Points` as const
   candidate[key]=pointRule(s,action).price
   delete candidate[`${action}Enabled`]
  }
  for(const k of Object.keys(candidate)){if(k==='version'||k==='billingVersion')continue;if(b.values[k]===undefined)continue;if(k==='homeEntries'){candidate[k]=validateHomeEntries(b.values[k]);continue}if(k==='screenThemes'){candidate[k]=validateScreenThemes(b.values[k],s.config.screenThemes);continue}if(typeof candidate[k]==='boolean'){ensure(typeof b.values[k]==='boolean','配置类型无效');candidate[k]=b.values[k]}else{ensure(Number.isSafeInteger(b.values[k])&&b.values[k]>=0&&b.values[k]<=1000000000000,'配置数值无效');candidate[k]=b.values[k]}}
  ensure(candidate.maxTaskImages>0&&candidate.maxTaskImages<=30&&candidate.maxMaterials>0&&candidate.maxMaterials<=5000&&candidate.maxActivities>0&&candidate.maxActivities<=1000,'容量参数超出支持范围');
  ensure(candidate.maxImages>0&&candidate.maxImages<=3&&candidate.maxActivityImages>0&&candidate.maxImageBytes>0&&candidate.maxImageBytes<=10485760&&candidate.maxText>0&&candidate.maxInput>0&&candidate.maxOutput>0&&candidate.maxOutput<=8000,'输入限额超出支持范围')
  ensure(!candidate.enabled||candidate.writingInputCentsPerMillion>0&&candidate.writingOutputCentsPerMillion>0&&(!candidate.visionEnabled||candidate.visionImageMaxCents>0&&candidate.visionInputCentsPerMillion>0&&candidate.visionOutputCentsPerMillion>0),'开启前请填写供应商价格及图片成本上限');
  ensure(candidate.layoutMaxOutput>=2000&&candidate.layoutMaxOutput<=20000,'排版输出 token 上限须为 2000 至 20000');
  ensure(!candidate.usageBillingEnabled||candidate.pointsPerYuan>0&&candidate.pointsPerYuan<=100000&&candidate.serviceMarkupBps>=10000&&candidate.serviceMarkupBps<=100000&&candidate.writingCacheInputCentsPerMillion<=candidate.writingInputCentsPerMillion,'动态计价兑换比例或服务倍率无效');
  ensure(!candidate.enabled||candidate.confirmed&&candidate.dailyBudget>0&&candidate.taskReserveCents>0,'开启前请确认规则和成本预算');
  for(const action of toolPointActions){
   const key=`${action}Points` as const;
   if(pointRule(s,action).price!==candidate[key])(s.pointRuleChanges??={})[action]={actor:u.id,at:now};
  }
  s.configHistory.push({config:structuredClone(s.config),reason:why,actor:u.id,at:now});candidate.version++;
  const presentationOnly=Object.keys(b.values).every(key=>key==='homeEntries'||key==='screenThemes')
  candidate.billingVersion=presentationOnly?(s.config.billingVersion??s.config.version):candidate.version;
  s.config=candidate;audit(s,u.id,command,String(candidate.version),why,now);return candidate
 }
 if(command==='admin.resolve'){
  const t=s.tasks.find(x=>x.id===b.taskId);ensure(t&&t.stage==='review','任务不是待核实状态');const why=reason();ensure(['failed','delivered'].includes(b.outcome),'核实结果无效');if(b.outcome==='delivered')ensure(t.results?.body,'尚无可恢复结果，请先核对供应商记录');
  if(b.outcome==='failed')finishFailure(s,t,now,'人工核实后退还冻结点数');else completeTask(s,t,now);audit(s,u.id,command,t.id,why,now);return taskView(t)
 }
 throw new AppError('管理操作不存在',404)
}
export function finishFailure(s:State,t:Row,now:number,error:string){if(['failed','succeeded'].includes(t.stage))return;const owner=s.users.find(u=>u.id===t.ownerId)!;record(s,owner,t.price,-t.price,'refund',t.id,now,error);t.stage='failed';t.error=error;t.finishedAt=now;t.lease=null}
export function completeTask(s:State,t:Row,now:number){
 if(t.stage==='succeeded')return;ensure(t.results?.body,'缺少完整草稿');ensure(!t.withLayout||t.results?.layout?.html,'AI 美化尚未完成，不能结算');const a=s.activities.find(x=>x.id===t.activityId)!;const previous=a.versions[a.versions.length-1];
 let v:Row
 if(t.kind==='layout'){
  const source=a.versions.find((x:Row)=>x.id===t.articleId)
  ensure(source&&previous?.id===source.id,'文章在排版期间已修改，原文已保留，请重新排版',409,'VERSION_CONFLICT')
  ensure(t.results.layout?.html,'缺少完整排版',502,'LAYOUT_INVALID')
  v={...structuredClone(source),id:id(),taskId:t.id,layout:t.results.layout,status:'draft',revision:previous.revision+1,createdAt:now}
 }else{
  const paths=t.input.materials.flatMap((m:Row)=>m.images);const images=(t.results.images||paths).map((path:string)=>({path,caption:''}))
  v={id:id(),taskId:t.id,title:t.results.title,body:t.results.body,layout:t.results.layout,images,availableImages:paths,status:'draft',revision:(previous?.revision||0)+1,sourceRevision:t.revision,createdAt:now,usedIds:t.usedIds||t.input.materials.map((m:Row)=>m.id),omitted:t.omitted||[]}
 }
 a.versions.push(v);t.resultVersionId=v.id
 const owner=s.users.find(u=>u.id===t.ownerId)!;const bill=settlement(t);record(s,owner,bill.returnedPoints,-t.price,'settle',t.id,now,t.billingMode==='usage'?`按实际用量结算 ${bill.chargedPoints} 点，退回 ${bill.returnedPoints} 点${bill.billingVerified?'':'；用量未核实，由平台承担'}`:'已交付完整草稿');Object.assign(t,bill);t.stage='succeeded';t.finishedAt=now;t.lease=null
}
