// Dumps the prior engine's own selections, including the ones it silently drops. node 14_claims.mjs <prior dir> <out>
import path from 'node:path'; import fs from 'node:fs'; import {pathToFileURL} from 'node:url';
const [dir,out]=process.argv.slice(2); const {load}=await import(pathToFileURL(path.resolve(dir,'analysis/engine.mjs')));
const R=[]; for(const [k,f,G] of [['stk','lab',{cush:1.2,conv:65,rom:3,dte:5,dteMax:20,res:'skip'}],['idx','ilab',{cush:1.5,rom:2,conv:40,dte:7,dteMax:16}]]){ const E=load(path.resolve(dir,'out',f+'.json'),k),{CO,CT,SYM,EXP}=E;
  for(const r of E.select(G)){const c=CT[r[CO.ci]],x=E.exitOf(r); R.push({kind:k,d:E.D(r),sym:SYM[c.s],exp:EXP[c.e],K:c.k,ce:c.c,p0:r[CO.ltp],spot:r[CO.spot],conv:r[CO.conv],cush:r[CO.cush],rom:r[CO.rom],dte:r[CO.dte],lot:c.lot,how:x?.how??'DROPPED',roi:x?.roi??null});} }
fs.writeFileSync(out,JSON.stringify(R)); console.log(R.length);
