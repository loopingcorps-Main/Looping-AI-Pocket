import type {CompanionPreferences,CompanionAlivePreferences} from '../../../../packages/contracts/companion.ts';
import {PockyState,cadence,equipment,idleDelay,idleGesture,type Pose} from './behavior.ts';
import {getClip,neuroClips,clipName} from './neuro-assets.ts';
import {fit,perches,plan,segment,clamp,companionStage,companionDisplaySize,stageCentre,latestCompanionPosition,type Position,type Rect,type Field} from './playground.ts';

const protectedUI=[
  'button','input','textarea','select','a','label','summary','[contenteditable]','[role=button]','[role=alert]',
  'pre','.message','.chat-top','.chat-brand','.chat-welcome h1','.chat-welcome p','.capability-note',
  '.chat-welcome small','.chat-welcome .starter-actions','.composer-wrap','.settings-content','.message-list>p','.form-review-card',
  '.project-panel h2','.empty-history','.history-scroll h3','.project-panel small','.workflow-panel','.app-alert','.history-item',
  '.document-read-card','.document-sources','.source-disclosure','.source-excerpt','.history-scroll p','.chat-model-select','.settings-tabs','.composer-note','.sidebar-footer','.chat-alert','.attachment-menu','.message-list>div'
].join(',');
function measure(root:HTMLElement,asked:number,actor:HTMLElement):Field {
  const w=window.innerWidth,h=window.innerHeight,size=Math.min(asked,Math.max(0,Math.min(w,h)-12));
  const avoid:Rect[]=[],ledges:Rect[]=[];
  for(const el of root.querySelectorAll(protectedUI+',.project-panel,.chat-sidebar,.composer-wrap,.message,.conversation-column,.sidebar-footer')){
    if(actor.contains(el))continue;
    // Descendants cannot add obstacles inside an already protected, clipped panel.
    if(el.parentElement?.closest('.composer-wrap,.chat-top,.settings-content,.message,.workflow-panel,.sidebar-footer,.settings-tabs'))continue;
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height||r.top>=h||r.bottom<=0||r.left>=w||r.right<=0)continue;
    if(el.matches('.project-panel,.chat-sidebar,.composer-wrap,.message,.conversation-column,.sidebar-footer'))ledges.push({x:r.left,y:r.top,w:r.width,h:r.height});
    if(!el.matches(protectedUI))continue;
    const padding=5;
    avoid.push({x:Math.floor(r.left)-padding,y:Math.floor(r.top)-padding,w:Math.ceil(r.width)+padding*2+1,h:Math.ceil(r.height)+padding*2+1});
  }
  // During a dialog the companion leaves the whole modal surface to its controls.
  if(size<44||root.querySelector('[aria-modal=true],dialog[open],.dialog-overlay,.modal-backdrop,.drop-zone-active,.floating-menu')){
    avoid.push({x:0,y:0,w,h});
  }
  return {w,h,size,avoid,ledges};
}
const dist=(a:Position,b:Position)=>Math.hypot(a.x-b.x,a.y-b.y);
function measureFollow(root:HTMLElement,asked:number){
  const scroll=root.parentElement?.querySelector<HTMLElement>('.messages');
  const bounds=root.getBoundingClientRect();
  const w=Math.min(root.clientWidth,scroll?.clientWidth??root.clientWidth),h=Math.min(root.clientHeight,scroll?.clientHeight??root.clientHeight);
  const gutter=scroll?Math.max(0,parseFloat(getComputedStyle(scroll).paddingLeft)||0):0;
  const field=companionStage(w,h,Math.max(0,Math.min(asked,gutter-12)));
  const rail={x:0,y:0,w:Math.min(w,gutter),h};
  let target:Rect|null=null;
  for(const el of scroll?.querySelectorAll<HTMLElement>('.message-list > *')??[]){
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    const local={x:r.left-bounds.left,y:r.top-bounds.top,w:r.width,h:r.height};
    if(el.matches('.message.assistant'))target=local;
    // Clip to the message viewport. Off-screen cards must not become invisible
    // obstacles, while every visible card, status and button remains protected.
    const x=Math.max(0,local.x-6),y=Math.max(0,local.y-6),right=Math.min(w,local.x+local.w+6),bottom=Math.min(h,local.y+local.h+6);
    if(right>x&&bottom>y)field.avoid.push({x,y,w:right-x,h:bottom-y});
  }
  return {field,target,rail};
}
export function enterPlayground(actor:HTMLButtonElement,fsm:PockyState,get:()=>CompanionPreferences,move:(x:number,y:number)=>void,alive:()=>CompanionAlivePreferences,chirp:()=>void){
  const root=actor.parentElement!,stage=root.classList.contains('neuro-stage'),follow=root.classList.contains('neuro-follow'),sprite=actor.querySelector<HTMLElement>('.pocky-rig')!;
  const observedRoot=follow?root.parentElement!:root;
  const system=window.matchMedia('(prefers-reduced-motion: reduce)');
  let field:Field,point:Position|null=null,route:Position[]=[],idleAt=0,nextPose=0,nowPose:Pose='rest',since=0;
  let priorClip:ReturnType<typeof getClip>,pin='',timer=0,draw=0,dirty=true,begin=false,last=performance.now(),guardUntil=0;
  let drag:{id:number;dx:number;dy:number;start:Position;moved:boolean}|null=null;
  const delay=()=>idleDelay(get().frequency,alive().personality,Math.random());
  const postpone=()=>{idleAt=performance.now()+delay()};
  const schedule=()=>{
    if(document.hidden||draw)return;
    window.clearTimeout(timer);draw=requestAnimationFrame(paint);
  };
  const invalidate=()=>{dirty=true;schedule();};
  const bump=()=>{const n=performance.now();fsm.interact(n);postpone();route=[];schedule()};
  function userInput(e:Event){
    // Only occurrence on the composer is observed. Never copy text, key codes or input data.
    if(e.target instanceof HTMLTextAreaElement&&e.target.closest('.composer')){
      fsm.interact(performance.now(),true);route=[];postpone();schedule();
    }
  }
  function place(){
    if(!point){actor.hidden=true;return;}
    actor.hidden=false;actor.style.transform='translate3d('+point.x.toFixed(1)+'px,'+point.y.toFixed(1)+'px,0)';
  }
  function restore(){
    const prefs=get();
    const following=follow?measureFollow(root,companionDisplaySize(prefs.size)):null;
    field=following?.field??(stage?companionStage(root.clientWidth,root.clientHeight,companionDisplaySize(prefs.size)):measure(root,prefs.size,actor));dirty=false;route=[];
    actor.style.width=actor.style.height=field.size+'px';
    const key=[prefs.x,prefs.y,prefs.roam,prefs.size].join(':');
    const changed=pin!==key;pin=key;
    const anchor=root.querySelector('.companion-avatar-anchor')?.getBoundingClientRect();
    const home=actor.parentElement?.querySelector('.pocky-home')?.getBoundingClientRect();
    let preferred={x:(field.w-field.size)*prefs.x,y:(field.h-field.size)*prefs.y};
    if(anchor&&anchor.width&&anchor.height){preferred={x:anchor.x+(anchor.width-field.size)*.5,y:anchor.y+(anchor.height-field.size)*.5};}
    else if(home&&prefs.roam&&!prefs.reduced&&!system.matches&&!begin&&prefs.x===.76&&prefs.y===.56){
      preferred={x:home.x+(home.width-field.size)*.5,y:home.y+(home.height-field.size)*.5};
    }else if(point&&!changed&&(prefs.roam||drag))preferred=point;
    // Start in the centre and return there for real jobs. Idle movement and
    // dragging stay inside the dedicated stage, without covering chat controls.
    point=following?latestCompanionPosition(field,following.target,following.rail):stage?(fsm.busy()||!begin?stageCentre(field):field.size>=44?fit(preferred,field):null):fit(preferred,field);place();if(!point)return;
    begin=true;
  }
  function travel(now:number){
    if(!point)return;
    if(follow){fsm.chooseIdle('look',now);return;}
    const ledges=perches(field);
    for(let i=0;i<8;i++){
      const candidate=i<3&&ledges.length?ledges[Math.floor(Math.random()*ledges.length)]:
        fit({x:Math.random()*(field.w-field.size),y:Math.random()*(field.h-field.size)},field);
      if(!candidate||dist(point,candidate)<field.size*(stage ? .2 : .7))continue;
      const next=plan(point,candidate,field);
      if(next.length&&next.length<=36){route=next;return;}
    }
    fsm.chooseIdle('look',now);
  }
  function paint(now:number){
    draw=0;if(document.hidden)return;
    const prefs=get(),dt=Math.min(Math.max(0,now-last),130);last=now;
    if(dirty)restore();
    const busy=fsm.busy(),state=fsm.current(now);
    const idleActive=!!neuroClips&&!prefs.reduced&&!system.matches&&prefs.intensity>0&&prefs.frequency>0&&!busy&&alive().personality!=='quiet';
    const mobile=idleActive&&prefs.roam;
    actor.dataset.roam=String(mobile);
    if(!mobile||state!=='rest')route=[];
    if(!point)return;
    actor.style.fontSize=Math.max(12,field.size*.23)+'px';
    if(idleActive&&!route.length&&!drag&&state==='rest'&&now>idleAt&&prefs.frequency&&now>guardUntil){
      postpone();
      if(mobile&&Math.random()<.63)travel(now);
      else fsm.chooseIdle(idleGesture(alive().personality,Math.random()),now);
    }
    if(route.length&&!drag&&now>=guardUntil){
      const target=route[0],length=dist(point,target),travelPx=dt*(.046+.12*prefs.intensity/100);
      const ratio=Math.min(1,travelPx/Math.max(.001,length));
      const next={x:point.x+(target.x-point.x)*ratio,y:point.y+(target.y-point.y)*ratio};
      if(!segment(point,next,field))route=[];
      else{
        if(Math.abs(target.x-point.x)>1)actor.dataset.side=target.x>point.x?'right':'left';
        point=next;place();
        if(ratio>=1){route.shift();if(!route.length){fsm.chooseIdle('sit',now);postpone()}}
      }
    }
    const pose=drag&&!busy?'drag':route.length?'walk':fsm.current(now);
    const clip=getClip(pose);
    const fps=clip?Math.min(clip.fps,cadence(prefs,busy,false,system.matches,pose)):0;
    if(nowPose!==pose||actor.dataset.pose!==pose){
      nowPose=pose;since=now;actor.dataset.pose=pose;nextPose=0;
      if(pose!=='walk')actor.dataset.side='front';
    }
    actor.dataset.prop=equipment[pose]??'none';
    actor.dataset.bakedProps=clip?.bakedProps?'true':'false';
    actor.dataset.clip=clipName(pose);
    actor.dataset.asset=clip?'present':'missing';
    if(clip!==priorClip){
      sprite.style.backgroundImage=clip?'url("'+clip.src+'")':'';
      sprite.style.backgroundSize=clip?(clip.frames*100)+'% 100%':'contain';
      priorClip=clip;
    }
    actor.dataset.energy=fps===0?'still':fps<=6?'eco':'normal';
    actor.style.setProperty('--energy',String(prefs.intensity/100));
    if(now>=nextPose||fps===0){
      const elapsed=clip?Math.floor((now-since)/1000*clip.fps):0;
      const ix=clip&&fps?(clip.oneShot?Math.min(elapsed,clip.frames-1):elapsed%clip.frames):0;
      sprite.style.backgroundPosition=clip?(ix*100/(clip.frames-1))+'% 0':'center';
      nextPose=now+1000/Math.max(1,fps)-1;
    }
    // Single bounded sprite update; no WebGL, video decoder or live 3D.
    const animating=fps>0&&!!clip&&clip.frames>1;
    const lapse=animating?Math.ceil(1000/fps):pose==='hello'?3740:Math.max(100,Math.min(1500,idleAt-now>0?idleAt-now:1500));
    timer=window.setTimeout(schedule,lapse);
  }
  function grab(e:PointerEvent){
    if(follow||!point||drag||e.button!==0||!e.isPrimary||root.querySelector('.companion-avatar-anchor'))return;
    e.stopPropagation();actor.setPointerCapture(e.pointerId);route=[];
    drag={id:e.pointerId,dx:e.clientX-point.x,dy:e.clientY-point.y,start:point,moved:false};
    schedule();
  }
  function slide(e:PointerEvent){
    if(!drag||drag.id!==e.pointerId)return;
    const next={x:clamp(e.clientX-drag.dx,field.w-field.size),y:clamp(e.clientY-drag.dy,field.h-field.size)};
    if(dist(drag.start,next)>3)drag.moved=true;
    if(drag.moved&&segment(point??drag.start,next,field)){point=next;place();}
  }
  function release(e:PointerEvent){
    if(!drag||e.pointerId!==drag.id)return;
    const held=drag;drag=null;
    if(held.moved)fsm.interact(performance.now());
    if(held.moved)guardUntil=performance.now()+360;
    if(actor.hasPointerCapture(e.pointerId))actor.releasePointerCapture(e.pointerId);
    if(held.moved&&point&&e.type==='pointerup'){
      const next=fit(point,field)??held.start;
      point=next;place();if(!follow)move(next.x/Math.max(1,field.w-field.size),next.y/Math.max(1,field.h-field.size));
    }else point=held.start;
    postpone();if(follow&&e.type==='pointerup')schedule();else invalidate();
  }
  function click(e:MouseEvent){
    if(e.detail>0&&performance.now()<guardUntil)return;
    if(alive().interactive&&fsm.gesture(performance.now(),e.detail===2)){chirp();postpone();schedule();}
  }
  function keyboard(e:KeyboardEvent){
    if(e.key==='Enter'&&e.shiftKey&&alive().interactive){e.preventDefault();if(fsm.gesture(performance.now(),true)){chirp();postpone();schedule();}return;}
    const d:Record<string,Position>={ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}};
    if(follow||!point||!Object.hasOwn(d,e.key)||root.querySelector('.companion-avatar-anchor'))return;
    e.preventDefault();e.stopPropagation();route=[];
    const v=d[e.key],step=e.shiftKey?48:16;
    const p=fit({x:point.x+v.x*step,y:point.y+v.y*step},field);
    if(p){point=p;place();if(!follow)move(p.x/Math.max(1,field.w-field.size),p.y/Math.max(1,field.h-field.size));}
    postpone();schedule();
  }
  function visibility(){
    clearTimeout(timer);cancelAnimationFrame(draw);draw=0;route=[];
    if(document.hidden){actor.hidden=true;return;}
    invalidate();
  }
  function onChange(){
    if(fsm.busy())route=[];
    if(get().roam===false||get().reduced||system.matches||alive().personality==='quiet')route=[];
    if(follow||pin!==[get().x,get().y,get().roam,get().size].join(':'))dirty=true;
    postpone();schedule();
  }
  const observer=new MutationObserver(items=>{
    if(items.some(r=>!actor.contains(r.target)&&r.target!==actor))invalidate();
  });
  observer.observe(observedRoot,{subtree:true,childList:true,characterData:follow,attributes:true,attributeFilter:['open','hidden','class','aria-expanded']});
  const resize=new ResizeObserver(invalidate);
  resize.observe(root);
  observedRoot.querySelectorAll('.messages,.message-list,.composer-wrap,.project-panel,.chat-sidebar,.chat-body').forEach(e=>resize.observe(e));
  const controller=new AbortController(),options={signal:controller.signal};
  document.addEventListener('visibilitychange',visibility,options);
  document.addEventListener('input',userInput,options);
  // Movement wakes a sleeping companion, without recording coordinates.
  document.addEventListener('pointermove',()=>{
    if(nowPose==='nap'&&!draw)bump();
  },{...options,passive:true});
  document.addEventListener('pointerdown',bump,{...options,capture:true,passive:true});
  document.addEventListener('focusin',bump,options);
  window.addEventListener('scroll',invalidate,{...options,capture:true,passive:true});
  window.addEventListener('resize',invalidate,options);
  system.addEventListener('change',onChange,options);
  actor.addEventListener('pointerdown',grab,options);actor.addEventListener('pointermove',slide,options);
  for(const event of ['pointerup','pointercancel','lostpointercapture'] as const)actor.addEventListener(event,release,options);
  actor.addEventListener('click',click,options);actor.addEventListener('keydown',keyboard,options);
  postpone();restore();schedule();
  return {onChange,update:(event:Parameters<PockyState['update']>[0])=>{
    const busy=fsm.busy(),prev=fsm.current(performance.now());fsm.update(event,performance.now());
    if(busy!==fsm.busy()||prev!==fsm.current(performance.now())){route=[];if(stage&&fsm.busy())dirty=true;postpone();schedule();}
  },destroy(){controller.abort();observer.disconnect();resize.disconnect();clearTimeout(timer);cancelAnimationFrame(draw);}};
}

