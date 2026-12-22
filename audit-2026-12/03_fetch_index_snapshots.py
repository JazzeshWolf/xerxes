import subprocess,collections
by=collections.OrderedDict()
for l in open('idxblobs.txt'):
    c,o,p=l.split(); by.setdefault(c[:10],set()).add(o)
for d,s in by.items():
    for t in range(3):
        r=subprocess.run(['git','-c','fetch.negotiationAlgorithm=noop','-c','gc.auto=0','fetch','-q','--no-tags','--no-write-fetch-head','--filter=blob:none','--stdin','origin'],input='\n'.join(s)+'\n',cwd='xhist',capture_output=True,text=True)
        if r.returncode==0: break
    else: print('FAIL',d,r.stderr[-200:],flush=True)
    print(d,len(s),flush=True)
