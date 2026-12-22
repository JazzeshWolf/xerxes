"""Test 2: which rule earns its place (2019-01..2026-07). P&L in bp of contract value, one position per name+expiry, clustered by expiry month."""
import sys,pandas as pd,numpy as np; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *
pd.set_option('display.width',250); D=pd.read_parquet('all.parquet'); D=D[(D.vol>0)&((D.liqpct>=.45)|D.isI)&D.d.between('20190101','20260731')]
def G(x,conv=0,cush=0,rom=0,lo=5,hi=20,ce=None,confirm=99,**k): 
    q=x[(x.conv>=conv)&(x.cush>=cush)&(x.rom>=rom)&x.dte.between(lo,hi)]; return q if ce is None else q[q.ce==ce]
def rnd(q,seed=3): 
    q=q.sample(frac=1,random_state=seed); return q.sort_values('d',kind='stable').drop_duplicates(['sym','E'])
for isI,nm,base in [(False,'STOCKS',dict(conv=65,cush=1.2,rom=3,lo=5,hi=20)),(True,'INDICES',dict(conv=40,cush=1.5,rom=2,lo=7,hi=16))]:
    X=D[D.isI==isI]
    for ce in [1,0]:
        s='CE' if ce else 'PE'; R=[]; a=lambda l,**k:R.append(summ(first(G(X,**{**base,'ce':ce,**k})),'x50',f'{s} {l}'))
        a('baseline rules')
        a('no conviction',conv=0); R.append(summ(rnd(G(X,**{**base,'ce':ce,'conv':0})),'x50',f'{s} no conviction, random strike'))
        q=G(X,**{**base,'ce':ce,'conv':0}); 
        for l,h in ([(0,40),(40,50),(50,65),(65,75),(75,101)] if not isI else [(0,30),(30,40),(40,50),(50,101)]): R.append(summ(rnd(q[(q.conv>=l)&(q.conv<h)]),'x50',f'{s} conviction {l}-{h}'))
        a('no cushion',cush=0); q=G(X,**{**base,'ce':ce,'cush':0})
        for l,h in [(0,.8),(.8,1.2),(1.2,1.5),(1.5,2),(2,9)]: R.append(summ(first(q[(q.cush>=l)&(q.cush<h)]),'x50',f'{s} cushion {l}-{h}'))
        a('no ROM floor',rom=0); q=G(X,**{**base,'ce':ce,'rom':0})
        for l,h in [(0,1),(1,2),(2,3),(3,5),(5,8),(8,99)]: R.append(summ(first(q[(q.rom>=l)&(q.rom<h)]),'x50',f'{s} ROM {l}-{h}'))
        for l,h in [(1,4),(5,9),(10,14),(15,20),(21,27),(28,35)]: a(f'dte {l}-{h}',lo=l,hi=h)
        table([{k:r[k] for k in r if k in ('label','n','win','itm','credit','net','lo','hi','keep','worst','p1','days','ret_m')} for r in R]); print()
# matched control: same day, same side, same expiry, nearest cushion, name that conviction would NOT pick
rng=np.random.default_rng(5)
for isI,nm,cv in [(False,'STOCKS',65)]:
    X=D[(~D.isI)&D.dte.between(5,20)&(D.cush>=1.1)]; S=first(X[(X.conv>=65)&(X.cush>=1.2)&(X.rom>=3)]); C=X[X.conv<55].copy(); C['n']=net(C); S=S.assign(n=net(S)); by=dict(list(C.groupby(['d','E','ce'])))
    out=[]
    for r in S.itertuples():
        c=by.get((r.d,r.E,r.ce)); 
        if c is None: continue
        c=c[c.sym!=r.sym]; k=c[(c.cush-r.cush).abs()<.15]
        if len(k): j=k[(k.rom-r.rom).abs()<1.0]; out.append((r.mon,r.ce,r.n,k.n.mean(),j.n.mean() if len(j) else np.nan,r.prem,k.prem.mean(),(r.intr>0),(k.intr>0).mean()))
    o=pd.DataFrame(out,columns='mon ce n c cr prem cprem itm citm'.split())
    for ce in [1,0]:
        q=o[o.ce==ce]; print(nm,'CE' if ce else 'PE','pairs',len(q),'picked',round(q.n.mean()*1e4,1),'control',round(q.c.mean()*1e4,1),'diff CI',np.round(np.array(boot(q.n-q.c,q.mon))*1e4,1),'| ROM-matched control',round(q.cr.mean()*1e4,1),'picked on same',round(q.n[q.cr.notna()].mean()*1e4,1),'n',q.cr.notna().sum(),'diff CI',np.round(np.array(boot((q.n-q.cr).dropna(),q.mon[q.cr.notna()]))*1e4,1),'| itm',q.itm.mean().round(3),q.citm.mean().round(3))
