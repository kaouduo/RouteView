'use strict';
// Headless adapter. One JSON request on stdin, one response on stdout.
const {indexBoard,query}=require('./inspect.cjs');
const {makeScene}=require('./scene.cjs');

function layerIDs(board,requested=[]){
  return [...new Set(requested.map(key=>{
    const id=key.toLowerCase();
    const direct=board.layers.find((l,i)=>l.id.toLowerCase()===id||'l'+(i+1)===id);
    if(direct)return direct.id;
    const matches=board.layers.filter(l=>l.name.toLowerCase()===id);
    if(matches.length!==1)throw Error('未知或不唯一的铜层 '+key+'，可用 info 检查层名');
    return matches[0].id;
  }))];
}

function info({board:b,groups,mates,chains}){
  const sizes=new Map();
  for(const v of b.vias){
    const key=[v.drill,v.w].join('/');
    sizes.set(key,(sizes.get(key)||0)+1);
  }
  return {boxMm:b.box,closedOutline:!!b.outline.length,kicad:b.version,parts:b.parts.length,
    pads:b.parts.reduce((count,p)=>count+p.pads.length,0),nets:b.netMap.size,
    tracks:b.tracks.length,vias:b.vias.length,viaDrillDiameterMm:Object.fromEntries(sizes),
    unconnected:b.unconnected,sections:mates.size/2,pairs:new Set(chains.values()).size,
    layers:b.layers.map(({id,name},i)=>{
      const tracks=b.tracks.filter(t=>t.layer===id),fills=b.zones.filter(z=>z.layer===id&&z.fill.length&&!z.keep);
      return {layer:'L'+(i+1),id,name,tracks:tracks.length,nets:new Set(tracks.map(t=>t.net)).size,
              fillNets:new Set(fills.map(z=>z.net)).size};
    }),
    groups:groups.map(({key,label,names})=>({key,label,nets:names.size}))};
}

function analyze({board,before,opts}){
  const index=indexBoard(board),old=before?indexBoard(before):null;
  const layers=layerIDs(board,opts.layers);
  if(opts.command==='info')return info(index);
  if(opts.command==='view'){
    const scene=makeScene(index,old,{...opts,layers});
    return {layers:scene.layers.map(l=>l.id),visibleNets:scene.boards[0].nets.length,
      ...(old&&{previousVisibleNets:scene.boards[1].nets.length}),initialBoxMm:scene.box,scene};
  }
  return query(index,{...opts,layers},old);
}

if(require.main===module){
  try{
    process.stdout.write(JSON.stringify(analyze(JSON.parse(require('node:fs').readFileSync(0,'utf8')))));
  }catch(error){
    process.stderr.write(error.message);
    process.exitCode=1;
  }
}
module.exports={analyze,layerIDs};
