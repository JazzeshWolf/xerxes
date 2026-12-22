"""Days on which most open strikes of a name vanish overnight = exchange re-based the contracts (demerger, special dividend, split)."""
import glob,json,pandas as pd
from multiprocessing import Pool
days=sorted(p[-16:-8] for p in glob.glob('pq/*.parquet'))
def L(d):
    x=pd.read_parquet(f'pq/{d}.parquet',columns=['sym','exp','K','t','oi']); return x[(x.t<2)&(x.oi>0)&(x.exp>int(d))]
def run(i):
    out=[];p=None
    for d in days[max(0,i-1):i+175]:
        x=L(d); s=x.groupby('sym')[['exp','K','t']].apply(lambda g:set(map(tuple,g.values.tolist()))).to_dict() if len(x) else {}
        if p:
            for k,a in p.items():
                b=s.get(k); a={z for z in a if b and z[0] in {y[0] for y in b}}
                if b and len(a)>=8 and len(a&b)/len(a)<.5: out.append([k,d,-1.0])
        p=s
    return out
if __name__=='__main__':
    with Pool(4) as q: B=sorted({tuple(z) for r in q.map(run,range(0,len(days),174)) for z in r})
    CA=[c for c in json.load(open('ca.json')) if c[2]!=0]; have={(a,b) for a,b,_ in CA}; new=[list(b) for b in B if (b[0],b[1]) not in have]
    real=[c for c in json.load(open('ca.json')) if c[2]==0 and (c[0],c[1]) not in {(a,b) for a,b,_ in B}]
    json.dump(CA+new+real,open('ca.json','w')); print('added',len(new),new,'\nstill real moves:',real,'\nlot-based confirmed',sum((a,b) in {(x,y) for x,y,_ in B} for a,b,_ in CA),'of',len(CA))
