import {test} from 'node:test';
import assert from 'node:assert/strict';
import {starIndex,isRecent,placeStarLabels} from '../src/starIndex.ts';
import {snapshot,atlasMock} from '../demo/atlas.mjs';

test('7 天从快照倒推，排除时间缺失、未来和恰好满 7 天',()=>{
  const ref=29000000;
  for(const offset of [0,.9,1,10079])assert.equal(isRecent(ref-offset,ref),true);
  for(const t of [0,-1,NaN,undefined,ref+1,ref-10080,ref-15000])assert.equal(isRecent(t,ref),false);
  const items=snapshot.stars.flatMap(s=>s.topics).flatMap(t=>t.points);
  assert.equal(items.length,14112);
  assert.equal(items.filter(([minute])=>isRecent(minute,Date.parse(snapshot.generatedAt)/60000)).length,1642);
});

test('14,112 个点的总览和展开命中与穷举最近点一致，滚轮缩放不重建网格',()=>{
  let seed=61228;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const points=Array.from({length:14112},()=>({r:.26+rand()*.807,a:Math.PI*2*rand(),b:Math.PI*2*rand()}));
  for(const drilled of [false,true]){
    const {near,xy,bytes}=starIndex(points,drilled);
    assert.equal(bytes,206208);
    for(let i=0;i<points.length;i++)assert.equal(near(xy[2*i],xy[2*i+1],.0000005),i);
    for(let n=0;n<700;n++){
      const x=rand()*2.45-1.225,y=rand()*2.45-1.225;
      const radius=[.75,1,3,6][n%4]*[106,204,376][n%3], r=(n%2?6:12)/radius;
      let which=-1,dist=r*r;
      for(let i=0;i<points.length;i++){
        const d=(xy[i*2]-x)**2+(xy[i*2+1]-y)**2;
        if(d<dist){dist=d;which=i}
      }
      assert.equal(near(x,y,r),which);
    }
    assert.equal(near(3,4,.1),-1);assert.equal(near(0,0,0),-1);
  }
  assert.equal(starIndex([],false).near(.2,.2,.03),-1);
});

test('所有示例课程第一个、中间和最后一个点都映射回对应文件，无跨主题偏移',()=>{
  for(const c of snapshot.stars)for(const topic of c.topics){
    for(const offset of [0,Math.floor(topic.points.length/2),topic.points.length-1]){
      const {items}=atlasMock(new URLSearchParams({parent:topic.id,offset,limit:1}));
      assert.equal(items.length,1);
      const f=items[0];
      assert.equal(f.course,c.id);assert.equal(f.parent,topic.id);assert.equal(f.position,offset);
      assert.equal(Math.floor(f.updatedAt/60000),topic.points[offset][0]);
      assert.equal(f.chunks,topic.points[offset][1]);
    }
  }
});

test('一个大主题旁的密集名称互相让开，保留顺序、数据角度和热区',()=>{
  const tau=2*Math.PI;
  for(const sizes of [[5600,210,60,48,44,25,20,8,6,10],[7100,2550,1670,1090,980,820,700,520,440,375,280,121,82,3420],
    [1600,206,121,19,8,5,2,2,2,2,2,1,1,2250]]){
    const roots=sizes.map(Math.sqrt),sum=roots.reduce((a,b)=>a+b,0);
    let at=.035/2;
    const mids=roots.map(r=>{const angle=r/sum*(tau-.035*sizes.length);at+=angle+.035;return at-.035-angle/2});
    for(const [rim,space,h,w,tall] of [[310,1360,746,116,34],[144,770,396,86,34],[138,772,384,86,44],[102,415,420,86,44]]){
      const boxes=mids.map((mid,i)=>Object.freeze({mid,width:i%4?w:42,height:tall}));
      const pos=placeStarLabels(boxes,rim,space,h);
      assert.equal(pos.length,sizes.length);
      for (const [i,p] of pos.entries()){
        assert.equal(boxes[i].mid,mids[i]);
        assert.ok(Number.isFinite(p.x+p.y));
        assert.ok(Math.abs(p.x)+boxes[i].width/2<=space/2);
        assert.ok(Math.abs(p.y)+tall/2<=h/2);
        assert.ok(p.angle<pos[(i+1)%pos.length].angle+(i===pos.length-1?tau:0));
        for(let j=i+1;j<pos.length;j++)
          assert.ok(Math.abs(p.x-pos[j].x)>=(boxes[i].width+boxes[j].width)/2+2 || Math.abs(p.y-pos[j].y)>=tall+2,
             'touch targets '+i+' / '+j+' collide at '+space);
      }
    }
  }
  assert.deepEqual(placeStarLabels([],100,700,380),[]);
});
