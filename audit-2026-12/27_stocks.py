"""Per-stock behaviour: does a stock's past record or its past jumpiness predict its future losses?"""
import pickle,json,pandas as pd,numpy as np
R=pickle.load(open('search.pkl','rb')); S=json.load(open('series.json'))
for side in ('stock calls','stock puts'):
    a=R[(side,1.5,14,(1,3),0,'hold','wide')].copy(); g=a.groupby('sym').n; print(side,'names',g.ngroups,'median trades',g.size().median())
    f=a[a.E<='20221231'].groupby('sym').n.agg(['mean','size']); h=a[a.E>'20221231'].groupby('sym').n.agg(['mean','size']); m=f.join(h,lsuffix='1',rsuffix='2').query('size1>=8 and size2>=8'); print(' record persistence: names',len(m),'rank corr',round(m.mean1.corr(m.mean2,method='spearman'),2))
def jump(s,a,b,up=1):
    v=[(r[0],r[4]) for r in S[s] if a<=r[0]<=b]; c=np.array([x[1] for x in v],float)
    if len(c)<250: return np.nan
    r=(c[10:]/c[:-10]-1)*up; return (r>.10).mean()
nm=[s for s in S if s not in ('VIX','NIFTY','BANKNIFTY')]
for up in (1,-1):
    J=pd.DataFrame({'a':{s:jump(s,'20190101','20221231',up) for s in nm},'b':{s:jump(s,'20230101','20261221',up) for s in nm}}).dropna(); print('jump persistence',up,len(J),round(J.a.corr(J.b,method='spearman'),2),'base',round(J.b.mean(),3))
    a=R[('stock calls' if up==1 else 'stock puts',1.5,14,(1,3),0,'hold','wide')]; z=a[a.E>'20221231'].copy(); z['q']=pd.qcut(z.sym.map(J.a),3,labels=['calm','middle','jumpy']); print((z.groupby('q',observed=True).n.agg(n='size',mean=lambda x:x.mean()*750000,loss=lambda x:(x<0).mean()*100,big=lambda x:(x*750000<-15000).mean()*100)).round(2).to_string())
# is calm vs jumpy more than chance? resample whole expiry months
J={s:jump(s,'20190101','20221231') for s in nm}; a=R[('stock calls',1.5,14,(1,3),0,'hold','wide')]; z=a[a.E>'20221231'].copy(); z['q']=pd.qcut(z.sym.map(J),3,labels=[0,1,2]); z=z.dropna(subset=['q'])
t=z.groupby(['mon','q'],observed=True).n.agg(['sum','size']).unstack(fill_value=0); s,c=t['sum'].values,t['size'].values; i=np.random.default_rng(1).integers(0,len(s),(4000,len(s))); m=s[i].sum(1)/c[i].sum(1)*750000; print('jumpy minus calm Rs 95%',np.percentile(m[:,2]-m[:,0],[2.5,97.5]).round())
