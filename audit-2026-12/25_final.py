"""Paper losses on the way to a 'win'; neighbours of the recommended spread; trades needed; year by year."""
import sys,pickle,pandas as pd,numpy as np; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import boot
c=pd.read_parquet('cards_pnl.parquet'); c['paper']=(c.mx-c.ltp).clip(lower=0)*c.lot; c['cr']=c.ltp*c.lot
for fd,g in c.groupby('feed'):
    w=g[g.how=='half'] if (g.how=='half').any() else g; print(fd,'n',len(g),'| wins at half:',len(w),'of which paper loss >1x credit first',round((w.paper>w.cr).mean()*100,1),'% >25k',(w.paper>25000).sum(),'>50k',(w.paper>50000).sum(),'>75k',(w.paper>75000).sum(),'worst',round(w.paper.max())); print(w.sort_values('paper').tail(4)[['day','sym','exp','K','ce','lot','ltp','mx','paper','pnl','how']].to_string())
R=pickle.load(open('search.pkl','rb')); print()
for side,ks in {'stock calls':[(cu,dm,(1,3),cv,ex,st) for cu in (1.5,2.0) for dm in (14,) for cv in (0,1) for ex,st in (('hold','narrow'),('hold','wide'),('x50','naked'),('hold','naked'))]+[(1.2,14,(3,99),cv,'hold','wide') for cv in (0,1)],
 'stock puts':[(2.0,14,(1,3),cv,'hold',st) for cv in (0,1) for st in ('wide','naked')],'index puts':[(1.5,20,(1,3),cv,'hold',st) for cv in (0,1) for st in ('wide','narrow','naked')],'index calls':[(1.5,20,(1,3),1,'hold','wide'),(1.5,14,(1,99),1,'hold','narrow')]}.items():
    V=1650000 if 'index' in side else 750000
    for k in ks:
        a=R[(side,)+k]; out=[]
        for lo_,hi_ in (('20190101','20221231'),('20230101','20260731'),('20260801','20261231'),('20190101','20261231')):
            r=a[(a.E>=lo_)&(a.E<=hi_)]; out.append(f'{len(r)}: Rs{r.n.mean()*V:,.0f}')
        lo,hi=boot(a.n,a.mon); m=a.n.mean(); sd=a.n.std(); g=a.groupby('mon').n; de=((hi-lo)/3.92)**2/(sd**2/len(a)); neff=len(a)/de
        print(side,k,'|',' / '.join(out),'| CI',round(lo*V),round(hi*V),'| worst',round(a.n.min()*V),'| maxloss avg',round((a.risk*V).mean()) if k[5]!='naked' else '-','| >25k losses',int((a.n*V<-25000).sum()),'| indep bets',round(neff),'| trades to prove >0',round((2.8*sd/m)**2*max(de,1)) if m>0 else '-')
T=pd.read_pickle('policies.pkl')
for k,o in T.items(): print(k[:44],'by year Rs/trade',{y:(len(g),round(g.rs.mean())) for y,g in o.groupby(o.d.str[:4])})
