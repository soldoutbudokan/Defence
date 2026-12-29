#!/bin/bash
# match.sh deals-per-shard shards pack samples ms [skill] [seedbase]
for i in $(seq 1 $2); do node vsold.mjs $1 $((i + ${7:-0})) $3 $4 $5 ${6:-hardest} > /tmp/m$i.$$ & done; wait
cat /tmp/m*.$$ | node -e '
let n=0,s=0,q=0,by={},t=[0,0,0];for(const l of require("fs").readFileSync(0,"utf8").trim().split("\n")){const r=JSON.parse(l);n+=r.n;s+=r.sum;q+=r.sq;t[0]=r.tNew;t[1]=Math.max(t[1],r.worst);t[2]=r.tOld;for(const k in r.by){by[k]=by[k]||[0,0];by[k][0]+=r.by[k][0];by[k][1]+=r.by[k][1]}}
const m=s/n;console.log("new - old, points/hand/player:",m.toFixed(3),"+/-",Math.sqrt((q/n-m*m)/n).toFixed(3),"deals x2:",n,"| ms new",t[0].toFixed(0),"worst",t[1].toFixed(0),"old",t[2].toFixed(0));for(const w of ["new","old"])console.log(w,Object.keys(by).filter(k=>k.startsWith(w)).map(k=>k.slice(4)+" "+by[k][0]+" "+(by[k][1]/by[k][0]).toFixed(1)).join(", "))'
rm -f /tmp/m*.$$
