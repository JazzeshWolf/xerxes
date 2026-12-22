"""Tests 1-3 of METHOD.md."""
import sys,pandas as pd,numpy as np; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import *
pd.set_option('display.width',250);d=pd.read_parquet('all.parquet')

W=(d.d>='20190101')&(d.d<='20260731'); LV=d.d>='20260811'
stk=lambda x,conv=65,cush=1.2,rom=3,lo=5,hi=20:x[(~x.isI)&x.shown&(x.conv>=conv)&(x.cush>=cush)&(x.rom>=rom)&x.dte.between(lo,hi)&(x.vol>0)]
idx=lambda x,conv=40,cush=1.5,rom=2,lo=7,hi=16:x[x.isI&x.shown&(x.conv>=conv)&(x.cush>=cush)&(x.rom>=rom)&x.dte.between(lo,hi)&(x.vol>0)]
print('\nTEST 1: rules unchanged; one position per name+expiry')
R=[]
for nm,win in [('2019-Jul26',W),('Aug-Dec26',LV)]:
    for lab,s in [('stocks',stk(d[win])),('indices',idx(d[win]))]:
        for sd in ['all',1,0]:
            y=first(s if sd=='all' else s[s.ce==sd]); 
            for rule in ['x50','hold'] : 
                y=y.assign(hold=(y.prem*y.spot-y.intr)/y.p0); R.append(summ(y,rule,f'{nm} {lab} {"all" if sd=="all" else "CE" if sd else "PE"} {rule}'))
table(R)
S=first(stk(d[W])); I=first(idx(d[W]))
for nm,s in [('stocks',S),('indices',I)]:
    s=s.assign(n=net(s)); print('\n',nm,'by year'); print(s.groupby(['yr','ce']).agg(n=('n','size'),net=('n',lambda v:round(v.mean()*1e4,2)),worst=('n',lambda v:round(v.min()*1e4)),itm=('intr',lambda v:round((v>0).mean()*100,1)),half=('w50',lambda v:round((v==2).mean()*100,1))).unstack().to_string())
    print(s.sort_values('n').head(12)[['d','sym','E','K','ce','p0','spot','ST','cush','conv','n','lot']].to_string())
