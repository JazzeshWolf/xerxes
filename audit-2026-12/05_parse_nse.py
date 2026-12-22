"""NSE F&O bhavcopy zips -> one compact parquet per day (both file formats). Run in the data folder."""
import glob,os,sys,zipfile,io,numpy as np,pandas as pd
from multiprocessing import Pool
os.makedirs('pq',exist_ok=True)
IDX={'NIFTY','BANKNIFTY'}; SKIP={'FINNIFTY','MIDCPNIFTY','NIFTYNXT50','NIFTYIT','NIFTYINFRA','NIFTYPSE','NIFTYMID50','NIFTYCPSE'}
def one(z):
    d=os.path.basename(z)[:8]; out=f'pq/{d}.parquet'
    if os.path.exists(out): return
    try: f=zipfile.ZipFile(z); raw=pd.read_csv(io.BytesIO(f.read(f.namelist()[0])),low_memory=False)
    except Exception as e: return f'{d} {e}'
    if 'TckrSymb' in raw:
        r=raw[raw.FinInstrmTp.isin(['STO','IDO','STF','IDF'])]
        x=pd.DataFrame(dict(sym=r.TckrSymb.astype(str),exp=pd.to_datetime(r.XpryDt).dt.strftime('%Y%m%d').astype(int),K=r.StrkPric.fillna(0).astype(float),
          t=np.where(r.FinInstrmTp.str.endswith('F'),2,np.where(r.OptnTp=='CE',1,0)),o=r.OpnPric,h=r.HghPric,l=r.LwPric,c=r.ClsPric,s=r.SttlmPric,v=r.TtlTradgVol,oi=r.OpnIntrst,doi=r.ChngInOpnIntrst,und=r.UndrlygPric,lot=r.NewBrdLotQty))
    else:
        raw.columns=[c.strip() for c in raw.columns]; r=raw[raw.INSTRUMENT.isin(['OPTSTK','OPTIDX','FUTSTK','FUTIDX'])]
        fut=r.INSTRUMENT.str.startswith('FUT')
        x=pd.DataFrame(dict(sym=r.SYMBOL.astype(str),exp=pd.to_datetime(r.EXPIRY_DT,format='mixed',dayfirst=True).dt.strftime('%Y%m%d').astype(int),K=np.where(fut,0,r.STRIKE_PR).astype(float),
          t=np.where(fut,2,np.where(r.OPTION_TYP.isin(['CE','CA']),1,0)),o=r.OPEN,h=r.HIGH,l=r.LOW,c=r.CLOSE,s=r.SETTLE_PR,v=r.CONTRACTS,oi=r.OPEN_INT,doi=r.CHG_IN_OI,und=np.nan,lot=0))
        # lot = gcd of OI for each symbol+expiry
        g=x[x.oi>0].groupby(['sym','exp']).oi.agg(lambda a:np.gcd.reduce(a.astype('int64').values)); x['lot']=pd.MultiIndex.from_arrays([x.sym,x.exp]).map(g)
        x['lot']=pd.to_numeric(x.lot).fillna(0)
    x=x[~x.sym.isin(SKIP)]
    dte=(pd.to_datetime(x.exp.astype(str))-pd.Timestamp(d)).dt.days; x=x[(dte<=np.where(x.t==2,70,np.where(x.sym.isin(IDX),45,66)))]
    x=x.astype({'K':'float32','t':'int8','o':'float32','h':'float32','l':'float32','c':'float32','s':'float32','v':'float64','oi':'float64','doi':'float64','und':'float32','lot':'int32','exp':'int32'})
    x.sort_values(['sym','exp','t','K']).to_parquet(out,compression='zstd',index=False)
if __name__=='__main__':
    with Pool(int(sys.argv[1]) if len(sys.argv)>1 else 3) as p:
        for r in p.imap_unordered(one,sorted(glob.glob('nse/fo/*.zip'))):
            if r: print(r)
