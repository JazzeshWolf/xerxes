"""What happened to every Premium card and index alert: first time price really reached half (ask <= half when a book was up), worst mark, settlement."""
import json,glob,pandas as pd,numpy as np,collections,sys
A=pd.DataFrame(json.load(open('alerts.json'))); A[['sym','exp','K','T']]=A.key.str.split('|',expand=True); A['K']=A.K.astype(float); A['ce']=(A['T']=='CE').astype(int); A['t']=pd.to_datetime(A.t,utc=True)
ser=json.load(open('series.json')); SP={k:{f'{r[0][:4]}-{r[0][4:6]}-{r[0][6:]}':r[5] for r in v} for k,v in ser.items() if k!='VIX'}
P=collections.defaultdict(list)
W={(r.sym,r.exp,r.K,r.ce) for r in A.itertuples()}; res=collections.defaultdict(dict)
for f in sorted(glob.glob('live/path-*.json')):
    for run in json.load(open(f)):
        for s,(t,spot,q,ev,st) in run['s'].items():
            if st: continue
            if ev: res[s][t]=ev
            for e,K,T,l,b,a,v in q:
                if (s,e,float(K),T) in W: P[(s,e,float(K),T)].append((t,spot,l,b,a,v))
for f in sorted(glob.glob('live/idx-*.json')):
    for x in json.load(open(f)):
        for e,b in x['e'].items():
            for K,T,l,bi,a,v in b['q']:
                if (x['s'],e,float(K),T) in W: P[(x['s'],e,float(K),T)].append((x['t'],x['spot'],l,bi,a,v))
        for e,b in x['e'].items():
            if b['dte']==0 and x['t'][11:16]>='10:00': SP.setdefault(x['s'],{}).setdefault(e,x['spot'])
o=[]
for r in A.itertuples():
    p=sorted(set(P.get((r.sym,r.exp,r.K,r.ce),[])),key=lambda z:z[0]); c=pd.Timestamp('2026-12-22T08:00Z')
    at=[z for z in p if pd.Timestamp(z[0])<=r.t]; q=at[-1] if at else None
    af=[z for z in p if pd.Timestamp(z[0])>r.t and '03:45'<=z[0][11:16]<='10:20']
    bid=q[3] if q else None; mult=1; hit=ltpHit=stop2=stop3=None; mx=r.ltp
    for z in af:
        if ltpHit is None and z[2] and z[2]<=r.ltp/2: ltpHit=z[0]
        if hit is None and ((z[4] and z[4]<=r.ltp/2) ): hit=z[0]
        m=z[2] if not(z[3] and z[4]) else (z[3]+z[4])/2
        if m and hit is None: mx=max(mx,m)
        if stop2 is None and m and m>=2*r.ltp and hit is None: stop2=(z[0],z[4] or z[2])
        if stop3 is None and m and m>=3*r.ltp and hit is None: stop3=(z[0],z[4] or z[2])
    ST=SP.get(r.sym,{}).get(r.exp) if r.exp<='2026-12-21' else None; intr=None if ST is None else max(0,(ST-r.K) if r.ce else r.K-ST)
    last=af[-1] if af else None
    o.append(dict(feed=r.feed,t=r.t,sym=r.sym,exp=r.exp,K=r.K,ce=r.ce,armed=r.armed,conv=r.conviction,cush=r.cushion,dte=r.dte,ltp=r.ltp,spot=r.spot,lot=r.lot,bid=bid,vol=q[5] if q else None,n=len(af),ltpHit=ltpHit,hit=hit,stop2=stop2 and stop2[0],stop2px=stop2 and stop2[1],stop3=stop3 and stop3[0],stop3px=stop3 and stop3[1],mx=mx,ST=ST,intr=intr,last=last and last[2],lastask=last and (last[4] or last[2]),lastt=last and last[0]))
d=pd.DataFrame(o); d.to_parquet('cards.parquet'); print(len(d),d.groupby('feed').agg(n=('n','size'),nopath=('n',lambda x:(x==0).sum()),hit=('hit','count'),ltpHit=('ltpHit','count'),settled=('intr','count'),itm=('intr',lambda x:(x>0).sum())))
