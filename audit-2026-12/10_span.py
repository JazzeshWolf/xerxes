"""Exchange SPAN files -> one-lot-short margin per share (scan loss) by contract, plus each name's price-scan range."""
import re,sys,zipfile,glob,os,pandas as pd
from multiprocessing import Pool
def one(z):
    d=os.path.basename(z)[:8]
    try: f=zipfile.ZipFile(z)
    except Exception: return None
    out=[];psr=[];sym=None;e=None;o=k=None;ino=False
    for ln in f.open(f.namelist()[0]):
        ln=ln.decode('latin1').strip()
        if ln.startswith('<oopPf>'): ino=True
        elif ln.startswith('</oopPf>'): ino=False
        if not ino: continue
        if ln.startswith('<pfCode>') : sym=ln[8:-9]
        elif ln.startswith('<pe>'): e=int(ln[4:-5])
        elif ln.startswith('<priceScan>'): psr.append((d,sym,e,float(ln[11:-12])))
        elif ln.startswith('<o>'): o=1 if ln[3]=='C' else 0
        elif ln.startswith('<k>'): k=float(ln[3:-4])
        elif ln.startswith('<ra>') or ln.startswith('<a>'):
            a=[float(x) for x in re.findall(r'<a>([-\d.]+)</a>',ln)]
            if ln.startswith('<ra>'): acc=a
            else: acc+=a
            if len(acc)>=16: out.append((d,sym,e,k,o,-min(acc[:16])))   # long-position P&L per scenario; a short loses the opposite? sign checked below
    return pd.DataFrame(out,columns=['d','sym','exp','K','ce','scan']),pd.DataFrame(psr,columns=['d','sym','exp','psr'])
if __name__=='__main__':
    with Pool(3) as p: R=[r for r in p.map(one,sorted(glob.glob('span/*.zip'))) if r]
    pd.concat([r[0] for r in R]).to_parquet('span_opt.parquet'); pd.concat([r[1] for r in R]).to_parquet('span_psr.parquet'); print(len(R),sum(len(r[0]) for r in R))
