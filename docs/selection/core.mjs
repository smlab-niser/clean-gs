// Browser/Node numerical core. No rendering, DOM, or gsplat dependency.
export const SETTINGS = Object.freeze({ minCoverage: .02, maxCoverage: .60,
  target: .30, sigma: .15, maxTouch: 1, minMargin: .03, maxBox: .90, pool: 60 });
export const WEIGHTS = [.45, .30, .15, .10];

export function parseImages(buffer) {
  const d = new DataView(buffer); let p = 0;
  const read = (type, bytes) => {
    if (p + bytes > d.byteLength) throw Error('Truncated COLMAP images.bin.');
    const v = d[type](p, true); p += bytes; return v;
  };
  const u64 = () => { const n = read('getBigUint64', 8); if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('COLMAP count is too large.'); return Number(n); };
  const count = u64(), images = [];
  if (count > 10000) throw Error('Pilot limit: 10,000 registered images.');
  for (let i = 0; i < count; i++) {
    const id = read('getInt32', 4);
    const q = Array.from({ length: 4 }, () => read('getFloat64', 8));
    const t = Array.from({ length: 3 }, () => read('getFloat64', 8));
    const cameraId = read('getInt32', 4), start = p;
    while (p < d.byteLength && d.getUint8(p) !== 0) p++;
    if (p === d.byteLength) throw Error('Unterminated COLMAP image name.');
    const name = new TextDecoder().decode(new Uint8Array(buffer, start, p - start)); p++;
    const n = u64(); if (n > (d.byteLength - p) / 24) throw Error('Truncated COLMAP keypoints.');
    const keypoints = [];
    for (let j = 0; j < n; j++) keypoints.push([read('getFloat64', 8), read('getFloat64', 8), read('getBigInt64', 8)]);
    if (![...q, ...t].every(Number.isFinite) || Math.abs(Math.hypot(...q) - 1) > 1e-3) throw Error('Invalid COLMAP pose.');
    images.push({ id, name, cameraId, q, t, keypoints });
  }
  if (p !== d.byteLength) throw Error('Unexpected data after COLMAP image records.');
  return images;
}

// Match NumPy's ties-to-even rounding for SfM keypoint mask sampling.
export function roundEven(x) {
  const f = Math.floor(x); return x - f === .5 ? f + (Math.abs(f % 2) === 1 ? 1 : 0) : Math.round(x);
}
export function pose(q, t) {
  const [w,x,y,z] = q;
  const r = [[1-2*(y*y+z*z), 2*(x*y-w*z), 2*(x*z+w*y)],
    [2*(x*y+w*z), 1-2*(x*x+z*z), 2*(y*z-w*x)],
    [2*(x*z-w*y), 2*(y*z+w*x), 1-2*(x*x+y*y)]];
  return { centre: [0,1,2].map(j => -r.reduce((s,row,i) => s+row[j]*t[i],0)), direction: r[2] };
}
export function makeView(image, pixels, width, height, settings = SETTINGS) {
  let foreground=0, x0=width, y0=height, x1=-1, y1=-1;
  const sides = [false,false,false,false];
  for (let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const k=(y*width+x)*4;
    if (Math.round(.299*pixels[k]+.587*pixels[k+1]+.114*pixels[k+2]) <= 127) continue;
    foreground++; x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y);
    if(y===0)sides[0]=true;if(y===height-1)sides[1]=true;if(x===0)sides[2]=true;if(x===width-1)sides[3]=true;
  }
  const coverage=foreground/(width*height), touch=sides.filter(Boolean).length;
  const margin=foreground?Math.min(x0,y0,width-1-x1,height-1-y1)/Math.min(width,height):0;
  const boxW=foreground?(x1-x0+1)/width:0, boxH=foreground?(y1-y0+1)/height:0;
  const eligible=coverage>=settings.minCoverage && coverage<=settings.maxCoverage && touch<=settings.maxTouch && margin>=settings.minMargin && boxW<=settings.maxBox && boxH<=settings.maxBox;
  const pointIds = new Set();
  for(const [x,y,id] of image.keypoints) {
    const u=Math.max(0,Math.min(width-1,roundEven(x))), v=Math.max(0,Math.min(height-1,roundEven(y)));
    const k=(v*width+u)*4;
    if(id>=0n && Math.round(.299*pixels[k]+.587*pixels[k+1]+.114*pixels[k+2])>127) pointIds.add(id.toString());
  }
  return {name:image.name, coverage, a:Math.exp(-.5*((coverage-settings.target)/settings.sigma)**2),
    touch, margin, boxW, boxH, eligible, ...pose(image.q,image.t), pointIds:[...pointIds]};
}
export function dominates(a,b) {
  return a.every((v,j)=>v>=b[j]-1e-12) && a.some((v,j)=>v>b[j]+1e-12);
}
export function frontIndices(rows) {
  return rows.map((_,i)=>i).filter(i=>!rows.some((row,j)=>j!==i && dominates(row,rows[i])));
}
export function candidatePool(views, settings = SETTINGS) {
  let pool=views.filter(v=>v.eligible);
  if(pool.length<3) throw Error(`Only ${pool.length} views pass the mask tests; need three.`);
  const front=frontIndices(pool.map(v=>[v.a,v.margin,-v.touch])).map(i=>pool[i]);
  if(front.length>=3)pool=front;
  if(pool.length>settings.pool)pool=pool.toSorted((a,b)=>b.a-a.a).slice(0,settings.pool);
  return pool;
}
export function scoreTriple(triple) {
  let baseline=0, dissimilarity=0, angle=0;
  for(const [i,j] of [[0,1],[0,2],[1,2]]) {
    const a=triple[i],b=triple[j]; baseline+=Math.hypot(...a.centre.map((x,k)=>x-b.centre[k]));
    const sa=new Set(a.pointIds),sb=new Set(b.pointIds), intersection=[...sa].filter(x=>sb.has(x)).length;
    const union=sa.size+sb.size-intersection; dissimilarity+=union?1-intersection/union:1;
    const na=Math.hypot(...a.direction),nb=Math.hypot(...b.direction);
    const dot=a.direction.reduce((s,x,k)=>s+x*b.direction[k],0)/((na+1e-12)*(nb+1e-12));
    angle+=Math.acos(Math.max(-1,Math.min(1,dot)))*180/Math.PI;
  }
  return [Math.min(...triple.map(v=>v.a)),baseline/3,dissimilarity/3,angle/3];
}
export function enumerate(views, settings = SETTINGS) {
  const pool=candidatePool(views,settings), subsets=[],raw=[];
  if(pool.length*(pool.length-1)*(pool.length-2)/6>5000)throw Error('Pilot limit: 5,000 candidate triples. Reduce SETTINGS.pool before trying this scene.');
  for(let i=0;i<pool.length;i++)for(let j=i+1;j<pool.length;j++)for(let k=j+1;k<pool.length;k++) {
    const triple=[pool[i],pool[j],pool[k]];
    subsets.push(triple.map(v=>v.name));raw.push(scoreTriple(triple));
  }
  const lo=[0,1,2,3].map(j=>Math.min(...raw.map(r=>r[j]))),hi=[0,1,2,3].map(j=>Math.max(...raw.map(r=>r[j])));
  const normalized=raw.map(r=>r.map((x,j)=>hi[j]===lo[j]?1:(x-lo[j])/(hi[j]-lo[j])));
  return {pool:pool.map(v=>v.name),subsets,raw,normalized};
}
