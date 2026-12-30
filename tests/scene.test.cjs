const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {analyze,layerIDs}=require('../routeview/analyze.cjs');
const {pack}=require('../routeview/scene.cjs');

function rect(x,y,w,h){
  return [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
}
function resistor(ref,x,y,names){
  return {ref,val:'22R',side:'F.Cu',sheet:'/USB/',at:[x,y],box:[x-1,y-.5,x+1,y+.5],
    pads:names.map((net,i)=>({
      net,pin:String(i+1),layers:['F.Cu'],at:[x+i-.5,y],poly:[[rect(x+i-.75,y-.25,.5,.5)]]
    }))};
}
function fixture(x=0){
  const layers=[['F.Cu','Top'],['In1.Cu','电源'],['In2.Cu','Return'],['B.Cu','Back']]
    .map(([id,name])=>({id,name}));
  const tracks=[
    ['USB_DP',1,2,4,'F.Cu'],['USB_DM',1,4,5,'F.Cu'],
    ['OUT_P',6,2,2,'B.Cu'],['OUT_N',6,4,3,'B.Cu']
  ].map(([net,left,y,length,layer])=>({net,layer,w:.15,xy:[[x+left,y],[x+left+length,y]]}));
  return {
    name:'板 '+x,sha:'ab'.repeat(32),layers,box:[x,-1,x+12,9],outline:[[rect(x,-1,12,10)]],
    nets:{USB_DP:'USB_90',USB_DM:'USB_90',OUT_P:'USB_90',OUT_N:'USB_90',VCC:'PWR',GND:'Default'},
    tracks,parts:[resistor('R1',x+5.5,2,['USB_DP','OUT_P']),resistor('R2',x+6.5,4,['USB_DM','OUT_N'])],
    vias:[{net:'OUT_P',at:[x+6,2],layers:['In2.Cu','B.Cu'],drill:.2,w:.4}],
    zones:[
      {net:'VCC',layer:'In1.Cu',fill:[[rect(x+.5,0,10,8),rect(x+4,2,2,4)]]},
      {net:'GND',layer:'In2.Cu',fill:[[rect(x,0,11,8)]]},
      {net:'GND',layer:'In1.Cu',fill:[[rect(x,0,4,3)]],keep:true},
      {net:'VCC',layer:'F.Cu',fill:[]}
    ]};
}
function view(opts={},board=fixture(),before=null){
  return analyze({board,before,opts:{command:'view',...opts}});
}

test('a named leg focuses both polarities across paired passives unless --single is set',()=>{
  const result=view({nets:['USB_DM']});
  const board=result.scene.boards[0];
  assert.equal(result.visibleNets,4);
  assert.deepEqual(board.nets.map(n=>n.name),['OUT_N','OUT_P','USB_DM','USB_DP']);
  for(const net of board.nets){
    assert.deepEqual(net.pair,[['USB_DP','OUT_P'],['USB_DM','OUT_N']]);
    assert.deepEqual(net.bridges,['R1','R2']);
    assert.equal(net.delta,2);
  }
  assert.equal(board.geometry.filter(g=>g.kind==='track').length,4);
  assert.ok(board.geometry.every(g=>g.name!=='GND'&&g.name!=='VCC'));
  assert.deepEqual(JSON.parse(JSON.stringify(result)).scene.boards[0].nets,board.nets);
  const single=view({match:'uSb_dM',single:true});
  assert.ok(single.scene.single);
  assert.equal(single.visibleNets,1);
  assert.ok(single.scene.boards[0].geometry.every(g=>g.name==='USB_DM'));
  const pairs=analyze({board:fixture(),opts:{command:'pairs',nets:['OUT_N']}});
  assert.equal(pairs.rows[0].diffMm,board.nets[0].delta);
});

test('plane filtering preserves even-odd rings, real layer tags and nanometre deltas',()=>{
  assert.deepEqual(pack([[-1.123456,.123456],[-1.123455,0]]),[-1123456,123456,1,-123456]);
  const raw=fixture(-4);
  const result=view({layers:['电源']},raw);
  assert.deepEqual(result.layers,['In1.Cu']);
  assert.equal(result.scene.layers[0].tag,'L2');
  const [board]=result.scene.boards;
  assert.equal(board.geometry.length,1);
  const [zone]=board.geometry;
  assert.equal(zone.kind,'zone');
  assert.equal(zone.layer,0);
  assert.equal(zone.name,'VCC');
  assert.deepEqual(zone.rings,raw.zones[0].fill[0].map(pack));
  assert.ok(zone.anchor.r>0);
  assert.ok(board.nets[0].rail);
  assert.deepEqual(board.nets[0].fills,['In1.Cu']);
  assert.ok(view({no_zones:true}).scene.boards[0].geometry.every(g=>g.kind!=='zone'));
});

test('filtered stack reindexes blind vias and uses the correct layer-specific pad geometry',()=>{
  const raw=fixture(),pad=raw.parts[0].pads[0];
  pad.layers.push('In2.Cu','B.Cu');
  const ring=rect(4.7,1.7,.6,.6);
  pad.perLayer={'In2.Cu':[[ring]]};
  const result=view({layers:['Back','Return']},raw);
  assert.deepEqual(result.layers,['In2.Cu','B.Cu']);
  const {geometry}=result.scene.boards[0];
  const pads=geometry.filter(g=>g.kind==='pad');
  assert.deepEqual(pads.map(p=>p.on),[[0],[1]]);
  assert.deepEqual(pads.map(p=>p.rings),[[pack(ring)],[pack(pad.poly[0][0])]]);
  assert.deepEqual(geometry.find(g=>g.kind==='via').on,[0,1]);
  assert.ok(!view({layers:['L1']},raw).scene.boards[0].geometry.some(g=>g.kind==='via'));
});

test('automatic network framing accounts for broad copper and offset pad shapes',()=>{
  const raw=fixture();
  raw.parts[0].pads[0].poly=[[rect(1,0,10,8)]];
  const [left,top,right,bottom]=view({nets:['USB_DP'],single:true},raw).initialBoxMm;
  assert.ok(left<=1&&top<=0&&right>=11&&bottom>=8);
  raw.tracks[1].w=8;
  const wide=view({nets:['USB_DM'],single:true},raw).initialBoxMm;
  assert.ok(wide[0]<=-3&&wide[3]>=8);
  raw.vias[0].w=6;
  const via=view({nets:['OUT_P'],layers:['L3'],single:true},raw).initialBoxMm;
  assert.ok(via[0]<=3&&via[2]>=9);
});

test('the two boards use a shared frame and palette while keeping absolute coordinates',()=>{
  const current=fixture(20),before=fixture(-12);
  before.zones.reverse();
  const full=view({},current,before);
  const [now,old]=full.scene.boards;
  assert.deepEqual(full.initialBoxMm,[-12,-1,32,9]);
  assert.deepEqual(full.scene.box,full.initialBoxMm);
  assert.equal(now.outline[0][0],20000000);
  assert.equal(old.outline[0][0],-12000000);
  for(const item of now.nets)assert.equal(item.color,old.nets.find(n=>n.name===item.name).color);
  const focus=view({refs:['R1']},current,before);
  for(const board of focus.scene.boards){
    const [ref]=board.labels.filter(l=>l.focus);
    assert.equal(ref.ref,'R1');
    assert.ok(focus.initialBoxMm[0]<=ref.box[0]&&focus.initialBoxMm[2]>=ref.box[2]);
  }
  const automatic=view({nets:['USB_DP']},current,before);
  assert.ok(automatic.initialBoxMm[0]<=-11&&automatic.initialBoxMm[2]>=29);
  const box=[-2,-4,5,5];
  assert.deepEqual(view({box,refs:['R1']},current,before).initialBoxMm,box);
});

test('a removed net remains reviewable on the previous board only',()=>{
  const now=fixture(),old=fixture();
  old.nets.REMOVED='Default';
  old.tracks.push({net:'REMOVED',layer:'B.Cu',w:.3,xy:[[2,2],[7,7]]});
  const opts={nets:['REMOVED'],layers:['L4']};
  const result=view(opts,now,old);
  const [after,before]=result.scene.boards;
  assert.equal(after.geometry.length,0);
  assert.equal(before.geometry.length,1);
  assert.equal(before.nets[0].name,'REMOVED');
  const comparison=analyze({board:now,before:old,opts:{...opts,command:'compare'}});
  assert.equal(comparison.rows[0].status,'removed');
  assert.equal(comparison.rows[0].afterMm,null);
});

test('canonical layer IDs, positions and aliases resolve once and reject ambiguity',()=>{
  const raw=fixture();
  assert.deepEqual(layerIDs(raw,['L1','f.cu','TOP','电源','l2','return','b.Cu']),
    ['F.Cu','In1.Cu','In2.Cu','B.Cu']);
  raw.layers[2].name='电源';
  assert.throws(()=>view({layers:['电源']},raw),/铜层/);
  assert.throws(()=>view({layers:['L7']}),/铜层/);
  const old=fixture();
  old.layers=old.layers.filter(l=>l.id!=='In1.Cu');
  assert.throws(()=>view({},raw,old),/层叠/);
  assert.throws(()=>view({},old,raw),/层叠/);
  assert.deepEqual(view({layers:['L1']},raw,old).layers,['F.Cu']);
});

test('invalid selectors, non-finite/empty boxes and invisible networks do not return an unrelated view',()=>{
  for(const box of [[1,1,1,3],[1,3,3,1],[0,0,Infinity,1],[0,NaN,1,1],[1,2],[1,2,3,4,5]]){
    assert.throws(()=>view({box}),/矩形/);
  }
  assert.throws(()=>view({nets:['USB_DX']}),/网络/);
  assert.throws(()=>view({refs:['R99']}),/位号/);
  assert.throws(()=>view({group:'missing'}),/分类|分组/);
  for(const opts of [{match:'no such net'},{group:'usb',layers:['L2']},
      {nets:['VCC'],no_zones:true},{nets:['GND'],layers:['F.Cu']},{nets:['USB_DP'],group:'ground'}]){
    assert.throws(()=>view(opts),/没有可见网络/);
  }
  const empty=analyze({board:fixture(),opts:{command:'nets',match:'no such net'}});
  assert.equal(empty.total,0);
  assert.deepEqual(empty.rows,[]);
});

test('stdin adapter emits clean JSON or a non-zero error without a partial scene',()=>{
  function run(opts){
    return spawnSync(process.execPath,[require.resolve('../routeview/analyze.cjs')],{
      input:JSON.stringify({board:fixture(),opts}),encoding:'utf8',windowsHide:true
    });
  }
  const ok=run({command:'info'});
  assert.equal(ok.status,0,ok.stderr);
  const info=JSON.parse(ok.stdout);
  assert.equal(info.pairs,1);
  assert.equal(info.sections,2);
  assert.equal(info.layers[1].fillNets,1);
  assert.equal(info.layers[1].name,'电源');
  const bad=run({command:'view',nets:['missing']});
  assert.equal(bad.status,1);
  assert.equal(bad.stdout,'');
  assert.match(bad.stderr,/missing/);
});
