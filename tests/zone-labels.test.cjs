const {test} = require('node:test');
const {strict: assert} = require('node:assert');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../ui/zone-labels.js'),'utf8');
const anchor = vm.runInNewContext(source+'\nzoneAnchor');
const box = (x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];

test('rectangle is centred in absolute millimetres, even with a repeated endpoint',()=>{
  const ring=box(-20,70,100,12);
  ring.push(ring[0]);
  assert.deepEqual({...anchor([ring])},{x:30,y:76,r:6});
});

test('separate holes and KiCad bridged rings put the label in copper',()=>{
  const outer=box(-10,-10,20,20),hole=box(-2,-2,4,4);
  const bridged=[...outer,[-10,-2],...hole,hole[0],[-10,-2]];
  for(const area of [[outer,hole],[outer,hole.slice().reverse()],[bridged]]){
    const {x,y,r}=anchor(area);
    const toHole=Math.hypot(Math.max(0,Math.abs(x)-2),Math.max(0,Math.abs(y)-2));
    assert.ok(r>4&&r<=toHole+1e-9);
    assert.ok(Math.max(Math.abs(x),Math.abs(y))+r<=10+1e-9);
  }
});

test('a retraced horizontal bridge does not cut the available radius',()=>{
  const outer=box(0,0,30,10),hole=box(27,5,1,1);
  const {x,y,r}=anchor([[...outer,[0,5],...hole,hole[0],[0,5]]]);
  assert.ok(x<22&&y===5&&r===5);
});

test('a genuine slot limits clearance and a concave elbow stays inside',()=>{
  const slot=[[0,0],[10,0],[10,4.99],[1,4.99],[1,5.01],[10,5.01],[10,10],[0,10]];
  const point=anchor([slot]);
  assert.ok(point.r>2&&point.r<=Math.abs(point.y-5)-.01+1e-9);
  const elbow=[[0,0],[0,2],[10,2],[10,10],[12,10],[12,0]];
  const {x,y,r}=anchor([elbow]);
  assert.ok(x>10||y<2);
  assert.ok(r>.9&&r<=Math.hypot(Math.max(0,x-10),Math.max(0,2-y))+1e-9);
});

test('a narrow diagonal strip can be located between grid samples',()=>{
  const {x,y,r}=anchor([[[0,0],[50,47],[100,95],[100,95.001],[50,47.001],[0,.001]]]);
  const edge=x<50?.94*x:47+.96*(x-50);
  assert.ok(y>edge&&y<edge+.001&&r>0&&r<.0005);
});

test('empty rings, collinear points and completely cancelled fills have no anchor',()=>{
  const ring=box(0,0,2,3);
  for(const area of [[],[[]],[[[1,1],[2,2]]],[[[1,1],[2,2],[3,3]]],[ring,ring]]){
    assert.equal(anchor(area),null);
  }
});
