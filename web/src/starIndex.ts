// 坐标在星图本地空间中固定。平移缩放只换视口，不复制文件或重建查找表。
export type Point = {
  topic:string; position:number; dayMinute:number; chunks:number; days:number;
  a:number; b:number; r:number; alpha:number; s:number; fresh?:number; recent:boolean;
};

const SIDE=96, EDGE=1.1;
const cell=(v:number)=>Math.max(0,Math.min(SIDE-1,Math.floor((v+EDGE)*SIDE/(2*EDGE))));

export function starIndex(points:Point[],drilled:boolean) {
  const xy=new Float32Array(points.length*2);
  const heads=new Int32Array(SIDE*SIDE).fill(-1);
  const next=new Int32Array(points.length);
  for (let i=0;i<points.length;i++) {
    const p=points[i],angle=drilled ? p.b : p.a;
    const x=xy[2*i]=Math.sin(angle)*p.r, y=xy[2*i+1]=-Math.cos(angle)*p.r;
    const bucket=cell(x)+cell(y)*SIDE;
    next[i]=heads[bucket];
    heads[bucket]=i;
  }
  function near(x:number,y:number,tolerance:number,onlyRecent=false) {
    if (!(tolerance>0) || Math.abs(x)>EDGE+tolerance || Math.abs(y)>EDGE+tolerance) return -1;
    const x1=cell(x-tolerance),x2=cell(x+tolerance),y1=cell(y-tolerance),y2=cell(y+tolerance);
    let best=tolerance*tolerance,index=-1;
    for(let j=y1;j<=y2;j++) for(let i=x1;i<=x2;i++) {
      for(let n=heads[i+SIDE*j];n!==-1;n=next[n]) {
        if(onlyRecent&&!points[n].recent)continue;
        const dx=xy[2*n]-x,dy=xy[2*n+1]-y,d=dx*dx+dy*dy;
        if(d<best) {best=d;index=n;}
      }
    }
    return index;
  }
  return {xy,near,bytes:xy.byteLength+heads.byteLength+next.byteLength};
}
export function isRecent(minute:number,cutoff:number) {
  return minute>0 && minute<=cutoff && cutoff-minute<7*1440;
}

// Relax only the label positions. A course with one very large topic can put
// several tiny, neighbouring sectors less than one button apart. Neither the
// file coordinates nor the sector angles may change when the window resizes.
type Caption = {mid:number; width:number; height:number};
export function placeStarLabels(items:Caption[],rim:number,space:number,height=Infinity) {
  const tau=Math.PI*2;
  const limit=space/2-2;
  const padY=Math.min(24,Math.max(0,136-rim));
  function position(item:Caption,angle:number) {
    const x=Math.sin(angle), y=-Math.cos(angle);
    const pad=Math.min(1,Math.max(-1,x*4));
    const edge=Math.max(0,limit-item.width/2);
    const cx=x*(rim+24)+pad*item.width/2;
    const radius=Math.min(rim+14+item.height/2+padY,(height-item.height)/2-2);
    return {angle,x:Math.max(-edge,Math.min(edge,cx)),y:y*radius};
  }
  const placed=items.map(item=>position(item,item.mid));
  if (placed.length<2) return placed;
  const step=1/(rim+24);
  for (let pass=0;pass<180;pass++) {
    let moved=false;
    for (let i=0;i<items.length;i++) {
      const j=(i+1)%items.length;
      const a=items[i],b=items[j],u=placed[i],v=placed[j];
      const horizontal=(a.width+b.width)/2+4, vertical=(a.height+b.height)/2+4;
      const overlap=(p:typeof u,q:typeof v)=>Math.abs(p.x-q.x)<horizontal && Math.abs(p.y-q.y)<vertical;
      if(!overlap(u,v)) continue;
      // Share the minimum tangent shift, without changing circular order.
      const gap=v.angle-u.angle+(j===0 ? tau : 0);
      let delta=step;
      while (gap+2*delta<Math.PI && overlap(position(a,u.angle-delta),position(b,v.angle+delta))) delta+=step;
      placed[i]=position(a,u.angle-delta);
      placed[j]=position(b,v.angle+delta);
      moved=true;
    }
    if(!moved) break;
  }
  return placed;
}
