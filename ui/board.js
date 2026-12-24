// Scale geometry once in the drawing transform. Labels and annotations remain screen-sized.
const canvas=$('canvas'), feedback=$('feedback'), baseContext=canvas.getContext('2d'), hoverContext=feedback.getContext('2d');
let ctx=baseContext, settleTimer=0;
const V={w:0,h:0,r:1,z:1,c:[0,0],fit:null,scheduled:false,pointer:null,drag:null,hover:null};
const sign=()=>S.mirror?-1:1;
const screen=([x,y])=>[V.w/2+sign()*(x-V.c[0])*V.z,V.h/2+(y-V.c[1])*V.z];
const world=([x,y])=>[V.c[0]+sign()*(x-V.w/2)/V.z,V.c[1]+(y-V.h/2)/V.z];
function viewBox(){return xyBounds([world([0,0]),world([V.w,V.h])])}
function fitScale(b){
  return Math.max(.01,Math.min(Math.max(40,V.w-57)/Math.max(3,b[2]-b[0]),Math.max(45,V.h-101)/Math.max(3,b[3]-b[1]),100));
}
function fitView(b=null,pad=0){
  if(!B)return;
  V.fit=b?expand(b,pad):null;
  const area=V.fit||cur().box;
  V.c=mid(area);V.z=fitScale(area);V.c[1]-=6/V.z;
  if(!b)$('region').value='0';
  else if(b!==S.regions[Number($('region').value)])$('region').value='custom';
  draw();
}
function zoomAt(factor,anchor=[V.w/2,V.h/2]){
  if(!B)return;
  const xy=world(anchor);
  V.z=Math.max(fitScale(cur().box)/5,Math.min(850,V.z*factor));
  const now=world(anchor);V.c=[V.c[0]+xy[0]-now[0],V.c[1]+xy[1]-now[1]];
  V.fit=false;$('region').value='custom';hideTip();moveFrame();
}
function resize(){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  V.w=w;V.h=h;V.r=Math.min(3,window.devicePixelRatio||1);
  canvas.width=Math.round(w*V.r);canvas.height=Math.round(h*V.r);
  feedback.width=canvas.width;feedback.height=canvas.height;
  if(V.fit!==false){
    const region=$('region').value;fitView(V.fit);
    if(region)$('region').value=region;
  }else draw();
}
function draw(){
  clearTimeout(settleTimer);
  if(V.scheduled)return;
  V.scheduled=true;
  requestAnimationFrame(()=>{V.scheduled=false;if(B&&V.w)paint()});
}
// Transform the previous frame while moving a dense board, then rasterize
// sharp vector geometry after the wheel or drag gesture ends.
function moveFrame(){
  if(!cur().heavy||!V.frame||V.scheduled){draw();return}
  const scale=V.z/V.frame.z;
  const [x,y]=screen(V.frame.center);
  canvas.style.transform='translate('+(x-V.w/2)+'px,'+(y-V.h/2)+'px) scale('+scale+')';
  hoverContext.resetTransform();
  hoverContext.clearRect(0,0,feedback.width,feedback.height);
  clearTimeout(settleTimer);
  settleTimer=setTimeout(draw,125);
}
function pixels(){ctx.setTransform(V.r,0,0,V.r,0,0)}
function physical(){
  const [x,y]=screen([0,0]),z=V.r*V.z;
  ctx.setTransform(z*sign(),0,0,z,x*V.r,y*V.r);
  ctx.lineCap='round';ctx.lineJoin='round';
}
const polyCache=new WeakMap(),lineCache=new WeakMap();
function lines(pts,close=false){
  if(!close&&lineCache.has(pts))return lineCache.get(pts);
  const path=new Path2D();
  pts.forEach(([x,y],i)=>i?path.lineTo(x,y):path.moveTo(x,y));
  if(close)path.closePath();else lineCache.set(pts,path);
  return path;
}
function poly(polygons){
  if(polyCache.has(polygons))return polyCache.get(polygons);
  const path=new Path2D();
  for(const area of polygons)for(const ring of area)path.addPath(lines(ring,true));
  polyCache.set(polygons,path);return path;
}
function rect(b){const p=new Path2D();p.rect(b[0],b[1],b[2]-b[0],b[3]-b[1]);return p}
function stroke(path,col,width=1,dash=[]){
  ctx.strokeStyle=col;ctx.lineWidth=width/V.z;ctx.setLineDash(dash.map(v=>v/V.z));ctx.stroke(path);
  if(dash.length)ctx.setLineDash([]);
}
function fill(path,col){ctx.fillStyle=col;ctx.fill(path,'evenodd')}
function circle(pt,r){const p=new Path2D();p.arc(...pt,Math.max(r,.001),0,Math.PI*2);return p}
function dot(pt,r,col){fill(circle(pt,r),col)}
function grid(){
  pixels();ctx.fillStyle='#eff4f7';ctx.fillRect(0,0,V.w,V.h);
  if(!prefs.grid)return;
  let s=10**Math.floor(Math.log10(24/V.z));
  if(s*V.z<12)s*=2.5;
  if(s*V.z<12)s*=2;
  const gap=V.z*s,[x,y]=screen([0,0]);
  ctx.fillStyle='#c8d4dc';
  for(let a=x%gap;a<V.w;a+=gap)for(let b=y%gap;b<V.h;b+=gap)ctx.fillRect(Math.round(a),Math.round(b),1.2,1.2);
}
function isPadShown(p){return p.npth||p.layers.some(sideVisible)}
function viaShown(v){return !v.layers||v.layers.some(sideVisible)}
function trackShown(t){return sideVisible(t.layer)&&!S.hide.has(t.group?category(t):copperKey(t))}
function drillPath(p) {
  const [w,h]=p.hole;
  if(w===h)return circle(p.at,w/2);
  const hole=new Path2D();hole.roundRect(-w/2,-h/2,w,h,Math.min(w,h)/2);
  const path=new Path2D();path.addPath(hole,new DOMMatrix().translate(...p.at).rotate(-p.angle));
  return path;
}
function partOutline(p,color,weight,dashed=false){
  if(!p._art){
    p._art=new Path2D();
    for(const xy of p.art)p._art.addPath(lines(xy));
    if(!p.art.length)p._art=rect(p.body);
  }
  stroke(p._art,color,weight,dashed?[3.2,2.5]:[]);
}
function zone(z){
  if(!sideVisible(z.layer))return;
  if(z.keep){
    fill(poly(z.outline),'#db653b0b');stroke(poly(z.outline),'#d87d52a1',.9,[4,3]);
  }else if(z.fill.length){
    fill(poly(z.fill),stacked()?'#79b1bb28':'#57a8b740');
  }else{
    stroke(poly(z.outline),'#609ca3a1',.85,[4,3]);
  }
}
function partBody(f,ghost){
  if(!prefs.parts)return;
  if(ghost&&!prefs.background)return;
  if(ghost)ctx.globalAlpha=.22;
  const isB=f.side==='B.Cu';
  if(f.area>=1&&f.area<1200)fill(rect(f.body),f.dnp?'#e9e8e76e':(isB?'#d7e1e670':'#e1e7ed71'));
  partOutline(f,isB?'#8194a2':'#9aabb6',f.area<4?.68:.93,isB&&V.z<30||f.dnp);
  if(ghost)ctx.globalAlpha=1;
}
function padShape(p){return poly(p.perLayer?.[S.layer]||p.poly)}
function padCopper(f,net,selected){
  for(const p of f.pads){
    if(!isPadShown(p))continue;
    const hi=net&&p.net===net;
    if(!prefs.pads&&!hi&&!selected)continue;
    if(!p.npth){
      const c=hi?'#087c73':selected?'#388579':p.hole?'#798c98':net?'#d0d8df':f.side==='F.Cu'?'#95a6b3':'#91a2ad';
      fill(padShape(p),c);
      if(hi)stroke(padShape(p),'#0c584f',1);
    }
  }
}
function routeStroke(t,color,hi=false) {
  let width=Math.max(t.w*V.z,t.group?1.3:1.05);
  if(hi){stroke(lines(t.xy),'#ffffff',width+4);width+=1.6}
  stroke(lines(t.xy),color,width);
}
function viaSymbol(v,color,hi=false) {
  const w=v.widths?.[S.layer]||v.w;
  dot(v.at,Math.max((hi?2.7:1.55)/V.z,w/2),color);
  dot(v.at,Math.max((hi?1:.57)/V.z,v.drill/2),'#fcfeff');
}
function highlightNet(){
  return S.selected?.kind==='net'?S.selected.name:S.tool==='route'&&S.start?S.start.net:null;
}
function highlightedPart(p){
  return (S.selected?.kind==='part'&&p.id===S.selected.id)||(S.selected?.kind==='change'&&p===S.selected.d.now);
}
function drawCopper(b,net){
  const hiLines=[],hiVias=[];
  function included(t){return !t.group||!S.channel||category(t)===S.channel}
  function color(t){return CATS[t.group?category(t):copperKey(t)][1]}
  for(const group of b.batches.values()){
    if(!trackShown(group))continue;
    ctx.globalAlpha=net?0.17:stacked()&&group.layer==='B.Cu'?0.83:1;
    stroke(group.path,color(group),Math.max(group.w*V.z,1.05));
  }
  if(net)hiLines.push(...(b.netMap.get(net)?.tracks||[]).filter(trackShown));
  if(planView())for(const t of boardPlan.tracks){
    if(!trackShown(t))continue;
    if(net===t.net){hiLines.push(t);continue}
    ctx.globalAlpha=net?0.17:!included(t)?0.14:stacked()&&t.layer==='B.Cu'?0.83:1;
    routeStroke(t,color(t));
  }
  for(const v of planView()?[...b.vias,...boardPlan.vias]:b.vias){
    if(!viaShown(v)||S.hide.has(v.group?category(v):'copper'))continue;
    if(v.net===net){hiVias.push(v);continue}
    ctx.globalAlpha=net?0.18:!included(v)?0.15:1;
    viaSymbol(v,color(v));
  }
  ctx.globalAlpha=1;
  for(const t of hiLines)routeStroke(t,t.group?color(t):'#008577',true);
  for(const v of hiVias)viaSymbol(v,v.group?color(v):'#008577',true);
  const guide=guideFor(net);
  if(guide)stroke(lines(guide),'#007b72',1.35,[5,5]);
}
function changesLayer(){
  const target=S.selected?.kind==='change'?S.selected.d:null;
  const group=target?[target]:changes.filter(d=>S.changeType==='all'||d.tags.includes(S.changeType));
  for(const d of group){
    const {prev,now}=d;
    if(prev&&sideVisible(prev.side)&&!S.hide.has(now?'old':'removed')){
      const color=CATS[now?'old':'removed'][1];
      fill(rect(prev.body),color+'18');partOutline(prev,color,target?2:1.08,true);
    }
    if(now&&sideVisible(now.side)&&!S.hide.has('now')){
      const color=CATS.now[1];fill(rect(now.body),color+'22');partOutline(now,color,target?2:1.14);
    }
    if(target&&prev&&now&&d.dist>.001){
      const [a,b]=[prev.at,now.at];stroke(lines([a,b]),'#a35727',1.6,[4,3]);
      dot(a,3.5/V.z,'#db7542');dot(b,3.5/V.z,'#00877a');
    }
  }
}
function marks(){
  const report=getReport();
  if(report&&!S.hide.has('errors')){
    const seen=new Set();
    for(const v of report.issues){
      const q=issuePoint(v);
      if(v.severity!=='error'||!q||seen.has(q.join()))continue;
      seen.add(q.join());
      const r=Math.max(7/V.z,.42);
      fill(circle(q,r),'#f234441c');stroke(circle(q,r),'#d72940',2);
    }
  }
  if(S.activeIssue){
    const pts=S.activeIssue.items?.filter(i=>i.pos).map(i=>[i.pos.x,i.pos.y])||[];
    if(pts.length>1)stroke(lines(pts),'#ca3047',1.6,[4,3]);
    for(const q of pts)stroke(circle(q,10/V.z),'#ca3047',2.2);
  }
  if(S.tool==='route'&&S.start)stroke(circle(S.start.at,8/V.z),'#e65718',2.3);
}
function paintFeedback(){
  ctx=hoverContext;
  ctx.resetTransform();ctx.clearRect(0,0,feedback.width,feedback.height);
  physical();
  const p=V.hover?.part;
  if(p&&sideVisible(p.side)){
    const frame=rect(expand(p.body,3/V.z));
    fill(frame,'#0ea5920c');stroke(frame,'#1f9485',1.25);
  }
  if(V.hover?.pad)stroke(padShape(V.hover.pad),'#078780',1.5);
  if(S.tool==='route'&&S.start&&V.hover?.pad?.net===S.start.net){
    stroke(lines([S.start.at,V.hover.pad.at]),'#e65718',1.5,[4,4]);
  }
  if(S.tool==='measure'&&S.measure.length){
    const [a,b]=S.measure,t=b||V.pointer;
    dot(a,3.5/V.z,'#00796c');
    if(t){stroke(lines([a,t]),'#00796c',1.6,[5,3]);dot(t,3.5/V.z,'#00796c')}
  }
  ctx=baseContext;
}


