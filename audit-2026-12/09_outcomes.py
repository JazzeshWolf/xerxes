"""For every scored strike-day: what each exit rule would have done, from exchange daily open/high/low/close.
Conservative conventions: target fills only if the day's low trades THROUGH it (strictly below) on a later day; stop checked before target on
the same day; stop fills at max(stop, open). Prices are per share. Output: rows/<expiry>.parquet"""
import glob,json,os,sys,bisect,numpy as np,pandas as pd
from multiprocessing import Pool
COL=['sym','exp','dte','K','ce','p0','spot','lot','conv','cush','pop','edge','iv','sf','atm','delta','vol','oil','vscore','tail','rank','slot','liq','f_edge','f_vrp','f_dir','f_cush','f_surv','f_liq','term','liqpct']
days=sorted(os.path.basename(p)[:8] for p in glob.glob('pq/*.parquet')); IDX={'NIFTY','BANKNIFTY'}
def real(e): i=bisect.bisect_right(days,str(e)); return days[i-1]
def init():
    global SP,CA
    S=json.load(open('series.json')); SP={k:{r[0]:r[5] for r in v} for k,v in S.items() if k!='VIX'}; CA={}
    for s,d,r in json.load(open('ca.json')): CA.setdefault(s,[]).append((d,r))
def job(a):
    E,rows=a; R=pd.DataFrame(rows,columns=['d']+COL); R['cd']=R.d.map({d:i for i,d in enumerate(days)}); i0=R.cd.min(); i1=days.index(E); P={}
    ks=set(zip(R.sym,R.K.astype('float32'),R.ce))
    fr=[]
    for i in range(i0,i1+1):
        x=pd.read_parquet(f'pq/{days[i]}.parquet',columns=['sym','exp','K','t','o','h','l','c','s','v']); x=x[(x.t<2)]; ex={e for e in x.exp.unique() if e>=int(days[i]) and real(e)==E}; x=x[x.exp.isin(ex)]; x['i']=i; fr.append(x)
    X=pd.concat(fr); X['K']=X.K.astype('float32'); X=X.sort_values(['sym','t','K','i']); keys=X.groupby(['sym','K','t'],sort=False).indices
    A={c:X[c].to_numpy(dtype='float64') for c in ['o','h','l','c','s','v']}; Ix=X.i.to_numpy()
    strikes={}
    for (s,K,t) in keys: strikes.setdefault((s,t),[]).append(K)
    for v in strikes.values(): v.sort()
    out=[]
    for r in R.itertuples(index=False):
        K=np.float32(r.K); g=keys.get((r.sym,K,r.ce)); ST=SP.get(r.sym,{}).get(E)
        ca=any(r.d<d<=E for d,_ in CA.get(r.sym,[]) if _!=0)
        if g is None or ST is None or ca: out.append([1 if ca else 2]+[np.nan]*17); continue
        n0=np.searchsorted(Ix[g],r.cd,side='right'); f=g[n0:]; p0=r.p0; intr=max(0,ST-r.K) if r.ce else max(0,r.K-ST)
        o,h,l,s,v=A['o'][f],A['h'][f],A['l'][f],A['s'][f],A['v'][f]; T=v>0; di=Ix[f]
        first=lambda m:(int(np.argmax(m)) if m.any() else 10**6)
        tp=first(T&(l<.5*p0)&(l>0)); 
        def ex(st):
            sj=first(T&(h>=st*p0)) if st else 10**6
            if sj<=tp and sj<10**6: return (p0-max(st*p0,o[sj]))/p0,di[sj],1
            if tp<10**6: return .5,di[tp],2
            return (p0-intr)/p0,i1,0
        a50=ex(0); a2=ex(2); a3=ex(3)
        sj=first(T&(h>=3*p0)); h3=((p0-max(3*p0,o[sj]))/p0,di[sj]) if sj<10**6 else ((p0-intr)/p0,i1)
        body=s[:-1] if len(s) and di[-1]==i1 else s
        mtm=np.nanmax(np.append(body,[p0,intr]))/p0; mx=max(h.max() if len(h) else 0,p0,intr)/p0
        # defined-risk wing: next listed strike ~4% (stock) / 2% (index) of spot further out that traded that day
        w=(.02 if r.sym in IDX else .04)*r.spot; tgt=r.K+w if r.ce else r.K-w; L=strikes[(r.sym,r.ce)]; j=bisect.bisect_left(L,tgt); wp=wh=wt=wk=np.nan
        cand=sorted([q for q in L[max(0,j-4):j+4] if (q>r.K if r.ce else q<r.K)],key=lambda q:abs(q-tgt))
        for q in cand:
            gg=keys[(r.sym,q,r.ce)]; m=np.where(Ix[gg]==r.cd)[0]
            if len(m) and A['v'][gg[m[0]]]>0:
                wk=q; wp=A['c'][gg[m[0]]]; wh=max(0,ST-q) if r.ce else max(0,q-ST)
                m2=np.where(Ix[gg]==a50[1])[0]; wt=wh if a50[2]==0 else (A['s'][gg[m2[0]]] if len(m2) else np.nan); break
        out.append([0,ST,intr,a50[0],a50[1],a50[2],a2[0],a2[1],a2[2],a3[0],a3[1],a3[2],h3[0],mtm,mx,wk,wp,wh if a50[2]==0 else wt])
    Q=pd.DataFrame(out,columns=['bad','ST','intr','x50','i50','w50','x2','i2','w2','x3','i3','w3','h3','mtm','mx','wk','wp','wx']); R=pd.concat([R.reset_index(drop=True),Q],axis=1); R['E']=E; R['iE']=i1
    R.to_parquet(f'rows/{E}.parquet',index=False); return E,len(R),int((Q.bad>0).sum())
if __name__=='__main__':
    os.makedirs('rows',exist_ok=True); by={}
    for f in sorted(glob.glob('out/*.json')):
        d=f[-13:-5]
        for r in json.load(open(f)):
            if r[2]>35: continue
            e=str(r[1])
            if e>days[-1]: continue
            by.setdefault(real(e),[]).append([d]+r)
    todo=[(e,r) for e,r in sorted(by.items(),key=lambda z:-len(z[1])) if not os.path.exists(f'rows/{e}.parquet')]
    print(len(todo),sum(len(r) for _,r in todo),flush=True)
    with Pool(4,initializer=init) as p:
        n=b=0
        for e,k,q in p.imap_unordered(job,todo): n+=k;b+=q
    print('rows',n,'excluded',b)
