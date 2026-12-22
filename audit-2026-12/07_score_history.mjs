// Runs the LIVE scorer (analytics.mjs, untouched) on inputs rebuilt from the exchange files.
//   node 07_score_history.mjs <dataDir> <analytics.mjs> <worker> <workers>
// Mirrors build-stocks.mjs / build-data.mjs step by step. Not available in history: bid/ask, results dates.
import fs from 'node:fs'; import path from 'node:path'; import {pathToFileURL} from 'node:url';
const [dir,an,w,W]=process.argv.slice(2); const A=await import(pathToFileURL(path.resolve(an)));
const S=JSON.parse(fs.readFileSync(path.join(dir,'series.json')));
const IDX=new Set(['NIFTY','BANKNIFTY']); const pos={}; for(const k in S){pos[k]=new Map(S[k].map((r,i)=>[r[0],i]));}
fs.mkdirSync(path.join(dir,'out'),{recursive:true});
const days=fs.readdirSync(path.join(dir,'in')).map(f=>f.slice(0,8)).sort();
const iso=(d)=>`${String(d).slice(0,4)}-${String(d).slice(4,6)}-${String(d).slice(6,8)}`;
const dd=(a,b)=>Math.round((Date.parse(iso(b))-Date.parse(iso(a)))/864e5);
const ivf=(d)=>path.join(dir,'iv',d+'.json');
for(let i=0;i<days.length;i++){ if(i%W!=w) continue; const d=days[i],outf=path.join(dir,'out',d+'.json'); if(fs.existsSync(outf)) continue;
  const J=JSON.parse(fs.readFileSync(path.join(dir,'in',d+'.json')));
  const vp=pos.VIX.get(d), vix=vp==null?[]:S.VIX.slice(Math.max(0,vp-80),vp+1).map(r=>r[1]);
  const res=[]; const liq={0:[],1:[]};
  for(const sym in J){ const isI=IDX.has(sym), x=J[sym], p=pos[sym].get(d); if(p==null||p<25) continue; const spot=x.spot;
    const ser=S[sym].slice(Math.max(0,p-(isI?270:250)),p+1), k=spot/ser.at(-1)[4];
    const ohlc=ser.map(r=>({t:r[0],o:r[1]*k,h:r[2]*k,l:r[3]*k,c:r[4]*k})), closes=ohlc.map(b=>b.c);
    const gap=isI?null:A.gapProfile(ohlc,60), rets=A.dailyLogReturns(ohlc), blocks=[];
    const es=Object.keys(x.e).sort();
    for(const e of es){ const dte=dd(d,e), t=dte/365, lot=x.e[e].lot;
      const chain=x.e[e].r.map(([K,ty,c,oi,doi,v])=>{const type=ty?'CE':'PE'; const iv=v>0?A.impliedVol(c,spot,K,t,type):null;
        return {strike:K,type,ltp:c,iv,oi,prevOi:oi-doi,volume:v,bid:null,ask:null,delta:iv?A.bsDelta(spot,K,t,iv,type):null};});
      const atmIv=A.atmIv(chain,spot,t), st=A.straddlePrice(chain,spot), em=st??(atmIv!=null?spot*atmIv*Math.sqrt(t):null);
      const fc=A.forecastVol(ohlc,dte,isI?{inflateGaps:false}:{}), sf=fc?.sigma??null;
      const cand=A.sellCandidates(chain,spot,t,em,{maxDelta:.25,minPremium:Math.max(isI?2:1,spot*.0004),lotSize:lot,quote:isI?A.INDEX_SELL_OPTS.quote:{}});
      const v=A.directionScore({closes,vixHistory:vix,pcrOi:A.pcr(chain).oi,maxPainStrike:A.maxPain(chain),spot,expectedMove:em,flow:A.oiFlow(chain),skew:A.ivSkew(chain,spot),basisPts:x.fut[0]-spot});
      blocks.push({e,dte,t,lot,chain,atmIv,sf,cand,v,smirk:A.putSmirk(chain,spot)}); }
    if(!blocks.length) continue;
    const term=blocks.length>1?A.termStructure(blocks[0].atmIv,blocks[1].atmIv,blocks[0].dte,blocks[1].dte):null;
    blocks.forEach((b,bi)=>{ if(!isI&&bi<2){b.liq=A.liquidityScore(b.chain,b.lot,0); if(b.liq>0) liq[bi].push(b.liq);}
      if(b.dte>45||b.dte<1) return;
      const sample=b.sf>0?A.terminalSample(rets,A.tradingDaysTo(b.dte),b.sf):null, mu=A.driftFromVerdict(b.v); const by=new Map(b.chain.map(o=>[o.type+o.strike,o]));
      b.cand.forEach((c,rank)=>{ const conv=A.sellConviction({...(isI?A.INDEX_SELL_OPTS:{}),type:c.type,strike:c.strike,ltp:c.mark,iv:c.iv,oi:c.oi,volume:c.volume,
          quote:{quality:c.quoteQuality,spreadPct:null,oiLots:c.oiLots,volume:c.volume},lotSize:b.lot,spot,t:b.t,sigmaForecast:b.sf,mu,verdict:b.v,ivRank:null,gap,term,smirk:b.smirk,sample});
        if(!conv) return; const f=Object.fromEntries(conv.factors.map(z=>[z.key,z.s]));
        res.push([sym,+b.e,b.dte,c.strike,c.type==='CE'?1:0,c.ltp,spot,b.lot,conv.conviction,conv.cushionSigmaF,conv.pProfit,conv.edgePct,c.iv,b.sf,b.atmIv,c.delta,c.volume,c.oiLots,b.v.score,conv.tailReliance,rank,bi,b.liq??0,f.edge,f.vrp,f.direction,f.cushion,f.survival,f.liquidity,term?.slopePts??null]); }); });
  }
  for(const s of [0,1]) liq[s].sort((a,b)=>a-b);
  for(const r of res){ const a=liq[r[21]]; r.push(r[22]>0&&a?.length?+(a.filter(v=>v<=r[22]).length/a.length).toFixed(3):1); }
  fs.writeFileSync(outf,JSON.stringify(res));
}
console.log('worker',w,'done');
