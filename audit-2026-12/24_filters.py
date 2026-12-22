"""(a) results-date filter on the live window (b) conviction matched control inside the tight zone (c) take-the-top-score-each-week walk"""
import sys,json,glob,pandas as pd,numpy as np; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *; part=sys.argv[1]; D=pd.read_parquet('all.parquet'); D=D[(D.vol>0)&((D.liqpct>=.45)|D.isI)&(D.cush>=.8)&(D.rom>=1)&D.dte.between(5,35)]
if part=='results':
    known={}; ever={}
    for f in glob.glob('live/path-*.json'):
        d=f[-15:-5].replace('-','')
        for r in json.load(open(f)):
            for s,v in r['s'].items():
                for z in v[3]: known.setdefault((d,s),set()).add(z.replace('-','')); ever.setdefault(s,set()).add(z.replace('-',''))
    print('names with a dated result',len(ever),'dates',sum(map(len,ever.values())))
    L=D[(~D.isI)&D.d.between('20260803','20261221')&D.sym.isin(ever)].copy()
    L['res']=[any(d<=z<=e for z in ever[s]) for d,e,s in zip(L.d,L.E,L.sym)]; L['kn']=[any(d<=z<=e for z in known.get((d,s),())) for d,e,s in zip(L.d,L.E,L.sym)]
    for ce in (1,0):
        for nm,q in [('conv>=50 cush>=1.2 ROM>=1 5-35d',L[(L.ce==ce)&(L.conv>=50)&(L.cush>=1.2)]),('conv>=65 cush>=1.2 ROM>=3 5-20d',L[(L.ce==ce)&(L.conv>=65)&(L.cush>=1.2)&(L.rom>=3)&(L.dte<=20)])]:
            for lab,z in [('results before expiry',q[q.res]),('no results',q[~q.res]),('known at entry',q[q.kn])]:
                z=first(z)
                for r in ('x50','hold'):
                    if len(z): m=net(z,r); print('CE' if ce else 'PE',nm,'|',lab,r,'n',len(z),'net bp',round(m.mean()*1e4,1),'win',round((m>0).mean()*100),'ITM',round((z.intr>0).mean()*100,1),'worst',round(m.min()*1e4),'loss>2%',int((m<-.02).sum()))
if part=='match':
    for nm,isI,ce,lo,hi in [('stock CE',False,1,5,14),('stock PE',False,0,5,14),('index CE',True,1,5,20),('index PE',True,0,5,20)]:
        x=D[(D.isI==isI)&(D.ce==ce)&(D.cush>=(1.5))&D.dte.between(lo,hi)&(D.rom<3)&D.d.between('20190101','20260731')]; hi_,lo_=(65,50) if not isI else (40,30)
        P=first(x[x.conv>=hi_]); C=x[x.conv<lo_].copy(); C['n']=net(C,'x50'); C['nh']=net(C,'hold'); g=dict(list(C.groupby(['d','E']))); o=[]
        for r in P.assign(n=net(P,'x50'),nh=net(P,'hold')).itertuples():
            c=g.get((r.d,r.E)); 
            if c is None: continue
            c=c[(c.sym!=r.sym)|isI]; c=c[((c.cush-r.cush).abs()<.35)&((c.rom/r.rom-1).abs()<.25)]
            if len(c): o.append((r.n,c.n.mean(),r.nh,c.nh.mean(),r.mon,r.rom,c.rom.mean()))
        if len(o)<20: print(nm,'too few',len(o)); continue
        o=pd.DataFrame(o,columns=['p','c','ph','ch','m','rp','rc']); a=boot(o.p-o.c,o.m); b=boot(o.ph-o.ch,o.m); print(nm,'matched n',len(o),'50%: pick',round(o.p.mean()*1e4,1),'control',round(o.c.mean()*1e4,1),'diff CI',np.round(np.array(a)*1e4,1),'| hold: pick',round(o.ph.mean()*1e4,1),'control',round(o.ch.mean()*1e4,1),'diff CI',np.round(np.array(b)*1e4,1))
if part=='top':
    T=pd.read_pickle('policies.pkl')
    X=D[(~D.isI)&(D.ce==1)&D.d.between('20190101','20261221')&(D.dte<=20)]
    for nm,q in [('current rules',X[(X.conv>=65)&(X.cush>=1.2)&(X.rom>=3)]),('tight',X[(X.conv>=65)&(X.cush>=2)&(X.rom<3)&(X.dte<=14)])]:
        q=q.assign(w=pd.to_datetime(q.d).dt.strftime('%G%V')).sort_values(['w','conv'],ascending=[1,0]).drop_duplicates('w'); m=net(q,'x50')*750000; e=np.cumsum(m.values); dd=(np.maximum.accumulate(np.append(0,e))[1:]-e).max(); lo,hi=boot(m,q.mon); print('top score each week',nm,'n',len(q),'mean Rs',round(m.mean()),(round(lo),round(hi)),'per month',round(m.sum()/96),'max fall',round(dd),'worst',round(m.min()))
