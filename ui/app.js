// Workspace life cycle. Offline documents use the same renderer and never call the API.
let timer=0,queryIndex=0,lastRevision='',running=false;
const main=document.querySelector('main');
function toast(message,bad=false){
  clearTimeout(timer);
  const t=$('toast');t.textContent=message;t.hidden=false;t.classList.toggle('bad',bad);
  timer=setTimeout(()=>t.hidden=true,bad?6500:3200);
}
function notice(msg,canReload=false){
  $('notice').hidden=!msg;
  $('notice').querySelector('span').textContent=msg;
  $('notice').querySelector('[data-action=reload]').hidden=!canReload;
}
async function api(op,payload={},binary=false){
  if(boot.state)throw new Error('离线审阅文件不能调用本机 KiCad');
  let response;
  try{
    response=await fetch('/api/'+op,{method:'POST',headers:{'Content-Type':'application/json','X-RouteView':boot.token},
        body:JSON.stringify({...payload,revision:D?.revision})});
  }catch{throw new Error('无法连接本机服务，请检查启动窗口是否仍在运行。')}
  if(!response.ok){
    const msg=await response.json().catch(()=>null);
    throw new Error(msg?.error||'本机服务已更新，请刷新页面。');
  }
  return binary?response.blob():response.json();
}
async function busy(text,job){
  if(running)return;
  running=true;$('busy').hidden=false;$('busy').querySelector('span').textContent=text;
  try{await job()}catch(err){console.error(err);toast(err.message,true)}
  finally{running=false;$('busy').hidden=true}
}
function closeMenus(except){
  all('.popup').forEach(el=>{if(el.id!==except)el.hidden=true});
}
function menu(id){
  const el=$(id);closeMenus(id);el.hidden=!el.hidden;
}
function resetSelection(){
  S.selected=null;S.activeIssue=null;S.channel='';S.filter='';
  hideTip();stopTool();
}
function stopTool(){
  S.tool='select';S.start=null;S.measure=[];canvas.style.cursor='grab';hideTip();
}
function reveal(){main.classList.remove('collapsed')}
function showPanel(tab,clear=true){
  reveal();
  if(clear)resetSelection();
  if(tab==='changes'&&OLD&&S.mode!=='diff')setView('diff',false);
  if(tab==='trial'&&S.mode!=='trial')setView('trial',false);
  if(tab==='drc'&&S.mode==='before')setView('current',false);
  S.tab=tab;refresh();
}
function setView(mode,render=true){
  if((mode==='before'||mode==='diff')&&!OLD)return;
  const oldBoard=cur();
  resetSelection();S.mode=mode;S.tab=mode==='diff'?'changes':'summary';S.issueType='error';S.changeType='all';
  setSelects();
  if(render)refresh();
  if(oldBoard!==cur()&&oldBoard.box.some((v,i)=>v!==cur().box[i]))fitView();
}
function setLayer(value){
  if(!['all','outer'].includes(value)&&!cur().layers.some(l=>l.id===value))return;
  S.layer=value;hideTip();$('layer').value=value;controls();draw();
}
function selectPart(p,focus=true){
  if(!p)return;
  resetSelection();S.selected={kind:'part',id:p.id};S.tab='summary';
  if(!sideVisible(p.side))S.layer=p.side;
  reveal();refresh();
  if(focus)fitView(p.body,Math.max(4,Math.sqrt(p.area)*.35));
}
function selectNet(name,focus=true){
  const n=cur().netMap.get(name);
  if(!n)return;
  resetSelection();S.selected={kind:'net',name};S.tab='summary';
  if(focus)S.layer='all';
  for(const cat of routes.nets.get(name)?.cats||[])S.hide.delete(cat);
  for(const k of ['copper','top','back','inner'])S.hide.delete(k);
  reveal();refresh();
  if(focus&&netBounds(name))fitView(netBounds(name),4);
}
function selectChange(d){
  if(!d)return;
  if(S.mode!=='diff')setView('diff',false);
  S.channel='';S.selected={kind:'change',d};S.tab='changes';S.layer='all';
  for(const k of ['old','now','removed'])S.hide.delete(k);
  reveal();refresh();fitView(bounds([d.prev?.body,d.now?.body]),4);
}
function selectIssue(v){
  if(!v)return;
  S.selected=null;S.activeIssue=v;S.tab='drc';S.channel='';S.layer='all';
  const isLink=(getReport()?.links||[]).includes(v);
  if(isLink)S.issueType='links';else if(S.issueType!=='new'||!v.new)S.issueType=v.severity;
  S.hide.delete('errors');reveal();refresh(false);
  const area=bounds((v.items||[]).filter(i=>i.pos).map(i=>bbox([i.pos.x,i.pos.y])));
  if(area)fitView(area,3);
  else toast('该问题没有坐标。');
  document.querySelector('#panel .item.selected')?.scrollIntoView({block:'nearest'});
}
function channel(key){
  if(S.mode!=='trial')setView('trial',false);
  resetSelection();S.tab='trial';S.channel=key;S.layer='all';S.hide.delete(key);
  reveal();refresh();
  if(key)fitView(trackBounds(routes.cats.get(key)),4);else fitView();
}
function chooseRegion(){
  const area=S.regions[Number($('region').value)];
  const sides=$('region').selectedOptions[0]?.dataset.sides?.split(',');
  if(sides&&!sides.some(sideVisible))S.layer=sides.length===1?sides[0]:'all';
  resetSelection();S.tab='summary';
  if(area)fitView(area,4);else fitView();
  refresh();
}
function renderState(data,initial=false,keep=null){
  D=data;B=buildBoard(D.board);OLD=buildBoard(D.before);
  lastRevision='';
  notice(D.message);
  $('empty').hidden=!!B;main.hidden=!B;$('tools').hidden=!B;
  for(const id of ['exports','reload','searchBox'])$(id).hidden=!B;
  all('[data-file=compare],[data-file=trial],[data-clear]').forEach(el=>el.hidden=!B);
  if(!B)return;
  if(initial)main.classList.toggle('collapsed',window.innerWidth<=870);
  document.title=B.name+' · RouteView'+(D.offline?' · 离线审阅':'');
  changes=diff(OLD,B);byChange=new Map();
  for(const d of changes)for(const p of [d.now,d.prev])if(p)byChange.set(p.id,d);
  boardPlan=keep?.plan||structuredClone(D.plan);
  undo=keep?.undo||[];indexPlan();
  S.dirty=!!keep?.dirty;S.checking=false;S.mirror=false;S.hide.clear();
  const bottom=B.parts.some(p=>p.side==='B.Cu');
  S.layer=bottom&&hasTrial()?'B.Cu':B.heavy?'F.Cu':'all';
  setView(hasTrial()?'trial':'current',false);
  $('search').value='';V.fit=null;
  refresh();resize();fitView();
  if(!D.offline&&B.parts.length<1400&&!D.base)runChecks(true);
  else if(!D.offline&&hasTrial()&&!D.check&&B.parts.length<1400&&!S.dirty)runChecks(true);
}
async function changeFile(which,method='choose'){
  if(S.dirty&&which!=='compare'&&!confirm('当前有尚未保存的试走，继续将丢弃这些修改。请确认已导出需要的方案。'))return;
  const prompt=method==='choose'?'请选择本机文件…':method==='reload'?'重新读取板图及规则…':'更新审阅内容…';
  await busy(prompt,async()=>{
    const data=await api(method,{which});
    if(data.cancelled)return;
    const keep=which==='compare'?{plan:boardPlan,undo,dirty:S.dirty}:null;
    if(keep?.dirty)data.check=D.check;
    renderState(data,false,keep);
    if(which==='compare'&&OLD)showPanel('changes');
    if(which==='trial'&&hasTrial())showPanel('trial');
  });
}
async function runChecks(automatic=false){
  if(D.offline||S.checking)return;
  const workspace=D,plan=boardPlan,key=JSON.stringify(plan);
  const withPlan=planView();
  S.checking=true;
  if(!automatic)showPanel('drc');else refresh(false);
  try{
    if(!D.base){
      const base=await api('base');
      if(D!==workspace)return;
      D.base=base;
      if(!['filter','pitch','width'].includes(document.activeElement.id))refresh(false);
    }
    if(withPlan&&D===workspace&&key===JSON.stringify(boardPlan)){
      const data=await api('check',{plan});
      if(D!==workspace||key!==JSON.stringify(boardPlan))return;
      D.check=data.check;
    }
    if(!automatic)toast(withPlan?'已核对原板和试走副本。':'已读取原板 DRC 结果。');
  }catch(err){if(D===workspace)toast(err.message,true)}
  finally{
    if(D===workspace){
      S.checking=false;controls();draw();
      if(!['filter','pitch','width'].includes(document.activeElement.id))renderPanel(false);
    }
  }
}
function startRoute(name=''){
  if(D.offline||!D.canRoute){toast('本机需安装 Shapely 后才能选点试走。',true);return}
  if(S.mode!=='trial')setView('trial',false);
  resetSelection();S.tab='trial';S.tool='route';prefs.pads=true;S.routeLayer=S.layer;
  if(name)S.selected={kind:'net',name};
  canvas.style.cursor='crosshair';reveal();refresh();
}
function updatePlan(){
  S.dirty=undo.length>0;
  D.check=null;S.issueType='error';S.hide.delete('trial');S.channel='';
  indexPlan();stopTool();S.selected=null;S.tab='trial';setSelects();refresh();
}
async function selectEndpoint(pad){
  if(!pad?.net||pad.npth){toast('请点选带网络的电气焊盘。');return}
  if(!S.start){
    S.start=pad;S.selected={kind:'net',name:pad.net};
    S.layer='all';refresh();return;
  }
  if(S.start.net!==pad.net||S.start.id===pad.id){toast('终点应是同一网络上的另一个焊盘。',true);return}
  await busy('正在计算 45° 试走通道…',async()=>{
    const proposal=await api('propose',{plan:boardPlan,start:S.start.id,end:pad.id,layer:stacked()?S.routeLayer:S.layer,
      width:S.width===''?null:Number(S.width),pitch:S.pitch});
    undo.push({tracks:boardPlan.tracks.length,vias:boardPlan.vias.length,report:D.check});
    boardPlan.tracks.push(...proposal.tracks);boardPlan.vias.push(...proposal.vias);
    S.layer='all';updatePlan();S.channel='trial';
    fitView(trackBounds(proposal),4);refresh();
    const len=proposal.tracks.reduce((d,r)=>d+pathLength(r),0);
    toast(`已叠加 ${num(len,3)} mm 试走，${proposal.vias.length} 个过孔。请运行检查。`);
  });
}
function undoPlan(){
  const prev=undo.pop();if(!prev)return;
  boardPlan.tracks.length=prev.tracks;boardPlan.vias.length=prev.vias;
  updatePlan();D.check=prev.report;refresh();toast('已撤销上一次试走。');
}
function boardClick(pt,obj){
  hideTip();
  if(S.tool==='route'){selectEndpoint(obj?.pad);return}
  if(S.tool==='measure'){
    if(S.measure.length===2)S.measure=[];
    S.measure.push(pt);updateHint();draw();return;
  }
  if(obj?.issue){selectIssue(obj.issue);return}
  if(S.mode==='diff'&&obj?.part&&byChange.has(obj.part.id)){selectChange(byChange.get(obj.part.id));return}
  if(obj?.pad?.net){selectNet(obj.pad.net,false);return}
  if(obj?.part){selectPart(obj.part,false);return}
  const net=(obj?.route||obj?.via)?.net;
  if(net){selectNet(net,false);return}
  resetSelection();refresh();
}


