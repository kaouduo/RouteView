'use strict';
// Read-only board queries. All geometry is in KiCad absolute millimetres.
const {classifyNets}=require('../ui/classify.js');
const {pairChains}=require('../ui/chains.js');
const cmp=new Intl.Collator('zh-CN',{numeric:true}).compare;
const mm=x=>Number(x.toFixed(6));
const byName=(a,b)=>cmp(a.name,b.name);

function indexBoard(b){
  b.netMap=new Map();
  b.refs=new Map();
  for(const [name,cls] of Object.entries(b.nets)){
    b.netMap.set(name,{name,cls,pads:[],tracks:[],vias:[],groups:[],length:0,
      layers:new Set(),fillLayers:new Set(),byLayer:new Map()});
  }
  for(const part of b.parts){
    // Preserve duplicate references in board.parts but never guess which one
    // should match a unique reference on a second board.
    b.refs.set(part.ref,b.refs.has(part.ref)?null:part);
    for(const pad of part.pads){
      const n=b.netMap.get(pad.net);
      if(!n)continue;
      n.pads.push({...pad,owner:part});
      for(const layer of pad.layers)n.layers.add(layer);
    }
  }
  for(const t of b.tracks){
    const n=b.netMap.get(t.net);
    if(!n)continue;
    n.tracks.push(t);
    n.layers.add(t.layer);
    let length=0;
    for(let i=1;i<t.xy.length;i++){
      const [x,y]=t.xy[i],[u,v]=t.xy[i-1];
      length+=Math.hypot(x-u,y-v);
    }
    n.length+=length;
    n.byLayer.set(t.layer,(n.byLayer.get(t.layer)||0)+length);
  }
  for(const v of b.vias){
    const n=b.netMap.get(v.net);
    if(!n)continue;
    n.vias.push(v);
    for(const layer of v.layers)n.layers.add(layer);
  }
  for(const z of b.zones){
    const n=b.netMap.get(z.net);
    if(!n||z.keep||!z.fill.length)continue;
    n.layers.add(z.layer);
    n.fillLayers.add(z.layer);
  }
  const {groups,mates,rails}=classifyNets(b);
  const chains=pairChains(b,mates);
  const fixedGroups=new Set(['all','control','power','ground']);
  for(const g of groups)if(!fixedGroups.has(g.key)){
    for(const name of [...g.names]){
      const chain=chains.get(name);
      if(!chain)continue;
      for(const member of [...chain.a,...chain.b])g.names.add(member);
    }
  }
  for(const g of groups)if(g.key!=='all'){
    for(const name of g.names)b.netMap.get(name).groups.push(g.key);
  }
  return {board:b,groups,mates,rails,chains};
}

function pin(p){
  return {pin:p.pin,at:p.at,layers:p.layers,...(p.fn&&{fn:p.fn}),...(p.hole&&{hole:p.hole,npth:p.npth})};
}

function netRow(index,n,details){
  const sizes=new Map();
  for(const v of n.vias){
    const size={drillMm:v.drill,diameterMm:v.w,...(v.widths&&{diameterByLayerMm:v.widths})};
    const key=JSON.stringify(size);
    if(!sizes.has(key))sizes.set(key,{...size,count:0});
    sizes.get(key).count++;
  }
  const stack=index.board.layers.map(l=>l.id);
  return {name:n.name,cls:n.cls,lengthMm:mm(n.length),vias:n.vias.length,pads:n.pads.length,
    segments:n.tracks.length,fillLayers:stack.filter(l=>n.fillLayers.has(l)),
    layerMm:Object.fromEntries(stack.filter(l=>n.byLayer.has(l)).map(l=>[l,mm(n.byLayer.get(l))])),
    widthsMm:[...new Set(n.tracks.map(t=>t.w))].sort((a,b)=>a-b),
    viaSizes:[...sizes.values()].sort((a,b)=>b.count-a.count),
    mate:index.mates.get(n.name)||null,groups:n.groups,
    ...(details&&{pins:n.pads.map(p=>({ref:p.owner.ref,...pin(p)})).sort((a,b)=>cmp(a.ref,b.ref)||cmp(a.pin,b.pin))})};
}

function partRow(p,details){
  return {ref:p.ref,value:p.val,footprint:p.lib,side:p.side,angle:p.angle,at:p.at,
    sheet:p.sheet,locked:p.locked,dnp:p.dnp,pads:p.pads.length,
    ...(details&&{id:p.id,pins:p.pads.map(q=>({net:q.net,...pin(q)})).sort((a,b)=>cmp(a.pin,b.pin))})};
}

function pairRows(index,sections,accept){
  const {board,chains}=index;
  const rows=[];
  const length=names=>names.reduce((sum,key)=>sum+board.netMap.get(key).length,0);
  const vias=names=>names.reduce((sum,key)=>sum+board.netMap.get(key).vias.length,0);
  function add(positive,negative,bridges){
    if(![...positive,...negative].some(key=>accept(board.netMap.get(key))))return;
    const p=length(positive),n=length(negative);
    rows.push({positive,negative,positiveMm:mm(p),negativeMm:mm(n),diffMm:mm(Math.abs(p-n)),
      positiveVias:vias(positive),negativeVias:vias(negative),bridges});
  }
  for(const {a,b,bridges} of new Set(chains.values())){
    if(sections)a.forEach((name,i)=>add([name],[b[i]],[]));
    else add(a,b,bridges);
  }
  return rows.sort((a,b)=>b.diffMm-a.diffMm||cmp(a.positive[0],b.positive[0]));
}

