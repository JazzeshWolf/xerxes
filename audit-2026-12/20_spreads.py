"""Spreads re-valued from TRADED wing prices (the settlement column is junk for untraded strikes). Also saves the trade sets used by the account simulation."""
import sys,glob,bisect,pandas as pd,numpy as np; from multiprocessing import Pool; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *
days=sorted(p[-16:-8] for p in glob.glob('pq/*.parquet'))
IDXS=('NIFTY','BANKNIFTY')
def grab(a):
    k,want=a; x=pd.read_parquet(f'pq/{days[k]}.parquet',columns=['sym','exp','K','t','h','l','c','v']); x=x[(x.t<2)&x.sym.isin({w[0] for w in want})]
    ks=set((w[0],w[1],w[2]) for w in want); x=x[[(s,int(e),t) in ks for s,e,t in zip(x.sym,x.exp,x.t)]]
    return k,{(s,int(e),t,round(float(K),2)):(c,l,v,h) for s,e,t,K,c,l,v,h in zip(x.sym,x.exp,x.t,x.K,x.c,x.l,x.v,x.h)}
def wings(s,wst,wix,pool):
    """choose the wing nearest `w` of spot further out that traded on entry day; exit value on the 50% day at that day's low (if traded, else 0), capped at the short leg's price"""
    s=s.reset_index(drop=True); need={}
    for r in s.itertuples():
        for k in {int(r.cd),int(r.i50)}: need.setdefault(k,set()).add((r.sym,int(r.exp),int(r.ce)))
    P=dict(pool.imap_unordered(grab,need.items(),chunksize=8)); LL={}
    for k,m in P.items():
        for (a,e,t,K),z in m.items():
            if z[2]>0: LL.setdefault((k,a,e,t),[]).append(K)
    out=[]
    for r in s.itertuples():
        w=(wix if r.sym in IDXS else wst)*r.spot; tgt=r.K+w if r.ce else r.K-w; c=[q for q in LL.get((int(r.cd),r.sym,int(r.exp),int(r.ce)),[]) if (q>r.K*1.0001 if r.ce else q<r.K*.9999) and .4*w<=abs(q-r.K)<=1.8*w]
        if not c: out.append((np.nan,)*4); continue
        q=min(c,key=lambda z:abs(z-tgt)); wp=P[int(r.cd)][(r.sym,int(r.exp),int(r.ce),q)][0]; wh=max(0,r.ST-q) if r.ce else max(0,q-r.ST)
        z=P[int(r.i50)].get((r.sym,int(r.exp),int(r.ce),q)); wx=wh if r.w50==0 else (min(z[1],.5*r.p0) if z and z[2]>0 else 0.)
        out.append((q,wp,wx,wh))
    s[['wk','wp','wx','wh']]=out; return s[s.wk.notna()&(s.wp<.8*s.p0)].copy()
def pnl(s,mode):
    ex=s.wh if mode=='hold' else s.wx; sh=(s.hold if mode=='hold' else s.x50)*s.p0; st=True if mode=='hold' else (s.w50==0)
    return (sh-s.wp+ex)/s.spot-HAIR*s.prem-HAIR*s.wp/s.spot-np.where(st,0,HAIR*ex/s.spot)-cost(s.prem,.5*s.prem,s.isI,st)-cost(s.wp/s.spot,ex/s.spot,s.isI,st)
if __name__=='__main__':
    D=pd.read_parquet('all.parquet'); D=D[(D.vol>0)&((D.liqpct>=.45)|D.isI)&D.d.between('20190101','20261221')]
    st=lambda ce,lo,hi:first(D[(~D.isI)&(D.ce==ce)&(D.conv>=65)&(D.cush>=1.2)&(D.rom>=3)&D.dte.between(lo,hi)]); ix=lambda ce:first(D[D.isI&(D.ce==ce)&(D.conv>=40)&(D.cush>=1.5)&(D.rom>=2)&D.dte.between(7,16)])
    sets={'stock CE 5-20':st(1,5,20),'stock CE 5-14':st(1,5,14),'stock PE 5-20':st(0,5,20),'index CE':ix(1),'index PE':ix(0)}; R=[]
    with Pool(4) as p:
        for l,s in sets.items():
            s=s[s.d<='20260731']
            for w,wi in [(.04,.02),(.08,.04)]:
                t=wings(s,w,wi,p)
                for m in ['x50','hold']:
                    n=pnl(t,m); lo,hi=boot(n,t.mon); nk=net(t,m); cr=(t.p0-t.wp)/t.spot; W=((t.wk-t.K).abs()/t.spot)
                    R.append(dict(set=l,wing=f'{w if "stock" in l else wi:.0%}',exit=m,n=len(t),win=round((n>0).mean()*100,1),credit=round(cr.mean()*1e4,1),net=round(n.mean()*1e4,1),lo=round(lo*1e4,1),hi=round(hi*1e4,1),keep=round(n.sum()/cr.sum()*100,1),worst=round(n.min()*1e4),p1=round(np.percentile(n,1)*1e4),maxloss_width=round(W.mean()*1e4),ret_on_width=round(n.sum()/W.sum()*100,2),naked=round(nk.mean()*1e4,1),nworst=round(nk.min()*1e4)))
    print(pd.DataFrame(R).to_string(index=False))
