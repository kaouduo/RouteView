// Approximate the widest part of a filled polygon without testing every grid
// point against thousands of edges. Coordinates and the clearance are in mm.
function zoneAnchor(area) {
  const outer=area[0];
  if(!outer||outer.length<3)return null;
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const p of outer){
    left=Math.min(left,p[0]);right=Math.max(right,p[0]);
    top=Math.min(top,p[1]);bottom=Math.max(bottom,p[1]);
  }
  if(!(right>left&&bottom>top))return null;

  // Keep the centre on the sampling grid. A midpoint of a real scanline
  // span also covers thin diagonal traces that fall between grid samples.
  const n=33,dx=(right-left)/n,dy=(bottom-top)/n;
  const rows=Array.from({length:n},()=>[]);
  for(const ring of area){
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[j],b=ring[i];
      const lo=Math.ceil((Math.min(a[1],b[1])-top)/dy-.5);
      const hi=Math.ceil((Math.max(a[1],b[1])-top)/dy-.5);
      for(let k=Math.max(0,lo);k<Math.min(n,hi);k++){
        const y=top+(k+.5)*dy;
        rows[k].push(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]));
      }
    }
  }

  // Even-odd spans handle separate holes as well as KiCad's bridged rings.
  const field=new Float64Array(n*n);
  let widest=0,fallback=null;
  for(let k=0;k<n;k++){
    const xs=rows[k].sort((a,b)=>a-b);
    for(let i=1;i<xs.length;i+=2){
      const a=xs[i-1],b=xs[i];
      if(b-a>widest){
        widest=b-a;fallback={x:(a+b)/2,y:top+(k+.5)*dy};
      }
      for(let j=Math.max(0,Math.ceil((a-left)/dx-.5));j<n;j++){
        const x=left+(j+.5)*dx;
        if(x>=b)break;
        field[k*n+j]=Math.min(x-a,b-x)**2;
      }
    }
  }
  if(!fallback)return null;

  // Nearest sampled boundary on this column, including the bounding box.
  let best=0,centre=Infinity,point=fallback;
  for(let k=0;k<n;k++)for(let j=0;j<n;j++){
    const x=left+(j+.5)*dx,y=top+(k+.5)*dy;
    let score=Math.min(field[k*n+j],(y-top)**2,(bottom-y)**2);
    for(let h=0;h<n&&score>=best&&score>0;h++){
      score=Math.min(score,field[h*n+j]+((h-k)*dy)**2);
    }
    const offset=(j-(n-1)/2)**2+(k-(n-1)/2)**2;
    if(score>0&&(score>best||score===best&&offset<centre)){
      best=score;centre=offset;point={x,y};
    }
  }
  // Check the actual boundary once, so even sub-grid holes and slots limit r.
  const {x,y}=point;
  const horizontal=new Set();
  let r2=Infinity;
  for(const ring of area){
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[j],b=ring[i],u=b[0]-a[0],v=b[1]-a[1];
      // KiCad connects hole rings to their exterior by retracing a horizontal
      // bridge. Only odd crossings of the vertical through x are actual edges.
      if(v===0&&(a[0]>x)!==(b[0]>x)){
        if(!horizontal.delete(a[1]))horizontal.add(a[1]);
        continue;
      }
      const px=x-a[0],py=y-a[1];
      const t=Math.max(0,Math.min(1,(px*u+py*v)/(u*u+v*v||1)));
      r2=Math.min(r2,(px-t*u)**2+(py-t*v)**2);
    }
  }
  for(const h of horizontal)r2=Math.min(r2,(y-h)**2);
  return r2>1e-18?{x,y,r:Math.sqrt(r2)}:null;
}
if(typeof module!=='undefined')module.exports={zoneAnchor};
