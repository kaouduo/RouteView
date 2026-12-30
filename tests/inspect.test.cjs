const {test}=require('node:test');
const assert=require('node:assert/strict');
const {indexBoard,query}=require('../routeview/inspect.cjs');

function part(ref,names){
  return {ref,id:'id-'+ref,lib:'test:pkg',val:'33R',sheet:'/io/',dnp:false,locked:false,
    at:[5,6],side:'F.Cu',angle:90,pads:names.map((net,i)=>({
      net,pin:String(i+1),fn:'pin '+i,at:[5+i,6],layers:['F.Cu']
    }))};
}
function sample(){
  return {
    layers:['F.Cu','In1.Cu','In2.Cu','B.Cu'].map(id=>({id})),
    nets:{USB_DP:'USB_90',USB_DM:'USB_90',TX_P:'USB_90',TX_N:'USB_90',VCC:'PWR',GND:'Default',
      'unconnected-(U1-X)':'Default'},
    parts:[part('U1',['USB_DP','USB_DM','VCC','unconnected-(U1-X)']),
           part('R2',['TX_N','USB_DM']),part('R1',['USB_DP','TX_P']),part('J1',['TX_P','TX_N','GND'])],
    tracks:[
      {net:'USB_DP',layer:'F.Cu',w:.2,xy:[[1,0],[4,4],[4,6]]},
      {net:'USB_DP',layer:'B.Cu',w:.1,xy:[[4,6],[6,6]]},
      {net:'USB_DM',layer:'F.Cu',w:.2,xy:[[0,0],[8,0]]},
      {net:'TX_P',layer:'B.Cu',w:.2,xy:[[0,0],[2,0]]},
      {net:'TX_N',layer:'B.Cu',w:.2,xy:[[0,0],[5,0]]}
    ],
    vias:[1,2].map(x=>({net:'USB_DP',at:[x,2],w:.4,drill:.2,layers:['F.Cu','In1.Cu']})),
    zones:[{net:'VCC',layer:'In1.Cu',fill:[[]]},{net:'VCC',layer:'In2.Cu',fill:[]},
           {net:'GND',layer:'In1.Cu',fill:[[]],keep:true}]
  };
}

test('net filters keep whole-net geometry and exclude keepouts and unfilled zones',()=>{
  const board=sample(),index=indexBoard(board);
  const result=query(index,{command:'nets',layers:['In1.Cu']});
  assert.deepEqual(result.rows.map(r=>r.name),['USB_DP','VCC']);
  const [r,vcc]=result.rows;
  assert.equal(r.lengthMm,9);
  assert.deepEqual(r.layerMm,{'F.Cu':7,'B.Cu':2});
  assert.deepEqual(r.widthsMm,[.1,.2]);
  assert.deepEqual(r.viaSizes,[{drillMm:.2,diameterMm:.4,count:2}]);
  assert.equal(r.mate,'USB_DM');
  assert.equal(r.pins,undefined);
  assert.deepEqual(vcc.fillLayers,['In1.Cu']);
  assert.equal(query(index,{command:'nets',layers:['In2.Cu']}).total,0);
  const detail=query(index,{command:'nets',nets:['USB_DP','TX_P'],refs:['U1'],match:'UsB',group:'diff'});
  assert.equal(detail.total,1);
  assert.deepEqual(detail.rows[0].pins.map(p=>[p.ref,p.pin,p.at]),[['R1','1',[5,6]],['U1','1',[5,6]]]);
  assert.doesNotThrow(()=>JSON.stringify(detail));
  assert.equal(board.parts[0].pads[0].owner,undefined);
  assert.equal(query(index,{command:'nets'}).total,6);
  assert.equal(query(index,{command:'nets',nets:['unconnected-(U1-X)']}).total,1);
});

test('part filters support pad layers, explicit pins, and repeated references',()=>{
  const raw=sample();
  raw.parts[0].pads[0].layers.push('In1.Cu');
  raw.parts.push({...part('J1',['GND']),id:'new-J1'});
  const index=indexBoard(raw);
  const result=query(index,{command:'parts',nets:['USB_DP'],layers:['In1.Cu'],match:'PKG'});
  assert.equal(result.total,1);
  assert.equal(result.rows[0].pins,undefined);
  const details=query(index,{command:'parts',refs:['J1']});
  assert.deepEqual(details.rows.map(p=>p.id),['id-J1','new-J1']);
  assert.deepEqual(details.rows[0].pins.map(q=>q.net),['TX_P','TX_N','GND']);
  assert.equal(query(index,{command:'parts',group:'power'}).rows[0].ref,'U1');
});

