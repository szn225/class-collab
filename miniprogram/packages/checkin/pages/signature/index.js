const signature = require('../../utils/signature')
const {call,requestId}=require('../../../../utils/v2')
const sameRect=(first,second)=>first&&second&&['left','top','width','height'].every(key=>
  Number.isFinite(first[key])&&Number.isFinite(second[key])&&Math.abs(first[key]-second[key])<=1)

function windowInfo(){
 try{return (wx.getWindowInfo?wx.getWindowInfo():wx.getSystemInfoSync?.())||{}}catch{return {}}
}

function windowChanged(before,after){
 return before&&['windowWidth','windowHeight','screenTop','pixelRatio'].some(key=>
  Number.isFinite(before[key])&&Number.isFinite(after[key])&&before[key]!==after[key])
}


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
 onReady(){this.canvasInitialized=true;this.prepareCanvas()},
 onResize(){if(this.alive)this.prepareCanvas()},
 onShow(){this.visible=true;if(this.canvasInitialized)this.prepareCanvas()},
 onHide(){this.visible=false;clearTimeout(this.layoutTimer);this.endStroke();this.canvasMeasurement=(this.canvasMeasurement||0)+1;this.setData({canvasReady:false})},
 onUnload(){this.alive=false;clearTimeout(this.layoutTimer);this.canvasMeasurement=(this.canvasMeasurement||0)+1;this.stopInkRenderer()},
 onIdentityChanged(){this.alive=false;clearTimeout(this.layoutTimer);this.canvasMeasurement=(this.canvasMeasurement||0)+1;this.stopInkRenderer();wx.navigateBack()},
 toast(title){wx.showToast({title,icon:'none'})},
 back(){
  if(this.data.busy)return;
  if(!this.data.hasInk)return wx.navigateBack();
  wx.showModal({title:'退出签字？',content:'退出会清除本次未提交的笔迹。',success:r=>{if(r.confirm)wx.navigateBack()}});
 },
 prepareCanvas(){
  const measurement=this.canvasMeasurement=(this.canvasMeasurement||0)+1;
  clearTimeout(this.layoutTimer);
  this.endStroke();
  this.stopInkRenderer();
  this.ctx=null;this.setData({canvasReady:false});
  const current=()=>this.alive&&measurement===this.canvasMeasurement&&this.visible!==false;
  let previous;
  const measure=(attempt=0)=>{
   if(!current())return;
   const before=windowInfo();
   const query=wx.createSelectorQuery().in(this);
   query.select('#signature').fields({node:true,size:true,rect:true});
   query.select('#signature-input').boundingClientRect();
   query.selectViewport().scrollOffset();
   query.exec(results=>{
    if(!current())return;
    const [canvasRect,inputRect,scroll]=results||[], info=windowInfo();
    const aligned=canvasRect?.node&&inputRect?.width>0&&inputRect.height>0
     &&sameRect(canvasRect,inputRect)&&!windowChanged(before,info);
    const scrollLeft=scroll?.scrollLeft||0,scrollTop=scroll?.scrollTop||0;
    // Both layers may still agree on the old geometry just after rotation.
    const stable=aligned&&previous&&sameRect(previous.inputRect,inputRect)&&sameRect(previous.canvasRect,canvasRect)
     &&previous.scrollLeft===scrollLeft&&previous.scrollTop===scrollTop&&!windowChanged(previous.info,info);
    if(!stable){
     previous=aligned?{inputRect,canvasRect,scrollLeft,scrollTop,info}:null;
     if(attempt<5)this.layoutTimer=setTimeout(()=>measure(attempt+1),60);
     else this.setData({error:'签字区域未就绪，请点击清空重写'});
     return;
    }
    const {width,height}=inputRect,canvas=canvasRect.node;
    const ratio=Number.isFinite(info.pixelRatio)&&info.pixelRatio>0?info.pixelRatio:1;
    this.canvasSize={width,height};this.inputRect=inputRect;this.canvasScroll=scroll||{};this.canvasWindow=info;
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    this.ctx=canvas.getContext('2d');
    this.ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    this.redrawInk();
    this.setData({canvasReady:true,error:''});
   });
  };
  if(wx.nextTick)wx.nextTick(()=>measure());else measure();
 },
 point(t){return signature.localPoint(t,this.inputRect,this.canvasScroll)},
 stopInkRenderer(){clearTimeout(this.inkTimer);this.inkTimer=null;this.inkQueue=[];this.strokeActive=false;this.touchIdentifier=null},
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
 redrawInk(){
  if(!this.ctx)return;
  this.ctx.clearRect(0,0,this.canvasSize.width,this.canvasSize.height);
  this.drawInk((this.strokes||[]).flatMap(stroke=>stroke.slice(1).map((to,i)=>[stroke[i],to])));
 },
 startStroke(e){
  if(this.strokeActive||!this.ctx||!this.data.canvasReady||this.data.busy||!e.touches?.length)return;
  if(windowChanged(this.canvasWindow,windowInfo()))return this.prepareCanvas();
  const touch=e.touches[0];
  const point=this.point(touch);if(!point)return;
  if(this.strokes?.length&&this.strokes[this.strokes.length-1].length===1)this.strokes.pop();
  if((this.strokes||[]).length>=100)return this.toast('笔画较多，请清空后重新签字');
  this.pendingSign=null;this.activeStroke=[point];this.strokes=this.strokes||[];this.strokes.push(this.activeStroke);this.strokeActive=true;this.touchIdentifier=e.touches[0].identifier??null;
 },
 moveStroke(e){
  if(!this.strokeActive||this.data.busy||!e.touches?.length)return;
  const touch=this.touchIdentifier===null?e.touches[0]:e.touches.find(touch=>touch.identifier===this.touchIdentifier);
  const point=this.point(touch);if(!point)return;const previous=this.activeStroke[this.activeStroke.length-1],size=this.canvasSize;
  const distance=Math.hypot((point[0]-previous[0])*size.width,(point[1]-previous[1])*size.height);if(distance<.5)return;
  this.activeStroke.push(point);this.queueInk(previous,point);this.inkDistance=(this.inkDistance||0)+distance;
  if(!this.data.hasInk&&this.inkDistance>=6)this.setData({hasInk:true});
  if(this.strokes.reduce((n,s)=>n+s.length,0)>=1800){this.strokes=signature.compact(this.strokes);this.activeStroke=this.strokes[this.strokes.length-1]}
 },
 endStroke(event){
  if(this.strokeActive&&this.touchIdentifier!==null&&event?.changedTouches?.length&&
    !event.changedTouches.some(touch=>touch.identifier===this.touchIdentifier))return;
  this.strokeActive=false;this.touchIdentifier=null;clearTimeout(this.inkTimer);this.inkTimer=null;this.flushInk()
 },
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
