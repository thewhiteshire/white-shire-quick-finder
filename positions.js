/* One-off helper (11 Nov 2026): find exact map positions for White Shire listings.
   Runs in the owner's browser. Sends only business names and addresses to
   OpenStreetMap (Nominatim), one request at a time, at most one per second,
   and saves progress on this device so it can be resumed. The owner downloads
   the results and Claude writes them into the Wix listings. */
(()=>{'use strict';
const $=id=>document.getElementById(id);
const KEY='wsFinderPositionsJob.v1';
const SKIP=new Set(['highway','place','boundary','landuse','railway','waterway','natural']);
const TYPES=new Set(['pub','coffee','shop','see','family']);
const coordOK=(a,o)=>Number.isFinite(a)&&Number.isFinite(o)&&a>49&&a<61&&o>-9&&o<3;
const hav=(a,b,c,d)=>{const p=Math.PI/180,R=3958.7613,x=(c-a)*p,y=(d-b)*p;return 2*R*Math.asin(Math.sqrt(Math.sin(x/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin(y/2)**2))};
const normalPC=s=>String(s||'').toUpperCase().replace(/\s+/g,'');
const fullPC=s=>/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(normalPC(s));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let job=null,running=false;
function load(){try{return JSON.parse(localStorage.getItem(KEY)||'null');}catch{return null;}}
function save(){try{localStorage.setItem(KEY,JSON.stringify(job));}catch{}}
function show(text){$('status').textContent=text;}
function progress(){
 if(!job)return;
 const done=job.items.filter(x=>x.done).length,total=job.items.length;
 const found=job.items.filter(x=>x.a!=null).length;
 $('bar').style.width=(total?Math.round(done/total*100):0)+'%';
 $('counts').textContent=done+' of '+total+' checked · '+found+' exact positions found · '+(done-found)+' left on postcode';
 $('download').disabled=done===0;
}
function queries(x){
 const name=String(x.n||'').trim(),town=String(x.w||'').trim(),pc=String(x.p||'').trim();
 let addr=String(x.r||'').trim();
 if(pc)addr=addr.replace(new RegExp(pc.replace(/\s+/g,'\\s*'),'i'),'').replace(/[,\s]+$/,'').trim();
 const list=[];
 if(name&&(town||addr))list.push(name+', '+(town||addr));
 if(addr&&/\d|road|street|lane|avenue|terrace|promenade|place|square|parade|row|way|park|green|hill|gate/i.test(addr))list.push(town&&!addr.toLowerCase().includes(town.toLowerCase())?addr+', '+town:addr);
 return [...new Set(list)].slice(0,2);
}
async function build(){
 show('Getting the listings…');
 const [catR,prevR]=await Promise.all([fetch('/api/catalog',{cache:'no-store'}),fetch('/data/preview.json')]);
 if(!catR.ok)throw Error('The live listings did not load. Try again in a minute.');
 const cat=await catR.json();const prev=prevR.ok?await prevR.json():{};
 const geo=Object.assign({},prev.geo||{});
 const items=(cat.items||[]).filter(x=>TYPES.has(x.t)&&/^(directory|curated|free|coffee)-/.test(x.id||'')&&!x.exact&&fullPC(x.p)&&!(x.id.startsWith('coffee-')&&coordOK(x.a,x.o)));
 const need=[...new Set(items.map(x=>normalPC(x.p)).filter(p=>!geo[p]))];
 for(let i=0;i<need.length;i+=300){
  show('Getting postcode areas… '+Math.min(i+300,need.length)+' of '+need.length);
  try{const r=await fetch('/api/live-postcodes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({postcodes:need.slice(i,i+300)})});
   if(r.ok){const j=await r.json();Object.assign(geo,j.geo||{});}}catch{}
 }
 job={started:new Date().toISOString(),items:items.map(x=>{const g=geo[normalPC(x.p)];return {id:x.id,n:x.n,w:x.w||'',p:x.p,r:x.r||'',pa:g?g[0]:null,po:g?g[1]:null,done:false,a:null,o:null,how:''};})};
 save();
}
async function lookup(item){
 if(item.pa==null){item.done=true;return;}
 for(const q of queries(item)){
  let tries=0;
  while(true){
   const r=await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&countrycodes=gb&q='+encodeURIComponent(q),{headers:{'Accept-Language':'en-GB'}}).catch(()=>null);
   await sleep(1100);
   if(r&&r.ok){
    const hits=await r.json().catch(()=>[]);
    for(const hit of Array.isArray(hits)?hits:[]){
     const a=Number(hit.lat),o=Number(hit.lon);
     if(!coordOK(a,o)||SKIP.has(hit.category))continue;
     if(hav(item.pa,item.po,a,o)>0.93)continue;
     item.a=Math.round(a*1e6)/1e6;item.o=Math.round(o*1e6)/1e6;item.how=q===queries(item)[0]?'name':'address';
     item.done=true;return;
    }
    break;
   }
   if(++tries>=3){show('OpenStreetMap is busy. Waiting a minute…');await sleep(60000);tries=0;}
   else await sleep(5000);
  }
 }
 item.done=true;
}
async function run(){
 if(running)return;running=true;$('start').disabled=true;
 try{
  job=load();
  // A finished run starts a fresh one: only listings without a saved exact position are checked.
  if(!job||!Array.isArray(job.items)||!job.items.length||job.items.every(x=>x.done))await build();
  progress();
  for(const item of job.items){
   if(item.done)continue;
   show('Checking: '+item.n+(item.w?', '+item.w:''));
   await lookup(item);save();progress();
  }
  show('Finished. Press “Download the results”.');
 }catch(e){show(String(e.message||e));$('start').disabled=false;}
 finally{running=false;}
}
function download(){
 if(!job)return;
 const found=job.items.filter(x=>x.a!=null).map(x=>({id:x.id,name:x.n,town:x.w,postcode:x.p,lat:x.a,lng:x.o,how:x.how}));
 const out={made:new Date().toISOString(),checked:job.items.filter(x=>x.done).length,total:job.items.length,found};
 const blob=new Blob([JSON.stringify(out,null,1)],{type:'application/json'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='white-shire-exact-positions.json';
 document.body.append(a);a.click();a.remove();
}
$('start').addEventListener('click',run);
$('download').addEventListener('click',download);
job=load();if(job){progress();if(job.items.every(x=>x.done))show('Finished. Press “Download the results”.');else show('Ready to carry on.');}
})();