function download(data,name){
  const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download=name;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function csv(rows){
  function cell(value){
    let raw=String(value??'');
    if(typeof value==='string'&&/^[\s]*[=+\-@]/.test(raw))raw="'"+raw;
    return '"'+raw.replaceAll('"','""')+'"';
  }
  return new Blob(['\ufeff',rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
}
function exportImage(){
  hideTip();paint();
  const out=document.createElement('canvas'),g=out.getContext('2d');
  const header=38,items=all('#legend button:not(.off)'),cols=Math.max(1,Math.floor((V.w-18)/111));
  const legendHeight=items.length?Math.ceil(items.length/cols)*25+12:0;
  out.width=canvas.width;out.height=canvas.height+Math.round((header+legendHeight)*V.r);
  g.scale(V.r,V.r);g.fillStyle='#fff';g.fillRect(0,0,V.w,out.height/V.r);
  g.drawImage(canvas,0,header,V.w,V.h);g.drawImage(feedback,0,header,V.w,V.h);
  g.fillStyle='#173346';g.textBaseline='middle';g.font='600 13px "Segoe UI","Microsoft YaHei",sans-serif';
  const caption=[cur().name,document.querySelector('#versions button.on').textContent,$('statusTag').textContent];
  if(!$('chip').hidden)caption.push($('chip').textContent);
  g.fillText(caption.join('   ·   '),14,header/2,V.w-25);
  g.font='12px "Segoe UI","Microsoft YaHei",sans-serif';
  const ruler=parseFloat($('scale').lastElementChild.style.width), y=header+V.h-12;
  g.fillStyle='#ffffffdf';g.fillRect(12,y-22,ruler+12,27);
  g.fillStyle='#294455';g.fillText($('scale').textContent,19,y-12);g.fillRect(18,y-2,ruler,1);
  if(S.tool==='measure'&&S.measure.length===2){
    const x=V.w/2;g.textAlign='center';g.fillStyle='#183549';g.fillRect(x-150,y-25,300,27);
    g.fillStyle='#fff';g.fillText($('hint').textContent,x,y-12);g.textAlign='left';
  }
  items.forEach((el,i)=>{
    const x=15+i%cols*111,y=header+V.h+18+Math.floor(i/cols)*25;
    g.fillStyle=CATS[el.dataset.legend][1];g.fillRect(x,y-2,15,4);g.fillStyle='#294455';
    g.fillText(el.textContent,x+21,y);
  });
  out.toBlob(blob=>download(blob,cur().name+'-'+S.mode+'-'+S.layer+'.png'));
}
async function save(kind){
  const name=B.name;
  if(kind==='image'){exportImage();return}
  if(kind==='json'){
    download(new Blob([JSON.stringify(boardPlan)],{type:'application/json'}),name+'.routeview.json');return;
  }
  if(kind==='csv'){
    const entry=p=>[p?.ref,p?.val,p?.lib,p?.side,p?.at[0],p?.at[1],p?.angle];
    const cols=['位号','值','封装','板面','X (mm)','Y (mm)','角度'];
    download(csv([['变更','位移 (mm)',...cols.map(x=>'调整前 '+x),...cols.map(x=>'调整后 '+x)],
      ...changes.map(d=>[d.tags.map(t=>flags[t]).join(' / '),Number(d.dist.toFixed(6)),...entry(d.prev),...entry(d.now)])]),name+'-changes.csv');return;
  }
  if(kind==='nets'){
    download(csv([['网络','分组','网络类','平面总长 (mm)','线段','过孔','首焊盘连通数','焊盘总数'],
      ...[...routes.nets.values()].map(r=>[r.net,[...r.groups].join(' / '),B.nets[r.net],Number(r.length.toFixed(6)),
      r.tracks.reduce((n,t)=>n+t.xy.length-1,0),r.vias.length,...(D.check?.connected?.[r.net]||['',''])])]),name+'-routes.csv');return;
  }
  if(kind==='archive'&&!confirm('生成含实际铜线和项目规则的独立 ZIP 副本，并复跑 DRC。请解压到新目录复核，勿直接投产。'))return;
  await busy(kind==='archive'?'正在生成 KiCad 副本并检查…':'正在打包离线审阅文件…',async()=>{
    const blob=await api(kind,{plan:boardPlan,includeCheck:Boolean(D.check||S.checking&&planView())},true);
    download(blob,name+(kind==='archive'?'-trial.zip':'.review.html'));
    if(kind==='archive'){
      const info=await api('check',{plan:boardPlan});D.base=info.base;D.check=info.check;refresh(false);
    }
  });
}
function suggestions(){
  const term=$('search').value.trim().toLowerCase(),b=cur();
  if(!term){$('results').hidden=true;return}
  const items=[];
  function rank(str){
    const txt=str.toLowerCase();return txt===term?0:txt.startsWith(term)?1:txt.includes(term)?2:99;
  }
  for(const f of b.parts) {
    const score=Math.min(rank(f.ref),rank(f.val)+1,f.label?rank(f.label)+1:99,rank(f.lib)+2);
    if(score<10)items.push({score,key:f.ref,html:`<button class="result" ${attr('find-part',f.id)}><b>${esc(f.ref)}</b><span class="ellipsis">${esc(f.val)}</span><small>${f.side}</small></button>`});
  }
  for(const name of b.netMap.keys()){
    const score=Math.min(rank(name),rank(netLabel(name)));
    if(score<10)items.push({score:score+.3,key:name,html:`<button class="result" ${attr('net',name)}><span class="ellipsis">${esc(netLabel(name))}</span><small>网络</small></button>`});
  }
  if(OLD&&S.mode!=='before')for(const d of changes)if(!d.now&&rank(d.ref)<10)items.push({score:rank(d.ref),key:d.ref,html:`<button class="result" ${attr('change',d.ref)}><b>${esc(d.ref)}</b><small>已移除</small></button>`});
  items.sort((a,b)=>a.score-b.score||cmp(a.key,b.key));
  $('results').innerHTML=items.slice(0,60).map(q=>q.html).join('')||block('没有匹配的器件或网络。');
  $('results').hidden=false;queryIndex=0;
  document.querySelector('.result')?.classList.add('focus');
}
function measure(){
  const was=S.tool==='measure';stopTool();
  if(!was){S.tool='measure';canvas.style.cursor='crosshair'}
  refresh();
}
function action(name,el){
  switch(name){
    case 'dismiss':notice('');break;
    case 'reload':changeFile(null,'reload');break;
    case 'trial':case 'changes':case 'drc':showPanel(name);break;
    case 'check':runChecks();break;
    case 'reset':S.selected=null;S.channel='';refresh();break;
    case 'focus':{
      const s=S.selected;
      fitView(s.kind==='net'?netBounds(s.name):cur().byId.get(s.id)?.body,4);break;
    }
    case 'show-change':selectChange(changes.find(d=>d.ref===el.dataset.id));break;
    case 'show-old':case 'show-now':{
      const old=name==='show-old',f=old?S.selected.d.prev:S.selected.d.now;
      setView(old?'before':'current',false);selectPart(f);break;
    }
    case 'start':startRoute();break;
    case 'route-net':startRoute(S.selected.name);break;
    case 'stop':resetSelection();refresh();break;
    case 'undo':undoPlan();break;
    case 'close-help':$('shortcuts').close();break;
  }
}
$('search').addEventListener('input',suggestions);
$('search').addEventListener('focus',()=>{if(B){closeMenus();suggestions()}});
$('search').addEventListener('keydown',e=>{
  const els=all('.result');if(!els.length||$('results').hidden)return;
  if(e.key==='Enter'){e.preventDefault();els[queryIndex].click();return}
  if(!['ArrowDown','ArrowUp'].includes(e.key))return;
  e.preventDefault();
  els[queryIndex]?.classList.remove('focus');
  queryIndex=(queryIndex+(e.key==='ArrowDown'?1:-1)+els.length)%els.length;
  els[queryIndex].classList.add('focus');els[queryIndex].scrollIntoView({block:'nearest'});
});
$('region').onchange=chooseRegion;
$('layer').onchange=e=>setLayer(e.target.value);
$('optionMenu').innerHTML=Object.entries(prefNames).map(([key,title])=>`<label><input type="checkbox" data-pref="${key}" ${prefs[key]?'checked':''}>${title}</label>`).join('');
$('optionMenu').addEventListener('change',e=>{prefs[e.target.dataset.pref]=e.target.checked;draw()});
$('panel').addEventListener('input',e=>{
  if(e.target.id==='filter'){
    S.filter=e.target.value;
    if(e.isComposing)return;
    const caret=e.target.selectionStart;
    renderPanel(false);$('filter').focus({preventScroll:true});$('filter').setSelectionRange(caret,caret);
  }else if(e.target.id==='width')S.width=e.target.value;
  else if(e.target.id==='pitch')S.pitch=Number(e.target.value);
});
$('panel').addEventListener('compositionend',e=>{if(e.target.id==='filter')e.target.dispatchEvent(new Event('input',{bubbles:true}))});
document.addEventListener('click',e=>{
  const btn=e.target.closest('button');
  if(!btn){if(!e.target.closest('.popup,#searchBox'))closeMenus();return}
  const d=btn.dataset;
  if(['files','exports','options'].includes(btn.id)){
    if(btn.id==='options')all('[data-pref]').forEach(el=>el.checked=prefs[el.dataset.pref]);
    menu(({files:'filesMenu',exports:'exportMenu',options:'optionMenu'})[btn.id]);return;
  }
  closeMenus();
  if(btn.closest('#results')){$('search').value='';$('search').blur()}
  if(d.file)changeFile(d.file);
  else if(d.clear)changeFile(d.clear,'remove');
  else if(d.save)save(d.save);
  else if(d.view)setView(d.view);
  else if(d.tab)showPanel(d.tab);
  else if(d.action)action(d.action,btn);
  else if(d.findPart)selectPart(cur().byId.get(d.findPart));
  else if(d.net)selectNet(d.net);
  else if(d.pad){
    const p=cur().padById.get(d.pad);
    if(S.tool==='route')selectEndpoint(p);
    else {S.layer=p.owner.side;fitView(p.box,3);controls()}
  }
  else if('channel' in d)channel(d.channel);
  else if(d.change)selectChange(changes.find(c=>c.ref===d.change));
  else if(d.changeFilter){S.changeType=d.changeFilter;refresh()}
  else if(d.issueFilter){S.issueType=d.issueFilter;S.activeIssue=null;S.filter='';refresh()}
  else if('issue' in d)selectIssue(issues()[+d.issue]);
  else if(d.legend){S.hide.has(d.legend)?S.hide.delete(d.legend):S.hide.add(d.legend);legend();draw()}
  else switch(btn.id){
    case 'run':runChecks();break;
    case 'reload':changeFile(null,'reload');break;
    case 'help':$('shortcuts').showModal();break;
    case 'mirror':S.mirror=!S.mirror;controls();draw();break;
    case 'togglePanel':main.classList.toggle('collapsed');break;
    case 'fit':fitView();break;
    case 'zoomIn':zoomAt(1.4);break;
    case 'zoomOut':zoomAt(1/1.4);break;
    case 'measure':measure();break;
  }
});
document.addEventListener('keydown',e=>{
  if(!B||running||$('shortcuts').open)return;
  const k=e.key.toLowerCase();
  if(k==='escape'){
    if(all('.popup:not([hidden])').length){closeMenus();$('search').blur();return}
    resetSelection();refresh();return;
  }
  if(e.ctrlKey&&k==='k'||k==='/'&&!e.target.matches('input')){
    e.preventDefault();$('search').focus();$('search').select();return;
  }
  if(e.ctrlKey||e.metaKey||e.altKey||e.target.matches('input,select,textarea'))return;
  if(k==='f')fitView();
  if(k==='m')measure();
  if(k==='t'||k==='b'||k==='a')setLayer(({t:'F.Cu',b:'B.Cu',a:'all'})[k]);
  if('1234'.includes(k))setView(['trial','current','before','diff'][Number(k)-1]);
  if(['+','='].includes(k))zoomAt(1.4);
  if(k==='-')zoomAt(1/1.4);
});
all('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)));
if(boot.state)renderState(boot.state,true);
else{
  window.addEventListener('beforeunload',e=>{
    if(S.dirty){e.preventDefault();e.returnValue=''}
  });
  busy('正在读取本机 KiCad 板图…',async()=>renderState(await api('state'),true));
  setInterval(async()=>{
    if(!B||document.hidden||running||S.checking||lastRevision===D.revision)return;
    try{
      const {changed}=await api('changed');
      if(changed){lastRevision=D.revision;notice('源板、对照板或项目规则有更新。当前显示的仍是载入时的版本。',true)}
    }catch(err){notice(err.message)}
  },15000);
}
