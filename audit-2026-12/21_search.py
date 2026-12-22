"""Test 4: small declared grid. Fit on expiries 2019-2022; the later data is read once for the ONE cell chosen per side by the plateau rule, plus the live rule for reference.
Grid per side: cushion floor (3) x max days (2) x premium band (3) x conviction on/off (2) x exit (2) x structure (3) = 216. Plateau score = mean of a cell and its one-step neighbours of
t = mean/bootstrap-se of net return on capital at risk (naked: 18%/12% margin; spread: strike width)."""
import sys,itertools,importlib,pickle,pandas as pd,numpy as np; from multiprocessing import Pool; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *; S=importlib.import_module('20_spreads')
CU=[1.2,1.5,2.0]; DM=[14,20]; RB=[(1,99),(1,3),(3,99)]; CV=[0,1]; EX=['x50','hold']; ST=['naked','narrow','wide']
D=pd.read_parquet('all.parquet'); D=D[(D.vol>0)&((D.liqpct>=.45)|D.isI)&D.d.between('20190101','20261221')&(D.cush>=1.2)&(D.rom>=1)&D.dte.between(5,20)]
def sel(isI,ce,cu,dm,rb,cv):
    x=D[(D.isI==isI)&(D.ce==ce)&(D.cush>=cu)&(D.dte<=dm)&(D.rom>=rb[0])&(D.rom<rb[1])]
    if cv: return first(x[x.conv>=(40 if isI else 65)])
    return x.sort_values(['d','cush'],ascending=[1,1]).drop_duplicates(['sym','E'])   # no score: first day, nearest strike meeting the distance floor
sides={'stock calls':(False,1),'stock puts':(False,0),'index calls':(True,1),'index puts':(True,0)}
sel_={(n,cu,dm,rb,cv):sel(*v,cu,dm,rb,cv) for n,v in sides.items() for cu in CU for dm in DM for rb in RB for cv in CV}
U=pd.concat(sel_.values()); U['id']=U.index; U=U.drop_duplicates('id')
with Pool(4) as p: W={'narrow':S.wings(U,.04,.02,p).set_index('id'),'wide':S.wings(U,.08,.04,p).set_index('id')}
res={}
for k,s in sel_.items():
    for ex in EX:
        for st in ST:
            if st=='naked': t=s; n=net(t,ex); risk=pd.Series(np.where(t.isI,.12,.18),t.index)
            else: w=W[st]; t=w.loc[w.index.intersection(s.index)]; n=S.pnl(t,ex); risk=(t.wk-t.K).abs()/t.spot
            res[k+(ex,st)]=pd.DataFrame(dict(n=n,risk=risk,mon=t.mon,d=t.d,E=t.E,sym=t.sym,credit=t.prem if st=='naked' else (t.p0-t.wp)/t.spot,itm=t.intr>0))
pickle.dump(res,open('search.pkl','wb'))
def score(r,a,b):
    r=r[(r.E>=a)&(r.E<=b)]
    if len(r)<60: return None
    q=r.groupby('mon')[['n','risk']].sum().values; i=np.random.default_rng(1).integers(0,len(q),(1000,len(q))); m=q[i,0].sum(1)/q[i,1].sum(1); return dict(N=len(r),bp=r.n.mean()*1e4,ror=r.n.sum()/r.risk.sum()*100,lo=np.percentile(m,2.5)*100,hi=np.percentile(m,97.5)*100,t=(r.n.sum()/r.risk.sum())/m.std(),win=(r.n>0).mean()*100,worst=r.n.min()*1e4)
axes=[CU,DM,RB,CV,EX,ST]
for side in sides:
    fit={k[1:]:score(res[k],'20190101','20221231') for k in res if k[0]==side}; fit={k:v for k,v in fit.items() if v}
    def nb(k):
        o=[fit[k]['t']]
        for a in (0,1,2): 
            L=axes[a]; i=L.index(k[a])
            for j in (i-1,i+1):
                if 0<=j<len(L):
                    q=k[:a]+(L[j],)+k[a+1:]
                    o.append(fit[q]['t'] if q in fit else 0)
        return np.mean(o)
    pl={k:nb(k) for k in fit}; print(f'\n===== {side}: {len(fit)} usable cells, {sum(v["lo"]>0 for v in fit.values())} with fit-period CI above zero')
    for a,n in enumerate(['cushion','maxdays','rom','conv','exit','struct']):
        print('  mean fit score by',n,{str(x):round(np.mean([v['t'] for k,v in fit.items() if k[a]==x]),2) for x in axes[a] if any(k[a]==x for k in fit)})
    for cls in (['naked'],['narrow','wide']):
        kk=[k for k in pl if k[5] in cls]; 
        if not kk: continue
        b=max(kk,key=pl.get); r=res[(side,)+b]; print('  CHOSEN',cls,b,'plateau',round(pl[b],2))
        for nm,a,z in [('fit 2019-22','20190101','20221231'),('CHECK 2023-Jul26','20230101','20260731'),('CHECK Aug-Dec26','20260801','20261231')]:
            q=score(r,a,z) or (lambda x:dict(N=len(x),bp=x.n.mean()*1e4,ror=x.n.sum()/max(x.risk.sum(),1e-9)*100,worst=x.n.min()*1e4))(r[(r.E>=a)&(r.E<=z)]); print('     ',nm,{a:round(float(v),2) for a,v in q.items()})
    # one-off overall view of whether fit ranking carried over
    ch={k:score(res[(side,)+k],'20230101','20260731') for k in fit}; c=[k for k in ch if ch[k]]
    if len(c)>5: print('  rank correlation fit vs check across cells',round(pd.Series([fit[k]['ror'] for k in c]).corr(pd.Series([ch[k]['ror'] for k in c]),method='spearman'),2),'| cells positive in check',sum(ch[k]['ror']>0 for k in c),'/',len(c))
