const {test}=require('node:test');
const {strict:assert}=require('node:assert');
const {classifyNets:classify}=require('../ui/classify.js');

function board(rows,zones=[]){
  const netMap=new Map();
  for(const row of rows){
    const [name,cls='Default',sheets=['',''],tracks=[]]=typeof row==='string'?[row]:row;
    const pads=sheets.map(sheet=>({owner:{sheet}}));
    netMap.set(name,{name,cls,pads,tracks,vias:[]});
  }
  return {netMap,zones};
}
function group(report,key){return report.groups.find(g=>g.key===key)?.names}

test('pair ordering and full scoped net names survive polarity matching',()=>{
  const pairs=[
    ['/usb/Dp','/usb/Dm'],['Net-(U1-DPU+)','Net-(U1-DMU-)'],['Data+','Data-'],
    ['CAN_P','CAN_N'],['Tx0P','Tx0N'],['CLKP_IN','CLKN_IN'],['D0P','D0N'],
    ['LVDS_P1','LVDS_N1'],['VIN_P','VIN_N'],['/other/DP','/other/DN']
  ];
  const report=classify(board(pairs.flat().reverse()));
  assert.equal(report.mates.size,pairs.length*2);
  const ordered=[...group(report,'diff')];
  assert.deepEqual(ordered,[...report.mates.keys()]);
  for(const [p,n] of pairs){
    assert.equal(report.mates.get(p),n);
    assert.equal(report.mates.get(n),p);
    assert.equal(ordered.indexOf(p)%2,0);
    assert.equal(ordered[ordered.indexOf(p)+1],n);
  }
});

test('ambiguous, unmatched, anonymous and single-pad spare pins stay unpaired',()=>{
  const report=classify(board([
    'USB_DP','USB_DM','USB_DN','/path/Tx_P','/else/Tx_N','SWAP','SWAN','CLKP_IN',
    'A_P','a_p','A_N','DPU+','DPU-','DMU-','V+','V-',
    ['RX0P','Default',['/cpu/']],['RX0N','Default',['/cpu/']],
    'unconnected-(J1-DP)','unconnected-(J1-DN)',''
  ]));
  assert.equal(report.mates.size,0);
  assert.equal(group(report,'diff'),undefined);
  assert.equal(group(report,'all').has(''),false);
  assert.equal(group(report,'all').has('unconnected-(J1-DP)'),false);
  assert.ok(group(report,'all').has('RX0P'));
  assert.deepEqual(Array.from(classify(board([])).groups,g=>g.key),['all']);
  assert.equal(classify(board([['RX0P','Default',[],[{}]],['RX0N','Default',[],[{}]]])).mates.size,2);
});

test('base classes partition names, with protocol groups inferred from signal, class and sheet',()=>{
  const report=classify(board([
    'PCIE_TXP','PCIE_TXN','MIPI_CSI0_D1P','MIPI_CSI0_D1N','/io/HDMI/HOTPLUG',
    ['PORT_P','USB_90'],['PORT_N','USB_90'],['Net-(J7-In)','SE_50',['/wifi/','/wifi/']],
    ['GPIO_1V8','CONTROL',['/cpu/','/Lighting/']],['Net-(D1-A)','SW_NODE',['/Lighting/','/Lighting/']],
    ['Net-(J2-1)','LED_OUT'],['/Lighting/LED_GATE','CONTROL',['/Lighting/','/Lighting/']],
    'LED_PWM','SDIO_D2','RGMII_TXD0',['Net-(U4-X1)','Default',['/ethernet/','/ethernet/']],
    ['GND','Default',['/usb/','/Lighting/']],['MAIN','PWR_5V',['/ethernet/','/pcie/']]
  ]));
  for(const [key,name] of Object.entries({
    pcie:'PCIE_TXP',mipi:'MIPI_CSI0_D1P',hdmi:'/io/HDMI/HOTPLUG',usb:'PORT_P',rf:'Net-(J7-In)',
    ledControl:'GPIO_1V8',led:'Net-(D1-A)',sdio:'SDIO_D2',eth:'RGMII_TXD0'
  }))assert.ok(group(report,key)?.has(name),key);
  assert.ok(group(report,'eth').has('Net-(U4-X1)'));
  assert.ok(group(report,'led').has('Net-(J2-1)'));
  assert.ok(group(report,'ledControl').has('LED_PWM'));
  assert.ok(!group(report,'ledControl').has('/Lighting/LED_GATE'));
  assert.ok(!group(report,'led').has('GND'));
  assert.ok(!group(report,'eth').has('MAIN'));
  for(const name of group(report,'all')){
    assert.equal(['control','ground','power','diff'].filter(k=>group(report,k).has(name)).length,1,name);
  }
});

test('rail colors are independent of enumeration order and prioritize filled inner planes',()=>{
  const ground=['PGND','GND','VSS','Earth','/power/DC_RETURN'];
  const supply=['+5V','-12V','+3.3V','3V3','AVDD','VDDIO','/USB/VBUS_C','CORE_3V3_S0'];
  const logic=['GPIO1_3V3','USB_VBUSDET','PWR_GOOD','VCC_EN'];
  const nets=[...ground,...supply,...logic,...Array.from({length:18},(_,i)=>'VCC_'+i)];
  const zones=supply.map(net=>({net,layer:'In3.Cu',fill:[[]]}));
  const report=classify(board(nets,zones));
  const reversed=classify(board(nets.reverse(),zones.reverse()));
  for(const [name,color] of report.rails){
    assert.match(color,/^#[0-9a-f]{6}$/i);
    assert.equal(reversed.rails.get(name),color);
  }
  assert.equal(new Set(supply.map(n=>report.rails.get(n))).size,supply.length);
  assert.equal(new Set(report.rails.values()).size,report.rails.size);
  for(const n of supply)assert.ok(group(report,'power').has(n),n);
  for(const n of ground)assert.ok(group(report,'ground').has(n),n);
  for(const n of logic)assert.ok(group(report,'control').has(n),n);
});
