// Infer groups for geometric length totals only. A passive footprint does not
// prove continuity, assembly state, signal direction or electrical delay.
function pairChains(board,mates) {
  const byNet=new Map(),result=new Map();
  // classifyNets inserts the positive leg first in each reciprocal pair.
  for(const [a,b] of mates) {
    if(byNet.has(a)||a===b||mates.get(b)!==a||!board.netMap.has(a)||!board.netMap.has(b))continue;
    const section={a,b,links:new Map()},single={a:[a],b:[b],bridges:[]};
    for(const name of [a,b]){byNet.set(name,section);result.set(name,single)}
  }
  const refs=new Map();
  for(const p of board.parts)refs.set(p.ref,(refs.get(p.ref)||0)+1);
  for(const p of board.parts) {
    if(p.dnp||!/^([RC])\d+$/i.test(p.ref)||p.pads.length!==2)continue;
    const [x,y]=p.pads,from=byNet.get(x.net),to=byNet.get(y.net);
    // Ignore shunts, including differential termination across the pair.
    if(!from||!to||from===to)continue;
    if(!from.links.has(to)) {
      const link={pos:[],neg:[],invalid:false};
      from.links.set(to,link);to.links.set(from,link);
    }
    const link=from.links.get(to),positive=from.a===x.net;
    if(positive!==(to.a===y.net)||x.npth||y.npth||!x.pin||!y.pin||x.pin===y.pin||refs.get(p.ref)!==1)
      link.invalid=true;
    (positive?link.pos:link.neg).push(p);
  }
  function matched(link) {
    if(link.invalid||link.pos.length!==1||link.neg.length!==1)return false;
    const [p]=link.pos,[n]=link.neg;
    const value=part=>part.val?.replace(/\s+/g,'');
    return p.ref[0].toUpperCase()===n.ref[0].toUpperCase()&&value(p)&&value(p)===value(n);
  }
  function unambiguous(s) {
    if(s.links.size>2||![...s.links.values()].every(matched))return false;
    // A middle section may touch only the preceding and following passives.
    return s.links.size===1||[s.a,s.b].every(name=>board.netMap.get(name).pads.length===2);
  }
  const seen=new Set();
  for(const start of byNet.values()) {
    if(seen.has(start)||!start.links.size)continue;
    // Reject an ambiguous component as a whole instead of guessing a subpath.
    const component=new Set([start]);
    for(const s of component){
      seen.add(s);
      for(const next of s.links.keys())component.add(next);
    }
    const ends=[...component].filter(s=>s.links.size===1);
    if(ends.length!==2||![...component].every(unambiguous))continue;
    const chain={a:[],b:[],bridges:[]};
    let previous=null,current=ends[0];
    while(current){
      chain.a.push(current.a);chain.b.push(current.b);
      result.set(current.a,chain);result.set(current.b,chain);
      const next=[...current.links.keys()].find(s=>s!==previous);
      if(next){
        const {pos,neg}=current.links.get(next);
        chain.bridges.push(pos[0].ref,neg[0].ref);
      }
      previous=current;current=next;
    }
  }
  return result;
}
if(typeof module!=='undefined')module.exports={pairChains};
