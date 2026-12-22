import pandas as pd,numpy as np
d=pd.read_parquet('cards.parquet'); d['isI']=d.feed=='indices'; d['day']=d.t.dt.tz_convert('Asia/Kolkata').dt.strftime('%Y-%m-%d'); 
import glob
L={}
for f in sorted(glob.glob('pq/2026*.parquet')):
    x=pd.read_parquet(f,columns=['sym','exp','t','lot']); x=x[x.t<2].groupby(['sym','exp']).lot.max()
    for k,v in x.items(): L[(k[0],f'{k[1]//10000}-{k[1]//100%100:02d}-{k[1]%100:02d}')]=v
d['botlot']=d.lot; d['lot']=[L.get((a,b),c) for a,b,c in zip(d.sym,d.exp,d.lot)]; w=d[d.lot!=d.botlot]; print('alerts with wrong lot',len(w),w.groupby(['feed','sym'])[['botlot','lot']].first().to_string())
N=d.spot*d.lot
entry=d.bid.where((d.bid>0)&(d.bid<=d.ltp*1.1),d.ltp*.97); d['e']=np.minimum(entry,d.ltp)
half=d.hit.notna(); done=d.intr.notna()
ex=np.where(half,d.ltp/2,np.where(done,d.intr,d.lastask)); st=(~half)&done
d['how']=np.where(half,'half',np.where(done,'expiry','open'))
def fee(e,x,q,isI,settled): return 20*1.18*np.where(settled,1,2)+q*(.0015*e+.00035*1.18*(e+np.where(settled,0,x))+.00003*x)
d['pnl']=(d.e-ex)*d.lot-fee(d.e,ex,d.lot,d.isI,st); d['pct']=d.pnl/N*100; d['mg']=N*np.where(d.isI,.12,.18)
for f,g in d.groupby('feed'):
    for nm,x in [('ALL',g),('first per name+expiry',g.sort_values('t').drop_duplicates(['sym','exp'])),('calls',g[g.ce==1]),('puts',g[g.ce==0])]:
        x=x[x.pnl.notna()]; print(f'{f:13s}{nm:24s} n {len(x):4d} names {x.sym.nunique():3d} half {(x.how=="half").mean():.0%} exp {(x.how=="expiry").sum():3d} open {(x.how=="open").sum():3d} | mean Rs {x.pnl.mean():8.0f} total {x.pnl.sum():10.0f} worst {x.pnl.min():9.0f} losers {(x.pnl<0).sum():3d} | %margin {x.pnl.sum()/x.mg.sum()*100:6.2f}')
    print('  touched 2x:',(g.stop2.notna()).mean().round(3),'3x:',g.stop3.notna().mean().round(3))
print(d.sort_values('pnl').head(14)[['feed','day','sym','exp','K','ce','ltp','conv','cush','dte','how','pnl']].to_string())
n=d[(d.t>='2026-12-17T12:16Z')]; n=n.assign(rom=n.ltp/(np.where(n.isI,.08,.15)*n.spot)*100); print('after new rules:',n[['feed','t','sym','exp','K','ce','conv','cush','dte','rom','vol','how','pnl']].to_string())
p=d[d.feed=='stocks-sharp'].assign(rom=lambda x:x.ltp/(.15*x.spot)*100); r=p[(p.conv>=65)&(p.cush>=1.2)&(p.rom>=3)&p.dte.between(5,20)&(p.vol.fillna(0)>0)]; print('cards meeting current numeric rules',len(r),r.how.value_counts().to_dict(),'pnl mean',r.pnl.mean(),'worst',r.pnl.min(),'names',r.sym.nunique()); print(p.dte.gt(20).sum(),'cards >20 dte')
d.to_parquet('cards_pnl.parquet')
