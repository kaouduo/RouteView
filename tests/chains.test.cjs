const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../ui/chains.js'),'utf8');
const pairChains=vm.runInNewContext(source+'\npairChains');

function board(ids,parts) {
  const mates=new Map(),netMap=new Map();
  for(const id of ids)for(const leg of ['P','N']){
    const name=id+leg;
    netMap.set(name,{pads:[]});
    mates.set(name,id+(leg==='P'?'N':'P'));
  }
  for(const part of parts)for(const pad of part.pads)netMap.get(pad.net)?.pads.push(pad);
  return pairChains({netMap,parts},mates);
}
function part(ref,x,y,val='33R',dnp=false){
  return {ref,val,dnp,pads:[{net:x,pin:'1'},{net:y,pin:'2'}]};
}
function link(x,y,number){
  return [part('R'+number,x+'P',y+'P'),part('R'+(number+1),y+'N',x+'N')];
}

test('orders a chain from an endpoint, preserving both polarities and shared object identity',()=>{
  const result=board('BAC',[...link('A','B',1),part('C1','CP','BP','100 nF'),part('C2','BN','CN','100nF'),
    part('R5','CP','CN'),part('R6','AP','GND'),part('R7','AN','GND')]);
  const chain=result.get('CP');
  assert.deepEqual(Array.from(chain.a),['AP','BP','CP']);
  assert.deepEqual(Array.from(chain.b),['AN','BN','CN']);
  assert.deepEqual(Array.from(chain.bridges),['R1','R2','C1','C2']);
  assert.equal(result.size,6);
  for(const item of result.values())assert.equal(item,chain);
});

test('skips shunts and refuses incomplete, crossed or ambiguous bridges',()=>{
  const [p,n]=link('A','B',1);
  for(const items of [
    [],[part('R3','AP','AN'),part('R4','AN','GND')],[p],
    [p,part('C3','AN','BN')],[p,{...n,val:'49R'}],[p,{...n,dnp:true}],
    [p,{...n,ref:'R1'}],[p,{...n,ref:'U1'}],[p,{...n,pads:[...n.pads,{pin:'3',net:'GND'}]}],
    [part('R1','AP','BN'),part('R2','AN','BP')],[p,n,part('R3','AP','BP')],
    [p,{...n,pads:n.pads.map(pad=>({...pad,pin:'1'}))}]
  ]){
    const result=board('AB',items);
    assert.equal(new Set(result.values()).size,2);
    assert.equal(result.get('AP'),result.get('AN'));
    assert.equal(result.get('AP').bridges.length,0);
    assert.equal(result.get('BN').bridges.length,0);
  }
});

test('branches, loops and middle taps leave the whole ambiguous component separate',()=>{
  for(const extra of [link('B','D',5),link('C','A',5),[part('J1','BP','BN')]]){
    const result=board('ABCDEF',[...link('A','B',1),...link('B','C',3),...extra,...link('E','F',7)]);
    assert.equal(new Set(result.values()).size,5);
    assert.equal(result.get('BP').a.length,1);
    assert.equal(result.get('EP').a.length,2);
  }
});
