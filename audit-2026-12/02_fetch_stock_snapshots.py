import json,subprocess,collections,sys
a=json.load(open('stockpushes.json'))[::-1]
by=collections.OrderedDict()
for x in a: by.setdefault(x[0][:10],[]).append(x[1])
for d,s in by.items():
    for i in range(0,len(s),20):
        for t in range(3):
            r=subprocess.run(['git','-c','fetch.negotiationAlgorithm=noop','-c','gc.auto=0','fetch','-q','--no-tags','--depth','1','origin']+s[i:i+20],cwd='shist',capture_output=True,text=True)
            if r.returncode==0: break
        else: print('FAIL',d,i,r.stderr[-200:],flush=True)
    print(d,len(s),flush=True)
