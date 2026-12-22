import datetime as D,os,subprocess,sys
from concurrent.futures import ThreadPoolExecutor
UA='Mozilla/5.0'; B='https://nsearchives.nseindia.com/'
def get(u,p):
    if os.path.exists(p) or os.path.exists(p+'.404'): return
    for t in range(4):
        r=subprocess.run(['curl','-s','-m','60','-A',UA,'-o',p+'.tmp','-w','%{http_code}',u],capture_output=True,text=True)
        if r.stdout=='200' and os.path.exists(p+'.tmp') and os.path.getsize(p+'.tmp')>1000: os.rename(p+'.tmp',p); return
        if r.stdout=='404': open(p+'.404','w').close(); 
        if r.stdout=='404': break
    print('MISS',r.stdout,u,flush=True)
def day(d):
    if d<D.date(2024,7,8): u=B+f"content/historical/DERIVATIVES/{d:%Y}/{d:%b}/fo{d:%d%b%Y}bhav.csv.zip".replace(f"/{d:%b}/",f"/{d:%b}/".upper()).replace(f"{d:%d%b%Y}",f"{d:%d%b%Y}".upper())
    else: u=B+f"content/fo/BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"
    get(u,f"nse/fo/{d:%Y%m%d}.zip"); get(B+f"content/indices/ind_close_all_{d:%d%m%Y}.csv",f"nse/ind/{d:%Y%m%d}.csv")
ds=[];d=D.date(2018,7,2)
while d<=D.date(2026,12,21):
    if d.weekday()<5: ds.append(d)
    d+=D.timedelta(1)
ds+= [D.date(2020,2,1),D.date(2024,1,20),D.date(2024,3,2),D.date(2024,5,18),D.date(2025,2,1)]
with ThreadPoolExecutor(6) as ex: list(ex.map(day,sorted(ds,reverse=True)))
print('DONE',flush=True)
