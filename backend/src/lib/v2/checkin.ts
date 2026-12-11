import { executeLotteryManagement } from './checkin-lottery'
import { repairCheckinHistory } from './incentive'
import { randomInt } from 'node:crypto'
import { State, Row, ensure, text, id, record, audit } from './model'
import { confirmPointRule, pointRule } from './point-rules'
export const CHECKIN_READS=['checkin.list','checkin.get','checkin.report','checkin.lottery.get','checkin.lottery.link']
function rows(s:State):Row[]{return s.checkins||[]}
function access(a:Row,u:Row,owner=false){ensure(a.members.some((m:Row)=>m.userId===u.id&&!m.removed&&(!owner||m.role==='owner')),'没有签到管理权限',403,'CHECKIN_FORBIDDEN')}
function currentRound(a:Row){return a.rounds[a.rounds.length-1]}
function roundOf(a:Row,n?:unknown){const r=n===undefined?currentRound(a):a.rounds.find((r:Row)=>r.number===n);ensure(r,'签到轮次不存在',404);return r}
function newCode(s:State,previous?:string):string{for(let i=0;i<100;i++){const code=String(randomInt(100000,1000000));if(code!==previous&&!rows(s).some(a=>a.code===code))return code}throw new Error('code allocation failed')}
function summary(a:Row,u:Row){const r=currentRound(a),signed=r.records.length,total=r.people.length;return {id:a.id,name:a.name,description:a.description,role:a.ownerId===u.id?'created':'managed',ended:a.ended,createdAt:a.createdAt,firstSignedAt:r.records.length?Math.min(...r.records.map((record:Row)=>record.signedAt)):null,round:r.number,points:a.points,total,signed,rate:total?Math.round(signed/total*100):0,screenEnabled:!!a.screenAccess,revision:a.revision}}
function peopleView(r:Row,includeSignatures=false){const records=new Map<string,Row>(r.records.map((rec:Row)=>[rec.personId,rec]));return r.people.map((p:Row)=>{const rec=records.get(p.id);return {...p,initial:p.name.slice(0,1),signed:!!rec,signedAt:rec?.signedAt,points:rec?.points||0,recordId:rec?.id,...(includeSignatures?{strokes:rec?.strokes,signatureRatio:rec?.signatureRatio}:{})}})}
function roundSummaries(a:Row){return a.rounds.map((r:Row)=>({number:r.number,startedAt:r.startedAt,closedAt:r.closedAt,total:r.people.length,signed:r.records.length}))}
function attendanceTotals(rounds:Row[]){
 const totals=new Map<string,{count:number;points:number}>()
 for(const round of rounds)for(const record of round.records){
  const total=totals.get(record.personId)??{count:0,points:0}
  total.count++
  total.points+=record.points
  totals.set(record.personId,total)
 }
 return totals
}
function detail(a:Row,u:Row){
 const totals=attendanceTotals(a.rounds)
 const people=peopleView(currentRound(a)).map((p:Row)=>({...p,attendanceCount:totals.get(p.id)?.count??0,attendancePoints:totals.get(p.id)?.points??0}))
 return {...summary(a,u),code:a.code,people,rounds:roundSummaries(a),members:a.members.filter((m:Row)=>!m.removed).map((m:Row)=>({...m})),owner:a.ownerId===u.id}
}
function names(value:unknown){ensure(Array.isArray(value)&&value.length>0&&value.length<=500,'请填写 1–500 名参与人员');const list=value.map(v=>text(v,40,true));ensure(new Set(list).size===list.length,'重名人员请加部门或编号区分');return list}
export function validateStrokes(value:unknown){ensure(Array.isArray(value)&&value.length>0&&value.length<=100,'请本人完成有效签字');let count=0;const strokes=value.map(stroke=>{ensure(Array.isArray(stroke)&&stroke.length>=2,'签字笔迹无效');count+=stroke.length;ensure(count<=2000,'签字笔迹过多，请清空后重新签字');return stroke.map(point=>{ensure(Array.isArray(point)&&point.length===2&&point.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1),'签字坐标无效');return point.map(n=>Math.round(n*10000)/10000)})});return strokes}
export function executeCheckin(s:State,command:string,b:Row,u:Row,now:number):any{
 if(command==='checkin.list')return {...pointRule(s,'checkinCreate'),viewer:{name:u.name,balance:u.balance},items:rows(s).filter(a=>a.members.some((m:Row)=>m.userId===u.id&&!m.removed)).map(a=>summary(a,u)).reverse()}
 if(command==='checkin.create'){
  ensure(u.name,'请先完善个人资料');const list=names(b.names),name=text(b.name,40,true),description=text(b.description,200),points=b.points;
  ensure(Number.isSafeInteger(points)&&points>=0&&points<=999,'签到积分需为 0–999 的整数');const price=confirmPointRule(s,'checkinCreate',b.confirmPrice,'CHECKIN_PRICE');ensure(rows(s).filter(a=>a.ownerId===u.id).length<100,'签到项数量达到上限');
  const key=id(),a={id:key,name,description,points,ownerId:u.id,code:newCode(s),createdAt:now,ended:false,revision:1,members:[{userId:u.id,name:u.name,role:'owner',joinedAt:now}],rounds:[{number:1,startedAt:now,people:list.map(name=>({id:id(),name})),records:[]}]};
  record(s,u,-price,0,'checkin_create',key,now,'创建签到项：'+name);(s.checkins??=[]).push(a);audit(s,u.id,command,key,'创建并扣除 '+price+' 点',now);return detail(a,u)
 }
 if(command==='checkin.join'){
  ensure(typeof b.code==='string'&&/^\d{6}$/.test(b.code),'请输入 6 位管理密码');const a=rows(s).find(a=>a.code===b.code);ensure(a,'管理密码无效或已更换',404,'CHECKIN_CODE');ensure(u.name,'请先完善个人资料');const existing=a.members.find((m:Row)=>m.userId===u.id);ensure(!existing?.removed,'你已被移出该签到项，请联系创建者',403,'CHECKIN_FORBIDDEN');if(!existing){ensure(a.members.filter((m:Row)=>!m.removed).length<30,'协同管理者数量达到上限');a.members.push({userId:u.id,name:u.name,role:'manager',joinedAt:now});a.revision++;audit(s,u.id,command,a.id,'通过密码加入协同管理',now)}return detail(a,u)
 }
 const a=rows(s).find(a=>a.id===b.checkinId);ensure(a,'签到项不存在',404,'CHECKIN_NOT_FOUND');access(a,u);
 if(command.startsWith('checkin.lottery.'))return executeLotteryManagement(s,a,command,b,u,now)
 if(command==='checkin.delete'){
  ensure(a.ownerId===u.id,'只有创建者可以清除本项目',403,'CHECKIN_FORBIDDEN');
  ensure(b.revision===a.revision,'签到项已更新，请刷新后重新确认清除',409,'CHECKIN_CONFLICT');
  ensure(b.confirmDelete===true,'请再次确认清除本项目',400,'CHECKIN_CONFIRM');
  repairCheckinHistory(s,(s.incentives??[]).filter(activity=>activity.checkinId===a.id));
  s.checkins=rows(s).filter(item=>item.id!==a.id);
  if(s.checkinScreens)s.checkinScreens=s.checkinScreens.filter(screen=>screen.projectId!==a.id);
  // Receipts can contain rosters. Remove their project data while retaining
  // operation hashes, so delayed create/sign retries cannot disclose or recreate it.
  for(const receipt of s.requests){if(receipt.result?.id===a.id||receipt.result?.item?.id===a.id)receipt.result={deletedCheckinId:a.id}}
  audit(s,u.id,command,a.id,'创建者永久清除签到项目',now);
  return {id:a.id,deleted:true,ownerId:u.id}
 }
 if(command==='checkin.get'){
  if(b.rosterOnly===true){
   access(a,u,true)
   return {name:a.name,owner:true,names:currentRound(a).people.map((person:Row)=>person.name)}
  }
  if(b.ifRevision===a.revision)return {id:a.id,revision:a.revision,unchanged:true}
  return detail(a,u)
 }
 if(command==='checkin.report'&&b.round==='all'){
  const people=new Map<string,Row>();let total=0,signed=0,totalPoints=0;
  for(const r of a.rounds){total+=r.people.length;signed+=r.records.length;
   for(const person of r.people){if(!people.has(person.id))people.set(person.id,{id:person.id,name:person.name,count:0,expectedCount:0,points:0,signed:false});people.get(person.id)!.expectedCount++}
   for(const rec of r.records){const person=people.get(rec.personId)!;person.count++;person.points+=rec.points;person.signed=true;totalPoints+=rec.points}
  }
  return {name:a.name,round:'all',rounds:roundSummaries(a),people:[...people.values()],signed,total,totalPoints,totals:[]}
 }
 if(command==='checkin.report'){
  const r=roundOf(a,b.round),people=peopleView(r,true),attendance=attendanceTotals(a.rounds);
  const roster=new Map<string,Row>();
  for(const round of a.rounds)for(const person of round.people)roster.set(person.id,person);
  const totals=[...roster.values()].map(p=>({id:p.id,name:p.name,signed:attendance.get(p.id)?.count??0,points:attendance.get(p.id)?.points??0}));
  return {name:a.name,round:r.number,rounds:roundSummaries(a),startedAt:r.startedAt,people,signed:r.records.length,total:people.length,totalPoints:r.records.reduce((n:number,x:Row)=>n+x.points,0),totals}
 }
 if(command==='checkin.sign'){
  ensure(!a.ended,'签到已结束，请联系管理者',409,'CHECKIN_ENDED');const r=currentRound(a);ensure(b.round===r.number,'轮次已变化，请返回名单刷新',409,'CHECKIN_ROUND');const p=r.people.find((p:Row)=>p.id===b.personId);ensure(p,'人员不在当前名单中',404);ensure(!r.records.some((rec:Row)=>rec.personId===p.id),'该人员已完成本轮签到，请刷新名单',409,'CHECKIN_SIGNED');ensure(a.rounds.reduce((n:number,r:Row)=>n+r.records.length,0)<10000,'签到记录达到上限');const strokes=validateStrokes(b.strokes);ensure(typeof b.signatureRatio==='number'&&Number.isFinite(b.signatureRatio)&&b.signatureRatio>=.2&&b.signatureRatio<=5,'签字画布尺寸无效');const rec={id:id(),personId:p.id,name:p.name,points:a.points,signedAt:now,operatorId:u.id,strokes,signatureRatio:b.signatureRatio};r.records.push(rec);a.revision++;audit(s,u.id,command,a.id,'第 '+r.number+' 轮 '+p.id,now);return {recordId:rec.id,signedAt:now,item:detail(a,u)}
 }
 // Check permission before version validation; stale requests cannot probe owner controls.
 if(['checkin.status','checkin.settings','checkin.people.edit','checkin.sign.revoke','checkin.round','checkin.people.add','checkin.people.remove','checkin.code.rotate','checkin.member.remove'].includes(command))access(a,u,true)
 // Administrative mutations require a version to avoid stale confirmations.
 ensure(b.revision===a.revision,'签到项已更新，请刷新后重试',409,'CHECKIN_CONFLICT');
 if(command==='checkin.status'){
  ensure(b.ended===true,'本轮结束后，请开启下一轮签到',409);
  ensure(!a.ended,'本轮签到已结束',409);
  currentRound(a).closedAt=now;a.ended=true
 }
 else if(command==='checkin.settings'){
  const name=text(b.name,40,true),points=b.points
  ensure(Number.isSafeInteger(points)&&points>=0&&points<=999,'签到积分需为 0–999 的整数')
  a.name=name;a.points=points
 }
 else if(command==='checkin.round'){
  ensure(a.ended,'请先结束本轮签到',409);ensure(a.rounds.length<100,'最多支持 100 轮签到');const r=currentRound(a);r.closedAt??=now;a.rounds.push({number:r.number+1,startedAt:now,people:r.people.map((p:Row)=>({...p})),records:[]});a.ended=false
 }else if(command==='checkin.people.add'){
  ensure(!a.ended,'请先开启下一轮签到',409);const list=names(b.names),r=currentRound(a);ensure(r.people.length+list.length<=500,'每轮最多 500 人');ensure(!list.some(name=>r.people.some((p:Row)=>p.name===name)),'名单中已有同名人员，请加部门或编号');r.people.push(...list.map(name=>({id:id(),name})))
 }else if(command==='checkin.people.edit'){
  const r=currentRound(a),p=r.people.find((p:Row)=>p.id===b.personId);ensure(p,'人员不在当前名单中',404)
  const name=text(b.name,40,true),note=text(b.note,100);ensure(!r.people.some((x:Row)=>x.id!==p.id&&x.name===name),'名单中已有同名人员，请加部门或编号')
  Object.assign(p,{name,note})
 }else if(command==='checkin.sign.revoke'){
  ensure(b.confirm===true,'请确认撤销本次签到')
  const r=roundOf(a,b.round),record=r.records.find((rec:Row)=>rec.id===b.recordId)
  ensure(record,'签到记录已撤销或不存在',404)
  r.records=r.records.filter((rec:Row)=>rec.id!==record.id)
  for(const receipt of s.requests)if(receipt.result?.recordId===record.id)receipt.result={revokedCheckinId:a.id}
  a.revision++;audit(s,u.id,command,a.id,'撤销第 '+r.number+' 轮签到 '+record.id,now)
  return {revokedRecordId:record.id,item:detail(a,u)}
 }else if(command==='checkin.people.remove'){
  ensure(!a.ended,'请先开启下一轮签到',409);const r=currentRound(a);ensure(!r.records.some((x:Row)=>x.personId===b.personId),'已签到人员不能移除');ensure(r.people.some((p:Row)=>p.id===b.personId)&&r.people.length>1,'至少保留一名人员');r.people=r.people.filter((p:Row)=>p.id!==b.personId)
 }else if(command==='checkin.code.rotate'){a.code=newCode(s,a.code)}
 else if(command==='checkin.member.remove'){const m=a.members.find((m:Row)=>m.userId===b.userId&&!m.removed);ensure(m&&m.role!=='owner','不能移除创建者');m.removed=true}
 else ensure(false,'未知的签到操作',404);
 a.revision++;audit(s,u.id,command,a.id,'签到管理操作',now);return detail(a,u)
}
