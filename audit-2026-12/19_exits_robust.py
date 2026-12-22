"""Robustness of the stock-call result, and Test 3 (exits, stops, spreads)."""
import sys,json,glob,pandas as pd,numpy as np; sys.path.insert(0,'/home/user/xerxes/audit-2026-12')
import lib; from lib import *
pd.set_option('display.width',250); D=pd.read_parquet('all.parquet'); D=D[(D.vol>0)&((D.liqpct>=.45)|D.isI)&D.d.between('20190101','20260731')]
base=lambda ce,lo=5,hi=20,conv=65:first(D[(~D.isI)&(D.ce==ce)&(D.conv>=conv)&(D.cush>=1.2)&(D.rom>=3)&D.dte.between(lo,hi)])
bi=lambda ce:first(D[D.isI&(D.ce==ce)&(D.conv>=40)&(D.cush>=1.5)&(D.rom>=2)&D.dte.between(7,16)])
S=base(1); S14=base(1,5,14)
# --- target judged on CLOSING prices only (no reliance on day lows), and on a second trade-through
days=sorted(p[-16:-8] for p in glob.glob('pq/*.parquet'))
def closepath(s):
    need={}
    for i,r in enumerate(s.itertuples()): need.setdefault(r.E,[]).append(i)
    out=np.full((len(s),3),np.nan); rows=list(s.itertuples())
    bd={}
    for i,r in enumerate(rows):
        for k in range(int(r.cd)+1,int(r.iE)+1): bd.setdefault(k,[]).append(i)
    done=np.zeros(len(s),bool); mx=np.ones(len(s))
    for k in sorted(bd):
        x=pd.read_parquet(f'pq/{days[k]}.parquet',columns=['sym','exp','K','t','c','v']); x=x[x.t<2]; m={(a,int(e),round(float(b),2),t):(c,v) for a,e,b,t,c,v in zip(x.sym,x.exp,x.K,x.t,x.c,x.v)}
        for i in bd[k]:
            if done[i]: continue
            r=rows[i]; z=m.get((r.sym,int(r.exp),round(float(r.K),2),r.ce))
            if z and z[1]>0 and k<r.iE:
                if z[0]<=.5*r.p0: out[i]=(1-z[0]/r.p0,k,mx[i]); done[i]=True
                else: mx[i]=max(mx[i],z[0]/r.p0)
    return out
R=[]
for l,s in [('5-20d',S),('5-14d',S14)]:
    R.append(summ(s,'x50',f'CE {l} base'))
    o=closepath(s); t=s.assign(x50=np.where(np.isnan(o[:,0]),s.hold,o[:,0]),w50=np.where(np.isnan(o[:,0]),0,2),i50=np.where(np.isnan(o[:,0]),s.iE,o[:,1])); R.append(summ(t,'x50',f'CE {l} 50% judged on closes only'))
    for v in (50,200,1000): R.append(summ(s[s.vol/s.lot>=v],'x50',f'CE {l} traded >={v} lots'))
    for h in (.06,.10): lib.HAIR=h; R.append(summ(s,'x50',f'CE {l} sell {h:.0%} below last')) ; 
    lib.HAIR=.03
    R.append(summ(s[s.p0>=3],'x50',f'CE {l} premium >= Rs3'))
    a=pd.to_datetime(s.d); e=pd.to_datetime(s.E)
    def season(a,e):
        for y in (a.year,):
            for (m1,d1,m2,d2) in [(1,10,2,14),(4,10,5,30),(7,10,8,14),(10,10,11,14)]:
                if a<=pd.Timestamp(y,m2,d2) and e>=pd.Timestamp(y,m1,d1): return True
        return False
    q=np.array([season(x,y) for x,y in zip(a,e)]); R.append(summ(s[q],'x50',f'CE {l} in results season')); R.append(summ(s[~q],'x50',f'CE {l} outside results season'))
    k=s.groupby('mon').size(); R.append(summ(s[s.mon.isin(k[k<=k.median()].index)],'x50',f'CE {l} months with few signals'))
    for yr in [(2019,2020),(2021,2022),(2023,2024),(2025,2026)]: R.append(summ(s[s.yr.between(*yr)],'x50',f'CE {l} {yr[0]}-{yr[1]}'))
table(R)
print('\nTEST 3 EXITS'); R=[]
def spread(s,mode):
    s=s[s.wk.notna()&(s.wp<s.p0)].copy(); wh=np.where(s.ce==1,np.maximum(0,s.ST-s.wk),np.maximum(0,s.wk-s.ST)); 
    if mode=='hold': pn=(s.p0-s.intr-s.wp+wh); c2=.05*s.wp
    else: pn=s.x50*s.p0-s.wp+np.where(s.w50==0,wh,s.wx.fillna(0)); c2=.05*s.wp+np.where(s.w50==0,0,.05*s.wx.fillna(0))
    n=(pn-c2)/s.spot-HAIR*s.prem-cost(s.prem,.5*s.prem,s.isI,mode=='hold')-cost(s.wp/s.spot,.5*s.wp/s.spot,s.isI,mode=='hold'); 
    lo,hi=boot(n,s.mon); return n,s,dict(label='',n=len(s),win=round((n>0).mean()*100,1),credit=round(((s.p0-s.wp)/s.spot).mean()*1e4,1),net=round(n.mean()*1e4,2),lo=round(lo*1e4,1),hi=round(hi*1e4,1),keep=round(n.sum()/((s.p0-s.wp)/s.spot).sum()*100,1),worst=round(n.min()*1e4),p1=round(np.percentile(n,1)*1e4),naked_same=round(net(s,'x50' if mode!='hold' else 'hold').mean()*1e4,2),width=round(((s.wk-s.K).abs()/s.spot).mean()*100,1))
for l,s in [('stock CE 5-20',S),('stock CE 5-14',S14),('stock PE',base(0)),('index CE',bi(1)),('index PE',bi(0))]:
    for r in ['x50','hold','x2','x3','h3']: 
        s=s.assign(); q=summ(s,r,f'{l} {r}'); R.append(q)
    # spreads moved to 20_spreads.py: wx here used the settlement column, which is junk for untraded strikes
t=pd.DataFrame(R)[['label','n','win','credit','net','lo','hi','keep','worst','p1','days','ret_m','naked_same','width']]; print(t.to_string(index=False))
