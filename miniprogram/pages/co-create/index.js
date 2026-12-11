const {isPointsShortfall,showPointsSupport}=require('../../utils/points-support')
const {prepareMaterialImage}=require('../../utils/material-image')
const {renderArticle}=require('../../utils/ai-article')
const {call,peek,requestId,upload}=require('../../utils/v2')
const roles={owner:'发起人',collaborator:'协作者',participant:'参与者'}
const status={collecting:'收集中',paused:'暂停收集',archived:'已归档'}
const articleStatus={none:'未生成',draft:'草稿',final:'已定稿',published:'已发布'}
const stages={queued:'排队中',vision:'识图中',writing:'生成中',succeeded:'生成成功',failed:'生成失败',review:'待核实'}
const selection={auto:'自动选择',include:'指定采用',exclude:'指定排除'}
const lengths=[500,800,1200], defaultRequirements={lengthIndex:1,toneIndex:0,focus:''}
const materialQuery=activityId=>({activityId,imageMode:'thumbnail'})
const activityTabs=['stream','materials','article','settings']
function displayTime(value){const d=new Date(value),now=new Date(),pad=n=>String(n).padStart(2,'0'),time=pad(d.getHours())+':'+pad(d.getMinutes());return d.toDateString()===now.toDateString()?time:(d.getMonth()+1)+'月'+d.getDate()+'日 '+time}
const names={compose:'填写资料',login:'登录',privacy:'隐私说明',name:'显示姓名',home:'AI排版管理',create:'创建排版项目',created:'创建排版项目',join:'凭密码参与',invitation:'参与排版项目',stream:'排版管理',invite:'邀请参与',members:'活动成员',settings:'排版管理',info:'项目设置',announcement:'活动公告',materials:'排版管理',generate:'生成草稿',quote:'费用确认',task:'生成进度',article:'文章',layout:'AI 自由排版',edit:'编辑文章',versions:'历史版本',version:'历史版本',used:'采用资料',share:'分享与发布',demo:'共创示例',profile:'点数与帮助',points:'点数明细',help:'使用说明',access:'暂无访问权限'}
Page({
 data:{pointsNotice:null,shareArticle:null,shareDisplayHtml:'',withLayout:false,generationEstimate:null,generationQuote:null,generationQuoteKey:'',layoutExtraPoints:null,materialGroups:[],failedPhotos:{},allMaterialsSelected:false,estimateLoading:false,estimateError:'',layoutFocus:'',expanded:{},processingPhotos:false,screen:'home',title:'AI排版管理',user:null,consent:false,loading:false,refreshing:false,busy:false,error:'',activities:[],filter:'全部',filters:['全部','由我创建','协助参与'],activity:null,materials:[],members:[],versions:[],article:null,quote:null,task:null,ledger:[],name:'',description:'',announcement:'',inviteCode:'',invite:null,message:'',photos:[],sendError:'',progress:'',hasMore:false,checked:[],lengths:['约 500 字','约 800 字','约 1200 字'],lengthIndex:1,tones:['自然温暖','正式纪实','轻松活泼'],toneIndex:0,modeIndex:0,modes:['智能选材','仅用指定素材'],focus:'',editTitle:'',editBody:'',editImages:[],editPreview:false,editPreviewHtml:'',draftStatus:'',quoteSummary:'',quoteFocus:'',dirty:false,reviewed:false,visible:true,publishUrl:'',shareUrl:'',pendingInvite:'',inviteEntry:'link',scrollTarget:'',newCount:0},
 async onLoad(options={}){
  this.stack=[];this.allActivities=[];this.pendingSend=null;this.visiblePage=true;
  let code=options.invite||'';
  if(options.scene){try{code=decodeURIComponent(options.scene).replace(/^invite=/,'')}catch{code=''}}
  code=String(code).trim();
  if((options.scene||options.invite)&&!/^\d{6}$/.test(code)){
   this.gated=true;this.setData({screen:'closed',title:'慧共创'});return;
  }
  if(options.filter==='formed')this.setData({filter:'已成文'});
  this.pendingActivity=options.activity||'';this.pendingArticle=options.tab==='article';
  if(code){this.setData({pendingInvite:code,inviteCode:code});this.to('invitation')}
  this.lastSession=getApp().globalData.sessionToken;
  if(!this.lastSession){if(code)this.openAccount();return}
  if(!code&&!this.pendingActivity){
   const cached=peek?.('activities.list');
   if(cached){this.allActivities=cached.value;this.loadedViews={home:true};this.setData({activities:this.filterActivities(this.data.filter)})}
  }
  await this.restore();
 },
 onIdentityChanged(){this.createOperation=null;clearTimeout(this.articleDraftTimer);this.articleEditorKey='';this.loadedViews={};this.viewSnapshots={};this.stack=[];this.viewEpoch=(this.viewEpoch||0)+1;this.readSequence=(this.readSequence||0)+1;clearTimeout(this.pollTimer);clearTimeout(this.streamTimer);this.allActivities=[];this.pendingSend=null;this.setData({loading:false,refreshing:false,busy:false,displayMaterials:[],failedPhotos:{},pointsNotice:null,expanded:{},screen:'home',title:'AI排版管理',user:null,activity:null,materialGroups:[],checked:[],article:null,materials:[],members:[],versions:[],ledger:[],photos:[],message:'',editBody:'',editImages:[],dirty:false,editPreview:false,draftStatus:'',activities:[],quote:null,task:null,invite:null,shareUrl:''})},
 onShow(){if(this.gated)return;this.visiblePage=true;const token=getApp().globalData.sessionToken;if(this.lastSession!==token){this.lastSession=token;if(token)this.restore();else{this.allActivities=[];this.pendingSend=null;this.setData({loading:false,refreshing:false,busy:false,displayMaterials:[],failedPhotos:{},pointsNotice:null,expanded:{},screen:'home',title:'AI排版管理',user:null,activity:null,materialGroups:[],checked:[],article:null,materials:[],members:[],versions:[],ledger:[],photos:[],message:'',editBody:'',editImages:[]})}};if(token&&!this.data.user&&!this.data.loading&&!this.data.refreshing)this.restore();else if(this.resumeRead){this.resumeRead=false;this.readAction(()=>this.refresh())};if(this.data.screen==='task')this.pollTask();if(this.data.screen==='stream')this.pollStream()},
 onHide(){this.flushArticleDraft();this.resumeRead=this.data.loading||this.data.refreshing;this.visiblePage=false;this.viewEpoch=(this.viewEpoch||0)+1;this.setData({loading:false,refreshing:false});clearTimeout(this.pollTimer);clearTimeout(this.streamTimer)},onUnload(){this.flushArticleDraft();clearTimeout(this.articleDraftTimer);this.disposed=true;this.viewEpoch=(this.viewEpoch||0)+1;clearTimeout(this.pollTimer);clearTimeout(this.streamTimer)},
 onShareAppMessage(){if(this.data.screen==='share'){const token=(this.data.shareUrl||'').split('/s/')[1];return token?{title:this.data.shareArticle?.title||this.data.article?.title||'共创文章',path:'/pages/shared-article/index?token='+encodeURIComponent(token),imageUrl:'/assets/redesign/collab-empty.png'}:{title:'慧共创',path:'/pages/home/index'}}const activity=this.data.activity,cover='/assets/redesign/collab-invite-share.png';if(!activity?.inviteCode)return {title:'慧共创',path:'/pages/home/index'};const name=(activity.name||'共创活动').trim();return {title:name,path:'/pages/co-create/index?invite='+encodeURIComponent(activity.inviteCode),imageUrl:cover}},
 async onPullDownRefresh(){try{await this.refresh()}finally{wx.stopPullDownRefresh()}},
 onReachBottom(){if(this.data.screen==='points')this.morePoints()},
 toggleSection(e){const section=e.currentTarget.dataset.section;this.setData({['expanded.'+section]:!this.data.expanded[section]})},
 toast(message){wx.showToast({title:message,icon:'none'})},
 viewHasContent(screen){if(this.loadedViews?.[screen])return true;if(screen==='home')return this.data.activities.length>0;if(screen==='stream'||screen==='materials')return this.data.materials.length>0;if(screen==='article')return !!this.data.article;if(screen==='members')return this.data.members.length>0;if(screen==='profile')return !!this.data.user;if(screen==='points')return this.data.ledger.length>0;if(screen==='settings')return !!this.data.activity;return false},
 viewScope(){return {token:getApp().globalData.sessionToken,id:this.data.activity?.id,epoch:this.viewEpoch||0,screen:this.data.screen}},
 viewCurrent(scope){return !this.disposed&&scope.token===getApp().globalData.sessionToken&&scope.id===this.data.activity?.id&&scope.epoch===(this.viewEpoch||0)&&scope.screen===this.data.screen},
 async readView(screen,navigate,load){if(navigate)this.to(screen);const scope=this.viewScope(),sequence=this.readSequence=(this.readSequence||0)+1,hasContent=this.viewHasContent(screen);this.setData({loading:!hasContent,refreshing:hasContent,error:''});try{const current=()=>this.viewCurrent(scope)&&sequence===this.readSequence;const patch=await load(current);if(current()){this.loadedViews={...this.loadedViews,[screen]:true};this.viewSnapshots={...this.viewSnapshots,[screen]:{id:scope.id,token:scope.token,patch}};this.setData({...patch,loading:false,refreshing:false,error:''});if(screen==='stream'){this.pollStream()};return true}}catch(e){if(this.viewCurrent(scope)&&sequence===this.readSequence){if(e.status===403||e.status===404)this.setData({materials:[],displayMaterials:[],article:null,members:[]});throw e}}finally{if(this.viewCurrent(scope)&&sequence===this.readSequence)this.setData({loading:false,refreshing:false})}},
 readAction(fn){if(this.data.busy)return;return Promise.resolve().then(fn).catch(e=>this.handleError(e))},
 async run(fn){if(this.data.busy)return;const token=getApp().globalData.sessionToken;this.loadedViews={};this.viewSnapshots={};this.readSequence=(this.readSequence||0)+1;this.setData({busy:true,loading:false,refreshing:false,error:''});try{return await fn()}catch(e){if(token===getApp().globalData.sessionToken)this.handleError(e)}finally{if(token===getApp().globalData.sessionToken)this.setData({busy:false})}},
 closePointsPrompt(){this.setData({pointsNotice:null})},
 supportError(){this.toast('线上客服暂未接通，请稍后重试')},
 handleError(e){if(isPointsShortfall(e))return showPointsSupport(this,{host:this.data.activity?.role==='collaborator'});if(e.code==='REJOIN_CODE_REQUIRED'){this.to('invitation');this.setData({loading:false,refreshing:false,error:'',invite:{...(this.data.invite||{}),requiresManualCode:true}});return}if(e.status===401){this.setData({loading:false,refreshing:false,busy:false,displayMaterials:[],failedPhotos:{},pointsNotice:null,expanded:{},screen:'home',title:'AI排版管理',user:null,activity:null,materialGroups:[],checked:[],materials:[],article:null,error:'登录已过期，填写内容已保留，请在保存时重新登录'});return}if(e.status===403&&(e.code==='FORBIDDEN'||['activity.get','materials.list'].includes(e.command))){clearTimeout(this.pollTimer);clearTimeout(this.streamTimer);this.loadedViews={};this.viewSnapshots={};this.pendingActivity='';this.pendingArticle=false;this.to('access');this.setData({loading:false,refreshing:false,busy:false,error:'',activity:null,materials:[],displayMaterials:[],materialGroups:[],article:null,members:[],checked:[],shareUrl:'',shareArticle:null,shareDisplayHtml:'',invite:null,pendingInvite:'',inviteCode:''});return}this.setData({error:e.message||'操作失败，请重试'});this.toast(e.message||'操作失败')},
 input(e){this.setData({[e.currentTarget.dataset.field]:e.detail.value});if(this.data.screen==='generate'&&e.currentTarget.dataset.field==='focus'){clearTimeout(this.estimateTimer);this.setData({generationEstimate:null,generationQuote:null});this.estimateTimer=setTimeout(()=>this.refreshGenerationEstimate(),500)}},
 openComposer(){if(this.data.busy||this.data.activity?.status!=='collecting')return;this.to('compose')},
 closeComposer(){if(this.data.busy||this.data.processingPhotos)return;wx.hideKeyboard?.();if(this.stack[this.stack.length-1]==='stream')this.stack.pop();this.to('stream');if(this.stack[this.stack.length-1]==='compose')this.stack.pop();this.pollStream()},
 consent(e){this.setData({consent:e.detail.value.length>0})},
 async restore(){const scope=this.viewScope(),hasContent=this.viewHasContent('home'),cachedUser=getApp().globalData.userInfo;if(cachedUser)this.setData({user:cachedUser,name:cachedUser.name||''});this.setData({loading:!hasContent,refreshing:hasContent});try{const [user,activities]=await Promise.all([cachedUser?.name?Promise.resolve(cachedUser):call('me'),this.data.pendingInvite?Promise.resolve(null):call('activities.list').then(items=>{if(this.viewCurrent(scope)){this.allActivities=items;this.setData({activities:this.filterActivities(this.data.filter),loading:false,refreshing:true})}return items})]);if(!this.viewCurrent(scope))return;getApp().setUserInfo(user);this.setData({user,name:user.name});if(!user.name&&this.afterLogin&&this.afterLogin!=='home')this.to('name');else if(this.data.pendingInvite)await this.previewInvite();else {this.allActivities=activities;if(this.afterLogin&&this.afterLogin!=='home'){const target=this.afterLogin;this.afterLogin=null;this.to(target);if(target==='create'&&this.pendingCreate){this.setData(this.pendingCreate);this.pendingCreate=null}}if(this.pendingActivity){const id=this.pendingActivity;this.pendingActivity='';if(this.allActivities.some(a=>a.id===id)){await this.openActivity({currentTarget:{dataset:{id}}});if(this.pendingArticle){this.pendingArticle=false;await this.loadArticle()}}else{wx.removeStorageSync('hui.recent.activity.'+user.id);this.toast('该活动已不可访问，请选择其他活动')}}}}catch(e){if(this.viewCurrent(scope))this.handleError(e)}finally{if(this.viewCurrent(scope))this.setData({loading:false,refreshing:false})}},
 login(){this.openAccount()},
 saveName(){this.run(async()=>{if(!this.data.name.trim())return this.toast('请输入姓名');const user=await call('profile.update',{name:this.data.name});getApp().setUserInfo(user);this.setData({user});if(this.data.pendingInvite)await this.previewInvite();else {await this.home();if(this.afterLogin&&this.afterLogin!=='home'){const target=this.afterLogin;this.afterLogin=null;this.to(target);if(target==='create'&&this.pendingCreate){this.setData(this.pendingCreate);this.pendingCreate=null}}}})},
 to(screen){this.viewEpoch=(this.viewEpoch||0)+1;clearTimeout(this.pollTimer);clearTimeout(this.streamTimer);const previous=this.data.screen;if(previous!==screen&&!(activityTabs.includes(previous)&&activityTabs.includes(screen)))this.stack.push(previous);if(screen==='profile')this.stack=[];this.setData({screen,pointsNotice:null,title:names[screen]||'慧共创',error:'',loading:false,refreshing:false});const cached=this.viewSnapshots?.[screen];if(previous!==screen&&cached&&cached.id===this.data.activity?.id&&cached.token===getApp().globalData.sessionToken){this.setData(cached.patch);if(screen==='materials')this.applyMaterialFilter()}wx.setNavigationBarTitle({title:names[screen]||'慧共创'});wx.pageScrollTo({scrollTop:0,duration:0})},
 demo(){this.to('demo')},
 openAccount(){wx.navigateTo({url:'/pages/login/index'})},
 hub(){if(this.data.dirty)return wx.showModal({title:'保留草稿并离开？',content:'修改会暂存到本机，下次进入编辑时可恢复。尚未保存为活动文章。',confirmText:'保留并离开',success:r=>{if(r.confirm){if(!this.flushArticleDraft())return this.toast('草稿暂存失败，请先保存文章');wx.reLaunch({url:'/pages/home/index'})}}});wx.reLaunch({url:'/pages/home/index'})},

 participate(e){this.navigate(e)},
 navigate(e){if(this.data.busy)return;const screen=e.currentTarget.dataset.screen;if(screen==='profile')return this.accountSettings();if(screen==='points')return wx.navigateTo({url:'/pages/account/index?section=points'});if(screen==='members')return this.readAction(()=>this.loadMembers());if(screen==='materials')return this.readAction(()=>this.loadMaterials());if(screen==='article')return this.readAction(()=>this.loadArticle());if(screen==='stream')return this.readAction(()=>this.loadStream());if(screen==='settings')return this.settings();if(screen==='invite')return this.to('invite');if(screen==='join')return this.rejoinActivity();if(screen==='create'){this.setData({name:'',...defaultRequirements})}this.to(screen)},
 back(){if(this.data.screen==='compose')return this.closeComposer();if(this.data.screen==='home')return this.hub();if(this.data.dirty)return wx.showModal({title:'文章尚未保存',content:'是否先保存修改？',confirmText:'保存',cancelText:'放弃修改',success:async r=>{if(r.confirm){const saved=await this.saveArticle();if(!saved)return}this.clearArticleDraft();this.setData({dirty:false});this.goBack()}});this.goBack()},
 async goBack(){if(this.data.busy)return;const next=this.stack.pop()||'home';this.viewEpoch=(this.viewEpoch||0)+1;this.setData({screen:next,title:names[next],error:'',loading:false,refreshing:false});wx.setNavigationBarTitle({title:names[next]});wx.pageScrollTo({scrollTop:0,duration:0});return this.readAction(()=>this.refresh())},
 async refresh(){const s=this.data.screen;if(s==='share')await this.prepareSharePage(false);else if(s==='home')await this.home();else if(s==='invitation')await this.previewInvite();else if(s==='stream')await this.loadStream(false);else if(s==='materials')await this.loadMaterials(false);else if(s==='article')await this.loadArticle(false);else if(s==='members')await this.loadMembers(false);else if(s==='profile')await this.profile(false);else if(s==='points')await this.points(false);else if(s==='task')await this.checkTask()},
 retry(){if(!getApp().globalData.sessionToken)return this.openAccount();return this.run(()=>this.refresh())},
 rejoinActivity(){this.pendingActivity='';this.pendingArticle=false;this.afterLogin=null;this.setData({pendingInvite:'',inviteCode:'',inviteEntry:'manual',invite:null,error:''});this.to('join')},
 async home(){if(!getApp().globalData.sessionToken){this.to('home');this.setData({activities:[],loading:false});return}await this.readView('home',this.data.screen!=='home',async()=>{const activities=await call('activities.list');return {activities:activities.map(a=>this.decorateSummary(a))}}).then(applied=>{if(applied){this.allActivities=this.data.activities;this.setData({activities:this.filterActivities(this.data.filter)});this.stack=[]}})},
 goHome(){return this.readAction(()=>this.home())},
 decorateSummary(a){const formed=a.formed===true||['final','published'].includes(a.articleStatus);return {...a,statusText:status[a.status],displayStatus:formed?'已成文':'收集中',layoutStatus:formed||a.articleStatus==='draft'?'已排版':a.status==='archived'?'已归档':a.status==='paused'?'选材中':'收集中',formed,roleText:roles[a.role],roleIcon:a.role==='collaborator'?'members':'person',articleText:articleStatus[a.articleStatus],taskText:stages[a.latestTask?.stage]||''}},
 filterActivities(v){return this.allActivities.map(a=>this.decorateSummary(a)).filter(a=>v==='全部'||(v==='由我创建'&&a.role==='owner')||(v==='协助参与'&&a.role!=='owner')||(v==='已成文'&&a.formed)||(v==='收集中'&&!a.formed))},
 setFilter(e){const filter=e.currentTarget.dataset.value;this.setData({filter,activities:this.filterActivities(filter)})},
 writingPreferences(){const {lengthIndex,toneIndex,focus,tones}=this.data;return {length:lengths[lengthIndex],tone:tones[toneIndex],focus:focus.trim()}},
 preferencesKey(id){return 'hui.writing.preferences.'+JSON.stringify([getApp().globalData.baseUrl,this.data.user?.id,id])},
 rememberPreferences(activity,preferences){
  // Preview clients can also test with a server that still ignores this field.
  if(!activity.writingPreferences){try{wx.setStorageSync(this.preferencesKey(activity.id),preferences)}catch{}}
 },
 loadPreferences(){
  const activity=this.data.activity
  let preferences=activity.writingPreferences
  if(!preferences){try{preferences=wx.getStorageSync(this.preferencesKey(activity.id))}catch{}}
  const lengthIndex=lengths.indexOf(preferences?.length),toneIndex=this.data.tones.indexOf(preferences?.tone)
  return {lengthIndex:lengthIndex<0?defaultRequirements.lengthIndex:lengthIndex,
   toneIndex:toneIndex<0?defaultRequirements.toneIndex:toneIndex,focus:preferences?.focus||''}
 },
 create(){
  const {name,lengthIndex,toneIndex,focus}=this.data
  if(!name.trim())return this.toast('请输入排版主题')
  if(!this.data.user?.name||!getApp().globalData.sessionToken){
   this.pendingCreate={name,lengthIndex,toneIndex,focus};this.afterLogin='create'
   return getApp().globalData.sessionToken?this.to('name'):this.openAccount()
  }
  return this.run(async()=>{
   const data={name,writingPreferences:this.writingPreferences()}
   const key=JSON.stringify(data)
   if(this.createOperation?.key!==key)this.createOperation={key,id:requestId()}
   const a=await call('activity.create',data,this.createOperation.id)
   this.createOperation=null;this.rememberPreferences(a,data.writingPreferences)
   this.setActivity(a);this.setData({materials:[],article:null});this.to('created')
  })
 },
 setActivity(a){const user=getApp().globalData.userInfo;if(user&&a.id){try{wx.setStorageSync('hui.recent.activity.'+user.id,{id:a.id,name:a.name})}catch{}}if(this.data.activity?.id!==a.id){this.loadedViews={};this.viewSnapshots={};this.setData({checked:[],materialGroups:[],failedPhotos:{},displayMaterials:[],allMaterialsSelected:false,materials:[],article:null,hasMore:false,newCount:0,shareUrl:'',shareArticle:null,shareDisplayHtml:''})};this.setData({activity:this.decorateActivity(a)})},
 decorateActivity(a){return {...this.decorateSummary(a),manager:a.role!=='participant',owner:a.role==='owner',writable:a.status!=='archived'}},
 openActivity(e){if(this.data.busy)return;const id=e.currentTarget.dataset.id,summary=this.allActivities.find(a=>a.id===id);if(!summary)return;this.loadedViews={};this.viewSnapshots={};this.setActivity({...summary,aiAuthorized:false});this.setData({message:'',photos:[],article:null,materials:[],displayMaterials:[],members:[],versions:[],shareUrl:'',sendError:'',newCount:0});this.pendingSend=null;this.to('stream');return this.readAction(()=>this.loadStream(false))},
 async activity(){const scope=this.viewScope(),a=await call('activity.get',{activityId:scope.id});if(this.viewCurrent(scope))this.setActivity(a);return a},
 previewInvite(){return this.runInvite()},
 async runInvite(enter=false){const code=this.data.pendingInvite||this.data.inviteCode;if(!getApp().globalData.sessionToken){this.setData({pendingInvite:code});this.openAccount();return}const scope=this.viewScope(),invite=await call('invite.preview',{inviteCode:code,entry:this.data.inviteEntry||'link'});if(!this.viewCurrent(scope)||code!==(this.data.pendingInvite||this.data.inviteCode))return;this.setData({invite:{...invite,statusText:status[invite.status]},inviteCode:code});if(enter&&this.data.user?.name&&(invite.joined||invite.status!=='archived'))return this.enterProject();this.to('invitation')},
 checkInvite(){if(this.data.busy)return;const code=this.data.inviteCode.trim();if(!/^\d{6}$/.test(code))return this.toast('请输入6位数字邀请码');this.setData({inviteCode:code,pendingInvite:'',inviteEntry:'manual'});return this.run(()=>this.runInvite(true))},
 join(){if(this.data.invite?.requiresManualCode)return this.rejoinActivity();if(!this.data.user?.name){this.setData({pendingInvite:this.data.inviteCode});this.afterLogin='invitation';return this.to('name')}return this.run(()=>this.enterProject())},
 async enterProject(){
  const a=await call('activity.join',{inviteCode:this.data.inviteCode,entry:this.data.inviteEntry||'link'})
  this.setData({pendingInvite:'',photos:[],message:''});this.setActivity(a)
  this.to('stream');await this.loadStream(false)
 },
 async loadStream(navigate=true){
  const activityId=this.data.activity.id,query=materialQuery(activityId);
  const cached=(navigate||!this.viewHasContent('stream'))?peek?.('materials.list',query):null;
  if(cached){
   this.loadedViews={...this.loadedViews,stream:true};
   this.setData({materials:this.decorateMaterials(cached.value.items),hasMore:cached.value.hasMore});
  }
  return this.readView('stream',navigate,async current=>{
   let activityReady=false;
   const activity=call('activity.get',{activityId}).finally(()=>{activityReady=true});
   const materials=call('materials.list',query).then(result=>{
    if(!current())return;
    const patch={materials:this.decorateMaterials(result.items),hasMore:result.hasMore,newCount:0};
    if(!activityReady){
     this.setData({...patch,loading:false,refreshing:true});
    }
    return patch;
   });
   const [latest,patch]=await Promise.all([activity,materials]);
   if(current())return {activity:this.decorateActivity(latest),...patch};
  });
 },
 materialAvatarError(e){const id=e.currentTarget.dataset.id;this.setData({materials:this.data.materials.map(m=>m.id===id?{...m,avatarUrl:''}:m)})},
 decorateMaterials(items){
  const {baseUrl=''}=getApp().globalData
  const mediaUrl=url=>url?.startsWith('/api/material-image?')?baseUrl+url:url
  return items.map((item,index)=>{
   const images=(item.images||[]).map(photo=>({...photo,displayUrl:mediaUrl(photo.thumbnailUrl||photo.url)}))
   return {...item,images,avatarUrl:mediaUrl(item.avatarUrl),deferImages:index>=3,initial:(item.name||'成员').slice(0,1),
    own:item.userId===this.data.user.id,stateText:selection[item.state],time:displayTime(item.createdAt),
    imageUrls:images.map(photo=>photo.url).filter(Boolean)}
  })
 },
 materialPhotoError(e){
  const {path,src}=e.currentTarget.dataset
  if(src&&this.data.failedPhotos[path]!==src)this.setData({failedPhotos:{...this.data.failedPhotos,[path]:src}})
 },
 moreMaterials(){this.run(async()=>{const result=await call('materials.list',{...materialQuery(this.data.activity.id),offset:this.data.materials.length});this.setData({materials:[...this.decorateMaterials(result.items),...this.data.materials],hasMore:result.hasMore});this.applyMaterialFilter()})},
 showQr(){this.run(async()=>{const result=await call('invite.qr',{activityId:this.data.activity.id,environment:getApp().globalData.environment||'release'});const path=wx.env.USER_DATA_PATH+'/hui-invite.png';await new Promise((resolve,reject)=>wx.getFileSystemManager().writeFile({filePath:path,data:result.base64,encoding:'base64',success:resolve,fail:reject}));this.setData({qrImage:path})})},
 async history(){this.run(async()=>{const result=await call('materials.list',{...materialQuery(this.data.activity.id),offset:this.data.materials.length});this.setData({materials:[...this.decorateMaterials(result.items),...this.data.materials],hasMore:result.hasMore})})},
 async choosePhotos(){if(this.data.busy||this.pickingPhotos||this.data.processingPhotos)return;if(this.pendingSend)return this.toast('请先重试待发送资料');this.pickingPhotos=true;const token=getApp().globalData.sessionToken,id=this.data.activity.id,current=()=>!this.disposed&&token===getApp().globalData.sessionToken&&this.data.activity?.id===id&&this.data.screen==='compose';try{wx.hideKeyboard?.();const limit=this.data.activity.imageLimit,batchLimit=this.data.activity.batchImageLimit||3,remaining=limit==null?batchLimit:Math.max(0,limit-(this.data.activity.imageCount||0)-this.data.photos.length);if(!remaining)return this.toast(`每个活动最多上传${limit}张图片`);const count=Math.min(batchLimit-this.data.photos.length,remaining);if(count<=0)return this.toast(`最多选择 ${batchLimit} 张图片`);const result=await new Promise((resolve,reject)=>wx.chooseMedia({count,mediaType:['image'],sizeType:['compressed'],sourceType:['album','camera'],success:resolve,fail:reject}));if(!current())return;this.setData({processingPhotos:true});const photos=[];for(const file of result.tempFiles){photos.push({...await prepareMaterialImage(file),requestId:requestId()});if(!current())return}this.setData({photos:[...this.data.photos,...photos]})}catch(e){if(current()&&!/cancel/.test(e.errMsg||''))this.toast(e.message||'图片处理失败，请重新选择')}finally{this.pickingPhotos=false;if(token===getApp().globalData.sessionToken){this.setData({processingPhotos:false})}}},
 removePhoto(e){if(this.data.busy||this.pendingSend||this.data.processingPhotos)return;const photos=this.data.photos.slice();photos.splice(e.currentTarget.dataset.index,1);this.setData({photos})},
 previewPhoto(e){wx.previewImage({current:e.currentTarget.dataset.url,urls:e.currentTarget.dataset.urls||[e.currentTarget.dataset.url]})},
 async previewMaterialPhoto(e){
  const {id,path,url:legacyUrl}=e.currentTarget.dataset
  if(legacyUrl)return this.previewPhoto(e)
  const scope=this.viewScope()
  try{
   const {images}=await call('materials.preview',{activityId:scope.id,materialId:id})
   if(!this.viewCurrent(scope))return
   const url=images.find(photo=>photo.path===path)?.url
   if(!url)return this.toast('图片暂不可用，请重试')
   wx.previewImage({current:url,urls:images.map(photo=>photo.url).filter(Boolean)})
  }catch(error){
   if(this.viewCurrent(scope))this.toast(error.message||'图片暂不可用，请重试')
  }
 },
 send(){if(this.data.processingPhotos)return;wx.hideKeyboard?.();this.run(async()=>{if(!this.pendingSend){if(!this.data.message.trim()&&!this.data.photos.length)return this.toast('请添加文字或照片');this.pendingSend={id:requestId(),text:this.data.message,photos:this.data.photos}}this.setData({sendError:'',progress:'准备发送'});try{const uploadIds=[];for(let i=0;i<this.pendingSend.photos.length;i++){this.setData({progress:`上传图片 ${i+1}/${this.pendingSend.photos.length}`});uploadIds.push(await upload(this.data.activity.id,this.pendingSend.photos[i]))}await call('material.send',{activityId:this.data.activity.id,text:this.pendingSend.text,uploadIds},this.pendingSend.id);this.pendingSend=null;this.setData({message:'',photos:[],progress:''});if(this.data.screen==='compose'){if(this.stack[this.stack.length-1]==='stream')this.stack.pop();this.to('stream');if(this.stack[this.stack.length-1]==='compose')this.stack.pop()}await this.loadStream(false);wx.pageScrollTo({selector:'#latest-message',duration:200});this.toast('已发送')}catch(e){this.setData({sendError:e.message,progress:''});throw e}})},
 withdraw(e){if(this.data.busy)return;const scope=this.viewScope(),id=e.currentTarget.dataset.id;wx.showModal({title:'撤回资料',content:'撤回后不参与后续生成，已发布到外部的内容需人工核对。',success:r=>{if(r.confirm&&this.viewCurrent(scope))this.run(async()=>{await call('material.withdraw',{activityId:scope.id,materialId:id});if(!this.viewCurrent(scope))return;this.setData({materials:this.data.materials.filter(m=>m.id!==id),'activity.materialCount':Math.max(0,(this.data.activity.materialCount||0)-1)});await this.loadStream(false)})}})},
 async loadMembers(navigate=true){const id=this.data.activity.id;return this.readView('members',navigate,async()=>{const members=await call('members.list',{activityId:id});return {members:members.map(m=>({...m,roleText:roles[m.role]}))}})},
 memberAvatarError(e){const id=e.currentTarget.dataset.id;this.setData({members:this.data.members.map(m=>m.userId===id?{...m,avatarUrl:''}:m)})},
 memberAction(e){const m=this.data.members[e.currentTarget.dataset.index];if(this.data.busy||!m||!this.data.activity.owner||!this.data.activity.writable||m.role==='owner')return;const scope=this.viewScope();wx.showActionSheet({itemList:[m.role==='collaborator'?'取消协作者':'设为协作者',m.ai?'撤销 AI 消费授权':'授予 AI 消费授权'],success:r=>{if(!this.viewCurrent(scope))return;if(r.tapIndex===1&&m.role!=='collaborator')return this.toast('请先设为协作者');if(r.tapIndex===1)return wx.showModal({title:m.ai?'撤销授权':'授权使用你的点数',content:m.ai?'撤销后禁止该协作者发起新任务。':'该协作者确认 AI 任务后将消耗你的点数。',success:res=>{if(res.confirm&&this.viewCurrent(scope))this.updateMember(m,{role:m.role,ai:!m.ai})}});this.updateMember(m,{role:m.role==='collaborator'?'participant':'collaborator',ai:false})}})},
 removeMember(e){const m=this.data.members[e.currentTarget.dataset.index];if(this.data.busy||!m||!this.data.activity.owner||!this.data.activity.writable||m.role==='owner')return;const scope=this.viewScope();wx.showModal({title:'移除成员',content:'确定移除“'+m.name+'”吗？移除后对方无法再访问活动，历史资料保留。',confirmText:'确认移除',success:r=>{if(r.confirm&&this.viewCurrent(scope))this.updateMember(m,{remove:true})}})},
 updateMember(m,values){this.run(async()=>{await call('member.update',{activityId:this.data.activity.id,userId:m.userId,...values});await this.loadMembers(false)})},
 settings(){return this.readAction(()=>this.readView('settings',true,async()=>({activity:this.decorateActivity(await call('activity.get',{activityId:this.data.activity.id}))})))},
 editInfo(){this.setData({name:this.data.activity.name,...this.loadPreferences()});this.to('info')},
 saveInfo(){return this.run(async()=>{
  const writingPreferences=this.writingPreferences()
  const a=await call('activity.update',{activityId:this.data.activity.id,name:this.data.name,writingPreferences})
  this.rememberPreferences(a,writingPreferences);this.setActivity(a);this.to('settings')
 })},


 collection(){if(this.data.busy)return;const scope=this.viewScope(),resume=this.data.activity.status!=='collecting';wx.showModal({title:resume?'恢复收集':'暂停收集',content:resume?'恢复后，成员可继续提交文字和图片。':'暂停后停止接收新资料，仍可选材、编辑和生成文章。',success:r=>{if(r.confirm&&this.viewCurrent(scope))this.run(async()=>{this.setActivity(await call('activity.update',{activityId:scope.id,status:resume?'collecting':'paused'}))})}})},
 deleteActivity(){if(this.data.busy||!this.data.activity.owner)return;const scope=this.viewScope(),name=this.data.activity.name;wx.showModal({title:'删除活动',content:'将删除活动“'+name+'”及其资料、文章，公开分享链接也会失效。此操作不可恢复。',confirmText:'继续删除',success:first=>{if(!first.confirm||!this.viewCurrent(scope))return;wx.showModal({title:'再次确认删除',content:'确定永久删除“'+name+'”吗？所有参与者将无法再访问。',confirmText:'确认删除',success:second=>{if(!second.confirm||!this.viewCurrent(scope))return;this.run(async()=>{if(this.deleteActivityScope!==scope.id){this.deleteActivityId=null;this.deleteActivityScope=scope.id}this.deleteActivityId=this.deleteActivityId||requestId();await call('activity.delete',{activityId:scope.id,confirm:true},this.deleteActivityId);this.deleteActivityId=null;this.setData({activity:null,article:null,materials:[],displayMaterials:[],materialGroups:[],checked:[],shareUrl:'',shareArticle:null,shareDisplayHtml:'',photos:[],message:''});this.to('home');this.stack=[];await this.home();this.toast('活动已删除')})}})}})},

 copyInvite(){wx.setClipboardData({data:this.data.activity.inviteCode})},
 async loadMaterials(navigate=true){
  if(navigate){
   this.to('materials')
   const cached=peek?.('materials.list',materialQuery(this.data.activity.id))
   const snapshot=this.viewSnapshots?.materials
   const materials=cached&&!snapshot?this.decorateMaterials(cached.value.items):this.data.materials
   this.applyMaterialFilter(materials,[],{materialsComplete:!!snapshot})
  }
  await this.loadMaterialsPage()
 },
 async loadMaterialsPage(){
  const id=this.data.activity.id,hadFullList=!!this.viewSnapshots?.materials
  await this.readView('materials',false,async current=>{
   let result=await call('materials.list',materialQuery(id))
   if(!current())return
   let items=result.items
   const revision=result.revision
   if(result.hasMore&&!hadFullList){
    this.applyMaterialFilter(this.decorateMaterials(items),this.data.checked,{loading:false,refreshing:true,materialsComplete:false})
   }
   while(result.hasMore&&current()){
    result=await call('materials.list',{...materialQuery(id),offset:items.length})
    if(!current())return
    if(!result.items.length||(revision!==undefined&&result.revision!==revision))throw new Error('资料已更新，请刷新后继续选材')
    items=[...result.items,...items]
   }
   return {...this.materialFields(this.decorateMaterials(items),this.data.checked),hasMore:false,materialsComplete:true}
  })
 },
 materialFields(materials,selected){
  const items=materials.filter(m=>!m.withdrawn),valid=new Set(items.map(m=>m.id))
  const checked=selected.filter(id=>valid.has(id)),checkedIds=new Set(checked),groups=new Map()
  const displayMaterials=items.map(item=>({...item,checked:checkedIds.has(item.id)}))
  for(const item of displayMaterials){
   if(!groups.has(item.userId))groups.set(item.userId,{userId:item.userId,name:item.name,avatarUrl:item.avatarUrl||'',items:[]})
   groups.get(item.userId).items.push(item)
  }
  return {materials,checked,displayMaterials,materialGroups:[...groups.values()],allMaterialsSelected:items.length>0&&checked.length===items.length}
 },
 applyMaterialFilter(materials=this.data.materials,selected=this.data.checked,extra={}){
  this.setData({...this.materialFields(materials,selected),...extra})
 },
 checkMaterial(e){if(!this.data.activity.writable||this.data.busy)return;const id=e.currentTarget.dataset.id;if(!this.data.materials.some(m=>m.id===id&&!m.withdrawn))return;const checked=this.data.checked.includes(id)?this.data.checked.filter(x=>x!==id):[...this.data.checked,id];this.applyMaterialFilter(this.data.materials,checked)},
 selectAllMaterials(){
  if(this.data.busy||!this.data.activity.writable||this.data.refreshing||this.data.materialsComplete===false)return
  this.applyMaterialFilter(this.data.materials,this.data.allMaterialsSelected?[]:this.data.materials.filter(m=>!m.withdrawn).map(m=>m.id))
 },
 reviewSelected(){if(this.data.busy)return;if(this.stack[this.stack.length-1]==='materials')return this.back();return this.readAction(()=>this.loadMaterials())},
 generate(){if(!this.data.activity.aiAuthorized)return this.toast('请联系发起人授予 AI 消费权限');if(!this.data.activity.writable)return this.toast('请先恢复活动');if(!this.data.checked.length)return this.toast('请先选择资料');this.setData({...this.loadPreferences(),withLayout:false,generationEstimate:null,layoutExtraPoints:null,estimateError:'','expanded.generation':false});this.to('generate');this.refreshGenerationEstimate()},
 picker(e){this.setData({[e.currentTarget.dataset.field]:Number(e.detail.value)});if(this.data.screen==='generate')this.refreshGenerationEstimate()},
 generationOptions(){return {activityId:this.data.activity.id,mode:'specified',materialIds:this.data.checked.slice(),length:lengths[this.data.lengthIndex],tone:this.data.tones[this.data.toneIndex],focus:this.data.focus,withLayout:this.data.withLayout,billingVersion:1}},
 validateSelectionQuote(quote){const ids=quote.selectedMaterialIds;if(!Array.isArray(ids)||ids.length!==this.data.checked.length||!this.data.checked.every(id=>ids.includes(id)))throw new Error('选材服务尚未更新或资料已变化，请刷新后重试')},
 toggleGenerationLayout(e){this.setData({withLayout:e.detail.value.includes('layout'),generationEstimate:null});this.refreshGenerationEstimate()},
 async ensureLayoutService(){try{const features=await call('service.capabilities',{activityId:this.data.activity.id});if(!features.aiLayout||!features.bundledGeneration)throw new Error('测试服务尚未更新，请使用更新后的测试码')}catch(e){if(e.status===404||e.message==='操作不存在'||e.message==='选材方式无效')throw new Error('测试服务尚未更新，AI 排版暂不可用，请使用更新后的测试码');throw e}},
 async refreshGenerationEstimate(){const sequence=this.estimateSequence=(this.estimateSequence||0)+1;const activityId=this.data.activity.id;const options=this.generationOptions(),quoteKey=JSON.stringify(options);this.setData({estimateLoading:true,estimateError:'',generationEstimate:null,generationQuote:null});try{if(this.data.withLayout)await this.ensureLayoutService();const quote=await call('task.quote',options);this.validateSelectionQuote(quote);if(this.data.withLayout&&quote.withLayout!==true)throw new Error('AI 排版服务尚未更新，请稍后再试');if(this.estimateSequence!==sequence||this.data.activity?.id!==activityId||this.data.screen!=='generate')return;const points=quote.estimatedPoints??quote.price;this.setData({generationQuote:quote,generationQuoteKey:quoteKey,generationEstimate:Number.isFinite(points)?Math.ceil(points):null,layoutExtraPoints:Number.isFinite(quote.layoutExtraPoints)?quote.layoutExtraPoints:null})}catch(e){if(this.estimateSequence===sequence&&this.data.screen==='generate')this.setData({estimateError:e.message||'暂时无法预估，请稍后重试'})}finally{if(this.estimateSequence===sequence)this.setData({estimateLoading:false})}},
 quote(){this.run(async()=>{if(this.data.withLayout)await this.ensureLayoutService();const quote=await call('task.quote',this.generationOptions());this.validateSelectionQuote(quote);if(this.data.withLayout&&quote.withLayout!==true)throw new Error('AI 排版服务尚未更新，请稍后再试');this.setData({quote,quoteSummary:'已选择 '+this.data.checked.length+' 份资料 · '+this.data.lengths[this.data.lengthIndex]+' · '+this.data.tones[this.data.toneIndex]+(this.data.withLayout?' · 含 AI 美化排版':''),quoteFocus:this.data.focus});this.to('quote')})},
 showGenerationFeeInfo(){const quote=this.data.generationQuote;if(!quote)return;wx.showModal({title:'费用说明',content:`由活动发起人支付，最多预扣 ${quote.price} 点。完成后按实际用量结算并退还剩余点数。`,showCancel:false,confirmText:'知道了'})},
 confirmGeneration(){if(this.data.busy||this.data.estimateLoading)return;const quote=this.data.generationQuote;if(!quote||this.data.generationQuoteKey!==JSON.stringify(this.generationOptions())||quote.expires<=Date.now()){this.refreshGenerationEstimate();return this.toast('费用正在更新，请查看后再次确认')}if(quote.balance<quote.price)return showPointsSupport(this,{...quote,host:this.data.activity?.role==='collaborator'});this.run(async()=>{try{this.setData({quote});await this.startQuotedTask()}catch(e){if(e.code==='QUOTE'){await this.refreshGenerationEstimate();this.toast('资料或费用已变化，请重新确认');return}throw e}})},
 startTask(){return this.run(()=>this.startQuotedTask())},
 refreshPointQuote(){if(this.data.screen==='generate')return this.refreshGenerationEstimate();if(this.data.quote?.kind==='layout')return this.quoteLayout();return this.quote()},
 async startQuotedTask(){this.startId=this.startId||requestId();const task=await call('task.start',{activityId:this.data.activity.id,quoteId:this.data.quote.id},this.startId);this.startId=null;this.setTask(task);wx.setStorageSync('hui.task.'+this.data.activity.id,task.id);this.to('task');this.kickTask();this.pollTask()},
 pollStream(){clearTimeout(this.streamTimer);if(!this.visiblePage||this.data.screen!=='stream')return;this.streamTimer=setTimeout(async()=>{const scope=this.viewScope();try{const latest=await call('activity.get',{activityId:scope.id});if(!this.viewCurrent(scope))return;if(latest.revision!==this.data.activity.revision)this.setData({newCount:Math.max(1,latest.materialCount-this.data.activity.materialCount)})}catch(e){if(!this.viewCurrent(scope))return;if(e.status===401||e.status===403){this.handleError(e);return}}this.pollStream()},10000)},
 latest(){this.run(async()=>{await this.loadStream(false);wx.pageScrollTo({selector:'#latest-message',duration:200})})},
 setTask(task){this.setData({task:{...task,stageText:(task.kind==='layout'||task.phase==='layout')&&task.stage==='writing'?'AI 正在设计排版':stages[task.stage],active:['queued','vision','writing','review'].includes(task.stage)}})},
 kickTask(){const task=this.data.task;if(!task||task.stage!=='queued'||this.runningTask===task.id)return;this.runningTask=task.id;call('task.run',{activityId:this.data.activity.id,taskId:task.id}).catch(()=>{}).finally(()=>{this.runningTask=null})},
 taskPage(){this.run(async()=>{const taskId=this.data.task?.activityId===this.data.activity.id?this.data.task.id:this.data.activity.latestTask?.id||wx.getStorageSync('hui.task.'+this.data.activity.id);if(!taskId)return this.toast('暂无进行中的任务');this.setTask(await call('tasks.get',{activityId:this.data.activity.id,taskId}));this.to('task');this.pollTask()})},
 async checkTask(){if(!this.data.task)return;const task=await call('tasks.get',{activityId:this.data.activity.id,taskId:this.data.task.id});this.setTask(task);if(task.stage==='queued')this.kickTask()},
 pollTask(){clearTimeout(this.pollTimer);if(!this.visiblePage||this.data.screen!=='task')return;this.pollTimer=setTimeout(async()=>{try{await this.checkTask()}catch(e){this.handleError(e)}if(this.data.task?.active&&this.data.task.stage!=='review')this.pollTask()},3000)},
 articlePatch(article){if(article){article.statusText=article.publishedVersion===article.id&&article.publishedAt?'已发布':article.status==='final'?'已定稿':'草稿';article.paragraphs=article.body.split(/\n\s*\n/);article.displayHtml=renderArticle(article);article.imageUrls=article.images.map(x=>x.url)}return {article,activity:this.decorateActivity({...this.data.activity,articleStatus:article?(article.status==='final'?(article.publishedVersion===article.id&&article.publishedAt?'published':'final'):'draft'):'none'}),reviewed:false,visible:article?.membersVisible!==false}},
 async loadArticle(navigate=true,versionId){const id=this.data.activity.id,args={activityId:id,...(versionId?{versionId}:{})},cached=navigate?peek?.('article.get',args):null;if(cached){this.loadedViews={...this.loadedViews,article:true};this.setData(this.articlePatch(cached.value))}return this.readView('article',navigate,async()=>this.articlePatch(await call('article.get',args)))},
 layoutArticle(){if(!this.data.activity.aiAuthorized)return this.toast('请联系发起人授予 AI 消费权限');if(!this.data.activity.writable)return this.toast('请先恢复活动');this.setData({layoutFocus:''});this.to('layout')},
 quoteLayout(){this.run(async()=>{await this.ensureLayoutService();const quote=await call('task.quote',{activityId:this.data.activity.id,kind:'layout',mode:'smart',articleId:this.data.article.id,focus:this.data.layoutFocus});if(quote.kind!=='layout')throw new Error('测试服务尚未更新，不能执行 AI 排版');this.setData({quote,quoteSummary:'保留原文，另存排版新版本',quoteFocus:this.data.layoutFocus});this.to('quote')})},
 articleMore(){if(!this.data.activity.writable)return this.toast('活动已只读，请先恢复收集');wx.showActionSheet({itemList:['重新选材生成'],success:r=>{if(r.tapIndex===0)this.readAction(()=>this.loadMaterials())}})},
 articleDraftKey(){const user=getApp().globalData.userInfo;return user&&this.data.activity?'hui.article.draft.'+user.id+'.'+this.data.activity.id:''},
 scheduleArticleDraft(){clearTimeout(this.articleDraftTimer);this.articleDraftTimer=setTimeout(()=>this.flushArticleDraft(),500)},
 flushArticleDraft(){clearTimeout(this.articleDraftTimer);if(!this.data.dirty||this.articleEditorKey!==this.articleDraftKey())return !this.data.dirty;try{wx.setStorageSync(this.articleEditorKey,{revision:this.data.article.revision,title:this.data.editTitle,body:this.data.editBody,images:this.data.editImages,savedAt:Date.now()});this.setData({draftStatus:'修改已暂存本机'});return true}catch{this.setData({draftStatus:'本机暂存失败，请保留页面并保存文章'});return false}},
 clearArticleDraft(){clearTimeout(this.articleDraftTimer);const key=this.articleDraftKey();if(key)wx.removeStorageSync(key);this.setData({draftStatus:''})},
 toggleEditPreview(){const preview=!this.data.editPreview;this.setData({editPreview:preview,editPreviewHtml:preview?renderArticle({title:this.data.editTitle,body:this.data.editBody,images:this.data.editImages}):''})},
 editArticle(){if(!this.data.activity.writable)return this.toast('活动已归档，请先恢复');const a=this.data.article;this.articleEditorKey=this.articleDraftKey();this.setData({editTitle:a.title,editBody:a.body,editImages:a.images.map(x=>({...x})),dirty:false,editPreview:false,draftStatus:''});this.to('edit');let draft;try{draft=wx.getStorageSync(this.articleEditorKey)}catch{}if(!draft)return;const scope=this.viewScope();wx.showModal({title:'发现本机编辑草稿',content:(draft.revision!==a.revision?'文章已有更新，恢复后保存时会检查版本冲突。':'上次的修改还未保存为活动文章。')+'是否恢复继续编辑？',confirmText:'恢复草稿',cancelText:'使用已保存版',success:r=>{if(!this.viewCurrent(scope))return;if(r.confirm){this.setData({editTitle:draft.title,editBody:draft.body,editImages:draft.images.map(x=>({...x,url:a.images.find(i=>i.path===x.path)?.url||x.url})),dirty:true,'article.revision':draft.revision,draftStatus:'已恢复本机草稿'});this.flushArticleDraft()}else this.clearArticleDraft()}})},
 editInput(e){this.setData({[e.currentTarget.dataset.field]:e.detail.value,dirty:true});this.scheduleArticleDraft()},
 caption(e){const images=this.data.editImages.slice();images[e.currentTarget.dataset.index].caption=e.detail.value;this.setData({editImages:images,dirty:true});this.scheduleArticleDraft()},
 moveImage(e){const images=this.data.editImages.slice(),from=Number(e.currentTarget.dataset.index),to=from+Number(e.currentTarget.dataset.step);if(to<0||to>=images.length)return;[images[from],images[to]]=[images[to],images[from]];this.setData({editImages:images,dirty:true});this.scheduleArticleDraft()},
 removeImage(e){const images=this.data.editImages.slice();images.splice(Number(e.currentTarget.dataset.index),1);this.setData({editImages:images,dirty:true});this.scheduleArticleDraft()},
 async saveArticle(){if(this.data.busy)return false;let success=false;await this.run(async()=>{if(!this.data.editTitle.trim()||!this.data.editBody.trim())return this.toast('标题与正文不能为空');try{await call('article.save',{activityId:this.data.activity.id,revision:this.data.article.revision,title:this.data.editTitle,body:this.data.editBody,images:this.data.editImages.map(x=>({path:x.path,caption:x.caption}))});this.clearArticleDraft();this.setData({dirty:false});await this.loadArticle(false);this.toast('已保存');success=true}catch(e){if(e.code==='VERSION_CONFLICT'){wx.showModal({title:'文章已被其他人修改',content:'你的修改已保留。是否加载最新版本信息，再将你的修改另存为新版本？',success:async r=>{if(r.confirm){const latest=await call('article.get',{activityId:this.data.activity.id});this.setData({'article.revision':latest.revision});this.toast('请核对后再次保存')}}})}throw e}});return success},
 async versions(){this.run(async()=>{const versions=await call('articles.list',{activityId:this.data.activity.id});this.setData({versions:versions.reverse().map(v=>({...v,time:new Date(v.createdAt).toLocaleString(),statusText:v.status==='final'?'已定稿':'草稿'}))});this.to('versions')})},
 openVersion(e){this.run(async()=>{const version=await call('article.get',{activityId:this.data.activity.id,versionId:e.currentTarget.dataset.id});version.paragraphs=version.body.split(/\n\s*\n/);version.displayHtml=renderArticle(version);this.setData({version});this.to('version')})},
 restoreVersion(){wx.showModal({title:'恢复此版本',content:'将以所选内容创建新的草稿版本，需重新核对并定稿。当前内容保留在历史版本中；已有公开链接仍展示此前定稿内容。',success:r=>{if(r.confirm)this.run(async()=>{await call('article.restore',{activityId:this.data.activity.id,versionId:this.data.version.id,revision:this.data.article.revision});await this.loadArticle()})}})},
 reviewed(e){this.setData({reviewed:e.detail.value.length>0})},
 finalize(){return this.run(async()=>{const revision=this.data.article.revision;if(this.finalizeRevision!==revision){this.finalizeRequestId=null;this.finalizeRevision=revision}this.finalizeRequestId=this.finalizeRequestId||requestId();const result=await call('article.finalizePublish',{activityId:this.data.activity.id,revision},this.finalizeRequestId);this.finalizeRequestId=null;if(result.token){const url=getApp().globalData.baseUrl+'/s/'+result.token;try{wx.setStorageSync('hui.share.'+this.data.activity.id,url)}catch{}this.setData({shareUrl:url})}await this.loadArticle(false);await this.prepareSharePage()})},

 used(){this.setData({usedIds:(this.data.article?.usedIds||[]).join('、'),omitted:this.data.article?.omitted||[]});this.to('used')},
 sharePage(){return this.run(()=>this.prepareSharePage())},
 async prepareSharePage(navigate=true){const id=this.data.activity.id;if(navigate){this.setData({shareUrl:'',shareArticle:null,shareDisplayHtml:''});this.to('share')}const cached=wx.getStorageSync('hui.share.'+id)||'',prefix=getApp().globalData.baseUrl+'/s/';const share=await call('article.shareLink',{activityId:id,...(cached.startsWith(prefix)?{cachedToken:cached.slice(prefix.length)}:{})});const published=await call('public.article',{token:share.token});const url=prefix+share.token;this.setData({shareUrl:url,shareArticle:published,shareDisplayHtml:renderArticle(published),'article.shareEnabled':true});try{wx.setStorageSync('hui.share.'+id,url)}catch{}},
 enableShare(){if(this.data.busy)return;const scope=this.viewScope();if(this.data.article.shareEnabled)return wx.showModal({title:'重置分享链接？',content:'重置后，之前发给他人的链接将立即失效，需要重新发送新链接。',confirmText:'重置链接',success:r=>{if(r.confirm&&this.viewCurrent(scope))this.createShareLink()}});return this.createShareLink()},
 createShareLink(){this.run(async()=>{const share=await call('article.share',{activityId:this.data.activity.id,enabled:true});const url=getApp().globalData.baseUrl+'/s/'+share.token;this.setData({shareUrl:url,'article.shareEnabled':true});wx.setStorageSync('hui.share.'+this.data.activity.id,url)})},
 copyArticleLink(){const url=this.data.shareUrl||wx.getStorageSync('hui.share.'+this.data.activity.id);if(!url)return this.toast('本机未保存链接，请使用原分享链接，或重置后重新发送');wx.setClipboardData({data:url})},
 closeShare(){wx.showModal({title:'关闭公开分享',content:'之前分享给他人的链接将失效。',success:r=>{if(r.confirm)this.run(async()=>{await call('article.share',{activityId:this.data.activity.id,enabled:false});wx.removeStorageSync('hui.share.'+this.data.activity.id);this.setData({shareUrl:'','article.shareEnabled':false})})}})},
 markPublished(){this.run(async()=>{await call('article.publish',{activityId:this.data.activity.id,url:this.data.publishUrl});this.toast('已记录，不会自动发布公众号')})},
 async profile(navigate=true){const applied=await this.readView('profile',navigate,async()=>({user:await call('me')}));if(applied)getApp().setUserInfo(this.data.user)},
 accountSettings(){wx.navigateTo({url:'/pages/account/index'})},
 rename(){wx.navigateTo({url:'/pages/login/index?profile=1'})},
 async points(navigate=true){return this.readView('points',navigate,async()=>{const result=await call('points.list');return {user:result.user,ledger:result.items.map(x=>({...x,time:new Date(x.at).toLocaleString(),label:({gift:'新用户赠点',freeze:'AI 任务冻结',settle:'AI 任务结算',refund:'失败退款',adjust:'运营调整'})[x.kind]})),hasMorePoints:result.items.length===30}})},
 morePoints(){if(this.data.busy||!this.data.hasMorePoints)return;this.run(async()=>{const r=await call('points.list',{offset:this.data.ledger.length});this.setData({ledger:[...this.data.ledger,...r.items.map(x=>({...x,time:new Date(x.at).toLocaleString(),label:({gift:'新用户赠点',freeze:'AI 任务冻结',settle:'AI 任务结算',refund:'失败退款',adjust:'运营调整'})[x.kind]}))],hasMorePoints:r.items.length===30})})},
 pointDetail(e){const l=this.data.ledger[e.currentTarget.dataset.index];wx.showModal({title:l.label,content:`流水号：${l.id}\n可用变动：${l.amount}\n冻结变动：${l.frozen}\n变动前：${l.before}\n变动后：${l.after}\n${l.reason||''}`,showCancel:false})},
 logout(){wx.showModal({title:'退出登录',content:'同一微信再次登录可恢复账号。',success:r=>{if(r.confirm)this.run(async()=>{await call('auth.logout');getApp().clearSession();this.setData({user:null,screen:'login',title:'登录'})})}})},
})
