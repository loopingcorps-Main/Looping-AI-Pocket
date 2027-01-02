export type Position={x:number;y:number};
export type Rect=Position&{w:number;h:number};
export interface Field {w:number;h:number;size:number;avoid:Rect[];ledges:Rect[]}
export function clamp(value:number,bound:number){
  return Math.max(0,Math.min(Number.isFinite(value)?value:0,Math.max(0,bound)));
}
export function inside(point:Position,field:Field){
  return field.w>=field.size&&field.h>=field.size&&Number.isFinite(point.x)&&Number.isFinite(point.y)
    &&point.x>=0&&point.y>=0&&point.x+field.size<=field.w&&point.y+field.size<=field.h;
}
export function safe(p:Position,f:Field){
  return inside(p,f)&&!f.avoid.some(r=>p.x<r.x+r.w&&r.x<p.x+f.size&&p.y<r.y+r.h&&r.y<p.y+f.size);
}
export function segment(a:Position,b:Position,f:Field){
  if(!inside(a,f)||!inside(b,f))return false;
  // Sweep the complete character rectangle along the path, not only its feet.
  return !f.avoid.some(r=>{
    let near=0,far=1;
    for(const axis of ['x','y'] as const){
      const delta=b[axis]-a[axis];
      const start=r[axis]-f.size,stop=r[axis]+(axis==='x'?r.w:r.h);
      if(!delta){if(a[axis]<=start||a[axis]>=stop)return false;continue;}
      const first=(start-a[axis])/delta,last=(stop-a[axis])/delta;
      near=Math.max(near,Math.min(first,last));far=Math.min(far,Math.max(first,last));
      if(near>=far)return false;
    }
    return true;
  });
}
export function fit(desired:Position,f:Field):Position|null{
  const p={x:clamp(desired.x,f.w-f.size),y:clamp(desired.y,f.h-f.size)};
  if(safe(p,f))return p;
  // Closest free corner or edge. Sweep from the preferred point before hiding.
  let best:Position|null=null,cost=Infinity;
  const xs=[0,p.x,f.w-f.size],ys=[0,p.y,f.h-f.size];
  for(const r of f.avoid){xs.push(r.x-f.size,r.x+r.w);ys.push(r.y-f.size,r.y+r.h);}
  for(const x of xs)for(const y of ys){
    const d=(x-p.x)**2+(y-p.y)**2;
    if(d<cost&&safe({x,y},f)){cost=d;best={x,y};}
  }
  return best;
}
// A bounded, four-way route around a panel if the straight path is blocked.
export function plan(a:Position,b:Position,f:Field):Position[]{
  if(!safe(a,f)||!safe(b,f))return [];
  if(segment(a,b,f))return [b];
  const step=Math.max(24,Math.ceil(f.w/48),Math.ceil(f.h/36));
  const queue=[{p:a,via:-1}];
  const seen=new Set<string>();
  for(let i=0;i<queue.length&&i<1800;i++){
    const {p}=queue[i];
    if(segment(p,b,f)){
      const route=[b];
      for(let k=i;k>0;k=queue[k].via)route.unshift(queue[k].p);
      return route;
    }
    for(const [dx,dy] of [[step,0],[-step,0],[0,step],[0,-step]]){
      const next={x:p.x+dx,y:p.y+dy},key=next.x+','+next.y;
      if(seen.has(key)||!segment(p,next,f))continue;
      seen.add(key);queue.push({p:next,via:i});
    }
  }
  return [];
}
export function perches(f:Field){
  const points:Position[]=[];
  for(const r of f.ledges){
    if(r.w<f.size)continue;
    for(const fraction of [.05,.5,.95]){
      const p={x:r.x+(r.w-f.size)*fraction,y:r.y-f.size-6};
      if(safe(p,f))points.push(p);
    }
  }
  return points;
}


// The reserved in-flow stage contains no message or composer controls. Local
// coordinates stay inside its actual measured bounds, including short windows.
// Preserve the saved 52–152 size range understood by older app versions; the
// new chat stage draws at twice the logical size, constrained to the viewport.
export function companionDisplaySize(logical:number){return logical*2;}
export function companionStage(w:number,h:number,asked:number):Field{
  const width=Math.max(0,Math.floor(w)),height=Math.max(0,Math.floor(h));
  return {w:width,h:height,size:Math.max(0,Math.min(asked,width-8,height-8)),avoid:[],ledges:[]};
}
export function stageCentre(f:Field):Position|null{
  return f.size>=44?fit({x:(f.w-f.size)/2,y:(f.h-f.size)/2},f):null;
}

// Only the visible newest assistant reply may anchor the actor. Both the
// preferred position and the reserve are to its left; never park elsewhere.
export function latestCompanionPosition(f:Field,target:Rect|null,rail:Rect):Position|null{
  if(!target||f.size<44||!inside({x:0,y:0},f))return null;
  const gap=12;
  const top=Math.max(0,target.y),bottom=Math.min(f.h,target.y+target.h);
  if(bottom<=top||target.x<=0||target.x>=f.w)return null;
  const y=clamp((top+bottom-f.size)/2,f.h-f.size);
  const candidates=[{x:target.x-f.size-gap,y},{x:rail.x+(rail.w-f.size)/2,y}];
  for(const p of candidates){
    if(p.x+f.size<=target.x-gap&&p.y<bottom&&p.y+f.size>top&&safe(p,f))return p;
  }
  return null;
}
