import numpy as np,pandas as pd,glob
IDX=['NIFTY','BANKNIFTY']
NOT={'s':750000.,'i':1650000.}   # today's typical contract value, used only to scale the fixed brokerage
HAIR=.03                         # entry haircut on premium: sell at the bid (measured: mean 2.2% stocks, 1.5% index)
def load():
    d=pd.concat([pd.read_parquet(f) for f in sorted(glob.glob('rows/*.parquet'))],ignore_index=True)
    d['isI']=d.sym.isin(IDX); d['prem']=d.p0/d.spot; d['rom']=d.prem/np.where(d.isI,.08,.15)*100
    d['mon']=d.E.str[:6]; d['yr']=d.d.str[:4].astype(int); d['otm']=(d.K/d.spot-1).abs()
    # displayed list, as the live build makes it: stocks top-24 per slot (max 2 per name) among the liquid cohort; indices first 24 rows (puts sorted first)
    d['shown']=False; s=d[(~d.isI)&(d.liqpct>=.45)].sort_values(['d','slot','conv'],ascending=[1,1,0]); s=s[s.groupby(['d','slot','sym']).cumcount()<2]; s=s[s.groupby(['d','slot']).cumcount()<24]
    d.loc[s.index,'shown']=True; d.loc[d.isI&(d['rank']<24),'shown']=True
    return d
def cost(prem,exitp,isI,settled):
    """today's charges as a share of contract value. prem/exitp are per-share price / spot."""
    n=np.where(isI,NOT['i'],NOT['s']); fixed=np.where(settled,1,2)*20*1.18/n
    return fixed+.0015*prem+.00035*1.18*(prem+np.where(settled,0,exitp))+.00003*np.where(settled,0,exitp)
def net(d,rule='x50'):
    """net P&L as a share of contract value (spot at entry x lot)"""
    x=d[rule]; st={'x50':d.w50==0,'x2':d.w2==0,'x3':d.w3==0,'hold':True,'h3':False}[rule] if rule!='h3' else False
    ex=(1-x)*d.prem; slip=np.where(np.isin(rule,['x2','x3','h3'])&(x<-.5),.05*ex,0)
    return x*d.prem-HAIR*d.prem-cost(d.prem,ex,d.isI,st)-slip
def first(d,by=('sym','E')):
    """one position per name+expiry: the best-scoring strike on the first day anything qualifies"""
    return d.sort_values(['d','conv','rom'],ascending=[1,0,0]).drop_duplicates(list(by))
def boot(v,g,n=4000,seed=1):
    """cluster bootstrap of the mean over expiry months"""
    v=np.asarray(v,float); c=pd.Series(v).groupby(np.asarray(g)).agg(['sum','size']).values; k=len(c)
    if k<2: return (np.nan,np.nan)
    i=np.random.default_rng(seed).integers(0,k,(n,k)); m=c[i,0].sum(1)/c[i,1].sum(1); return tuple(np.percentile(m,[2.5,97.5]))
def summ(d,rule='x50',label=''):
    if not len(d): return dict(label=label,n=0)
    m=net(d,rule); mg=np.where(d.isI,.12,.18); lo,hi=boot(m,d.mon); days=np.where(rule=='x50',(d.i50-d.cd),d.iE-d.cd)*1.45
    return dict(label=label,n=len(d),months=d.mon.nunique(),win=round((m>0).mean()*100,1),itm=round((d.intr>0).mean()*100,1),credit=round(d.prem.mean()*1e4,1),net=round(m.mean()*1e4,2),lo=round(lo*1e4,2),hi=round(hi*1e4,2),keep=round(m.sum()/d.prem.sum()*100,1),worst=round(m.min()*1e4),p1=round(np.percentile(m,1)*1e4),days=round(np.mean(days),1),ret_m=round(m.sum()/(mg*np.maximum(days,1)).sum()*3000,2))
def table(rows): 
    t=pd.DataFrame(rows); print(t.to_string(index=False)); return t
