import subprocess,re,json
url="repos/JazzeshWolf/xerxes/activity?ref=refs/heads/stocks-data&per_page=100"
out=[]
for i in range(80):
    r=subprocess.run(["gh","api","-i",url],capture_output=True,text=True).stdout
    h,b=r.replace('\r','').split('\n\n',1); a=json.loads(b)
    if not isinstance(a,list) or not a: break
    out+=[(x['timestamp'],x['after'],x['before'],x['activity_type']) for x in a]
    m=re.search(r'<https://api.github.com/([^>]+)>; rel="next"',h)
    if not m: break
    url=m.group(1)
json.dump(out,open('stockpushes.json','w')); print(len(out),out[0][0],out[-1][0])
