// Optional UI logic tests. Node's test runner needs no npm packages.
const {test} = require('node:test');
const {strict: assert} = require('node:assert');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../ui/model.js'),'utf8');
const model = vm.runInNewContext(source + '\n({buildBoard,diff,pathLength,category,esc})');
function part(ref,id,attributes={}) {
  return {ref,id,val:'100nF',lib:'C_0402',side:'F.Cu',at:[0,0],angle:0,
          sheet:'/root/IO/',box:[-1,-1,1,1],art:[],pads:[],...attributes};
}
function board(...parts) {
  return model.buildBoard({parts,layers:[],nets:{},tracks:[],vias:[],zones:[]});
}

test('UUID matching takes priority over a reused reference',()=>{
  const before=board(part('C1','a'));
  const after=board(part('C1','b'),part('C2','a'));
  const rows=model.diff(before,after);
  assert.equal(rows.length,2);
  assert.equal(rows.find(d=>d.ref==='C1').tags[0],'added');
  assert.equal(rows.find(d=>d.ref==='C2').tags[0],'renamed');
});

test('one-to-one fallback, side change and distance in absolute mm',()=>{
  const before=board(part('C1','old'),part('C2','removed'));
  const after=board(part('C1','new',{at:[3,4],angle:90,val:'47uF',side:'B.Cu'}));
  const rows=model.diff(before,after);
  assert.equal(rows.length,2);
  assert.equal(rows[0].dist,5);
  assert.deepEqual(Array.from(rows[0].tags),['moved','rotated','flipped','part']);
  assert.equal(rows[1].tags[0],'removed');
});

test('unchanged parts and complete rotations do not count as moves',()=>{
  const a=board(part('R1','1'),part('C2','2'));
  const b=board(part('R1','1',{angle:360}),part('C2','2'));
  assert.equal(model.diff(a,b).length,0);
});

test('trial length, signal groups and safe names',()=>{
  assert.equal(model.pathLength({xy:[[1,1],[4,5],[6,5]]}),7);
  for(const [tag,expected] of [['CSICLK','mipi'],['PCIeCLK0','pcie'],['MDI_A','eth'],
                              ['Bias','hdmi'],['USB3_RX','usb'],['PWR','power'],['Trial','trial']])
    assert.equal(model.category({group:tag}),expected);
  assert.equal(model.esc('<A "B">'),'&lt;A &quot;B&quot;&gt;');
});