function partChanges(board,old){
  const counts={added:0,removed:0,moved:0,rotated:0,flipped:0,renamed:0,changedPart:0};
  const previous=new Map(old.parts.filter(p=>p.id).map(p=>[p.id,p]));
  const currentIds=new Set(board.parts.map(p=>p.id).filter(Boolean));
  const used=new Set();
  for(const p of board.parts){
    let prev=previous.get(p.id);
    const same=old.refs.get(p.ref);
    if(!prev&&same&&board.refs.get(p.ref)&&!currentIds.has(same.id))prev=same;
    if(!prev||used.has(prev)){counts.added++;continue}
    used.add(prev);
    if(Math.hypot(p.at[0]-prev.at[0],p.at[1]-prev.at[1])>1e-6)counts.moved++;
    if(Math.abs((p.angle-prev.angle)%360)>1e-4)counts.rotated++;
    if(p.side!==prev.side)counts.flipped++;
    if(p.ref!==prev.ref)counts.renamed++;
    if(p.val!==prev.val||p.lib!==prev.lib)counts.changedPart++;
  }
  counts.removed=old.parts.length-used.size;
  return counts;
}

function compareRows(board,old,accept,explicit){
  const rows=[];
  for(const name of new Set([...old.netMap.keys(),...board.netMap.keys()])){
    const a=old.netMap.get(name),b=board.netMap.get(name);
    if(!(a&&accept(a)||b&&accept(b)))continue;
    const deltaMm=mm((b?.length||0)-(a?.length||0));
    const deltaVias=(b?.vias.length||0)-(a?.vias.length||0);
    const status=!a?'added':!b?'removed':deltaMm||deltaVias?'changed':'unchanged';
    if(!explicit&&status==='unchanged')continue;
    rows.push({name,status,beforeMm:a?mm(a.length):null,afterMm:b?mm(b.length):null,deltaMm,
      beforeVias:a?a.vias.length:null,afterVias:b?b.vias.length:null,deltaVias});
  }
  return rows.sort((a,b)=>Math.abs(b.deltaMm)-Math.abs(a.deltaMm)||
    Math.abs(b.deltaVias)-Math.abs(a.deltaVias)||byName(a,b));
}

function query(index,opts,beforeIndex=null){
  const {command,nets=[],refs=[],layers=[],match='',group='',limit=20,offset=0,sections=false}=opts;
  if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('limit 必须是 1–1000 的整数');
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('offset 必须是非负整数');
  if(command==='compare'&&!beforeIndex)throw Error('compare 需要指定对照板');
  const indexes=command==='compare'?[index,beforeIndex]:[index];
  const {board}=index;
  const groups=new Set(indexes.flatMap(i=>i.groups.map(g=>g.key)));
  if(group&&!groups.has(group))throw Error('未知网络分组 '+group+'，可用分组 '+[...groups].join(', '));
  for(const name of nets)if(!indexes.some(i=>i.board.netMap.has(name)))throw Error('未找到网络 '+name);
  for(const ref of refs)if(!indexes.some(i=>i.board.refs.has(ref)))throw Error('未找到位号 '+ref);
  for(const id of layers)if(!indexes.some(i=>i.board.layers.some(l=>l.id===id)))throw Error('未找到铜层 '+id);
  const filterGroup=group&&group!=='all';
  const term=match.toLowerCase();
  const matches=(...fields)=>!term||fields.some(s=>s?.toLowerCase().includes(term));
  // Values within a filter are alternatives. A row must satisfy all filters.
  // Layers restrict the selection, not the geometry used for length totals.
  const wanted=n=>n&&(!nets.length||nets.includes(n.name))&&(!filterGroup||n.groups.includes(group));
  const accept=n=>wanted(n)&&(nets.length||!/^unconnected-/i.test(n.name))&&
    matches(n.name,n.cls)&&(!layers.length||layers.some(l=>n.layers.has(l)))&&
    (!refs.length||n.pads.some(p=>refs.includes(p.owner.ref)));
  function page(rows,project=x=>x){
    return {total:rows.length,offset,limit,rows:rows.slice(offset,offset+limit).map(project)};
  }
  if(command==='nets'){
    const rows=[...board.netMap.values()].filter(accept).sort((a,b)=>b.length-a.length||byName(a,b));
    return page(rows,n=>netRow(index,n,nets.length>0));
  }
  if(command==='parts'){
    const rows=board.parts.filter(p=>
      (!refs.length||refs.includes(p.ref))&&matches(p.ref,p.val,p.lib,p.sheet)&&
      (!layers.length||layers.includes(p.side)||p.pads.some(q=>q.layers.some(l=>layers.includes(l))))&&
      (!(nets.length||filterGroup)||p.pads.some(q=>wanted(board.netMap.get(q.net)))));
    return page(rows.sort((a,b)=>cmp(a.ref,b.ref)),p=>partRow(p,refs.length>0));
  }
  if(command==='pairs')return {...page(pairRows(index,sections,accept)),sections};
  if(command==='compare'){
    const old=beforeIndex.board;
    return {...page(compareRows(board,old,accept,nets.length>0)),parts:partChanges(board,old)};
  }
  throw Error('未知查询命令 '+command);
}

module.exports={indexBoard,query};
