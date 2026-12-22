"""Data for the stocks page: today's capped trades from a stocks-data checkout, history by side, jump rates, biggest losses."""
import json,glob,os,sys,pickle,pandas as pd,numpy as np; sys.path.insert(0,'/home/user/xerxes/audit-2026-12'); from lib import boot
src=sys.argv[1]; ix=json.load(open(src+'/index.json')); S=json.load(open('series.json')); R=pickle.load(open('search.pkl','rb')); out={'asOf':ix['asOf']}
liq={s['symbol']:s['liquidity']['score'] for s in ix['stocks']}; cut=np.percentile(list(liq.values()),45); T=[]; fun={}
def bump(k): fun[k]=fun.get(k,0)+1
for s in ix['stocks']:
    j=json.load(open(f"{src}/{s['file']}.json"))
    if j.get('stale'): bump('stale'); continue
    sp=j['spot']['price'] if isinstance(j['spot'],dict) else j['spot']; best={}
    for d,x in j['expiries'].items():
        if not 5<=x['dte']<=14: continue
        lot=x.get('lotSize') or j['lotSize']; ch={(c['strike'],c['type']):c for c in x['chain']}; res=[e['date'] for e in j['events'] if e.get('date') and e['kind']=='Results' and out['asOf'][:10]<=e['date']<=d]
        for c in x['candidates']:
            ce=c['type']=='CE'; rom=c['ltp']/(.15*sp)*100; cu=c.get('cushionSigmaF') or 0
            if cu<1.5 or not 1<=rom<3 or not c['volume']: continue
            tgt=c['strike']+(.08*sp if ce else -.08*sp); W=[w for (k,t),w in ch.items() if t==c['type'] and (k>c['strike'] if ce else k<c['strike']) and .032*sp<=abs(k-c['strike'])<=.144*sp and w.get('ask') and w.get('volume')]
            w=min(W,key=lambda w:abs(w['strike']-tgt)) if W else None; sell=c.get('bid') or c['ltp']; o=dict(sym=s['symbol'],name=s['name'],sector=s['sector'],exp=d,dte=x['dte'],side=c['type'],spot=sp,K=c['strike'],lot=lot,conv=c['conviction'],cush=cu,rom=round(rom,2),pop=c.get('pProfit'),sell=sell,q=j['quotedAt'],liq=liq[s['symbol']]>=cut,res=res)
            if w: net=(sell-w['ask'])*lot; o.update(wK=w['strike'],buy=w['ask'],net=round(net),max=round(abs(w['strike']-c['strike'])*lot-net))
            best.setdefault(c['type'],[]).append(o)
    for t,v in best.items():
        g=[o for o in v if 'net' in o] or v; T.append(max(g,key=lambda o:(o['conv'],o['rom'])))
out['today']=T; C=pd.DataFrame(T); print(C.groupby('side').size().to_dict(),out['asOf'])
print(C[['sym','side','dte','spot','K','wK','lot','conv','cush','rom','net','max','liq','res']].sort_values(['side','conv'],ascending=[1,0]).head(24).to_string()); print(C[C.side=='PE'].sort_values('conv',ascending=False).head(6)[['sym','K','conv','cush','rom','net','max','liq']].to_string())
out['side']={}
for n,k in {'call':('stock calls',1.5,14,(1,3),1,'hold','wide'),'put':('stock puts',2.0,14,(1,3),0,'hold','wide')}.items():
    a=R[k]; m=a.n*750000; lo,hi=boot(m,a.mon); y=m.groupby(a.E.str[:4]).agg(['mean','size','min']); out['side'][n]=dict(n=len(a),mean=round(m.mean()),lo=round(lo),hi=round(hi),win=round((m>0).mean()*100,1),worst=round(m.min()),years=[[i,round(r['mean']),int(r['size']),round(r['min'])] for i,r in y.iterrows()]); print(n,out['side'][n])
big={}
for side in ('stock calls','stock puts'):
    a=R[(side,1.5,14,(1,3),0,'hold','naked')]; w=R[(side,1.5,14,(1,3),0,'hold','wide')]; z=a.sort_values('n').drop_duplicates('sym').head(8); big[side]=[[r.sym,r.E,round(r.n*750000),(round(w.loc[i].n*750000) if i in w.index else None)] for i,r in zip(z.index,z.itertuples())]; print(side,big[side])
out['big']=big
j=[]
for s in ix['stocks']:
    v=[r[4] for r in S.get(s['symbol'],[]) if r[0]>='20240101']
    if len(v)<250: continue
    c=np.array(v,float); r=c[10:]/c[:-10]-1; j.append([s['symbol'],s['sector'],round((r>.1).mean()*100,1),round((r<-.1).mean()*100,1)])
out['jump']=j; print(len(j),sorted(j,key=lambda x:x[2])[:3],sorted(j,key=lambda x:-x[2])[:3]); json.dump(out,open('stockpage.json','w'),default=lambda o:o.item())
