"""parquet days -> (a) split-safe daily OHLC per name from same-contract futures moves, (b) one scoring-input JSON per day."""
import glob,os,json,gzip,math,numpy as np,pandas as pd,sys
from multiprocessing import Pool
os.makedirs('in',exist_ok=True)
days=sorted(os.path.basename(p)[:8] for p in glob.glob('pq/*.parquet'))
IDX={'NIFTY':'Nifty 50','BANKNIFTY':'Nifty Bank'}
def D(s): return pd.Timestamp(str(s))
def readfut(d):
    x=pd.read_parquet(f'pq/{d}.parquet',filters=[('t','==',2)]); x['d']=d; return x[x.c>0]
def ind(d):
    try: x=pd.read_csv(f'nse/ind/{d}.csv')
    except Exception: return None
    x.columns=[c.strip() for c in x.columns]; x['n']=x['Index Name'].str.strip().str.lower(); o={}
    for k,n in {**IDX,'VIX':'India VIX'}.items():
        r=x[x.n==n.lower()]
        if len(r):
            r=r.iloc[0]
            try: o[k]=[float(r[c]) for c in ['Open Index Value','High Index Value','Low Index Value','Closing Index Value']]
            except ValueError: pass
    return o
def series():
    with Pool(4) as p: fu=pd.concat(p.map(readfut,days,20)); inds=dict(zip(days,p.map(ind,days,50)))
    S={};CA=[]; T0={d:pd.Timestamp(d) for d in days}; ex={e:pd.Timestamp(str(e)) for e in fu.exp.unique()}
    for sym,g in fu.sort_values(['sym','d','exp']).groupby('sym'):
        by={}
        for d,e,o,h,l,c,s,u,lot in zip(g.d,g.exp,*(g[k].astype(float) for k in ['o','h','l','c','s','und','lot'])): by.setdefault(d,{})[int(e)]=(o,h,l,c,s,u,lot)
        prev=None; f=1.0; out=[]
        for d in sorted(by):
            x=by[d]; near=min(x); e=near
            if prev is None: f=x[near][3]
            else:
                px=by[prev]; com=[k for k in x if k in px]
                if com:
                    e=com[0]; r=x[e][3]/px[e][3]; lr=x[e][6]/px[e][6] if px[e][6]>0 and x[e][6]>0 else 1
                    # corporate action: contract size re-based by the same factor as the price
                    if (r<0.85 or r>1.15) and abs(lr-1)>.05 and abs(lr*r-1)<.12: CA.append([sym,d,round(1/lr,6)]); r*=lr
                    elif r<0.55: CA.append([sym,d,0])   # unexplained: flagged, still counted as a real move
                    f*=r
            o,h,l,c=x[e][:4]
            if not o>0: o=h=l=c
            T=max(0,(ex[near]-T0[d]).days); u=x[near][5]
            spot=u if u>0 else (x[near][4] if T==0 else x[near][3]*math.exp(-.065*T/365))
            out.append([d,round(f*o/c,4),round(f*h/c,4),round(f*l/c,4),round(f,4),round(spot,3)]); prev=d
        S[sym]=out
    for k in IDX:
        S[k]=[[d]+inds[d][k]+[inds[d][k][3]] for d in days if inds[d] and k in inds[d]]
    S['VIX']=[[d,inds[d]['VIX'][3]] for d in days if inds[d] and 'VIX' in inds[d]]
    json.dump(S,open('series.json','w')); json.dump(CA,open('ca.json','w')); print('names',len(S),'corp actions',len(CA))
def dump(d):
    out=f'in/{d}.json'
    if os.path.exists(out): return
    x=pd.read_parquet(f'pq/{d}.parquet'); x=x[x.exp>int(d)]
    J={}
    for sym,g in x.groupby('sym'):
        fut=g[g.t==2]
        if not len(fut) or sym not in SP or d not in SP[sym]: continue
        spot=SP[sym][d]; f=fut.iloc[0]; o=g[g.t<2]
        es=sorted(o.exp.unique()); 
        if sym not in IDX: es=es[:2]
        ex={}
        for e in es:
            q=o[(o.exp==e)&(abs(o.K/spot-1)<=(.3 if sym not in IDX else .35))&((o.oi>0)|(o.v>0))]
            if len(q)<4: continue
            lot=int(q.lot.max()) or 1
            ex[int(e)]={'lot':lot,'r':[[round(float(a),2),int(b),round(float(c),2),int(oi),int(do),int(v*lot)] for a,b,c,oi,do,v in zip(q.K,q.t,q.c,q.oi,q.doi,q.v)]}
        if ex: J[sym]={'spot':spot,'fut':[round(float(f.c),2),int(f.exp),float(f.oi),float(f.doi)],'e':ex}
    json.dump(J,open(out,'w'))
def init():
    global SP; S=json.load(open('series.json')); SP={k:{r[0]:r[5] for r in v} for k,v in S.items() if k!='VIX'}
if __name__=='__main__':
    series()
    with Pool(4,initializer=init) as p: list(p.imap_unordered(dump,days,10))
    print('done',len(days))
