// Inspector sections are rendered from the current snapshot, never from arbitrary HTML.
const iconPaths={
 search:'M20 20l-5-5 M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0',
 folder:'M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v1H7l-4 9h16l3-9',
 down:'M6 9l6 6 6-6',right:'M9 6l6 6-6 6',refresh:'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
 download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',compare:'M5 6h14l-4-4m4 16H5l4 4M2 9v6m20-6v6',
 route:'M5 19v-8l6-6h7M12 19l7-7M7 19a2 2 0 1 0-4 0a2 2 0 1 0 4 0M21 5a2 2 0 1 0-4 0a2 2 0 1 0 4 0M21 12a2 2 0 1 0-4 0a2 2 0 1 0 4 0',
 document:'M5 3h9l5 5v13H5z M13 3v6h6M9 13h6m-6 4h4',
 image:'M3 4h18v16H3zM3 17l5-5 4 4 4-4 5 5M15 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
 table:'M3 4h18v16H3zM3 9h18M3 14h18M9 9v11',box:'M12 2L2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10M7 4.5l10 5',
 close:'M6 6l12 12M18 6 6 18',board:'M3 3h18v18H3zM3 10h6V6m12 8h-6v4M7 15h3v3H7zM14 6h3v3h-3z',
 clock:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 7v5l4 2',
 target:'M20 12a8 8 0 1 1-16 0a8 8 0 1 1 16 0M12 2v5m0 10v5M2 12h5m10 0h5M12 12h.1',
 layers:'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
 mirror:'M12 3v18M8 5v14l-6-3V8zM16 5v14l6-3V8z',
 shield:'M12 3l8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6zM8 12l3 3 5-6',
 panel:'M3 4h18v16H3zM15 4v16',fit:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 9h8v6H8z',
 plus:'M12 5v14M5 12h14',minus:'M5 12h14',ruler:'M2 16l14-14 6 6-14 14zM6 12l3 3m1-7 2 2m2-6 3 3',
 tune:'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8M7 4h4v4H7zM14 10h4v4h-4zM9 16h4v4H9z',
 keyboard:'M2 5h20v14H2zM5 9h.3m3 0h.3m3 0h.3m3 0h.3m3 0h.3M5 12h.3m3 0h.3m3 0h.3m3 0h.3m3 0h.3M8 15h8'
};
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name]}"/></svg>`;
const badge=(text,cl='')=>`<span class="badge ${cl}">${esc(text)}</span>`;
const swatch=key=>`<i class="swatch ${key==='errors'?'ring':''}" style="--c:${CATS[key][1]}"></i>`;
const attr=(key,val)=>`data-${key}="${esc(val)}"`;
const act=(label,action,cl='link',attrs='')=>`<button class="${cl}" data-action="${action}" ${attrs}>${label}</button>`;
const block=html=>`<section class="block">${html}</section>`;
const row=(a,b='')=>`<div class="row">${a}${b}</div>`;
const sub=t=>`<p class="sub">${t}</p>`;
const title=(t,right='')=>row('<h3>'+t+'</h3>',right);
const note=(txt,warning=false)=>`<div class="board-note ${warning?'warn':''}">${txt}</div>`;
const stats=items=>`<div class="stats">${items.map(([n,t,c])=>`<div><b class="${c||''}">${fmt(n)}</b><small>${t}</small></div>`).join('')}</div>`;
const kv=items=>`<div class="kv">${items.map(([n,c])=>`<span>${n}</span><span>${esc(c)}</span>`).join('')}</div>`;
const list=html=>`<div class="list">${html}</div>`;
const closeBtn=()=>act(icon('close'),'reset','icon','title="清除选择" aria-label="清除选择"');
const pills=(name,opts,current)=>`<div class="pillrow">${opts.map(([id,label])=>`<button ${attr(name,id)} class="${current===id?'on':''}">${esc(label)}</button>`).join('')}</div>`;
const field=(placeholder)=>`<div class="fields"><input type="search" id="filter" placeholder="${placeholder}" aria-label="${placeholder}" value="${esc(S.filter)}"></div>`;
const match=value=>value.toLowerCase().includes(S.filter.toLowerCase().trim());
function channels(){
  const items=routes.keys.map(k=>routes.cats.get(k));
  return block(title('试走通道',act('查看全部 '+icon('right'),'trial'))+
    sub(`${fmt(routes.count)} 段走线 · ${fmt(boardPlan.vias.length)} 个过孔`)+
    `<div class="bar">${items.map(c=>`<i style="--c:${CATS[c.key][1]};flex:${c.tracks.length}"></i>`).join('')}</div>`+
    items.map(c=>`<button class="channel" data-channel="${c.key}">${swatch(c.key)}<b>${CATS[c.key][0]}</b><span class="muted">${c.nets.size} 个网络</span>${icon('right')}</button>`).join(''));
}
function checkInfo(short){
  if(S.mode==='before')return block(title('调整前的板图')+sub('切换到当前布局或试走预览，即可查看对应的规则检查结果。'));
  const r=getReport(), trials=planView();
  const header=title(trials?'试走检查':'原板检查',short&&r?act('查看问题 '+icon('right'),'drc'):badge(r?'已检查':S.checking?'检查中':'未检查',r?'good':''));
  if(!r)return block(header+sub(D.offline?'此离线文件未包含当前视图的检查结果。':S.checking?'正在临时副本上运行 KiCad DRC…':'在独立副本上执行 KiCad 规则检查。')+
    (D.offline||S.checking?'':act('运行检查','check','line control')));
  const delta=D.base?D.base.unconnected-r.unconnected:0;
  return block(header+stats([[r.errors,'错误',r.errors?'error':'good'],[r.warnings,'警告','warn'],[r.unconnected,'未连接']])+
    (trials?`<div class="row error-row"><span class="${r.newErrors?'error':'good'}">新增 ${r.newErrors} 错误 · ${r.newWarnings} 警告</span><span class="muted">未连接 ${delta>0?'−':'+'}${Math.abs(delta)}</span></div>`:'')+
    (!short&&trials?sub(`原板 ${D.base.errors} 错误 · ${D.base.warnings} 警告 · ${D.base.unconnected} 未连接`):'')+
    (!short?sub('未重新填充铜区。错误、警告与未连接分开统计。'):''));
}
function summary(){
  const b=cur(),[l,t,r,d]=b.box;
  const head=block(row('<h2>'+esc(b.name)+'</h2>',badge(S.mode==='before'?'对照板':D.offline?'离线审阅':'只读源板','good'))+
    sub(`${num(r-l,3)} × ${num(d-t,3)} mm　·　${b.layers.length} 层板`)+
    stats([[b.parts.length,'器件'],[b.padCount,'焊盘'],[b.netMap.size,'网络']])+
    (!b.outline.length?note('未识别到闭合板框，虚线显示外接范围。',true):'')+
    (!b.project?note('缺少同名 .kicad_pro，无法保证项目规则完整。',true):''));
  const data=planView()?channels():block(title('已有铜线')+stats([[b.tracks.length,'线段 / 圆弧'],[b.vias.length,'过孔'],[b.unconnected,'未连接']])+
      (!D.offline&&S.mode!=='before'?act('选择焊盘试走','start','line control'):''));
  const diff=summarizeChanges();
  const details=block(title('工程信息')+kv([['顶层 / 底层',b.parts.filter(f=>f.side==='F.Cu').length+' / '+b.parts.filter(f=>f.side==='B.Cu').length+' 个器件'],
    ['最小线宽',b.rules.minWidth+' mm'],['最小间距',b.rules.clearance+' mm'],['铜到板边',b.rules.edge+' mm'],
    ['自定义规则',b.custom?'已读取':'无 .kicad_dru'],['KiCad',b.version],['板图指纹',b.sha.slice(0,12)]])+
    (D.trialName?sub('试走来源　'+esc(D.trialName)):''));
  return head+data+checkInfo(true)+(OLD?block(title('布局变更',act('查看 '+icon('right'),'changes'))+
    sub(`${diff.pose} 个器件调整位置或朝向，含 ${diff.flip} 个换面。`)): '')+details;
}
function partInfo(f){
  if(!f)return '';
  const ch=byChange.get(f.id);
  const pads=f.pads.slice().sort((a,b)=>cmp(a.pin,b.pin));
  return block(row('<h2>'+esc(f.ref)+'</h2>',closeBtn())+sub(esc(f.val))+
    kv([['板面',f.side+'　'+num(f.angle,2)+'°'],['位置',mmText(f.at)],['子页',cur().sheetLabel(f.sheet)],['封装',f.lib],
    ['状态',[f.locked?'锁定':'',f.dnp?'不装配':''].filter(Boolean).join(' · ')||'常规']])+
    `<div class="route-actions">${act('定位器件','focus','line')}${ch?act('查看变更','show-change','line',attr('id',ch.ref)):''}</div>`)+
    block(title('焊盘与网络',badge(pads.length))+sub('点选有网络的焊盘可高亮整条网络。'))+
    list(pads.map(p=>`<button class="item" ${attr('net',p.net)} ${!p.net?'disabled':''}>${row('<b>'+esc(p.pin||'NPTH')+'　'+esc(p.fn)+'</b>',badge(p.hole?'通孔':p.layers[0]))}<span class="muted">${esc(netLabel(p.net||'无网络'))}</span></button>`).join(''));
}
function padButtons(pads){
  return list(pads.map(p=>`<button class="item" ${attr('pad',p.id)}>${row('<b>'+esc(pinName(p))+'</b>',badge(p.hole?'通孔':p.owner.side))}${sub(esc(p.fn||p.owner.val)+'　'+mmText(p.at))}</button>`).join(''));
}
function netInfo(name){
  const n=cur().netMap.get(name);if(!n)return '';
  const r=trialView()?routes.nets.get(name):null,cls=rulesFor(name);
  const conn=trialView()?D.check?.connected?.[name]:null;
  const metrics=[['网络类',n.cls],['已有铜线',num(n.tracks.reduce((a,t)=>a+pathLength(t),0),3)+' mm'],
      ['已有过孔',n.vias.length]];
  if(r)metrics.push(['试走平面总长',num(r.length,3)+' mm'],['试走过孔',r.vias.length],
      ['试走分组',[...r.groups].join(' / ')],['试走线宽',[...new Set(r.tracks.map(t=>t.w))].join(' / ')+' mm']);
  if(cls.track_width)metrics.push(['类默认线宽',cls.track_width+' mm']);
  if(conn)metrics.push(['首个焊盘连通',conn[0]+' / '+conn[1]]);
  return block(row('<h3>网络详情</h3>',closeBtn())+'<b>'+esc(netLabel(name))+'</b>'+kv(metrics)+
    (r?sub('长度为所选网络的平面线段总和，未计过孔垂直长度。'):'')+
    (guideFor(name)?note('虚线为两焊盘间的直线参考，长 '+num(ptDist(...guideFor(name)),3)+' mm，不计入铜线。'):'')+
    `<div class="route-actions">${act('定位网络','focus','line')}${!D.offline&&S.mode!=='before'&&n.pads.length>1?act('选点试走','route-net','primary'):''}</div>`)+
    block(title('连接焊盘',badge(n.pads.length)))+padButtons(n.pads);
}
function changeInfo(d){
  const one=(f,label)=>f?block(title(label,badge(f.side))+kv([['位置',mmText(f.at)],['角度',num(f.angle)+'°'],['型号',f.val],['封装',f.lib]])): '';
  return block(row('<h2>'+esc(d.ref)+'</h2>',closeBtn())+sub(d.tags.map(t=>flags[t]).join(' · '))+
    (d.now&&d.prev?kv([['位移',num(d.dist,3)+' mm'],['ΔX / ΔY',mmText(d.now.at.map((x,i)=>x-d.prev.at[i]))]]):'')+
    `<div class="route-actions">${d.prev?act('调整前','show-old','line'):''}${d.now?act('调整后','show-now','primary'):''}</div>`)+one(d.now,'当前')+one(d.prev,'调整前');
}


