"""Recommended policy with rupee risk caps. Usage: 26_policy.py CAPITAL PER_TRADE_CAP TOTAL_CAP -> prints summary, writes charts.json"""
import sys,json,importlib,pandas as pd,numpy as np; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *; A=importlib.import_module('22_account') if False else None
CAP,PT,TT=map(float,sys.argv[1:4]); S=importlib.import_module('20_spreads'); days=S.days; from multiprocessing import Pool
D=pd.read_parquet('all.parquet',filters=[('dte','>=',5),('dte','<=',20),('cush','>=',1.2),('rom','>=',1)]); D=D[(D.vol>0)&((D.liqpct>=.45)|D.isI)&D.d.between('20190101','20261221')]
q=D[(~D.isI)&(D.ce==1)&(D.cush>=1.5)&(D.rom<3)&(D.dte<=14)]
sets={'score65':first(q[q.conv>=65]),'noscore':q.sort_values(['d','cush']).drop_duplicates(['sym','E'])}; mall=pd.period_range('2019-01','2026-12',freq='M').strftime('%Y%m'); ch={}
with Pool(3) as p:
    for nm,s in sets.items():
        for wg in (.04,.08):
            t=S.wings(s,wg,.02,p); need={}
            for r in t.itertuples(): need.setdefault(int(r.iE)-1,set()).add((r.sym,int(r.exp),int(r.ce)))
            Q=dict(p.imap_unordered(S.grab,need.items(),chunksize=4)); e=[]
            for r in t.itertuples():
                m=Q[int(r.iE)-1]; g=lambda K:m.get((r.sym,int(r.exp),int(r.ce),round(float(K),2))); a,b=g(r.K),g(r.wk); e.append((a[0] if a and a[2]>0 else r.intr,b[0] if b and b[2]>0 else 0.))
            e=np.array(e); n=((t.p0-e[:,0]*1.05)-(t.wp-e[:,1]*.95))/t.spot-HAIR*(t.p0+t.wp)/t.spot-cost(t.prem,e[:,0]/t.spot,t.isI,False)-cost(t.wp/t.spot,e[:,1]/t.spot,t.isI,False)
            rng0=np.random.default_rng(5); val=dict(zip(sorted(t.sym.unique()),rng0.uniform(500000,1000000,t.sym.nunique())))   # today's contracts run roughly Rs 5-10 lakh
            V=t.sym.map(val).values; rs=n.values*V; risk=((t.wk-t.K).abs()/t.spot).values*V-((t.p0-t.wp)/t.spot).values*V
            cd,xi,sy=t.cd.astype(int).values,(t.iE-1).astype(int).values,t.sym.values; o=np.argsort(cd,kind='stable'); wk=pd.to_datetime(t.d).dt.strftime('%G%V').values; G=pd.Series(o).groupby(wk[o]).apply(list); mo=pd.Series([days[i][:6] for i in xi]).values
            rng=np.random.default_rng(11); Y=[];DDs=[];N=[];M=[];eqs=[];W=[]
            for _ in range(300):
                op=[];pk=[]
                for g in G:
                    c=0
                    for i in rng.permutation(g):
                        if c>=2: break
                        op=[j for j in op if xi[j]>cd[i]]
                        if risk[i]>PT or risk[i]<=0 or risk[op].sum()+risk[i]>TT or any(sy[j]==sy[i] for j in op): continue
                        op.append(i);pk.append(i);c+=1
                pk=np.array(pk); m=pd.Series(rs[pk]).groupby(mo[pk]).sum().reindex(mall,fill_value=0).values; E=np.cumsum(m); DDs.append((np.maximum.accumulate(np.append(0,E))[1:]-E).max()); Y+= [m[i:i+12].sum() for i in range(0,85,12)]; N.append(len(pk)/96); M.append(m.mean()); eqs.append(E); W.append(rs[pk].min())
            Y=np.array(Y); print(nm,f'wing {wg:.0%}','per trade Rs',round(rs[risk<=PT].mean()),'trades/mo',round(np.mean(N),1),'Rs/mo',round(np.mean(M)),f'({np.mean(M)/CAP:.2%})','year p5/50/95',np.percentile(Y,[5,50,95]).round(),'worst yr',round(Y.min()),'max fall med/95',round(np.median(DDs)),round(np.percentile(DDs,95)),'worst trade',round(min(W)),'losers',round((rs<0).mean()*100,1),'%','losers avg',round(rs[rs<0].mean()))
            med=np.argsort([x[-1] for x in eqs])[150]; ch[f'{nm}{int(wg*100)}']=eqs[med].round().tolist()
x=D[(~D.isI)&(D.ce==1)&(D.conv>=65)&(D.rom>=3)]; x=x.assign(w=pd.to_datetime(x.d).dt.strftime('%G%V')).sort_values(['w','conv'],ascending=[1,0]).drop_duplicates('w'); r=net(x,'x50')*750000
ch['current']=pd.Series(r.values).groupby([days[int(i)][:6] for i in x.i50]).sum().reindex(mall,fill_value=0).cumsum().round().tolist(); ch['months']=list(mall); json.dump(ch,open('charts.json','w')); print({k:v[-1] for k,v in ch.items() if k!='months'})
