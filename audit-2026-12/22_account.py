"""One-lot account walk. Each week pick up to N qualifying trades AT RANDOM from those that qualify that week (the owner cannot take all), max 3 open, 400 random walks per policy.
Usage: 22_account.py CAPITAL"""
import sys,importlib,pandas as pd,numpy as np; from multiprocessing import Pool; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *; S=importlib.import_module('20_spreads'); CAP=float(sys.argv[1])
days=S.days; IDXV=1650000.; STV=750000.
D=pd.read_parquet('all.parquet'); D=D[(D.vol>0)&((D.liqpct>=.45)|D.isI)&D.d.between('20190101','20261221')&(D.cush>=1.2)&(D.rom>=1)&D.dte.between(5,20)]
def f(isI,ce,cu,lo,hi,rb,cv): return first(D[(D.isI==isI)&(D.ce==ce)&(D.cush>=cu)&D.dte.between(lo,hi)&(D.rom>=rb[0])&(D.rom<rb[1])&(D.conv>=cv)])
P={'A stock calls, current rules, naked':(f(False,1,1.2,5,20,(3,99),65),'naked','x50'),
'B stock calls, 2.0s 5-14d ROM1-3, naked':(f(False,1,2.0,5,14,(1,3),65),'naked','x50'),
'C stock calls, 1.5s 5-14d ROM1-3, 8% spread':(f(False,1,1.5,5,14,(1,3),65),'wide','hold'),
'D stock calls, 1.2s 5-14d ROM3+, 4% spread':(f(False,1,1.2,5,14,(3,99),65),'narrow','hold'),
'D2 stock calls, 1.2s 5-14d ROM3+, 8% spread':(f(False,1,1.2,5,14,(3,99),65),'wide','hold'),
'E index puts, current rules, naked':(f(True,0,1.5,7,16,(2,99),40),'naked','x50'),
'F index puts, 1.5s 5-20d ROM1-3, 4% spread':(f(True,0,1.5,5,20,(1,3),40),'wide','hold'),
'G index calls, current rules, naked':(f(True,1,1.5,7,16,(2,99),40),'naked','x50')}
def tab(a):
    k,(s,st,ex)=a
    if st=='naked': t=s.reset_index(drop=True); n=net(t,ex); risk=np.where(t.isI,.12,.18); xi=t.i50 if ex=='x50' else t.iE
    else:
        with_=S.wings; 
        class L: 
            def imap_unordered(self,g,it,chunksize=1): return map(g,it)
        t=with_(s,*( (.04,.02) if st=='narrow' else (.08,.04)),L()).reset_index(drop=True); n=S.pnl(t,ex); risk=(t.wk-t.K).abs()/t.spot; xi=t.iE
        # variant: both legs closed at the close one session before expiry (avoids share delivery), paying 5% slippage on each leg
        need={}
        for r in t.itertuples(): need.setdefault(int(r.iE)-1,set()).add((r.sym,int(r.exp),int(r.ce)))
        Q=dict(map(S.grab,need.items())); e1=[]
        for r in t.itertuples():
            m=Q[int(r.iE)-1]; g=lambda K:m.get((r.sym,int(r.exp),int(r.ce),round(float(K),2)))
            a_,b_=g(r.K),g(r.wk); e1.append(((a_[0] if a_ and a_[2]>0 else r.intr),(b_[0] if b_ and b_[2]>0 else 0.)))
        e1=np.array(e1); t['net_e1']=((t.p0-e1[:,0]*1.05)-(t.wp-e1[:,1]*.95))/t.spot-HAIR*(t.p0+t.wp)/t.spot-cost(t.prem,e1[:,0]/t.spot,t.isI,False)-cost(t.wp/t.spot,e1[:,1]/t.spot,t.isI,False)
    V=np.where(t.isI,IDXV,STV); o=pd.DataFrame(dict(sym=t.sym,d=t.d,cd=t.cd.astype(int),xi=xi.astype(int),mon=t.mon,rs=np.asarray(n)*V,risk=np.asarray(risk)*V,E=t.E)); 
    if 'net_e1' in t: o['rs_e1']=t.net_e1*V
    return k,o
def walk(a):
    o,per,seed,reps=a; rng=np.random.default_rng(seed); o=o.sort_values('cd'); wk=pd.to_datetime(o.d).dt.strftime('%G%V').values; cd,xi,rs,sy=o.cd.values,o.xi.values,o.rs.values,o.sym.values
    groups=pd.Series(range(len(o))).groupby(wk).apply(list); mo=pd.to_datetime(pd.Series([days[i] for i in xi])).dt.strftime('%Y%m').values; allm=pd.period_range('2019-01','2026-12',freq='M').strftime('%Y%m'); R=[]
    for _ in range(reps):
        openp=[]; pick=[]
        for g in groups:
            g=list(rng.permutation(g)); c=0
            for i in g:
                if c>=per: break
                openp=[j for j in openp if xi[j]>cd[i]]
                if len(openp)>=3 or any(sy[j]==sy[i] for j in openp): continue
                openp.append(i); pick.append(i); c+=1
        pick=np.array(pick); q=pick[np.argsort(xi[pick])]; eq=np.cumsum(rs[q]); pk=np.maximum.accumulate(np.append(0,eq))[1:]; dd=(pk-eq).max(); m=pd.Series(rs[q]).groupby(mo[q]).sum().reindex(allm,fill_value=0).values
        # rolling 12-month falls
        ddy=[ (lambda e:(np.maximum.accumulate(np.append(0,e))[1:]-e).max())(np.cumsum(m[j:j+12])) for j in range(0,len(m)-11)]
        R.append((len(q)/len(allm),m.mean(),dd,np.mean(np.array(ddy)>=.15*CAP),rs[q].min(),np.median(m),(m<0).mean(),m[-24:].mean(),m[-60:].mean()))
    return np.array(R)
if __name__=='__main__':
    with Pool(4) as p:
        T=dict(p.imap_unordered(tab,P.items())); pd.to_pickle(T,'policies.pkl'); rows=[]; jobs=[(k,per) for k in P for per in (1,3)]
        for (k,per),R in zip(jobs,p.imap(walk,[(T[k],per,7,200) for k,per in jobs])):
            q=lambda c,x:np.percentile(R[:,c],x); o=T[k]
            rows.append(dict(policy=k,per_wk=per,trades_mo=round(R[:,0].mean(),1),avg_mo=round(R[:,1].mean()),pct=round(R[:,1].mean()/CAP*100,2),p10=round(q(1,10)/CAP*100,2),p90=round(q(1,90)/CAP*100,2),last24=round(R[:,7].mean()/CAP*100,2),medDD=f'{np.median(R[:,2])/CAP:.0%}',p90DD=f'{q(2,90)/CAP:.0%}',P_yr_15pct_fall=f'{R[:,3].mean():.0%}',worst_seen=round(R[:,4].min()),worst_in_pool=round(o.rs.min()),neg_months=f'{R[:,6].mean():.0%}'))
    pd.set_option('display.width',260); print(pd.DataFrame(rows).to_string(index=False)); print()
    for k,o in T.items():
        lo,hi=boot(o.rs,o.mon); x=dict(n=len(o),mean=round(o.rs.mean()),lo=round(lo),hi=round(hi),risk=round(o.risk.mean()),maxrisk=round(o.risk.max()),worst=round(o.rs.min()))
        if 'rs_e1' in o: l,h=boot(o.rs_e1.fillna(0),o.mon); x.update(e1mean=round(o.rs_e1.mean()),e1lo=round(l),e1hi=round(h),e1worst=round(o.rs_e1.min()))
        print(k,x)
