// Projection mathematics follows gsplat 1.5.3's pinhole/classic projection rules.
// See docs/cleanup/NOTICE.txt. Computation here uses JS doubles; CUDA float32 parity is separate.
export const ALPHA_THRESHOLD=1/255;
export const IDENTITY=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
export function rotation(q){
  const norm=Math.hypot(...q);if(!Number.isFinite(norm)||norm<1e-12)throw Error('Invalid Gaussian or camera quaternion.');
  const [w,x,y,z]=q.map(v=>v/norm);
  return [1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)];
}
export function validateAlignment(value){
  const m=Array.isArray(value?.matrix)?value.matrix:value;
  const flat=Array.isArray(m)&&m.length===4&&Array.isArray(m[0])?m.flat():m;
  if(!Array.isArray(flat)||flat.length!==16||!flat.every(Number.isFinite)||flat.slice(12).some((v,i)=>Math.abs(v-[0,0,0,1][i])>1e-9))throw Error('alignment.json must contain a finite 4×4 world-to-training similarity matrix.');
  const rows=[flat.slice(0,3),flat.slice(4,7),flat.slice(8,11)],scale=Math.hypot(...rows[0]);
  if(scale<1e-9||rows.some(row=>Math.abs(Math.hypot(...row)-scale)>scale*1e-6))throw Error('Alignment must have a uniform positive scale.');
  for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)if(Math.abs(rows[i].reduce((s,x,k)=>s+x*rows[j][k],0))>scale*scale*1e-6)throw Error('Alignment rotation must be orthogonal.');
  const [a,b,c]=rows;const det=a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  if(det<=0)throw Error('Alignment cannot contain a reflection.');return flat;
}
export function cameraFor(image,intrinsics,matrix=IDENTITY){
  const r=rotation(image.q),centre=[0,0,0];
  // COLMAP stores world-to-camera. Normalize camera centers and rotate camera axes, without scaling the axes.
  for(let j=0;j<3;j++)centre[j]=-(r[j]*image.t[0]+r[3+j]*image.t[1]+r[6+j]*image.t[2]);
  const scale=Math.hypot(...matrix.slice(0,3));
  const c=[0,1,2].map(i=>matrix[i*4]*centre[0]+matrix[i*4+1]*centre[1]+matrix[i*4+2]*centre[2]+matrix[i*4+3]);
  const R=Array(9).fill(0);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)for(let k=0;k<3;k++)R[i*3+j]+=r[i*3+k]*matrix[j*4+k]/scale;
  const t=[0,1,2].map(i=>-(R[i*3]*c[0]+R[i*3+1]*c[1]+R[i*3+2]*c[2]));
  return {...intrinsics,R,t,centre:c,name:image.name};
}
export function prepareGaussians(ply){
  const means=new Float64Array(ply.count*3),covariances=new Float64Array(ply.count*6),opacities=new Float64Array(ply.count),colors=new Float32Array(ply.count*3);
  for(let i=0;i<ply.count;i++){
    const xyz=['x','y','z'].map(n=>ply.value(i,n)),scales=[0,1,2].map(j=>Math.exp(ply.value(i,`scale_${j}`))),quat=[0,1,2,3].map(j=>ply.value(i,`rot_${j}`)),opacity=ply.value(i,'opacity');
    if(![...xyz,...scales,...quat,opacity].every(Number.isFinite)||scales.some(s=>s<=0))throw Error(`Invalid Gaussian geometry at vertex ${i}.`);
    means.set(xyz,i*3);opacities[i]=1/(1+Math.exp(-opacity));const R=rotation(quat),M=R.map((x,k)=>x*scales[k%3]);
    let q=0;for(const [a,b] of [[0,0],[0,1],[0,2],[1,1],[1,2],[2,2]])covariances[i*6+q++]=M[a*3]*M[b*3]+M[a*3+1]*M[b*3+1]+M[a*3+2]*M[b*3+2];
    for(let j=0;j<3;j++){const sh=ply.value(i,`f_dc_${j}`);if(!Number.isFinite(sh))throw Error('Nonfinite SH color.');colors[i*3+j]=Math.max(0,.5+.28209479177387814*sh);}
  }
  return {count:ply.count,means,covariances,opacities,colors};
}
function quadratic(c,a,b){return a[0]*(c[0]*b[0]+c[1]*b[1]+c[2]*b[2])+a[1]*(c[1]*b[0]+c[3]*b[1]+c[4]*b[2])+a[2]*(c[2]*b[0]+c[4]*b[1]+c[5]*b[2]);}
export function projectGaussian(g,i,camera){
  const {R,t,fx,fy,cx,cy,width,height}=camera,k=i*3;
  const x=R[0]*g.means[k]+R[1]*g.means[k+1]+R[2]*g.means[k+2]+t[0];
  const y=R[3]*g.means[k]+R[4]*g.means[k+1]+R[5]*g.means[k+2]+t[1];
  const z=R[6]*g.means[k]+R[7]*g.means[k+1]+R[8]*g.means[k+2]+t[2];
  if(z<.01||z>1e10||g.opacities[i]<ALPHA_THRESHOLD)return null;
  const u=fx*x/z+cx,v=fy*y/z+cy;
  const tx=Math.min((width-cx)/fx+.15*width/fx,Math.max(-cx/fx-.15*width/fx,x/z));
  const ty=Math.min((height-cy)/fy+.15*height/fy,Math.max(-cy/fy-.15*height/fy,y/z));
  const a=[0,1,2].map(j=>fx/z*(R[j]-tx*R[6+j])),b=[0,1,2].map(j=>fy/z*(R[3+j]-ty*R[6+j]));
  const covariance=g.covariances.subarray(i*6,i*6+6);
  const c00=quadratic(covariance,a,a)+.3,c01=quadratic(covariance,a,b),c11=quadratic(covariance,b,b)+.3;
  if(c00*c11-c01*c01<=0)return null;
  const extend=Math.min(3.33,Math.sqrt(2*Math.log(g.opacities[i]/ALPHA_THRESHOLD)));
  const rx=Math.ceil(extend*Math.sqrt(c00)),ry=Math.ceil(extend*Math.sqrt(c11));
  if((rx<=0&&ry<=0)||u+rx<=0||u-rx>=width||v+ry<=0||v-ry>=height)return null;
  return {u,v,z,c00,c01,c11,rx,ry};
}
export function supportsMask(p,mask){
  if(!p)return false;const u=Math.trunc(p.u),v=Math.trunc(p.v);
  return u>=0&&u<mask.width&&v>=0&&v<mask.height&&mask.data[v*mask.width+u]===1;
}
export function voteKeep(support,minViews=2){
  if(!Number.isInteger(minViews)||minViews<1||minViews>support.length||!support.length)throw Error('Invalid vote threshold.');
  const count=support[0].length;if(support.some(a=>a.length!==count))throw Error('Vote arrays must have equal lengths.');
  const keep=new Uint8Array(count);for(let i=0;i<count;i++){let votes=0;for(const view of support){if(view[i]!==0&&view[i]!==1)throw Error('Support flags must be binary.');votes+=view[i];}keep[i]=Number(votes>=minViews);}return keep;
}
export function filterGaussians(g,cameras,masks,minViews=2,progress=()=>{}){
  if(cameras.length!==masks.length)throw Error('Camera and mask counts differ.');
  const support=cameras.map((camera,j)=>{
    if(camera.width!==masks[j].width||camera.height!==masks[j].height)throw Error('Filtering masks must match calibrated camera dimensions.');
    const flags=new Uint8Array(g.count);for(let i=0;i<g.count;i++)flags[i]=Number(supportsMask(projectGaussian(g,i,camera),masks[j]));progress(j+1);return flags;
  });
  return {support,keep:voteKeep(support,minViews)};
}
export function previewSplats(g,camera,keep=null,maxCount=50000){
  // Visualization only: bounded, depth-sorted Gaussian preview in DC color. Filtering always processes every vertex.
  const eligible=[];for(let i=0;i<g.count;i++)if(!keep||keep[i])eligible.push(i);
  const step=Math.max(1,Math.ceil(eligible.length/maxCount)),records=[];
  for(let j=0;j<eligible.length;j+=step){const i=eligible[j],p=projectGaussian(g,i,camera);if(p)records.push({i,...p});}
  records.sort((a,b)=>b.z-a.z);const data=new Float32Array(records.length*9);
  records.forEach((p,j)=>{const l00=Math.sqrt(p.c00),l10=p.c01/l00,l11=Math.sqrt(Math.max(0,p.c11-l10*l10));data.set([p.u,p.v,l00,l10,l11,...g.colors.subarray(p.i*3,p.i*3+3),g.opacities[p.i]],j*9);});
  return {data,width:camera.width,height:camera.height,sampled:step>1};
}
