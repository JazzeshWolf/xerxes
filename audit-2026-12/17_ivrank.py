"""Adds the live IV-rank factor (near-expiry ATM IV against its own trailing year, >=20 points) to rebuilt stock scores, exactly as sellConviction blends it."""
import pandas as pd,numpy as np,json,glob,sqlite3,sys; sys.path.insert(0,'/home/user/xerxes/audit-2026-12'); from lib import *
d=pd.read_parquet('all.parquet')
iv=[]
for f in sorted(glob.glob('out/*.json')):
    s={}
    for r in json.load(open(f)):
        if r[21]==0 and r[14]: s[r[0]]=r[14]
    iv+=[(f[-13:-5],k,v) for k,v in s.items()]
iv=pd.DataFrame(iv,columns=['d','sym','a']).sort_values(['sym','d']); g=iv.groupby('sym').a
lo=g.transform(lambda x:x.rolling(252,min_periods=20).min()); hi=g.transform(lambda x:x.rolling(252,min_periods=20).max()); iv['ivr']=((iv.a-lo)/(hi-lo)*100).clip(0,100)
d=d.merge(iv[['d','sym','ivr']],on=['d','sym'],how='left')
W={'f_edge':.24,'f_vrp':.18,'f_dir':.15,'f_cush':.13,'f_surv':.10,'f_liq':.10}
sc=sum(d[k].fillna(0)*w for k,w in W.items())/sum(d[k].notna()*w for k,w in W.items()); sw=sum(d[k].notna()*w for k,w in W.items())
siv=(d.ivr/60).clip(0,1); new=(sc*sw+.1*siv)/(sw+.1); d['conv0']=d.conv; u=(~d.isI)&siv.notna()&(sc>0); d.loc[u,'conv']=(d.conv0*new/sc)[u].round().clip(0,100)
s=d[(~d.isI)&(d.liqpct>=.45)].sort_values(['d','slot','conv'],ascending=[1,1,0]); s=s[s.groupby(['d','slot','sym']).cumcount()<2]; s=s[s.groupby(['d','slot']).cumcount()<24]
d.loc[~d.isI,'shown']=False; d.loc[s.index,'shown']=True; d['hold']=(d.p0-d.intr)/d.p0; d.to_parquet('all.parquet')
a=pd.read_sql("select trade_date d,symbol sym,expiry e,strike K,type t,conviction conv from snapshots where conviction is not null and src='archive' and trade_date>='2026-10-20' and dte between 3 and 35",sqlite3.connect('/home/user/xerxes-eod-archive/xerxes.db'))
a['d']=a.d.str.replace('-','');a['exp']=a.e.str.replace('-','').astype(int);a['ce']=(a.t=='CE').astype(int)
m=a.merge(d[~d.isI][['d','sym','exp','K','ce','conv','conv0','ivr']],on=['d','sym','exp','K','ce'],suffixes=('','_r')); print('corr',m[['conv','conv_r','conv0']].corr().round(3).to_string(),'mean diff',(m.conv_r-m.conv).mean(),'>=65 live',(m.conv>=65).sum(),'rebuilt',(m.conv_r>=65).sum(),'both',((m.conv>=65)&(m.conv_r>=65)).sum(),'median ivr',m.ivr.median())
