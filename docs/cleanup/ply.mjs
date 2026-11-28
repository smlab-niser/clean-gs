// Fixed-width Gaussian PLY input; original vertex bytes stay authoritative for export.
const TYPES={char:['getInt8',1],uchar:['getUint8',1],int8:['getInt8',1],uint8:['getUint8',1],short:['getInt16',2],ushort:['getUint16',2],int16:['getInt16',2],uint16:['getUint16',2],int:['getInt32',4],uint:['getUint32',4],int32:['getInt32',4],uint32:['getUint32',4],float:['getFloat32',4],float32:['getFloat32',4],double:['getFloat64',8],float64:['getFloat64',8]};
export function parsePly(buffer){
  const bytes=new Uint8Array(buffer),limit=Math.min(bytes.length,65536);let offset=-1;
  for(let i=0;i<limit-10;i++)if(bytes[i]===101&&bytes[i+1]===110&&bytes[i+2]===100){
    const tail=new TextDecoder().decode(bytes.subarray(i,i+12));
    if(tail.startsWith('end_header\r\n')){offset=i+12;break;}if(tail.startsWith('end_header\n')){offset=i+11;break;}
  }
  if(offset<0)throw Error('Invalid PLY: missing header or header exceeds 64 KiB.');
  const header=new TextDecoder().decode(bytes.subarray(0,offset)),lines=header.trim().split(/\r?\n/);
  if(lines[0]!=='ply'||!lines.includes('format binary_little_endian 1.0'))throw Error('Use a binary little-endian Gaussian PLY (ASCII and big-endian PLY are unsupported).');
  let count=0,stride=0,elements=0;const fields={};
  for(const line of lines){const parts=line.trim().split(/\s+/);
    if(parts[0]==='element'){elements++;if(parts[1]!=='vertex')throw Error('Only vertex-only Gaussian PLY files are supported.');count=Number(parts[2]);}
    if(parts[0]==='property'){
      if(elements!==1||!TYPES[parts[1]]||parts.length!==3)throw Error('PLY must contain fixed-width scalar vertex properties.');
      if(Object.hasOwn(fields,parts[2]))throw Error('Duplicate PLY property.');
      fields[parts[2]]={type:TYPES[parts[1]][0],offset:stride};stride+=TYPES[parts[1]][1];
    }
  }
  if(elements!==1||!Number.isSafeInteger(count)||count<1||count>5000000||!stride)throw Error('PLY limit: 1–5,000,000 Gaussian vertices.');
  if(offset+count*stride!==buffer.byteLength)throw Error('PLY vertex data is truncated or has unsupported trailing elements.');
  for(const name of ['x','y','z','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3','f_dc_0','f_dc_1','f_dc_2'])if(!fields[name])throw Error(`Missing Gaussian PLY property: ${name}.`);
  const view=new DataView(buffer);
  const value=(i,name)=>{const f=fields[name];return view[f.type](offset+i*stride+f.offset,true);};
  return {buffer,offset,header,count,stride,fields,value};
}
export function exportPly(ply,keep){
  if(keep.length!==ply.count)throw Error('PLY keep-mask length does not match input.');
  let count=0;for(const flag of keep){if(flag!==0&&flag!==1)throw Error('Keep mask must contain only 0 or 1.');count+=flag;}
  const header=new TextEncoder().encode(ply.header.replace(/^([ \t]*element[ \t]+vertex[ \t]+)\d+/m,(_,prefix)=>prefix+count));
  const output=new Uint8Array(header.length+count*ply.stride);output.set(header);const source=new Uint8Array(ply.buffer);let p=header.length;
  for(let i=0;i<keep.length;i++)if(keep[i]){output.set(source.subarray(ply.offset+i*ply.stride,ply.offset+(i+1)*ply.stride),p);p+=ply.stride;}
  return output.buffer;
}
export function parseCameras(buffer){
  const d=new DataView(buffer);let p=0;const read=(method,size)=>{if(p+size>d.byteLength)throw Error('Truncated COLMAP cameras.bin.');const x=d[method](p,true);p+=size;return x;};
  const n=Number(read('getBigUint64',8));if(!Number.isSafeInteger(n)||n<1||n>10000)throw Error('Invalid COLMAP camera count.');
  const cameras={};for(let i=0;i<n;i++){
    const id=read('getInt32',4),model=read('getInt32',4),width=Number(read('getBigUint64',8)),height=Number(read('getBigUint64',8));
    if(![0,1].includes(model))throw Error('Undistort the reconstruction first: only SIMPLE_PINHOLE and PINHOLE cameras are supported.');
    const params=Array.from({length:model===0?3:4},()=>read('getFloat64',8));
    const [fx,fy,cx,cy]=model===0?[params[0],params[0],params[1],params[2]]:params;
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>16000000||![fx,fy,cx,cy].every(Number.isFinite)||fx<=0||fy<=0)throw Error('Invalid camera dimensions or intrinsics.');
    if(cameras[id])throw Error('Duplicate COLMAP camera ID.');cameras[id]={id,width,height,fx,fy,cx,cy};
  }
  if(p!==d.byteLength)throw Error('Unexpected trailing camera data.');return cameras;
}
