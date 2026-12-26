// node ask.mjs BASE questions.txt SHARD SHARDS : asks as the sample company's owner and prints everything said
import fs from 'node:fs';import http from 'node:http';
// fetch gives up after five minutes, and a slow computer can take longer
const post=(u,h,b)=>new Promise((ok,no)=>{const r=http.request(u,{method:'POST',headers:h},a=>{let t='';a.setEncoding('utf8');a.on('data',x=>t+=x);a.on('end',()=>ok({status:a.statusCode,json:()=>JSON.parse(t)}))});r.on('error',no);r.end(b)});
const [,,BASE,F,S,N]=process.argv, qs=fs.readFileSync(F,'utf8').trim().split('\n').map((q,i)=>[i+1,q]).filter(([i])=>i%+N===+S%+N);
const s=await fetch(`${BASE}/api/try`,{method:'POST',headers:{'content-type':'application/json'},body:'{"role":"owner"}'}),ck=(s.headers.get('set-cookie')??'').match(/sh_session=([^;]+)/)?.[1],H={cookie:`sh_session=${ck}`,'content-type':'application/json',origin:BASE};
const m=await (await fetch(`${BASE}/api/ops/meta`,{headers:H})).json();console.log('SCORE',JSON.stringify({ready:m.ai,company:m.company?.name}));
for(const [i,q] of qs){const t=Date.now();try{const r=await post(`${BASE}/api/ask`,H,JSON.stringify({question:q})),d=await r.json();console.log('SCORE',JSON.stringify({i,q,s:Math.round((Date.now()-t)/1000),status:r.status,error:d.error,unconfirmed:d.unconfirmed,answer:d.answer,table:d.card?.table?.rows,used:(d.evidence??[]).map(e=>`${e.tool}${JSON.stringify(e.input)}`)}))}catch(e){console.log('SCORE',JSON.stringify({i,q,s:Math.round((Date.now()-t)/1000),error:String(e.cause??e)}))}}