function labels(parts,net){
  pixels();ctx.textAlign='center';ctx.textBaseline='middle';
  const used=[];
  for(const f of parts){
    if(!sideVisible(f.side))continue;
    const selected=highlightedPart(f);
    if(!selected&&(!prefs.labels||net||!prefs.parts))continue;
    const w=(f.body[2]-f.body[0])*V.z,h=(f.body[3]-f.body[1])*V.z;
    const key=f.label&&Math.max(w,h)>19;
    if(!key&&!selected&&Math.max(w,h)<33)continue;
    const value=key&&V.z<18?f.label:f.ref;
    const isBig=key||selected,fs=V.w<550?10:isBig?13:11;
    ctx.font=(isBig?'650 ':'500 ')+fs+'px "Segoe UI","Microsoft YaHei",sans-serif';
    const len=ctx.measureText(value).width;
    if(!isBig&&len+5>Math.max(w,h))continue;
    let [x,y]=screen(mid(f.body));
    if(selected||V.z>35)y-=h/2+13;
    if(x<-len||x>V.w+len||y<-10||y>V.h+10)continue;
    const area=[x-len/2-5,y-fs/2-3,x+len/2+5,y+fs/2+3];
    if(!selected&&used.some(b=>overlaps(b,area)))continue;
    used.push(area);
    ctx.fillStyle=selected?'#06776c':isBig?'#ffffffef':'#ffffffd9';
    ctx.beginPath();ctx.roundRect(area[0]+1,area[1]+1,len+8,fs+4,3);ctx.fill();
    ctx.fillStyle=selected?'white':isBig?'#223649':'#4b5f71';ctx.fillText(value,x,y+.3);
  }
  if(V.z<26)return;
  for(const f of parts)for(const p of f.pads){
    if(!isPadShown(p)||!prefs.pads||p.npth)continue;
    const w=(p.box[2]-p.box[0])*V.z,h=(p.box[3]-p.box[1])*V.z;
    if(Math.max(w,h)<19||Math.min(w,h)<10)continue;
    const [x,y]=screen(mid(p.box));if(x<0||x>V.w||y<0||y>V.h)continue;
    const text=prefs.netNames&&p.net?netLabel(p.net).split('/').at(-1):p.pin;
    ctx.save();ctx.translate(x,y);if(h>w*1.3)ctx.rotate(-Math.PI/2);
    ctx.font='600 10px Consolas,monospace';
    const available=Math.max(w,h)-3;
    ctx.fillStyle=net===p.net?'white':'#173145';
    if(text.length*6<=available)ctx.fillText(text,0,0);
    else if(p.pin.length*6<=available)ctx.fillText(p.pin,0,0);
    ctx.restore();
  }
}
function paint(){
  canvas.style.transform='';
  V.frame={center:[...V.c],z:V.z};
  const b=cur(),net=highlightNet(),view=expand(viewBox(),1);
  grid();physical();
  const path=b.outline.length?poly(b.outline):rect(b.box);
  ctx.save();ctx.shadowColor='#263c5624';ctx.shadowBlur=10*V.r;ctx.shadowOffsetY=3*V.r;
  fill(path,'#fdfefe');ctx.restore();
  if(b.outline.length)stroke(path,'#60798a',1.15);else stroke(path,'#839aac',1,[5,4]);
  if(prefs.zones)for(const z of b.zones)zone(z);
  for(const g of b.art){
    const edge=g.layer==='Edge.Cuts';
    if(edge&&b.outline.length||!edge&&!sideVisible(g.layer))continue;
    if(g.filled&&!edge)fill(lines(g.xy),'#879caf');
    stroke(lines(g.xy),edge?'#536a7d':'#7f96a6',Math.max(.9,g.w*V.z));
  }
  const visible=b.labels.filter(f=>overlaps(view,f.box));
  for(const p of visible)partBody(p,!sideVisible(p.side));
  for(const p of visible)padCopper(p,net,highlightedPart(p));
  drawCopper(b,net);
  if(prefs.pads)for(const part of visible)for(const p of part.pads){
    if(!p.hole||!isPadShown(p))continue;
    const drilled=p._drill||(p._drill=drillPath(p));
    fill(drilled,'#fff');
    if(p.npth)stroke(drilled,'#b4c0c9',.8);
  }
  if(S.mode==='diff')changesLayer();
  for(const p of visible){
    const selected=highlightedPart(p);
    if(selected){
      const frame=rect(expand(p.body,3/V.z));
      fill(frame,'#0ea59214');stroke(frame,'#008a78',2);
    }
  }
  labels(visible,net);physical();marks();pixels();
  paintFeedback();
  const t=10**Math.floor(Math.log10(85/V.z)),d=[5,2,1].find(k=>k*t*V.z<92)*t;
  $('scale').firstElementChild.textContent=num(d,4)+' mm';
  $('scale').lastElementChild.style.width=(d*V.z)+'px';
  $('zoom').textContent=Math.round(100*V.z/fitScale(b.box))+'%';
}
function distToSegment(p,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1];
  const u=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p[0]-a[0]-u*dx,p[1]-a[1]-u*dy);
}
function hit(p){
  const b=cur(),eps=4/V.z;
  if(S.tool==='select'&&!S.hide.has('errors')){
    const issue=getReport()?.issues.find(v=>v.severity==='error'&&issuePoint(v)&&ptDist(issuePoint(v),p)<=Math.max(.43,8/V.z));
    if(issue)return {issue};
  }
  let part=null,pad=null,nearest=Infinity;
  for(const f of b.parts){
    if(!contains(f.box,p,eps))continue;
    if(prefs.parts&&sideVisible(f.side)&&contains(f.body,p,eps*.4)&&(!part||part.area>f.area))part=f;
    if(!prefs.pads&&S.tool!=='route')continue;
    for(const a of f.pads){
      if(!isPadShown(a)||!contains(a.box,p,eps*.65))continue;
      const d=ptDist(p,a.at);
      if(d<nearest){pad=a;nearest=d}
    }
  }
  if(pad)return {part:pad.owner,pad};
  if(S.tool==='route')return null;
  let route=null,best=Infinity;
  const viaList=planView()?[...boardPlan.vias,...b.vias]:b.vias;
  for(const v of viaList)if(viaShown(v)&&!S.hide.has(v.group?category(v):'copper')&&ptDist(v.at,p)<v.w/2+eps*.6)return {via:v};
  const trs=planView()?[...boardPlan.tracks,...b.tracks]:b.tracks;
  for(const r of trs){
    if(!trackShown(r))continue;
    for(let i=1;i<r.xy.length;i++){
      const d=distToSegment(p,r.xy[i-1],r.xy[i]);
      if(d<=eps+r.w/2&&d<best){best=d;route=r}
    }
  }
  return route?{route}:part?{part}:null;
}
function hideTip(){$('tooltip').hidden=true;V.hover=null;if(B)paintFeedback()}
function showTip(obj,pt) {
  const tip=$('tooltip');
  V.hover=obj;
  if(!obj||S.tool==='measure'){tip.hidden=true;return}
  const {part:f,pad,route,via,issue}=obj;
  const item=route||via;
  let title,detail;
  if(issue){title=issue.type;detail=issue.description}
  else if(item){title=netLabel(item.net||'无网络');detail=[item.group||'已有铜线',via?'过孔 Ø'+item.w+'/'+item.drill:item.layer+' · '+item.w+' mm'].join('　')}
  else {
    title=(pad?pinName(pad):f.ref)+'　'+f.val;
    detail=pad?[pad.fn,netLabel(pad.net||'无网络')].filter(Boolean).join(' · '):[f.side,leaf(f),mmText(f.at)].filter(Boolean).join(' · ');
  }
  tip.innerHTML='<b>'+esc(title)+'</b><small>'+esc(detail)+'</small>';tip.hidden=false;
  tip.style.left=Math.max(4,Math.min(pt[0]+15,V.w-tip.offsetWidth-8))+'px';
  tip.style.top=Math.max(4,pt[1]+tip.offsetHeight+23>V.h?pt[1]-tip.offsetHeight-10:pt[1]+16)+'px';
}
const mouse=e=>{const r=feedback.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]};
canvas.addEventListener('wheel',e=>{
  e.preventDefault();zoomAt(Math.exp(-Math.max(-220,Math.min(220,e.deltaY*(e.deltaMode?20:1)))*.0022),mouse(e));
},{passive:false});
canvas.addEventListener('pointerdown',e=>{
  if(e.button===2)return;
  canvas.setPointerCapture(e.pointerId);hideTip();
  V.drag={origin:mouse(e),center:V.c,pan:false,id:e.pointerId};
});
canvas.addEventListener('pointermove',e=>{
  if(!B)return;
  const p=mouse(e),xy=world(p);
  V.pointer=xy;
  $('cursor').textContent='X '+xy[0].toFixed(2)+'　Y '+xy[1].toFixed(2)+' mm';
  if(V.drag){
    const a=V.drag;
    if(ptDist(a.origin,p)>3)a.pan=true;
    if(a.pan){
      canvas.style.cursor='grabbing';V.fit=false;$('region').value='custom';
      V.c=[a.center[0]-sign()*(p[0]-a.origin[0])/V.z,a.center[1]-(p[1]-a.origin[1])/V.z];
      moveFrame();
    }
  }else if(S.tool==='measure')updateHint();
  else{
    const obj=hit(xy);showTip(obj,p);
    canvas.style.cursor=S.tool==='route'?'crosshair':obj?'pointer':'grab';
  }
  if(!V.drag)paintFeedback();
});
canvas.addEventListener('pointerup',e=>{
  const click=V.drag&&!V.drag.pan;V.drag=null;
  if(!click)draw();
  canvas.style.cursor=S.tool==='select'?'grab':'crosshair';
  if(click&&e.button===0){const p=world(mouse(e));boardClick(p,hit(p))}
});
canvas.addEventListener('pointercancel',()=>{V.drag=null;hideTip();draw()});
canvas.addEventListener('pointerleave',hideTip);
canvas.addEventListener('dblclick',e=>{
  if(S.tool!=='select')return;
  const p=mouse(e),obj=hit(world(p));
  if(obj?.part)fitView(obj.part.body,3);else zoomAt(1.8,p);
});
new ResizeObserver(resize).observe($('viewport'));
