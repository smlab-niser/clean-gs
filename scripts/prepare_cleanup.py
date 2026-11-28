"""Independent float64 NumPy projection/voting oracle and explicit training calibration."""
from pathlib import Path
import hashlib
import importlib.util
import json
import struct
import sys
import numpy as np
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src'))
from cleangs.select_views import read_images_binary, qvec_to_rotmat


def calibration(images,points_path):
    points=[]
    with points_path.open('rb') as f:
        n=struct.unpack('<Q',f.read(8))[0]
        for _ in range(n):
            record=f.read(43);points.append(struct.unpack_from('<ddd',record,8))
            track=struct.unpack('<Q',f.read(8))[0];f.seek(track*8,1)
    # Match the vendored parser's float32 SfM input to PCA.
    points=np.array(points,dtype=np.float32)
    poses=[]
    for image in images.values():
        w2c=np.eye(4);w2c[:3,:3]=qvec_to_rotmat(image['qvec']);w2c[:3,3]=image['tvec'];poses.append(np.linalg.inv(w2c))
    spec=importlib.util.spec_from_file_location('cleangs_normalization',ROOT/'src/cleangs/_vendor/gsplat_colmap/normalize.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    # The actual parser sorts by filename before normalizing.
    order=np.argsort([im['name'] for im in images.values()]);poses=np.array(poses)[order]
    t1=module.similarity_from_cameras(poses);p1=module.transform_points(t1,points)
    t2=module.align_principal_axes(p1);p2=module.transform_points(t2,p1);transform=t2@t1
    if np.median(p2[:,2])>np.mean(p2[:,2]):transform=np.diag([1,-1,-1,1])@transform
    return transform


def project(means,covariance,opacity,R,t,K,size):
    width,height=size;fx,fy,cx,cy=K
    camera=means@R.T+t;x,y,z=camera.T
    with np.errstate(divide='ignore',invalid='ignore'):
        uv=np.column_stack([fx*x/z+cx,fy*y/z+cy])
        tx=np.clip(x/z,-cx/fx-.15*width/fx,(width-cx)/fx+.15*width/fx)
        ty=np.clip(y/z,-cy/fy-.15*height/fy,(height-cy)/fy+.15*height/fy)
        J=np.zeros((len(means),2,3));J[:,0,0]=fx/z;J[:,1,1]=fy/z;J[:,0,2]=-fx*tx/z;J[:,1,2]=-fy*ty/z
        A=J@R;cov2=A@covariance@A.transpose(0,2,1);cov2[:,0,0]+=.3;cov2[:,1,1]+=.3
        extend=np.minimum(3.33,np.sqrt(np.maximum(0,2*np.log(np.maximum(opacity,1e-300)/(1/255)))))
        radii=np.ceil(extend[:,None]*np.sqrt(np.diagonal(cov2,axis1=1,axis2=2)))
    valid=(z>=.01)&(z<=1e10)&(opacity>=1/255)&(np.linalg.det(cov2)>0)&(radii.max(axis=1)>0)
    valid&=(uv[:,0]+radii[:,0]>0)&(uv[:,0]-radii[:,0]<width)&(uv[:,1]+radii[:,1]>0)&(uv[:,1]-radii[:,1]<height)
    return uv,radii,valid,cov2


def prepare():
    out=ROOT/'build/cleanup';out.mkdir(parents=True,exist_ok=True)
    ref_path=ROOT/'build/pilot/reference.json'
    if not ref_path.exists():
        from prepare_pilot import prepare as selection_prepare
        selection_prepare()
    reference=json.loads(ref_path.read_text());scene=ROOT/'assets/nfb-roses/colmap'
    images=read_images_binary([str(scene/'sparse/0/images.bin')]);byname={v['name']:v for v in images.values()}
    transform=calibration(images,scene/'sparse/0/points3D.bin')
    (out/'alignment.json').write_text(json.dumps({'matrix':transform.tolist(),'description':'COLMAP world to gsplat training world; original vendored normalization'},indent=2)+'\n')
    p=ROOT/'assets/nfb-roses/3dgs/Rose-Orig.ply';header=[]
    with p.open('rb') as f:
        while True:
            line=f.readline();header.append(line.decode().strip())
            if line==b'end_header\n':break
        offset=f.tell()
    names=[line.split()[-1] for line in header if line.startswith('property ')]
    n=int(next(line for line in header if line.startswith('element vertex')).split()[-1])
    data=np.memmap(p,dtype='<f4',mode='r',offset=offset,shape=(n,len(names)))
    get=lambda names_:np.asarray(data[:,[names.index(name) for name in names_]],dtype=np.float64)
    means=get(['x','y','z']);q=get([f'rot_{j}' for j in range(4)]);q/=np.linalg.norm(q,axis=1)[:,None]
    w,x,y,z=q.T;R=np.stack([1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)],axis=1).reshape(n,3,3)
    scales=np.exp(get([f'scale_{j}' for j in range(3)]));M=R*scales[:,None,:];covariance=M@M.transpose(0,2,1)
    opacity=1/(1+np.exp(-get(['opacity'])[:,0]));support=[];sample=[]
    with (scene/'sparse/0/cameras.bin').open('rb') as f:
        camera_count=struct.unpack('<Q',f.read(8))[0];cameras={}
        for _ in range(camera_count):
            cid,model,width,height=struct.unpack('<iiQQ',f.read(24))
            if model not in (0,1):raise ValueError('Pinhole cameras only')
            params=struct.unpack('<'+'d'*(3 if model==0 else 4),f.read(24 if model==0 else 32))
            K=[params[0],params[0],params[1],params[2]] if model==0 else params
            cameras[cid]=(K,(width,height))
    scale=np.linalg.norm(transform[0,:3]);rotation=transform[:3,:3]/scale
    for j,name in enumerate(reference['selected']):
        im=byname[name];rawR=qvec_to_rotmat(im['qvec']);c=-rawR.T@im['tvec'];c=transform[:3,:3]@c+transform[:3,3]
        R=rawR@rotation.T;t=-R@c;K,size=cameras[im['camera_id']]
        uv,radii,valid,cov2=project(means,covariance,opacity,R,t,K,size)
        pixels=np.trunc(uv).astype(np.int64);width,height=size
        inside=valid&(pixels[:,0]>=0)&(pixels[:,0]<width)&(pixels[:,1]>=0)&(pixels[:,1]<height)
        mask=np.array(Image.open(scene/'masks'/Path(name).with_suffix('.png')).convert('L'))>127
        if mask.shape!=(height,width):raise ValueError('Mask dimensions differ from camera')
        mask.astype(np.uint8).tofile(out/f'mask-{j}.bin')
        flags=np.zeros(n,dtype=np.uint8);indices=np.flatnonzero(inside);flags[indices]=mask[pixels[indices,1],pixels[indices,0]]
        flags.tofile(out/f'support-{j}.bin');support.append(flags)
        sample_ids=np.unique(np.r_[np.arange(0,n,max(1,n//100)),np.flatnonzero(flags)[:10]])
        sample.append({'name':name,'camera':{'R':R.ravel().tolist(),'t':t.tolist(),'fx':K[0],'fy':K[1],'cx':K[2],'cy':K[3],'width':width,'height':height},'samples':[{'id':int(i),'valid':bool(valid[i]),'uv':uv[i].tolist(),'radii':radii[i].tolist(),'cov2':cov2[i].ravel().tolist()} for i in sample_ids]})
    votes=np.sum(support,axis=0);keep=(votes>=2).astype(np.uint8);keep.tofile(out/'keep.bin')
    report={'count':n,'kept':int(keep.sum()),'removed':int(n-keep.sum()),'histogram':np.bincount(votes,minlength=4).tolist(),
            'selected':reference['selected'],'support_counts':[int(x.sum()) for x in support],
            'ply_sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'arithmetic':'independent NumPy float64, not CUDA parity','views':sample}
    (out/'reference.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({k:v for k,v in report.items() if k!='views'},indent=2))


if __name__=='__main__':prepare()
