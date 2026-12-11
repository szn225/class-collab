Component({
 properties:{notice:Object,inline:Boolean,host:Boolean},
 methods:{
  close(){this.triggerEvent('close')},
  preventScroll(){},
  supportError(){wx.showToast({title:'线上客服暂未接通，请稍后重试',icon:'none'})}
 }
})
