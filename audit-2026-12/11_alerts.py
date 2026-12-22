"""Every alert ever sent (new key in `announced`), at the price it was sent, from the alerts-state history."""
import subprocess,json,sys
repo,out=sys.argv[1:3]
def hist(f):
    cs=[l.split() for l in subprocess.run(['git','log','--reverse','--format=%H %cI','origin/alerts-state','--',f],cwd=repo,capture_output=True,text=True).stdout.splitlines()]
    p=subprocess.Popen(['git','cat-file','--batch'],cwd=repo,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    for h,t in cs:
        p.stdin.write(f'{h}:{f}\n'.encode());p.stdin.flush(); hd=p.stdout.readline().split()
        if hd[-1]==b'missing': continue
        b=p.stdout.read(int(hd[2]));p.stdout.read(1)
        try: yield t,json.loads(b)
        except Exception: pass
A=[]
for f in ['stocks-sharp.json','indices.json','stocks.json']:
    prev=None;ver=None;n=0
    for t,j in hist(f):
        n+=1; an=j.get('announced') or {}; keys=set(an.get('keys',[]) if isinstance(an.get('keys'),list) else an)
        arm = prev is None or j.get('version')!=ver
        for k in keys-(prev or set()):
            tr=(j.get('tracked') or {}).get(k); A.append(dict(feed=f[:-5],key=k,t=t,armed=arm,**{z:(tr or {}).get(z) for z in ['conviction','ltp','spot','lot','cushion','dte','credit','pop','margin']}))
        prev=(prev or set())|keys; ver=j.get('version')
    print(f,n)
json.dump(A,open(out,'w'))