test('chains and sections keep polarity, compute totals and rank by absolute skew',()=>{
  const index=indexBoard(sample());
  const q=query(index,{command:'pairs',nets:['TX_N']});
  assert.equal(q.total,1);
  assert.deepEqual(q.rows[0],{positive:['USB_DP','TX_P'],negative:['USB_DM','TX_N'],
    positiveMm:11,negativeMm:13,diffMm:2,positiveVias:2,negativeVias:0,bridges:['R1','R2']});
  const sections=query(index,{command:'pairs',sections:true,match:'usb_90'});
  assert.deepEqual(sections.rows.map(r=>r.diffMm),[3,1]);
  assert.deepEqual(sections.rows.map(r=>r.bridges),[[],[]]);
});

test('comparison uses after minus before, retains missing nets, and matches parts by UUID',()=>{
  const raw=sample(),old=sample();
  old.tracks[1].xy[1]=[16,6];
  old.vias.pop();
  old.nets.REMOVED='Default';
  raw.nets.NEW='Default';
  raw.parts[0].ref='U2';
  raw.parts[0].at=[6,7];
  raw.parts[1].angle=450;
  const a=indexBoard(old),b=indexBoard(raw);
  const result=query(b,{command:'compare'},a);
  assert.equal(result.total,3);
  assert.deepEqual(result.rows[0],{name:'USB_DP',status:'changed',beforeMm:19,afterMm:9,deltaMm:-10,
    beforeVias:1,afterVias:2,deltaVias:1});
  assert.equal(result.parts.renamed,1);
  assert.equal(result.parts.moved,1);
  assert.equal(result.parts.rotated,0);
  const exact=query(b,{command:'compare',nets:['GND','REMOVED']},a);
  assert.equal(exact.rows.find(r=>r.name==='GND').status,'unchanged');
  assert.equal(exact.rows.find(r=>r.name==='REMOVED').afterMm,null);
  assert.equal(query(b,{command:'compare'},b).total,0);
});

test('pagination reports total before slicing and rejects invalid filters',()=>{
  const i=indexBoard(sample());
  const r=query(i,{command:'nets',limit:1,offset:1});
  assert.equal(r.total,6);
  assert.equal(r.rows.length,1);
  assert.equal(r.rows[0].name,'USB_DM');
  for(const opt of [{limit:0},{limit:1001},{offset:-1},{offset:.5},{group:'bad'},
      {layers:['In5.Cu']},{refs:['bad']},{nets:['usb_dm']},{command:'other'},{command:'compare'}]){
    assert.throws(()=>query(i,{command:'nets',...opt}));
  }
});

test('protocol group expands across series-bridged differential chains',()=>{
  const raw=sample();
  raw.nets={...raw.nets,'/D+':'Default','/D-':'Default','/USB_D+':'Default','/USB_D-':'Default'};
  raw.parts.push(
    {id:'r1',ref:'R16',val:'27r',lib:'Resistor_SMD:R_0402_1005Metric',side:'F.Cu',angle:0,at:[0,0],sheet:'',locked:false,dnp:false,box:[0,0,1,1],
      pads:[{id:'p1',pin:'1',net:'/USB_D+',at:[0,0],layers:['F.Cu']},{id:'p2',pin:'2',net:'/D+',at:[1,0],layers:['F.Cu']}]},
    {id:'r2',ref:'R17',val:'27r',lib:'Resistor_SMD:R_0402_1005Metric',side:'F.Cu',angle:0,at:[0,2],sheet:'',locked:false,dnp:false,box:[0,2,1,3],
      pads:[{id:'p3',pin:'1',net:'/USB_D-',at:[0,2],layers:['F.Cu']},{id:'p4',pin:'2',net:'/D-',at:[1,2],layers:['F.Cu']}]},
    {id:'u3',ref:'U3',val:'MCU',lib:'Package_QFP:QFN-56',side:'F.Cu',angle:0,at:[5,0],sheet:'',locked:false,dnp:false,box:[4,0,6,2],
      pads:[{id:'p5',pin:'46',net:'/D-',at:[4,0],layers:['F.Cu']},{id:'p6',pin:'47',net:'/D+',at:[4,1],layers:['F.Cu']}]},
    {id:'j1',ref:'USB1',val:'TYPE-C',lib:'Connector_USB:TYPE-C',side:'F.Cu',angle:0,at:[-5,0],sheet:'',locked:false,dnp:false,box:[-6,0,-4,2],
      pads:[{id:'p7',pin:'5',net:'/USB_D-',at:[-4,0],layers:['F.Cu']},{id:'p8',pin:'6',net:'/USB_D+',at:[-4,1],layers:['F.Cu']}]},
  );
  const i=indexBoard(raw);
  const names=query(i,{command:'nets',group:'usb'}).rows.map(r=>r.name);
  assert.ok(names.includes('/USB_D+'));
  assert.ok(names.includes('/USB_D-'));
  assert.ok(names.includes('/D+'));
  assert.ok(names.includes('/D-'));
  const sec=query(i,{command:'pairs',group:'usb',sections:true});
  assert.ok(sec.rows.some(r=>r.positive[0]==='/USB_D+'&&r.negative[0]==='/USB_D-'));
  assert.ok(sec.rows.some(r=>r.positive[0]==='/D+'&&r.negative[0]==='/D-'));
});
