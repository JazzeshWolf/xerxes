// Every published snapshot -> compact per-day files.  node 08_extract_live.mjs <dataDir> <stk|idx> <worker> <workers>
//  stk: cand = each run's displayed list; path = quotes of every contract displayed on ANY run (needs displayed.json from pass 1)
import fs from 'node:fs'; import path from 'node:path'; import {spawn} from 'node:child_process';
const [dir,kind,w,W,pass]=process.argv.slice(2);
class Cat{ constructor(cwd){this.p=spawn('git',['cat-file','--batch'],{cwd,env:{...process.env,GIT_NO_LAZY_FETCH:'1'}}); this.buf=[];this.len=0;this.q=[];this.p.stdout.on('data',d=>{this.buf.push(d);this.len+=d.length;this.pump();});}
  get(o){return new Promise(r=>{this.q.push({r,need:null});this.p.stdin.write(o+'\n');});}
  pump(){ while(this.q.length){ const h=this.q[0]; if(h.need==null){ let b=this.buf.length>1?Buffer.concat(this.buf):this.buf[0]; if(!b) return; this.buf=[b]; const i=b.indexOf(10); if(i<0) return; const s=b.subarray(0,i).toString(); this.buf=[b.subarray(i+1)]; this.len=b.length-i-1; if(s.endsWith('missing')){this.q.shift();h.r(null);continue;} h.need=+s.split(' ')[2]; }
    if(this.len<h.need+1) return; const b=this.buf.length>1?Buffer.concat(this.buf):this.buf[0]; const out=Buffer.from(b.subarray(0,h.need)); this.buf=[b.subarray(h.need+1)]; this.len=b.length-h.need-1; this.q.shift(); h.r(out);} } }
const J=(b)=>{try{return JSON.parse(b.toString());}catch{return null;}};
const C=(c)=>[c.strike,c.type==='CE'?1:0,c.ltp,c.bid??null,c.ask??null,c.volume??null,c.oiLots??null,c.conviction??null,c.cushionSigmaF??null,c.cushionSigma??null,c.pProfit??null,c.edgePct??null,c.iv??null,c.delta??null,c.tailReliance??null];
fs.mkdirSync(path.join(dir,'live'),{recursive:true});
if(kind==='idx'){ const by={}; for(const l of fs.readFileSync(path.join(dir,'idxblobs.txt'),'utf8').trim().split('\n')){const [t,o,p]=l.split(' '); (by[t.slice(0,10)]??=[]).push([t,o,p.match(/(\w+)\.json/)[1].toUpperCase()]);}
  const cat=new Cat(path.join(dir,'xhist')); const ds=Object.keys(by).sort();
  for(let i=+w;i<ds.length;i+=+W){ const f=path.join(dir,'live','idx-'+ds[i]+'.json'); if(fs.existsSync(f)) continue; const out=[]; let miss=0;
    for(const [t,o,s] of by[ds[i]]){ const b=await cat.get(o); if(!b){miss++;continue;} const j=J(b); if(!j?.expiries) continue; const spot=j.spot?.price; const e={};
      for(const [k,x] of Object.entries(j.expiries)){ const d=x.date??k; if(x.dte>50) continue; e[d]={dte:x.dte,lot:x.lotSize??j.lotSize,c:(x.candidates??[]).map(C),q:(x.chain??[]).filter(z=>(z.type==='CE'?z.strike>spot*.985:z.strike<spot*1.015)&&z.ltp>0).map(z=>[z.strike,z.type==='CE'?1:0,z.ltp,z.bid??null,z.ask??null,z.volume??0])}; }
      out.push({t:j.asOf,s,stale:!!j.stale,spot,vix:j.vix?.value,e}); }
    fs.writeFileSync(f,JSON.stringify(out)); if(miss) console.log(ds[i],'missing',miss); } }
else { const P=JSON.parse(fs.readFileSync(path.join(dir,'stockpushes.json'))).reverse(); const by={}; for(const x of P)(by[x[0].slice(0,10)]??=[]).push(x[1]);
  const cat=new Cat(path.join(dir,'shist')); const ds=Object.keys(by).sort(); const want=pass==='path'?JSON.parse(fs.readFileSync(path.join(dir,'displayed.json'))):null;
  for(let i=+w;i<ds.length;i+=+W){ const f=path.join(dir,'live',(want?'path-':'cand-')+ds[i]+'.json'); if(fs.existsSync(f)) continue; const out=[]; let miss=0;
    for(const h of by[ds[i]]){ if(!want){ const b=await cat.get(h+':candidates.json'); if(!b){miss++;continue;} const j=J(b); if(!j) continue; const c=[];
        for(const x of j.expiries??[{candidates:j.candidates}]) for(const r of x.candidates??[]) c.push([r.symbol,r.expiry??x.date,r.dte,r.lot,...C(r),r.creditPerLot,r.nextResults,r.margin??null,r.marginLot??null,r.romReal??null]); out.push({h,t:j.asOf,c}); }
      else { const day={}; const syms=Object.keys(want).filter(s=>want[s].some(z=>z[0]>=ds[i])); const bs=await Promise.all(syms.map(s=>cat.get(`${h}:${s.replace(/[^A-Za-z0-9]/g,'_')}.json`)));
        const rec={h,s:{}}; bs.forEach((b,k)=>{ if(!b) return; const j=J(b); if(!j) return; const s=syms[k]; const q=[]; for(const [e,K,T] of want[s]){ if(e<ds[i]) continue; const x=j.expiries?.[e]; const z=x?.chain?.find(z=>z.strike===K&&(z.type==='CE'?1:0)===T); if(z) q.push([e,K,T,z.ltp,z.bid??null,z.ask??null,z.volume??0]); }
          rec.s[s]=[j.quotedAt??j.asOf,j.spot?.price,q,(j.events??[]).filter(z=>z.date&&z.kind==='Results').map(z=>z.date),j.stale?1:0]; }); out.push(rec); } }
    fs.writeFileSync(f,JSON.stringify(out)); if(miss) console.log(ds[i],'missing',miss); } }
process.exit(0);
