'use strict';
const {zoneAnchor}=require('../ui/zone-labels.js');

// Compress deltas losslessly at KiCad's nm grid, keeping even-odd cutouts.
function pack(points){
  let x=0,y=0;
  const out=[];
  for(const [a,b] of points){
    const u=Math.round(a*1e6),v=Math.round(b*1e6);
    out.push(u-x,v-y);x=u;y=v;
  }
  return out;
}

function makeScene(index,old,opts){
  const {board:b}=index, indexes=old?[index,old]:[index];
  const {layers:ids=[],refs=[],nets=[],match='',group='',single=false,box=null,no_zones=false}=opts;
  const layers=b.layers.map((l,i)=>({...l,tag:'L'+(i+1)})).filter(l=>!ids.length||ids.includes(l.id));
  if(old&&((!ids.length&&old.board.layers.length!==layers.length)||layers.some(l=>!old.board.layers.some(r=>r.id===l.id))))
    throw Error('两版的层叠不同，请显式指定共同铜层');
  if(box&&(box.length!==4||!box.every(Number.isFinite)||box[2]<=box[0]||box[3]<=box[1]))
    throw Error('请按左上 X Y、右下 X Y 指定非空矩形');
  for(const ref of refs)if(!indexes.some(i=>i.board.refs.has(ref)))throw Error('未找到位号 '+ref);
  for(const name of nets)if(!indexes.some(i=>i.board.netMap.has(name)))throw Error('未找到网络 '+name);
  const groupInfo=indexes.flatMap(i=>i.groups).find(g=>g.key===group);
  if(group&&!groupInfo)throw Error('未知分类 '+group+'，请用 info 查看可选项');
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  function include([x,y,u=x,v=y]){
    minX=Math.min(minX,x);maxX=Math.max(maxX,u);
    minY=Math.min(minY,y);maxY=Math.max(maxY,v);
  }
  const filter=!!(nets.length||match||group&&group!=='all');
  const byLayer=id=>layers.findIndex(l=>l.id===id);

  function makeBoard({board:b,chains,rails}){
    const wanted=new Set(),namedGroup=group&&group!=='all';
    for(const n of b.netMap.values()){
      if(nets.length&&!nets.includes(n.name)||namedGroup&&!n.groups.includes(group)||
        match&&![n.name,n.cls].some(s=>s.toLowerCase().includes(match.toLowerCase())))continue;
      wanted.add(n.name);
      if(!single&&(nets.length||match||namedGroup)&&chains.has(n.name)){
        const {a,b}=chains.get(n.name);
        for(const name of [...a,...b])wanted.add(name);
      }
    }
    const allowed=name=>!filter||wanted.has(name);
    const geometry=[];
    const used=new Set();
    const shapes=(l,name)=>l>=0&&allowed(name);
    function add(kind,layer,name,data,xy){
      if(name)used.add(name);
      if(filter&&!refs.length&&!box){
        const radius=Math.max(data.w||0,...(data.hole||[]))/2;
        for(const [x,y] of xy)include([x-radius,y-radius,x+radius,y+radius]);
      }
      geometry.push({kind,layer,name,...data});
    }
    if(!no_zones)for(const z of b.zones){
      const l=byLayer(z.layer);
      if(z.keep||!shapes(l,z.net))continue;
      for(const area of z.fill)if(area[0]?.length>=3){
        add('zone',l,z.net,{rings:area.map(pack),anchor:zoneAnchor(area)},area[0]);
      }
    }
    for(const t of b.tracks){
      const l=byLayer(t.layer);
      if(shapes(l,t.net))add('track',l,t.net,{line:pack(t.xy),w:t.w},t.xy);
    }
    const labels=[];
    for(const p of b.parts){
      const focus=refs.includes(p.ref);
      if(focus)include(p.box);
      const l=byLayer(p.side);
      if(l>=0&&(focus||!filter||p.pads.some(pad=>allowed(pad.net))))
        labels.push({ref:p.ref,layer:l,at:p.at,box:p.box,focus});
      for(const pad of p.pads){
        if(!allowed(pad.net))continue;
        const on=layers.map((l,i)=>i).filter(i=>pad.npth||pad.layers.includes(layers[i].id));
        if(!on.length)continue;
        function padShape(on,poly){
          add('pad',on[0],pad.net,{on,at:pad.at,pin:p.ref+'.'+pad.pin,
            rings:poly.flatMap(area=>area.map(pack)),hole:pad.hole,angle:pad.angle,npth:pad.npth},poly.length?poly.flat(2):[pad.at]);
        }
        if(pad.perLayer)for(const i of on)padShape([i],pad.perLayer[layers[i].id]||pad.poly);
        else padShape(on,pad.poly);
      }
    }
    for(const v of b.vias){
      const on=layers.map((l,i)=>i).filter(i=>v.layers.includes(layers[i].id));
      if(!on.length||!allowed(v.net))continue;
      add('via',on[0],v.net,{on,at:v.at,w:v.w,hole:[v.drill,v.drill],widths:v.widths},[v.at]);
    }
    if(!refs.length&&!filter&&!box)include(b.box);
    const names=[...used].sort();
    const catalog=names.map(name=>{
      const n=b.netMap.get(name),chain=chains.get(name);
      const lengths=chain&&[chain.a,chain.b].map(side=>side.reduce((v,s)=>v+b.netMap.get(s).length,0));
      return {name,mm:+(n?.length||0).toFixed(5),vias:n?.vias.length||0,pads:n?.pads.length||0,
        layers:[...(n?.byLayer.keys()||[])],fills:[...(n?.fillLayers||[])],
        rail:rails.has(name),
        ...(chain&&{pair:[chain.a,chain.b],delta:+Math.abs(lengths[0]-lengths[1]).toFixed(5),bridges:chain.bridges})};
    });
    return {name:b.name,sha:b.sha.slice(0,12),outline:b.outline.flatMap(a=>a.map(pack)),
            geometry,labels,nets:catalog};
  }
  const boards=indexes.map(makeBoard);
  if(filter&&!boards.some(b=>b.nets.length))throw Error('所选层和条件下没有可见网络');
  const colors=new Map();
  // Assign colors to major filled areas first; keep them stable across versions.
  for(const board of boards)for(const item of board.geometry)if(item.kind==='zone'&&item.name&&!colors.has(item.name))
    colors.set(item.name,colors.size%12);
  for(const board of boards)for(const net of board.nets){
    if(!colors.has(net.name))colors.set(net.name,colors.size%12);
    net.color=colors.get(net.name);
  }
  const margin=refs.length?4:filter?2:0;
  return {layers,boards,single,named:nets.length===1?nets[0]:'',group:groupInfo?.label||'',refs,
    box:box||(isFinite(minX)?[minX-margin,minY-margin,maxX+margin,maxY+margin]:b.box)};
}
module.exports={makeScene,pack};
