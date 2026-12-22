import sqlite3,pandas as pd,numpy as np,glob
a=pd.read_sql("select trade_date d,symbol sym,expiry e,strike K,type t,ltp,conviction conv,cushion_sigma cush,p_profit pop,volume,f_edge,f_vrp,f_direction,f_ivrank,spot from snapshots where conviction is not null and src='archive' and dte between 3 and 35",sqlite3.connect('/home/user/xerxes-eod-archive/xerxes.db'))
a['d']=a.d.str.replace('-','');a['E']=a.e.str.replace('-','');a['ce']=(a.t=='CE').astype(int)
b=pd.concat([pd.read_parquet(f) for f in glob.glob('rows/2026*.parquet')]); b=b[b.d>='20260811']; b['E2']=b.exp.astype(str)
m=a.merge(b,left_on=['d','sym','E','K','ce'],right_on=['d','sym','E2','K','ce'],suffixes=('','_r')); m['isI']=m.sym.isin(['NIFTY','BANKNIFTY'])
for lab,q in [('all',m),('from 11 Sep (current scorer)',m[m.d>='20260911'])]:
    for i,z in q.groupby('isI'):
        print(lab,'index' if i else 'stock',len(z),'of',len(a[(a.sym.isin(['NIFTY','BANKNIFTY'])==i)&a.d.isin(q.d.unique())]),'corr conv',z[['conv','conv_r']].corr().iloc[0,1].round(3),'mean diff',(z.conv_r-z.conv).mean().round(1),'cush corr',z[['cush','cush_r']].corr().iloc[0,1].round(3),'cush diff',(z.cush_r-z.cush).mean().round(3),'price diff med %',((z.p0/z.ltp-1).abs().median()*100).round(2),'fdir corr',z[['f_direction','f_dir']].corr().iloc[0,1].round(2))
z=m[(~m.isI)&(m.d>='20261020')]; z=z[z.volume>0]; print('conv>=65 agreement: live',(z.conv>=65).sum(),'rebuilt',(z.conv_r>=65).sum(),'both',((z.conv>=65)&(z.conv_r>=65)).sum()); print('ivrank factor mean',z.f_ivrank.mean())
