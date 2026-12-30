// Grouping is a viewing aid. Leave KiCad class assignments and net names untouched.
function classifyNets(b) {
  const groups=[
    ['all','全部网络','#a9c2ce'],['diff','全部差分','#58ddce'],['power','电源网络','#ffae60'],
    ['control','控制及其他','#95baff'],['ground','地与回流','#8ea7b5'],
    ['eth','以太网','#4fe3b3'],['usb','USB','#77c5ff'],['pcie','PCIe','#d6a8ff'],
    ['hdmi','HDMI','#ff8977'],['mipi','MIPI','#e5d97e'],['sdio','SDIO','#72f5cb'],
    ['rf','射频 RF','#ffbba1'],['led','LED','#f2c36a'],['ledControl','LED 控制','#9deeba']
  ].map(([key,label,color])=>({key,label,color,names:new Set()}));
  const sets=Object.fromEntries(groups.map(g=>[g.key,g.names]));
  const candidates=new Map(), mates=new Map(), rails=new Map();
  const eligible=n=>n.pads.length>=2||n.tracks.length||n.vias.length;
  const ground=/^(?:[ADPFSC]?GND|GND[AD]|GNDREF|GROUND|EARTH|VSS|DC_RETURN|CHASSIS|地线?|接地)(?:$|[_\d])/;
  const led=/(?:^|[\s/_-])(?:LED\d*|LIGHTING)(?:$|[\s/_-])|照明/;
  function isSupply(cls,local){
    if(/^(?:PWR|POWER|SW_NODE|LED_OUT|VCC|VDD)(?:$|_)|^电源/.test(cls))return true;
    // Avoid interpreting a voltage suffix on a GPIO or VBUSDET as a supply.
    if(/^(?:CONTROL|SIGNAL)/.test(cls)||/(?:^|_)(?:EN|PG|DET|SENSE|OK|GOOD|CTRL)(?:_|$)/.test(local))return false;
    if(/^V(?:IN|OUT)_?[PNM]$/.test(local))return false;
    return /^[+-]?(?:[AD]?V(?:CC|DD)(?:[AD]|IO)?|VBAT|VBUS|VIN|VOUT|VDC|V[+-]|PWR)(?:$|[_\d])/.test(local)||
      /^(?:(?:BB|CORE|SYS|ETH|AUX|PWR)_)?[+-]?\d+(?:\.\d+)?V\d*(?:$|_)/.test(local)||/_VBUS(?:$|_)/.test(local);
  }
  for(const n of b.netMap.values()){
    const {name}=n;
    if(!name||/^unconnected-/i.test(name))continue;
    sets.all.add(name);
    const id=name.toUpperCase(), cls=(n.cls||'').toUpperCase();
    const local=id.split('/').at(-1);
    if(ground.test(local)||ground.test(cls)){
      sets.ground.add(name);
      continue;
    }
    const supply=isSupply(cls,local);
    if(supply)sets.power.add(name);
    else {
      sets.control.add(name);
      // A spare connector pin with no copper isn't a routed or routable pair.
      if(eligible(n))candidates.set(id,candidates.has(id)?null:name);
    }

    // Sheet context recovers anonymous nets and reassigned GPIOs. Never pull a
    // shared supply into every protocol just because it feeds their devices.
    const sheets=n.pads.map(p=>(p.owner?.sheet||'').toUpperCase());
    const tags=cls+' '+id;
    const lighting=sheets.some(s=>led.test(s));
    if((!supply||/^(?:SW_NODE|LED_OUT)/.test(cls))&&(lighting||led.test(tags))){
      sets.led.add(name);
      // On a dedicated sheet show the incoming control bus separately from
      // the downstream channel outputs. Flat designs use signal labels.
      const input=lighting?sheets.some(s=>!led.test(s)):/PWM|DIM|CTRL|STROBE|GATE|ENABLE|_EN\b/.test(tags);
      if(!supply&&input)sets.ledControl.add(name);
      continue;
    }
    const context=supply?tags:tags+' '+sheets.join(' ');
    if(/(?:^|[\s/_-])(?:ETH(?:ERNET)?|GMAC|[RS]?GMII|RMII|MDI|RJ45)(?:$|[\s/_\d-])/.test(context))sets.eth.add(name);
    if(/(?:^|[\s/_-])(?:USB|TYPE[-_]?C|VBUS|OTG|DBG_CC)/.test(context))sets.usb.add(name);
    if(/PCI[-_ ]?E/.test(context))sets.pcie.add(name);
    if(/HDMI/.test(context))sets.hdmi.add(name);
    if(/(?:^|[\s/_-])(?:MIPI|CSI|DSI|DPHY|D-PHY)/.test(context))sets.mipi.add(name);
    if(/(?:^|[\s/_-])SDIO/.test(context))sets.sdio.add(name);
    if(/(?:^|[\s/_-])(?:RF|ANT|ANTENNA)(?:$|[\s/_\d-])/.test(tags)||
       /^(?:SE|RF)_?50/.test(cls)&&/WLAN|WI-?FI|ANTENNA/.test(context)&&/^NET-\(/.test(id))sets.rf.add(name);
  }

  // Generate possible mates only from a positive terminal. Retain the full
  // hierarchical path. Fail closed on repeated case variants or DP/DM/DN.
  const links=new Map();
  function link(a,b) {
    if(!links.has(a))links.set(a,new Set());
    links.get(a).add(b);
  }
  for(const [id,name] of candidates){
    if(!name)continue;
    function offer(negative) {
      const other=candidates.get(negative);
      if(other&&other!==name){link(name,other);link(other,name)}
    }
    if(/.\+\)?$/.test(id)){
      offer(id.replace(/\+(?=\)?$)/,'-'));
      offer(id.replace(/DP(\w*)\+(?=\)?$)/,'DM$1-'));
    }
    const suffix=/P(?=(?:_?\d+)?(?:_IN|_OUT)?\)?$)/;
    const local=id.split('/').at(-1);
    if(!suffix.test(local))continue;
    const base=local.split(suffix)[0];
    if(/(?:[_\d-]|D|CLK|TX|RX|AUX|MDI|LVDS)$/.test(base)||
       /DIFF|LVDS|MIPI|HDMI|USB|PCIE|差分/i.test(b.netMap.get(name).cls))offer(id.replace(suffix,'N'));
    if(base.endsWith('D'))offer(id.replace(suffix,'M'));
  }
  // Insert each pair positive first, so downstream length tables retain polarity.
  for(const [name,neighbors] of links){
    if(neighbors.size!==1||mates.has(name))continue;
    const [other]=neighbors;
    if(links.get(other).size!==1)continue;
    mates.set(name,other); mates.set(other,name);
    for(const net of [name,other]){sets.control.delete(net);sets.diff.add(net)}
  }

  // Reserve the highest-contrast colors for inner planes. Fall back to a
  // name-derived shade for additional local supplies, stable across reloads.
  const planes=new Set((b.zones||[]).filter(z=>z.fill?.length&&/^In\d+\.Cu$/.test(z.layer)).map(z=>z.net));
  const colors=['#fc806e','#ffbb56','#b6dd66','#a68cf6','#55dfbf','#66cfee',
                '#ff91c5','#64a2ff','#f0e986','#c18de2','#7cdc89','#e18d5b'];
  const returns=['#78a2b4','#a5ada2','#8292ba'];
  function assign(names,palette){
    const ordered=[...names].sort().sort((a,b)=>Number(planes.has(b))-Number(planes.has(a)));
    ordered.forEach((name,i)=>{
      let color=palette[i];
      if(!color){
        let seed=0;
        for(const c of name)seed=Math.imul(seed,31)+c.charCodeAt(0);
        const base=palette[(seed>>>0)%palette.length].slice(1);
        color='#'+base.match(/../g).map((hex,j)=>{
          const channel=parseInt(hex,16)*.8+((seed>>>(j*8))&31);
          return Math.round(channel).toString(16).padStart(2,'0');
        }).join('');
      }
      rails.set(name,color);
    });
  }
  assign(sets.power,colors);
  assign(sets.ground,returns);
  return {groups:groups.filter(g=>g.key==='all'||g.names.size),mates,rails};
}
if(typeof module!=='undefined')module.exports={classifyNets};
