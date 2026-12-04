"""Optional native gsplat 1.5.3 GPU comparison. Requires the project's CUDA environment."""
from pathlib import Path
import json
import sys
import numpy as np
import torch

ROOT=Path(__file__).resolve().parents[1]


def main():
    if not torch.cuda.is_available():
        raise RuntimeError('CUDA is unavailable; native gsplat validation has NOT run.')
    import gsplat
    from gsplat.cuda._wrapper import fully_fused_projection
    if gsplat.__version__!='1.5.3':
        raise RuntimeError('Use gsplat 1.5.3 for comparison with the locked pipeline.')
    report=json.loads((ROOT/'build/cleanup/reference.json').read_text())
    path=ROOT/'assets/nfb-roses/3dgs/Rose-Orig.ply';header=[]
    with path.open('rb') as f:
        while True:
            line=f.readline();header.append(line.decode().strip())
            if line==b'end_header\n':break
        offset=f.tell()
    fields=[line.split()[-1] for line in header if line.startswith('property ')]
    data=np.memmap(path,dtype='<f4',mode='r',offset=offset,shape=(report['count'],len(fields)))
    def tensor(names):
        return torch.tensor(np.array(data[:,[fields.index(n) for n in names]]),device='cuda',dtype=torch.float32)
    means=tensor(['x','y','z']);quats=torch.nn.functional.normalize(tensor([f'rot_{j}' for j in range(4)]),dim=-1)
    scales=torch.exp(tensor([f'scale_{j}' for j in range(3)]));opacity=torch.sigmoid(tensor(['opacity']).squeeze(1));differences=[]
    for j,view in enumerate(report['views']):
        camera=view['camera'];vm=torch.eye(4,device='cuda');vm[:3,:3]=torch.tensor(camera['R'],device='cuda').reshape(3,3);vm[:3,3]=torch.tensor(camera['t'],device='cuda')
        K=torch.tensor([[camera['fx'],0,camera['cx']],[0,camera['fy'],camera['cy']],[0,0,1]],device='cuda')
        radii,uv,*_=fully_fused_projection(means,None,quats,scales,vm[None],K[None],camera['width'],camera['height'],packed=False,near_plane=.01,far_plane=1e10,eps2d=.3,opacities=opacity)
        visible=radii[0].amax(dim=-1)>0;u=uv[0,:,0].long();v=uv[0,:,1].long()
        valid=visible&(u>=0)&(u<camera['width'])&(v>=0)&(v<camera['height'])
        mask=torch.tensor(np.fromfile(ROOT/f'build/cleanup/mask-{j}.bin',dtype=np.uint8).reshape(camera['height'],camera['width']),device='cuda')
        support=torch.zeros(report['count'],device='cuda',dtype=torch.uint8);support[valid]=mask[v[valid],u[valid]]
        actual=support.cpu().numpy();expected=np.fromfile(ROOT/f'build/cleanup/support-{j}.bin',dtype=np.uint8)
        ids=np.flatnonzero(actual!=expected);actual.tofile(ROOT/f'build/cleanup/cuda-support-{j}.bin')
        differences.append({'view':view['name'],'different_ids':len(ids),'first_ids':ids[:20].tolist()})
    result={'gsplat':gsplat.__version__,'arithmetic':'CUDA float32 versus CPU float64','views':differences,'exact_support_parity':all(v['different_ids']==0 for v in differences)}
    (ROOT/'build/cleanup/cuda-report.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
    if not result['exact_support_parity']:sys.exit(1)


if __name__=='__main__':main()