function changeList(){
  if(!OLD)return block(title('比较布局')+sub('选择调整前的板图，按器件 UUID 和位号匹配两版布局。')+
    (D.offline?'':`<button data-file="compare" class="primary control">选择对照板</button>`));
  const data=summarizeChanges();
  const options=[['all','全部'],...Object.entries(flags).filter(([k])=>changes.some(d=>d.tags.includes(k)))];
  const filtered=changes.filter(d=>(S.changeType==='all'||d.tags.includes(S.changeType))&&match([d.ref,d.prev?.ref,d.prev?.val,d.now?.val].join(' ')));
  return block(title('布局变更',badge(filtered.length+' / '+changes.length))+
    stats([[data.pose,'布局调整'],[data.flip,'其中换面'],[data.part,'换型']])+sub(`新增 ${data.added} 个，移除 ${data.removed} 个 · 按位移降序`)+
    pills('change-filter',options,S.changeType)+field('筛选位号或型号'))+
    list(filtered.map(d=>`<button class="item" ${attr('change',d.ref)}>${row('<b>'+esc(d.ref)+'</b>',badge(d.tags.map(t=>flags[t]).join(' · '),d.tags.includes('removed')?'error':''))}${sub(esc(d.now?.val||d.prev?.val)+'　'+(d.dist?num(d.dist,2)+' mm':''))}</button>`).join('')||note('没有符合条件的变更。'));
}
function trialPanel(){
  const n=highlightNet(),s=S.start;
  const online=!D.offline;
  let editor='';
  if(online&&D.canRoute) {
    const picking=S.tool==='route';
    const fields=`<div class="fields"><label>线宽 (mm)<input id="width" type="number" step="0.005" min="0.01" max="10" placeholder="网络类默认值" value="${esc(S.width)}"></label>
      <label>网格 (mm)<select id="pitch">${[.1,.2,.25,.5].map(v=>`<option ${S.pitch===v?'selected':''}>${v}</option>`).join('')}</select></label></div>`;
    editor=block(title('焊盘间试走',badge('外层 · 45°'))+fields+
      `<div class="route-actions">${act(picking?'取消选点':'选择两端焊盘',picking?'stop':'start',picking?'line':'primary')}${act('撤销','undo','line',undo.length?'':'disabled')}</div>`+
      (picking?note(s?'起点 '+esc(pinName(s))+'，选择同网终点。':'点击板上起点焊盘，或从下方列表选择。'):
      sub('单网络通道验证。异面端点会尝试一次通孔换层，不进行差分耦合和等长。')));
    if(picking&&n){
      const pads=B.netMap.get(n)?.pads.filter(p=>p!==s)||[];
      return editor+block(title(s?'可选终点':'可选起点',badge(pads.length))+sub(esc(netLabel(n))))+padButtons(pads);
    }
  }else if(online)editor=block(title('焊盘间试走')+note('尚未安装 Shapely，请参阅项目说明。',true));
  if(!hasTrial())return editor+block(title('暂无试走')+
    (online?`<button data-file="trial" class="line control">导入试走 JSON / ZIP</button>`:sub('此离线文件未包含试走方案。')));
  const grouped=[...routes.nets.values()].filter(r=>(!S.channel||r.cats.has(S.channel))&&match(r.net+' '+[...r.groups].join(' '))).sort((a,b)=>cmp(a.net,b.net));
  const items=grouped.map(r=>{
    const conn=D.check?.connected?.[r.net];
    return `<button class="item" ${attr('net',r.net)}>
      <div class="row tight">${swatch([...r.cats][0])}<b>${esc(netLabel(r.net))}</b></div>
      ${sub(num(r.length,3)+' mm · '+r.vias.length+' 过孔'+(conn?' · 连通 '+conn[0]+'/'+conn[1]+' 焊盘':''))}</button>`
  });
  return editor+block(title('试走网络',badge(grouped.length+' / '+routes.nets.size))+
    sub(`${boardPlan.tracks.length} 条路径 · ${fmt(routes.count)} 段 · ${boardPlan.vias.length} 过孔`)+
    pills('channel',[['','全部'],...routes.keys.map(k=>[k,CATS[k][0]])],S.channel)+field('筛选网络或分组'))+
    list(items.join('')||note('没有匹配的网络。'));
}
function drcPanel(){
  const report=getReport();
  if(!report)return checkInfo(false);
  const options=[['error','错误 '+report.errors],['warning','警告 '+report.warnings],['links','未连接']];
  if(planView())options.splice(2,0,['new','新增 '+(report.newErrors+report.newWarnings)]);
  const rows=issues().map((v,i)=>({v,i})).filter(({v,i})=>{
    if(S.issueType==='links')return i>=report.issues.length;
    if(i>=report.issues.length)return false;
    return S.issueType==='new'?v.new:v.severity===S.issueType;
  }).filter(({v})=>match([v.description,v.type,...(v.items||[]).map(i=>i.description)].join(' ')));
  const annotations=S.issueType==='links'&&report.links.length<report.unconnected?note(`KiCad 报告列出 ${report.links.length} 项，连接引擎合计 ${report.unconnected} 项。`):'';
  const content=rows.map(({v,i})=>`<button class="item ${S.activeIssue===v?'selected':''}" data-issue="${i}">
    ${row('<b>'+esc(v.type)+'</b>',v.new?badge('新增','warn'):'')}${sub(esc(v.description))}
    ${(v.items||[]).map(a=>`<span class="sub">${esc(a.description)}</span>`).join('')}</button>`).join('');
  return checkInfo(false)+block(title('问题定位',badge(rows.length))+pills('issue-filter',options,S.issueType)+field('按类型、位号或网络筛选')+annotations)+list(content||note('没有符合条件的问题。'));
}
function renderPanel(reset=true){
  const panel=$('panel'),top=panel.scrollTop;
  const sel=S.selected;
  let html;
  if(S.tab==='summary'){
    if(sel?.kind==='part')html=partInfo(cur().byId.get(sel.id));
    else if(sel?.kind==='net')html=netInfo(sel.name);
    else html=summary();
  }else if(S.tab==='changes')html=sel?.kind==='change'?changeInfo(sel.d):changeList();
  else if(S.tab==='trial')html=trialPanel();
  else html=drcPanel();
  panel.innerHTML=html;
  panel.scrollTop=reset?0:top;
  all('[data-tab]').forEach(el=>el.classList.toggle('on',el.dataset.tab===S.tab));
  $('alert').classList.toggle('active',getReport()?.errors>0);
}
function updateHint(){
  const hint=$('hint');
  let msg='';
  if(S.tool==='route')msg=S.start?'选择同网终点　'+netLabel(S.start.net):'点选起点焊盘　Esc 取消';
  if(S.tool==='measure'){
    const [a,b]=S.measure,t=b||V.pointer;
    msg=a&&t?`${ptDist(a,t).toFixed(3)} mm　ΔX ${(t[0]-a[0]).toFixed(3)}　ΔY ${(t[1]-a[1]).toFixed(3)}`:'点击两点测量直线距离　Esc 退出';
  }
  hint.textContent=msg;hint.hidden=!msg;
}
function legend(){
  const shown=S.mode==='diff'?['old','now','removed']:planView()?routes.keys.slice():[];
  if(!stacked()||planView())shown.push('copper');
  else {
    const layers=new Set([...cur().batches.values()].filter(t=>sideVisible(t.layer)).map(copperKey));
    shown.push(...['top','back','inner'].filter(k=>layers.has(k)));
    if(cur().vias.length)shown.push('copper');
  }
  if(getReport()?.errors)shown.push('errors');
  $('legend').innerHTML=shown.map(k=>`<button class="${S.hide.has(k)?'off':''}" data-legend="${k}" title="单击显示或隐藏" aria-pressed="${!S.hide.has(k)}">${swatch(k)}${k==='copper'&&stacked()&&!planView()?'已有过孔':CATS[k][0]}</button>`).join('');
}
function controls(){
  const b=cur(),offline=D.offline;
  all('[data-view]').forEach(el=>{
    const mode=el.dataset.view;
    el.classList.toggle('on',mode===S.mode);
    el.disabled=!OLD&&['before','diff'].includes(mode);
  });
  $('mirror').classList.toggle('on',S.mirror);
  $('measure').classList.toggle('on',S.tool==='measure');
  $('files').hidden=offline;$('reload').hidden=offline;$('run').hidden=offline;
  $('run').disabled=S.checking||S.mode==='before';
  $('run').innerHTML=icon('shield')+(S.checking?'检查中…':'运行检查');
  $('modeTag').textContent=offline?'离线快照':'本机只读';
  $('file').textContent=b.name+'.kicad_pcb';
  $('file').title=b.name+'.kicad_pcb · '+b.sha;
  $('connection').textContent=offline?'离线审阅':'KiCad '+B.version;
  $('status').textContent=`${b.parts.length} 器件　${b.tracks.length} 已有线段　${b.vias.length} 已有过孔${planView()?'　试走 +'+fmt(routes.count)+' 段':''}`;
  $('statusTag').textContent=(S.mirror?'左右镜像':'正视投影')+' · '+(layerNames[S.layer]||S.layer);
  $('layer').value=S.layer;
  $('chip').textContent=S.selected?.kind==='net'?netLabel(S.selected.name):S.channel&&trialView()?CATS[S.channel][0]+' · 已高亮':S.mode==='diff'?'变更对比':S.mode==='before'?'调整前 · 对照板':S.dirty&&trialView()?'试走方案已修改':'';
  $('chip').hidden=!$('chip').textContent;
  all('[data-save]').forEach(btn=>{
    btn.hidden=offline&&['snapshot','archive'].includes(btn.dataset.save);
    btn.disabled=btn.dataset.save==='csv'?!OLD:['json','nets','archive'].includes(btn.dataset.save)&&!hasTrial();
  });
  all('[data-clear]').forEach(el=>el.disabled=el.dataset.clear==='compare'?!OLD:!hasTrial());
  updateHint();legend();
}
function refresh(reset=true){controls();renderPanel(reset);draw()}
function setSelects(){
  const b=cur();
  const opts=b.layers.map(l=>[l.id,layerNames[l.id]||l.name]);
  if(opts.length>2)opts.unshift(['outer','双面叠看']);
  opts.unshift(['all',b.layers.length>2?'全层叠看':'双面叠看']);
  $('layer').replaceChildren(...opts.map(([id,label])=>new Option(label,id)));
  if(!opts.some(([id])=>id===S.layer))S.layer='all';
  const regions=$('region');
  const custom=new Option('局部视图','custom');custom.disabled=true;
  regions.replaceChildren(new Option('全板','0'),custom);S.regions=[null];
  if(V.fit!==null)regions.value='custom';
  function addGroup(label,entries){
    const group=document.createElement('optgroup');group.label=label;
    for(const [name,area,sides] of entries)if(area){
      const option=new Option(name,String(S.regions.push(area)-1));
      if(sides?.length)option.dataset.sides=[...new Set(sides)].join(',');
      group.append(option);
    }
    if(group.childElementCount)regions.append(group);
  }
  addGroup('原理图区域',b.sheetNames.map(s=>{
    const parts=b.sheets.get(s);
    return [b.sheetLabel(s),bounds(parts.map(p=>p.body)),parts.map(p=>p.side)];
  }));
  if(trialView())addGroup('试走通道',routes.keys.map(k=>{
    const set=routes.cats.get(k);
    return [CATS[k][0],trackBounds(set),set.tracks.map(t=>t.layer)];
  }));
  const classNames=[...new Set(Object.values(b.nets))].filter(k=>k!=='Default').sort(cmp);
  addGroup('网络类',classNames.map(c=>[c,bounds([...b.netMap.values()].filter(n=>n.cls===c).map(n=>netBounds(n.name)))]));
}
