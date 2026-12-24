// Geometry uses KiCad's absolute coordinates in millimetres. No board data is modified.
const $ = id => document.getElementById(id);
const all = q => Array.from(document.querySelectorAll(q));
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const num = (v,p=2) => Number(v.toFixed(p)).toString();
const fmt = n => n.toLocaleString('en-US');
const cmp = new Intl.Collator('zh-CN', {numeric:true,sensitivity:'base'}).compare;
const ptDist = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
const mmText = xy => xy.map(x=>num(x,3)).join(', ')+' mm';
const mid = a => [(a[0]+a[2])/2,(a[1]+a[3])/2];
const contains = (b,p,k=0) => b[0]-k<=p[0] && b[1]-k<=p[1] && b[2]+k>=p[0] && b[3]+k>=p[1];
const overlaps = (a,b) => a[0]<=b[2] && a[2]>=b[0] && a[1]<=b[3] && a[3]>=b[1];
const expand = (b,k) => [b[0]-k,b[1]-k,b[2]+k,b[3]+k];
const bbox = ([x,y]) => [x,y,x,y];
function bounds(boxes) {
  let x=Infinity, y=Infinity, r=-Infinity, d=-Infinity;
  for(const a of boxes) if(a) {x=Math.min(x,a[0]);y=Math.min(y,a[1]);r=Math.max(r,a[2]);d=Math.max(d,a[3])}
  return isFinite(x)?[x,y,r,d]:null;
}
const xyBounds = pts => bounds(pts.map(bbox));
const pathLength = r => r.xy.slice(1).reduce((d,p,i)=>d+ptDist(p,r.xy[i]),0);
const netLabel = name => name.replaceAll('{slash}','/').replaceAll('{backslash}','\\');
const leaf = p => p.sheet.split('/').filter(Boolean).at(-1)||'';
const layerNames = {'F.Cu':'顶层 F.Cu','B.Cu':'底层 B.Cu',outer:'双面叠看',all:'全层叠看'};
const CATS = {
 pcie:['PCIe / 时钟','#2166d9'],mipi:['MIPI','#db720c'],hdmi:['HDMI','#159456'],
 usb:['USB','#d73986'],eth:['以太网','#8451d7'],power:['电源','#008d94'],other:['其他试走','#9c6642'],
 trial:['点选试走','#df521d'],copper:['已有铜线','#273d50'],errors:['DRC 错误','#d72940'],
 top:['顶层铜线','#27465d'],back:['底层铜线','#b45d32'],inner:['内层铜线','#757c9d'],
 old:['调整前','#db7542'],now:['调整后','#00877a'],removed:['已移除','#d72940']
};
function category(t) {
  const tag=t.group.toUpperCase();
  if(tag==='TRIAL')return 'trial';
  for(const [type,re] of [['pcie',/PCI|CLK/],['mipi',/MIPI|CSI|DSI/],['hdmi',/HDMI|BIAS/],['usb',/USB/],
                         ['eth',/^RG|^MDI|ETH|GMAC/],['power',/^PWR|POWER|VCC/]]) {
    if((type==='pcie'&&/^(CSI|DSI)/.test(tag)))continue;
    if(re.test(tag))return type;
  }
  return 'other';
}
const flags = {moved:'移动',rotated:'旋转',flipped:'换面',part:'换型',renamed:'更名',added:'新增',removed:'移除'};
const prefs = {parts:true,pads:true,labels:true,netNames:false,zones:true,grid:true,background:false};
const prefNames = {parts:'器件轮廓',pads:'焊盘与钻孔',labels:'器件标注',netNames:'焊盘网络名',zones:'铜区与禁布区',grid:'背景点阵',background:'淡显背面器件'};
let D, B, OLD, changes=[], byChange=new Map(), routes, boardPlan, undo=[];
const S = {
  mode:'current',layer:'all',mirror:false,tab:'summary',selected:null,hide:new Set(),tool:'select',
  start:null,measure:[],channel:'',changeType:'all',issueType:'error',filter:'',pitch:.2,width:'',
  activeIssue:null,checking:false,dirty:false,regions:[]
};
const cur = () => S.mode==='before'?OLD:B;
const trialView = () => S.mode==='trial';
const hasTrial = () => Boolean(boardPlan&&(boardPlan.tracks.length||boardPlan.vias.length));
const stacked = () => S.layer==='all'||S.layer==='outer';
const sideVisible = id => S.layer==='all'||S.layer===id||S.layer==='outer'&&(id==='F.Cu'||id==='B.Cu');
const copperKey=t=>!stacked()||planView()||!t.layer?'copper':t.layer==='F.Cu'?'top':t.layer==='B.Cu'?'back':'inner';
const planView = () => trialView()&&hasTrial();
function getReport() {
  if(S.mode==='before')return null;
  return planView()?D.check:D.base;
}
function pinName(p) {return p.owner.ref+'.'+(p.pin||'NPTH')}
function knownLabel(part) {
  const {val:v,ref:r}=part, sh=leaf(part);
  if(/^J\d/.test(r)) {
    if(/HDMI/i.test(v))return 'HDMI';
    if(/USB_C|TYPE.?C/i.test(v))return 'Type-C';
    if(/4G/i.test(sh))return '4G';
    if(/USB3/i.test(v+sh))return 'USB 3';
    if(/USB/i.test(v+sh))return 'USB 2';
    if(/RJ45|HR911|Ethernet/i.test(v+sh))return 'RJ45';
    if(/NGFF|M\.?2/i.test(v))return 'M.2';
    if(/^DC[-_]/i.test(v))return 'DC';
    if(/camera/i.test(sh))return 'CAM';
    if(/display|LCD/i.test(sh))return 'LCD';
  }
  if(/^SW/.test(r))return /^(RESET|POWER|MASKROM|BOOT|RECOVERY)$/i.test(v)?v:'开关';
  if(/^U/.test(r)) {
    if(/^RTL82|^YT85/i.test(v))return 'PHY';
    if(/WLAN|Wi.?Fi/i.test(sh)&&part.pads.length>25)return 'Wi-Fi';
    if(/^\d+V\d*$/i.test(sh)&&part.pads.length>=5)return sh;
    if(/CH33[45]|USB.*HUB/i.test(v))return 'HUB';
  }
  return '';
}
function buildBoard(b) {
  if(!b)return null;
  b.parts.sort((a,b)=>cmp(a.ref,b.ref));
  b.refs=new Map(); b.byId=new Map(); b.padById=new Map(); b.netMap=new Map();
  b.sheets=new Map(); b.padCount=0;
  for(const [n,c] of Object.entries(b.nets)) b.netMap.set(n,{name:n,cls:c,pads:[],tracks:[],vias:[]});
  for(const p of b.parts) {
    p.label=knownLabel(p);
    p.body=bounds(p.art.map(xyBounds))||p.box;
    p.area=Math.max(.01,(p.body[2]-p.body[0])*(p.body[3]-p.body[1]));
    b.refs.set(p.ref,p);b.byId.set(p.id,p);
    if(p.sheet) {
      if(!b.sheets.has(p.sheet))b.sheets.set(p.sheet,[]);
      b.sheets.get(p.sheet).push(p);
    }
    for(const pad of p.pads){
      pad.owner=p; b.padCount++; b.padById.set(pad.id,pad);
      pad.box=bounds(pad.poly.map(area=>xyBounds(area[0])))||bbox(pad.at);
      b.netMap.get(pad.net)?.pads.push(pad);
    }
  }
  b.batches=new Map();
  for(const tr of b.tracks){
    b.netMap.get(tr.net)?.tracks.push(tr);
    const key=tr.layer+'@'+tr.w;
    if(!b.batches.has(key))b.batches.set(key,{layer:tr.layer,w:tr.w,path:new Path2D()});
    const path=b.batches.get(key).path;
    path.moveTo(...tr.xy[0]);
    for(let j=1;j<tr.xy.length;j++)path.lineTo(...tr.xy[j]);
  }
  b.heavy=b.tracks.length>6000||b.zones.length>600;
  for(const v of b.vias)b.netMap.get(v.net)?.vias.push(v);
  b.labels=[...b.parts].sort((a,b)=>Number(!!b.label)-Number(!!a.label)||b.area-a.area);
  b.sheetNames=[...b.sheets.keys()].sort(cmp);
  const common=b.sheetNames[0]?.split('/').filter(Boolean)||[];
  while(common.length&&b.sheetNames.some(s=>!s.startsWith('/'+common.join('/')+'/')))common.pop();
  b.sheetLabel=s=>s.split('/').filter(Boolean).slice(common.length).join(' / ')||s.split('/').filter(Boolean).at(-1)||'根图';
  return b;
}
function diff(old,b) {
  if(!old)return [];
  const seen=new Set(), result=[], unique=board=>{
    const refs=new Map();
    for(const item of board.parts)refs.set(item.ref,refs.has(item.ref)?null:item);
    return refs;
  };
  const oldRefs=unique(old),nowRefs=unique(b);
  for(const now of b.parts) {
    let prev=old.byId.get(now.id);
    const fallback=oldRefs.get(now.ref);
    if(!prev&&fallback&&nowRefs.get(now.ref)&&!b.byId.has(fallback.id))prev=fallback;
    if(seen.has(prev))prev=null;
    const tags=[];
    if(!prev)tags.push('added');
    else {
      seen.add(prev);
      if(ptDist(now.at,prev.at)>.000001)tags.push('moved');
      if(Math.abs((prev.angle-now.angle)%360)>.0001)tags.push('rotated');
      if(prev.side!==now.side)tags.push('flipped');
      if(prev.val!==now.val||prev.lib!==now.lib)tags.push('part');
      if(prev.ref!==now.ref)tags.push('renamed');
    }
    if(tags.length)result.push({now,prev,tags,dist:prev?ptDist(now.at,prev.at):0,ref:now.ref});
  }
  for(const prev of old.parts)if(!seen.has(prev)) result.push({prev,tags:['removed'],dist:0,ref:prev.ref});
  return result.sort((a,b)=>b.dist-a.dist||cmp(a.ref,b.ref));
}
function indexPlan() {
  const nets=new Map(),cats=new Map();
  let count=0,length=0;
  for(const field of ['tracks','vias']) for(const t of boardPlan[field]) {
    const key=category(t);
    if(!cats.has(key))cats.set(key,{key,nets:new Set(),tracks:[],vias:[]});
    const ch=cats.get(key);ch.nets.add(t.net);ch[field].push(t);
    if(!nets.has(t.net))nets.set(t.net,{net:t.net,tracks:[],vias:[],length:0,cats:new Set(),groups:new Set()});
    const n=nets.get(t.net);n[field].push(t);n.cats.add(key);n.groups.add(t.group);
    if(field==='tracks') {count+=t.xy.length-1;const l=pathLength(t);n.length+=l;length+=l}
  }
  routes={nets,cats,count,length,keys:Object.keys(CATS).filter(k=>cats.has(k))};
}
function trackBounds(o) {
  if(!o)return null;
  return bounds([...(o.tracks||[]).map(t=>xyBounds(t.xy)),...(o.vias||[]).map(v=>bbox(v.at))]);
}
function netBounds(name) {
  const n=cur().netMap.get(name);
  return bounds([...(n?.pads||[]).map(p=>p.box),trackBounds(n),trialView()?trackBounds(routes.nets.get(name)):null]);
}
function issues() {
  const rep=getReport();
  return rep?[...rep.issues,...rep.links]:[];
}
function issuePoint(v) {
  const p=v.items?.find(i=>i.pos)?.pos;
  return p?[p.x,p.y]:null;
}
function rulesFor(net){
  const b=cur(); return {...b.classes.Default,...b.classes[b.nets[net]]};
}
function guideFor(net){
  if(!net)return null;
  const n=cur().netMap.get(net);
  if(!n||n.pads.length!==2||n.tracks.length||n.vias.length||trialView()&&routes.nets.has(net))return null;
  return n.pads.map(p=>p.at);
}
function summarizeChanges(){
  const pose=changes.filter(d=>d.tags.some(t=>['moved','rotated','flipped'].includes(t))).length;
  const count=t=>changes.filter(d=>d.tags.includes(t)).length;
  return {pose,flip:count('flipped'),part:count('part'),added:count('added'),removed:count('removed')};
}
