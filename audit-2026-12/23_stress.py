"""Stress: luck check of the tight rule, crisis windows, gap+vol shocks (Black-Scholes), exchange margin before/after shocks."""
import sys,pickle,pandas as pd,numpy as np; from math import log,sqrt,erf; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *; import importlib; S=importlib.import_module('20_spreads'); days=S.days; pd.set_option('display.width',250)
part=sys.argv[1]
if part=='luck':
    R=pickle.load(open('search.pkl','rb'))
    for cv in (0,1):
        for cu in (1.2,1.5,2.0):
            for rb in ((1,3),(3,99)):
                r=R[('stock calls',cu,14,rb,cv,'x50','naked')]; r=r[r.E<='20260731']; lo,hi=boot(r.n,r.mon); print('conv' if cv else 'any ',cu,rb,'n',len(r),'net',round(r.n.mean()*1e4,1),(round(lo*1e4,1),round(hi*1e4,1)),'loss>2/5/10%:',[(r.n<-t).sum() for t in (.02,.05,.1)],'worst',round(r.n.min(),3))
    # every strike qualifying (not one per name): how much did the choice of strike/day matter
    D=pd.read_parquet('all.parquet'); D=D[(D.vol>0)&(D.liqpct>=.45)&~D.isI&(D.ce==1)&D.d.between('20190101','20260731')&(D.cush>=2)&D.dte.between(5,14)&(D.rom>=1)&(D.rom<3)&(D.conv>=65)]; D['n']=net(D,'x50')
    g=D.groupby(['sym','E']).n; print('tight rule, any qualifying strike/day: rows',len(D),'positions',g.ngroups,'mean',round(D.n.mean()*1e4,1),'worst per position mean',round(g.min().mean()*1e4,1),'positions with a loss >2/5/10% possible',[(g.min()<-t).sum() for t in (.02,.05,.1)])
    print(D[D.n<-.02].sort_values('n').drop_duplicates(['sym','E'])[['d','sym','E','K','spot','ST','n']].head(12).to_string())
    x=pd.read_json('series.json',typ='series')['POLICYBZR']; print('POLICYBZR',[ (r[0],r[4]) for r in x if '20260820'<=r[0]<='20260930'])
if part=='crisis':
    T=pd.read_pickle('policies.pkl'); EV={'Covid crash 12 Mar 2020':'20200312','Ukraine 24 Feb 2022':'20220224','Election 4 Jun 2024':'20240604','Yen shock 5 Aug 2024':'20240805','Tariff 7 Apr 2025':'20250407','Rally Oct-Nov 2026':'20261106','Post-Covid rally 7 Apr 2020':'20200407','Rally Nov 2020':'20201109'}
    rng=np.random.default_rng(3); rows=[]
    for k,o in T.items():
        for e,d in EV.items():
            i=next(j for j,x in enumerate(days) if x>=d); q=o[(o.cd<i)&(o.xi>=i)].rs.values
            if len(q)==0: rows.append(dict(p=k[:28],e=e,open=0)); continue
            m=min(3,len(q)); s=np.array([rng.choice(q,m,replace=False).sum() for _ in range(2000)]); rows.append(dict(p=k[:28],e=e,open=len(q),mean1=round(q.mean()),worst1=round(q.min()),three_avg=round(s.mean()),three_bad=round(np.percentile(s,5))))
    print(pd.DataFrame(rows).to_string(index=False))
if part=='shock':
    N=lambda x:.5*(1+erf(x/sqrt(2)))
    def bs(S_,K,T,v,c):
        a=(log(S_/K)+.5*v*v*T)/(v*sqrt(T)); b=a-v*sqrt(T); return S_*N(a)-K*N(b) if c else K*N(-b)-S_*N(-a)
    L=[('A naked stock call 1.2s',1,.35,10,1.2,None,750000),('B naked stock call 2.0s',1,.35,10,2.0,None,750000),('C call spread 1.5s, 8% wide',1,.35,10,1.5,.08,750000),('D call spread 1.2s, 4% wide',1,.35,10,1.2,.04,750000),('naked index call 1.5s',1,.13,12,1.5,None,1650000),('naked index put 1.5s',0,.15,12,1.5,None,1650000),('F index put spread 1.5s, 4% wide',0,.15,12,1.5,.04,1650000)]
    for n,c,v,dte,cu,w,V in L:
        T=dte/365; s=v*sqrt(T)*cu; K=1+s if c else 1-s; vi=v*1.15; W=None if w is None else (K+w if c else K-w); val=lambda S_,T_,v_: bs(S_,K,T_,v_,c)-(bs(S_,W,T_,v_,c) if W else 0); p=val(1,T,vi); r=[]
        for g in ((0,.03,.05,.10,.15,.20,.30) if V<1e6 else (0,.02,.03,.05,.08,.10,.13)): r.append(f'{g:.0%}:{round((p-val(1+g if c else 1-g,T-1/365,vi*1.5))*V):,}')
        print(f'{n:34s} strike {K-1:+.1%} credit Rs{p*V:,.0f} | overnight move + vol x1.5 ->',' '.join(r))
if part=='margin':
    P=pd.read_parquet('span_psr.parquet'); O=pd.read_parquet('span_opt.parquet'); I=pd.read_json('series.json',typ='series'); SP={k:{r[0]:r[5] for r in v} for k,v in I.items() if k!='VIX'}
    P=P.sort_values('exp').drop_duplicates(['d','sym']); P['s']=[SP.get(a,{}).get(b) for a,b in zip(P.sym,P.d)]; P['r']=P.psr/P.s; P=P[P.r.between(.01,.9)]
    print(P[~P.sym.isin(['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','NIFTYNXT50'])].groupby('d').r.describe(percentiles=[.5,.9])[['count','50%','90%','max']].round(3).to_string()); print(P[P.sym.isin(['NIFTY','BANKNIFTY'])].pivot(index='d',columns='sym',values='r').round(3).to_string())
    for a,b in [('20200224','20200313'),('20200224','20200323'),('20240603','20240604'),('20250407','20250409'),('20261201','20261216')]:
        A=O[O.d==a].drop(columns='d'); B=O[O.d==b].drop(columns='d'); m=A.merge(B,on=['sym','exp','K','ce']); m['s']=m.sym.map(lambda x:SP.get(x,{}).get(a)); m=m[m.s.notna()&(m.exp>int(a))]; m['o']=(m.K/m.s-1)*np.where(m.ce==1,1,-1); idx=m.sym.isin(['NIFTY','BANKNIFTY'])
        for nm,q in [('stock',m[~idx&m.o.between(.06,.14)]),('index',m[idx&m.o.between(.03,.07)])]:
            for ce in (1,0):
                z=q[q.ce==ce]; ea,eb=(.035,.035) if nm=='stock' else (.02,.02)
                if len(z): print(a,'->',b,nm,'call' if ce else 'put','n',len(z),'median margin % of value',round(((z.scan_x/z.s)+ea).median()*100,1),'->',round(((z.scan_y/z.s)+eb).median()*100,1),' p90 after',round(((z.scan_y/z.s)+eb).quantile(.9)*100,1))
