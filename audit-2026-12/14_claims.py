import pandas as pd,numpy as np,json,glob,sys; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
from lib import cost,HAIR,boot
T=pd.DataFrame(json.load(open('claims.json'))); ser=json.load(open('series.json')); SP={k:{r[0]:r[5] for r in v} for k,v in ser.items() if k!='VIX'}
print(T.groupby(['kind','ce','how']).size())
days=sorted(p[-16:-8] for p in glob.glob('pq/2026*.parquet')); X={d:pd.read_parquet(f'pq/{d}.parquet',columns=['sym','exp','K','t','h','l','c','s','v']) for d in days if d>='20260811'}
X={d:{(a,b,round(float(k),2),t):(h,l,c,s,v) for a,b,k,t,h,l,c,s,v in zip(x.sym,x.exp,x.K,x.t,x.h,x.l,x.c,x.s,x.v)} for d,x in X.items()}
I={}
for f in sorted(glob.glob('live/idx-*.json')):   # SENSEX is not on NSE: use the 10-minute history
    for r in json.load(open(f)):
        if r['s']!='SENSEX' or not '03:45'<=r['t'][11:16]<='10:20': continue
        for e,b in r['e'].items():
            if b['dte']==0: SP.setdefault('SENSEX',{})[e.replace('-','')]=r['spot']
            for K,t,l,bi,a,v in b['q']: I.setdefault((e,float(K),t),[]).append((r['t'],a or l,v,l))
o=[]
for r in T.itertuples():
    e=r.exp.replace('-','');d0=r.d.replace('-','');E=max([d for d in days if d<=e]) ; ST=SP.get(r.sym,{}).get(E if r.sym!='SENSEX' else e); hit=None;mx=1
    if r.sym=='SENSEX':
        for t,a,v,l in I.get((r.exp,float(r.K),r.ce),[]):
            if t[:10]>r.d:
                if a<=r.p0/2: hit=t[:10].replace('-','');break
                mx=max(mx,l/r.p0)
    else:
        for d in days:
            if d>d0 and d<=e:
                z=X[d].get((r.sym,int(e),round(float(r.K),2),r.ce))
                if z and z[4]>0:
                    if 0<z[1]<r.p0/2: hit=d;break
                    mx=max(mx,z[0]/r.p0)
    intr=None if ST is None or e>'20261221' else max(0,ST-r.K if r.ce else r.K-ST)
    ex=r.p0/2 if hit else intr
    o.append((hit,intr,ex,mx))
T[['hit','intr','ex','mx']]=o; T['prem']=T.p0/T.spot; isI=T.kind=='idx'; T['net']=(T.prem-T.ex/T.spot)-HAIR*T.prem-cost(T.prem,T.ex/T.spot,isI,T.hit.isna())
T['m']=T.net/np.where(isI,.12,.18)*100; T['mon']=T.exp.str[:7]; T['rs']=T.net*T.spot*T.lot; T['week']=T.exp
for nm,q in [('stk',T[T.kind=='stk']),('idx',T[T.kind=='idx']),('idx CE',T[(T.kind=='idx')&(T.ce==1)]),('idx PE',T[(T.kind=='idx')&(T.ce==0)])]:
    z=q[q.ex.notna()]; one=z.sort_values(['d','conv'],ascending=[1,0]).drop_duplicates(['sym','exp'])
    for l,y in [('all',z),('one per name+expiry',one)]: print(nm,l,'n',len(y),'unresolved',len(q)-len(z),'half',(y.hit.notna()).sum(),'ITM',(y.intr>0).sum(),'mean%%m %.2f'%y.m.mean(),'CI',np.round(boot(y.m,y.week),2),'mean Rs %.0f worst %.0f total %.0f'%(y.rs.mean(),y.rs.min(),y.rs.sum()),'expiries',y.exp.nunique(),'names',y.sym.nunique(),'touched2x',(y.mx>=2).sum())
print(T[(T.how=='DROPPED')][['d','sym','exp','K','ce','p0','hit','intr','m']].to_string()); print(T[T.kind=='stk'].groupby('exp').agg(n=('K','size'),names=('sym','nunique')).to_string()); print(T.sort_values('rs').head(8)[['d','sym','exp','K','ce','p0','intr','rs']].to_string()); T.to_parquet('claims.parquet')
