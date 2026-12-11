Component({
 data:{failedPreviews:{}},
 properties:{
  name:String,
  subtitle:String,
  themes:Array,
  selected:String,
  owner:Boolean,
  busy:Boolean,
  ready:Boolean
 },
 methods:{
  choose(event){
   const theme=event.currentTarget.dataset.theme
   if(this.data.owner&&!this.data.busy&&theme!==this.data.selected)this.triggerEvent('choose',{theme})
  },
  previewError(event){
   const src=event.currentTarget.dataset.src
   if(src&&!this.data.failedPreviews[src])this.setData({failedPreviews:{...this.data.failedPreviews,[src]:true}})
  },
  copy(){if(this.data.ready&&!this.data.busy)this.triggerEvent('copy')}
 }
})
