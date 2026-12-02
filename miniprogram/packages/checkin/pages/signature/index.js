const signature = require('../../utils/signature')
const {call,requestId}=require('../../../../utils/v2')

Page({
 data:{name:'',ready:false,canvasReady:false,hasInk:false,busy:false,error:''},
 onLoad(){
  this.alive=true;
  this.channel=this.getOpenerEventChannel();
  this.channel.on('start',target=>{
   this.target=target;
   this.setData({name:target.name,ready:true});
  });
 },
 onReady(){this.prepareCanvas()},
 onResize(){if(this.alive)this.prepareCanvas()},
 onHide(){this.endStroke()},
 onUnload(){this.alive=false;this.stopInkRenderer()},
 onIdentityChanged(){this.alive=false;this.stopInkRenderer();wx.navigateBack()},
 toast(title){wx.showToast({title,icon:'none'})},
 back(){
  if(this.data.busy)return;
  if(!this.data.hasInk)return wx.navigateBack();
  wx.showModal({title:'退出签字？',content:'退出会清除本次未提交的笔迹。',success:r=>{if(r.confirm)wx.navigateBack()}});
 },
 prepareCanvas(){
  const measurement=this.canvasMeasurement=(this.canvasMeasurement||0)+1;
  this.stopInkRenderer();
  this.ctx=null;this.setData({canvasReady:false});
  wx.createSelectorQuery().in(this).select('#signature').fields({node:true,size:true,rect:true}).selectViewport().scrollOffset().exec(result=>{
   const rect=result&&result[0],scroll=result&&result[1];
   if(!this.alive||measurement!==this.canvasMeasurement)return;
   if(!rect||!rect.node||rect.width<=0||rect.height<=0){this.setData({error:'签字画布未就绪，请点击清空重写重新加载'});return}
   this.canvasSize={width:rect.width,height:rect.height};
   this.canvasRect={left:rect.left,top:rect.top};this.canvasScroll=scroll||{};
   const canvas=rect.node,ratio=wx.getWindowInfo?.().pixelRatio||1;
   canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);
   this.ctx=canvas.getContext('2d');
   this.ctx.setTransform(canvas.width/rect.width,0,0,canvas.height/rect.height,0,0);
   this.drawInk((this.strokes||[]).flatMap(stroke=>stroke.slice(1).map((to,i)=>[stroke[i],to])));
   this.setData({canvasReady:true});
  })
 },
 point(t){return signature.localPoint(t,this.canvasSize,this.canvasRect,this.canvasScroll)},
 stopInkRenderer(){clearTimeout(this.inkTimer);this.inkTimer=null;this.inkQueue=[];this.strokeActive=false},
 queueInk(from,to){
  this.inkQueue=this.inkQueue||[];this.inkQueue.push([from,to]);
  if(!this.inkTimer)this.inkTimer=setTimeout(()=>this.flushInk(),16)
 },
 flushInk(){
  this.inkTimer=null;
  if(this.ctx&&this.inkQueue?.length)this.drawInk(this.inkQueue.splice(0));
 },
 drawInk(segments){
  if(!segments.length)return;
  const size=this.canvasSize,ctx=this.ctx;
  ctx.strokeStyle='#263B37';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();for(const [a,b]of segments){ctx.moveTo(a[0]*size.width,a[1]*size.height);ctx.lineTo(b[0]*size.width,b[1]*size.height)}ctx.stroke();
 },
 startStroke(e){
  if(!this.ctx||!this.data.canvasReady||this.data.busy||!e.touches?.length)return;
  const point=this.point(e.touches[0]);if(!point)return;
  if(this.strokes?.length&&this.strokes[this.strokes.length-1].length===1)this.strokes.pop();
  if((this.strokes||[]).length>=100)return this.toast('笔画较多，请清空后重新签字');
  this.pendingSign=null;this.activeStroke=[point];this.strokes=this.strokes||[];this.strokes.push(this.activeStroke);this.strokeActive=true;
 },
 moveStroke(e){
  if(!this.strokeActive||this.data.busy||!e.touches?.length)return;
  const point=this.point(e.touches[0]);if(!point)return;const previous=this.activeStroke[this.activeStroke.length-1],size=this.canvasSize;
  const distance=Math.hypot((point[0]-previous[0])*size.width,(point[1]-previous[1])*size.height);if(distance<.5)return;
  this.activeStroke.push(point);this.queueInk(previous,point);this.inkDistance=(this.inkDistance||0)+distance;
  if(!this.data.hasInk&&this.inkDistance>=6)this.setData({hasInk:true});
  if(this.strokes.reduce((n,s)=>n+s.length,0)>=1800){this.strokes=signature.compact(this.strokes);this.activeStroke=this.strokes[this.strokes.length-1]}
 },
 endStroke(){this.strokeActive=false;clearTimeout(this.inkTimer);this.inkTimer=null;this.flushInk()},
 clearSignature(){
  if(this.data.busy)return;this.stopInkRenderer();if(this.ctx){this.ctx.clearRect(0,0,this.canvasSize.width,this.canvasSize.height)}
  this.strokes=[];this.pendingSign=null;this.inkDistance=0;this.setData({hasInk:false});if(!this.ctx)this.prepareCanvas()
 },
 async submitSignature(){
  if(this.data.busy||!this.target||!this.data.hasInk||!this.data.canvasReady)return;
  const strokes=(this.strokes||[]).filter(s=>s.length>=2);
  if(!this.canvasSize||signature.length(strokes,this.canvasSize)<6)return this.toast('请在签字区域完整书写姓名');
  this.endStroke();
  const {checkinId,round,personId}=this.target;
  if(!this.pendingSign)this.pendingSign={id:requestId(),body:{checkinId,round,personId,
   signatureRatio:Math.max(.2,Math.min(5,this.canvasSize.width/this.canvasSize.height)),strokes:JSON.parse(JSON.stringify(strokes))}};
  const {id,body}=this.pendingSign;
  this.setData({busy:true,error:''});
  try{
   const result=await call('checkin.sign',body,id);
   if(this.alive){this.channel.emit('signed',result);wx.navigateBack()}
  }catch(error){
   if(!this.alive)return;
   if(['CHECKIN_ROUND','CHECKIN_SIGNED','CHECKIN_ENDED','CHECKIN_FORBIDDEN','CHECKIN_NOT_FOUND'].includes(error.code)){
    this.channel.emit('stale',error.message);wx.navigateBack();
   }else this.setData({error:error.message||'签到失败，请重试'});
  }finally{if(this.alive)this.setData({busy:false})}
 }
})
