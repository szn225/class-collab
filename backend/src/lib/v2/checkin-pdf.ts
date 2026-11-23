import PDFDocument from 'pdfkit'
import * as fontkit from 'fontkit'
import path from 'node:path'
import { Row } from './model'
const time=(v:number)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(v)
export async function checkinPdf(report:Row):Promise<Buffer>{
 const aggregate=report.round==='all',label=aggregate?'总计':'第 '+report.round+' 轮'
 // Supply the CJK font before PDFKit initializes its default font. Its lazy
 // Helvetica loader is not included in Next's traced serverless bundle.
 const font=fontkit.openSync(path.join(process.cwd(),'assets/fonts/NotoSansSC.ttf')).getVariation({wght:400})
 const doc=new PDFDocument({size:'A4',margin:36,bufferPages:true,font,info:{Title:report.name+' · '+label+'签到统计',Author:'慧共创'}})
 const chunks:Buffer[]=[];const done=new Promise<Buffer>((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject)})
 const left=36,width=523,cols=aggregate?[36,230,340,440,559]:[36,142,210,344,402,559];let y=0
 function heading(){doc.fillColor('#263B37').fontSize(18).text(report.name,left,36,{width,align:'center'});y=doc.y+10;doc.fontSize(10).fillColor('#65736B').text(label+' · 已签 '+report.signed+' / '+report.total+(aggregate?' 人次 · 累计积分 ':' 人 · 本轮积分 ')+report.totalPoints,left,y,{width,align:'center'});y=doc.y+18;doc.rect(left,y,width,28).fill('#F0F4E9');doc.fillColor('#263B37').fontSize(10);(aggregate?['姓名','应签次数','已签次数','累计积分']:['姓名','状态','签到时间','积分','签字笔迹']).forEach((s,i)=>doc.text(s,cols[i]+7,y+7,{width:cols[i+1]-cols[i]-14}));y+=28}
 heading()
 for(const person of report.people){
  const rowHeight=Math.max(66,doc.fontSize(10).heightOfString(person.name,{width:aggregate?180:92})+20)
  if(y+rowHeight>760){doc.addPage();heading()}
  if(aggregate){[person.name,String(person.expectedCount||0),String(person.count||0),String(person.points||0)].forEach((value,i)=>doc.fontSize(10).fillColor('#263B37').text(value,cols[i]+7,y+12,{width:cols[i+1]-cols[i]-14}))}
  else{
  doc.fontSize(10).fillColor('#263B37').text(person.name,cols[0]+7,y+12,{width:92});doc.text(person.signed?'已签到':'待签到',cols[1]+7,y+12,{width:54});doc.text(person.signedAt?time(person.signedAt):'—',cols[2]+7,y+12,{width:120});doc.text(String(person.points||0),cols[3]+7,y+12,{width:44})
  if(person.strokes?.length){
   const ratio=person.signatureRatio||1,points=person.strokes.flat(),xs=points.map((p:number[])=>p[0]*ratio),ys=points.map((p:number[])=>p[1]);const minX=Math.min(...xs),minY=Math.min(...ys),maxX=Math.max(...xs),maxY=Math.max(...ys),scale=Math.min(138/Math.max(.01,maxX-minX),(rowHeight-18)/Math.max(.01,maxY-minY));
   const ox=cols[4]+9+(138-(maxX-minX)*scale)/2,oy=y+9+(rowHeight-18-(maxY-minY)*scale)/2;
   doc.save().rect(cols[4],y,cols[5]-cols[4],rowHeight).clip().lineWidth(1.1).strokeColor('#263B37').lineCap('round').lineJoin('round');
   for(const stroke of person.strokes){stroke.forEach((p:number[],i:number)=>{const x=ox+(p[0]*ratio-minX)*scale,py=oy+(p[1]-minY)*scale;i?doc.lineTo(x,py):doc.moveTo(x,py)});doc.stroke()}
   doc.restore()
  }
  }
  y+=rowHeight;doc.moveTo(left,y).lineTo(left+width,y).lineWidth(.5).strokeColor('#DDE3DA').stroke()
 }
 const pages=doc.bufferedPageRange();for(let i=0;i<pages.count;i++){doc.switchToPage(i);doc.fillColor('#65736B').fontSize(8).text('慧共创 · 签到统计助手　|　含个人签到资料，请妥善保管　|　第 '+(i+1)+' / '+pages.count+' 页',left,780,{width,align:'center',lineBreak:false})}
 doc.end();return done
}
