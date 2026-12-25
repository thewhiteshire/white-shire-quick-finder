/* The White Shire Quick Finder. Real listings only; live Wix CMS with clearly labelled saved-data fallback. */
(()=>{'use strict';
const $$=(s,root=document)=>[...root.querySelectorAll(s)];
const $=id=>document.getElementById(id);
const BASE='https://www.thewhiteshire.co.uk';
const state={externalItems:[],externalStatus:'',externalCache:new Map(),items:[],geo:{},towns:{},mode:'loading',blogStatus:'',unavailableCollections:[],hubs:[],lat:null,lng:null,locName:'',radius:5,intent:'',lastQuery:'',recent:[],status:'',permissionAsked:false,requestNumber:0,locationSource:'',locationSavedAt:0,locationPrompted:false,pendingQuery:''};
const log=$('conversation'),form=$('chat-form'),chat=$('chat-input'),place=$('place-input'),status=$('data-status');
const kmToMiles=0.621371;
const today=()=>new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).reduce((o,x)=>(o[x.type]=x.value,o),{});
const londonToday=()=>{const d=today();return `${d.year}-${d.month}-${d.day}`};
const dateFmt=v=>{if(!v)return '';const d=new Date(v+'T12:00:00Z');return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'Europe/London'}).format(d)};
const normalPC=s=>String(s||'').toUpperCase().replace(/\s+/g,'');
const fullPC=s=>/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(normalPC(s));
const coordOK=(a,o)=>Number.isFinite(a)&&Number.isFinite(o)&&a>49&&a<61&&o>-9&&o<3;
const hav=(a,b,c,d)=>{const p=Math.PI/180,R=3958.7613,x=(c-a)*p,y=(d-b)*p;return 2*R*Math.asin(Math.sqrt(Math.sin(x/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin(y/2)**2))};
const el=(tag,cls,content)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(content!=null)node.textContent=content;return node};
const safeLink=x=>{if(!String(x||'').trim())return '';try{const u=new URL(x,BASE);return u.protocol==='https:'&&['www.thewhiteshire.co.uk','thewhiteshire.co.uk','ackworth-mystery-walk.pages.dev','scarborough-mystery-walk.pages.dev'].includes(u.hostname)||u.protocol==='https:'&&u.hostname==='white-shire-mystery-walks.sparkling-smoke-0c70.workers.dev'||u.protocol==='https:'&&u.origin===BASE||u.protocol==='https:'&&u.hostname.endsWith('.komoot.com')||u.protocol==='https:'&&u.hostname==='www.komoot.com'?u.href:''}catch{return ''}};
const safeExternal=x=>{try{const u=new URL(String(x||'').startsWith('/')?BASE+x:x);return u.protocol==='https:'&&!u.username&&!u.password?u.href:''}catch{return ''}};
// Scroll inside the chat pane only. Never animate the entire phone page or jerk the
// user to the bottom of a multi-card answer.
let pendingScroll=false;
const scroll=()=>{if(pendingScroll)return;pendingScroll=true;requestAnimationFrame(()=>{pendingScroll=false;if(window.matchMedia('(max-width:700px)').matches){return;}log.scrollTop=log.scrollHeight;});};
// Put the newest result at the top of the visible screen on phones AND desktops.
// Previous searches are cleared by ask(), so there is no hidden answer below older cards.
function revealAnswer(start){
  if(!start)return;
  requestAnimationFrame(()=>{
    if(!start.isConnected)return;
    start.scrollIntoView({block:'start',behavior:'instant'});
  });
}

function say(content,who='assistant'){const wrap=el('div','message '+(who==='user'?'user-message':'assistant-message'));if(who!=='user')wrap.append(el('div','assistant-icon','✳'));const bubble=el('div','message-body');const p=el('p','',content);bubble.append(p);wrap.append(bubble);log.append(wrap);scroll();return wrap;}
function warning(txt){const d=el('div','notice',txt);log.append(d);}
function typing(){const m=el('div','message assistant-message');m.id='typing';m.append(el('div','assistant-icon','✳'));const b=el('div','message-body');const dots=el('div','loading-row');for(let i=0;i<3;i++)dots.append(el('i'));b.append(dots);m.append(b);log.append(m);scroll();}
function setStatus(label,kind){status.textContent=label;status.classList.toggle('warn',kind==='warn');}
function isFoodStandardsLink(label,link){
  if (/\b(?:food\s+standards\s+agency|food\s+hygiene(?:\s+rating)?|fsa\s+(?:rating|link))\b/i.test(String(label||'')))return true;
  try{
    const hostname=new URL(String(link||''),BASE).hostname.toLowerCase().replace(/\.+$/,'');
    return hostname==='food.gov.uk'||hostname.endsWith('.food.gov.uk');
  }catch{return false;}
}
function addLink(container,label,link){
  if(!link||!label||isFoodStandardsLink(label,link))return;
  const a=el('a','',label);
  a.href=link;
  a.target='_blank';
  a.rel='noopener noreferrer';
  container.append(a);
}
// Town spelling tolerance: never silently guess a postcode or a different place.
// One letter missing, added or wrong, or an adjacent pair swapped, is accepted
// only when exactly one known Yorkshire place matches. Ties need a user choice.
const normalTown=s=>String(s||'').normalize('NFKD').toLowerCase()
  .replace(/[\u0300-\u036f]/g,'').replace(/[’']/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ')
  .replace(/^the\s+/,'');
function townDistance(a,b,limit=1){
  a=normalTown(a).replace(/ /g,'');b=normalTown(b).replace(/ /g,'');
  if(Math.abs(a.length-b.length)>limit)return limit+1;
  const n=a.length,m=b.length, rows=[Array.from({length:m+1},(_,i)=>i)];
  for(let i=1;i<=n;i++){
    const row=[i],prev=rows[i-1],before=rows[i-2];
    for(let j=1;j<=m;j++){
      let d=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+Number(a[i-1]!==b[j-1]));
      if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])d=Math.min(d,before[j-2]+1);
      row.push(d);
    }
    rows.push(row);
  }
  return rows[n][m];
}
function townMatches(name){
  const s=normalTown(name);if(!s||s.replace(/ /g,'').length<3||/\d/.test(s))return [];
  const valid=Object.entries(state.towns).filter(([,point])=>coordOK(point?.[0],point?.[1]));
  const exact=valid.filter(([town])=>normalTown(town)===s);
  if(exact.length)return exact.map(([town,point])=>({name:town,lat:point[0],lng:point[1],distance:0}));
  // No fuzzy matching for place strings shorter than four letters.
  if(s.replace(/ /g,'').length<4)return [];
  return valid.map(([town,point])=>({name:town,lat:point[0],lng:point[1],distance:townDistance(s,town)}))
    .filter(x=>x.distance===1).sort((a,b)=>a.name.localeCompare(b.name));
}
function findTown(name){const hit=townMatches(name).find(x=>x.distance===0);return hit?{name:hit.name,lat:hit.lat,lng:hit.lng}:null;}
function uniqueTownCorrection(name){const matches=townMatches(name);return matches.length===1&&matches[0].distance===1
  ?{name:matches[0].name,lat:matches[0].lat,lng:matches[0].lng,correctedFrom:String(name).trim()}:null;}
let serverTownSuggestions=[];
function townSuggestions(value){const local=townMatches(value);return [...new Set([...local.map(x=>x.name),...serverTownSuggestions])].slice(0,5);}

function phraseTown(s){const names=Object.keys(state.towns).filter(x=>x.length>2).sort((a,b)=>b.length-a.length);for(const town of names){const re=new RegExp('(^|[^a-z])'+town.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[^a-z])','i');if(re.test(s)){return findTown(town)}}return null;}
function centroidFromOutcode(input){const v=normalPC(input);if(!/^[A-Z]{1,2}\d[A-Z\d]?$/.test(v))return null;const points=Object.entries(state.geo).filter(([pc])=>pc.startsWith(v)&&pc.length>v.length+2).map(([,a])=>a).filter(p=>coordOK(p?.[0],p?.[1]));if(!points.length)return null;return {name:input.toUpperCase(),lat:points.reduce((s,p)=>s+p[0],0)/points.length,lng:points.reduce((s,p)=>s+p[1],0)/points.length};}
async function locationFromString(s){const value=String(s||'').trim();if(!value)return null;const pc=normalPC(value);if(fullPC(pc)){
  const cached=state.geo[pc];if(cached&&coordOK(cached[0],cached[1]))return {name:value.toUpperCase(),lat:cached[0],lng:cached[1]};
  try{const r=await fetch('/api/postcode?code='+encodeURIComponent(pc));const d=await r.json();if(r.ok&&coordOK(d.lat,d.lng))return {name:d.postcode||value,lat:d.lat,lng:d.lng};}catch{}return null;
}
// First use our known Yorkshire directory. For any other town or village,
// use the OS Open Names places catalogue through our cached server endpoint.
// This is a *place centre*, never an attraction or walking route starting point.
serverTownSuggestions=[];
const exact=findTown(value)||centroidFromOutcode(value)||phraseTown(value);
if(exact)return exact;
// Most misspellings of our established Yorkshire towns can be corrected
// immediately, without an internet request. Never guess if more than one fits.
const suggestion=uniqueTownCorrection(value);
if(suggestion)return suggestion;
if(value.length<3||value.length>75||/[0-9]/.test(value))return null;
try{
  const r=await fetch('/api/place?name='+encodeURIComponent(value),{cache:'no-store',signal:AbortSignal.timeout(7500)});
  const d=await r.json();
  if(Array.isArray(d.suggestions))serverTownSuggestions=d.suggestions.filter(x=>typeof x==='string').slice(0,5);
  if(r.ok&&coordOK(d.lat,d.lng)&&d.name){
    state.towns[d.name]=[d.lat,d.lng];
    // Newly looked-up towns must also position previously unlocated saved items.
    // This is still a town-area location, never a GPS walk start.
    if(Array.isArray(state.items)&&state.items.length)state.items=decorate(state.items);
    return {name:d.name,lat:d.lat,lng:d.lng,approxPlace:true,correctedFrom:d.correctedFrom||''};
  }
}catch(e){console.warn('Place search unavailable',e?.message||e);}
return null;
}
function locationFromMessage(s){
 const pc=String(s||'').match(/\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/i);
 if(pc)return pc[0];
 const match=phraseTown(s);if(match)return match.name;
 // Let visitors say 'walks in Pickering' or 'coffee near Thornton le Dale'
 // even when that village is not one of the saved 129 place-name centres.
 // The place still has to pass the exact OS Yorkshire-place lookup.
 const m=String(s||'').match(/\b(?:in|near|around|at)\s+([a-z][a-z\s'’.-]{2,65})\s*[?.!]*$/i);
 if(!m)return '';
 const candidate=m[1].trim().replace(/\s+(?:today|tomorrow|this weekend|next weekend)$/i,'').trim();
 return /^(?:me|my|here|us|nearby|the area|the town|home|this weekend)$/i.test(candidate)?'':candidate;
}
function detectIntent(s){const q=s.toLowerCase();if(/\b(hotels?|places? to stay|somewhere to stay|stay overnight|overnight stay|accommodation|bed and breakfast|b\s*&\s*b|guest houses?|guesthouses?|lodgings?)\b/i.test(q))return 'stay';if(/\b(coffee|coffees|café|cafés|cafe|cafes|caff|tea ?rooms?|tea ?shops?|cuppa|cuppas|cup of tea|brew|cakes?|scones?|afternoon tea|breakfast|brunch|americano|latte|espresso|flat white|roaster)\b/i.test(q))return 'coffee';if(/\b(pub|pubs|pint|pints|ale|beer|bar lunch)\b/i.test(q))return 'pub';if(/\b(walk|walks|walking|trail|trails|hike|hiking|stroll|circular|footpath|woodland)\b/i.test(q))return 'walk';if(/\b(entertainment|live music|live bands?|gigs?|comedy|comedians?|stand.?up|tribute acts?|tributes?|concerts?|djs?|open mic|karaoke|theatre|theater|panto|pantomime|music night)\b/i.test(q))return 'entertainment';if(/\b(what.s on|event|events|firework|bonfire|festival|gig|live music|this weekend|tonight)\b/i.test(q))return 'event';if(/\b(kids|children|grandchildren|grandkids|family|playground|family day|family fun)\b/i.test(q))return 'family';if(/\b(shop|shops|shopping|market|markets|gift|gifts|giftshop|giftshops|present|presents|souvenir|souvenirs|high street|town centre)\b/i.test(q))return 'shop';const placeName=phraseTown(q)?.name?.toLowerCase();const heritageText=placeName?q.split(placeName).join(' '):q;if(/\b(heritage|historic(?:al)?(?:\s+(?:sites?|places?|buildings?|landmarks?))?|history|museums?|church(?:es)?|chapels?|cathedrals?|town halls?|castles?|battlefields?|scheduled monuments?|monuments?|historic parks?|historic gardens?|listed buildings?|abbeys?|prior(?:y|ies)|folklore)\b/i.test(heritageText))return 'heritage';if(/\b(places to visit|things to do|attraction|attractions|sightseeing|explore|visit)\b/i.test(q))return 'see';if(/\b(outdoor seating|dog friendly|outdoors|nearby|close|something else|another one|more options|more|closer|further|same area)\b/i.test(q)||(/\b(in|near|around|at)\b/i.test(q)&&Boolean(phraseTown(q))))return state.intent||'';return ''; }
function eventWindow(q){const now=londonToday();let a=now,b=now;if(/weekend/i.test(q)){const date=new Date(now+'T12:00:00Z'),day=date.getUTCDay();
  // A Sunday 'this weekend' search is for the Sunday that is still happening,
  // NOT next Saturday. 'Next weekend' always means the following weekend.
  if(/next weekend/i.test(q)){
    const daysToNextSaturday=(6-day+7)%7 || 7;
    date.setUTCDate(date.getUTCDate()+daysToNextSaturday);
  }else if(day===0){a=b=now;return {a,b};}
  else if(day===6){a=now;date.setUTCDate(date.getUTCDate()+1);b=date.toISOString().slice(0,10);return {a,b};}
  else date.setUTCDate(date.getUTCDate()+(6-day));
  a=date.toISOString().slice(0,10);date.setUTCDate(date.getUTCDate()+1);b=date.toISOString().slice(0,10);}else if(/tomorrow/i.test(q)){const dt=new Date(now+'T12:00:00Z');dt.setUTCDate(dt.getUTCDate()+1);a=b=dt.toISOString().slice(0,10);}else if(!/today|tonight/i.test(q)){const dt=new Date(now+'T12:00:00Z');dt.setUTCDate(dt.getUTCDate()+14);b=dt.toISOString().slice(0,10);}return {a,b};}
// Evidence comes from the published category or description. A park is not family-friendly or a walk merely for being a park.
const FAMILY_EVIDENCE=/\b(playgrounds?|play areas?|play parks?|play facilities|family[- ]friendly|family activit\w+|family (?:films?|screenings?|days?|park|story)|children'?s (?:facilities|activities|trail)|activities for children)\b/i;
const WALK_EVIDENCE=/\b(walking (?:routes?|trails?)|(?:scenic|woodland|lakeside|coastal) walks?|popular for walks|coastal walking|walks beside|with walking|trails)\b/i;
const WALK_PLACE=/\b(park|nature reserve|wetlands?|woodlands?|gardens?|rocks|stray)\b/i;
// Entertainment venues must show real evidence of live entertainment in their own
// listing (live music, comedy, shows...). Arcades, escape rooms, bowling and similar
// are not 'entertainment' in this sense, even when filed under that category.
const LIVE_EVIDENCE=/\b(live music|live bands?|live entertainment|live acts?|gigs?|comedy|comedians?|stand.?up|theatres?|theaters?|concerts?|show ?bar|music (?:venue|bar|nights?)|djs?|karaoke|open mic|tribute|cabaret|nightclub|club nights?|events? venue|entertainment venue|performances?|bands|drag)\b/i;
const NOT_LIVE=/\b(amusements?|arcades?|escape rooms?|escape games?|bowling|soft play|gaming|video games?|bingo|crazy golf|mini golf|trampolin\w*)\b/i;
function categoryMatches(x,intent){if(intent==='entertainment'){if(x.t==='event')return x.ent===true&&state.mode==='live';if(x.t==='walk')return false;if(x.ent===true)return true;const text=(x.n||'')+' '+(x.s||'')+' '+(x.d||'');return LIVE_EVIDENCE.test(text)&&!NOT_LIVE.test(text);}if(intent==='shop')return x.t==='shop'||(x.t==='see'&&String(x.id||'').startsWith('free-')&&/\b(market|shopping)\b/i.test(x.s||''));if(intent==='walk')return x.t==='walk'||(x.t==='see'&&!x.approxTown&&coordOK(x.a,x.o)&&WALK_PLACE.test((x.n||'')+' '+(x.s||''))&&WALK_EVIDENCE.test(x.d||''));if(intent==='heritage')return x.t==='heritage'||(x.t==='see'&&/\b(castle|abbey|priory|historic|heritage|battlefield|monument|ruins?|medieval|roman|fort|museum|town halls?|church|chapel|listed|victorian|folklore|historic mills?|old mills?|industrial heritage)\b/i.test((x.n||'')+' '+(x.s||'')+' '+(x.d||'')));if(intent==='see')return ['see','family'].includes(x.t);if(intent==='family')return x.t==='family'||(x.t==='see'&&(/family/i.test(x.s||'')||FAMILY_EVIDENCE.test(x.d||'')));return x.t===intent;}
// v57 (27 Nov 2026): every walk needs a verified start (exact position or a
// full start postcode). Walks without one are never shown anywhere.
const walkHasStart=x=>x.t!=='walk'||coordOK(x.a,x.o)||fullPC(x.p);
function decorate(items){return items.filter(walkHasStart).map(x=>{
  const y={...x};const pc=normalPC(y.p);
  // A blog title establishes its named town or area, not an exact GPS start.
  if(y.t==='walk'&&y.b&&!y.w){
    const candidates=Object.keys(state.towns).filter(k=>k.length>=4).sort((a,b)=>b.length-a.length);
    const subject=(y.n||'').replace(/^(?:\d+(?:\.\d+)?\s*(?:mi|mile|miles)\s*)/i,'');
    for(const town of candidates){
      const re=new RegExp('(^|[^a-z])'+town.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[^a-z])','i');
      if(re.test(subject)){y.w=town;break;}
    }
  }
  if(!coordOK(y.a,y.o)){const p=state.geo[pc];if(p&&coordOK(p[0],p[1])){y.a=p[0];y.o=p[1];if(y.sourceKind==='curated-official'){y.approxPostcode=true;y.approxTown=false;}else if(y.b)y.approxPostcode=true;}}
  if(!coordOK(y.a,y.o)){
    // If an official place specifies a postcode, never quietly substitute
    // the centre of a potentially distant town when postcode lookup fails.
    // Better to omit it from distance-limited searches than invent a radius.
    const hasUnresolvedPostcode=y.sourceKind==='curated-official'&&fullPC(pc);
    // v57: a walk is NEVER placed at a town centre. It needs its own start.
    const t=(hasUnresolvedPostcode||y.t==='walk')?null:findTown(y.w);
    if(t){y.a=t.lat;y.o=t.lng;y.approxTown=true;}
  }
  // Events are published with a free-text venue address. A city inside that
  // address is meaningful for *area searches*, not a GPS venue pin.
  if(y.t==='event'&&!coordOK(y.a,y.o)){
    const t=phraseTown((y.r||'')+' '+(y.w||''));
    if(t){y.a=t.lat;y.o=t.lng;y.approxTown=true;}
  }
  return y;
});}
// Rank broad family-day-out searches by both proximity and the variety of
// activities actually described in each live listing. Do not hard-code venues.
// A multi-activity destination can therefore appear alongside nearer places,
// without changing the chosen radius or inventing rankings or distances.
function familyExperienceScore(x){
  const details=((x.n||'')+' '+(x.d||'')).toLowerCase();
  const activityKinds=[
    /\b(castle|heritage site|historic house)\b/,
    /\b(museum|exhibition)\b/,
    /\b(cinema|film screening)\b/,
    /\b(bowling)\b/,
    /\b(skiing|snow sports|snowboarding)\b/,
    /\b(adventure golf|mini golf|crazy golf|golf)\b/,
    /\b(climbing|climbing wall)\b/,
    /\b(swimming|swim|swimming pool)\b/,
    /\b(soft play|play area|playground|play park)\b/,
    /\b(escape.room|puzzles)\b/,
    /\b(railway|train ride|boat trips|canal trips|cruise)\b/,
    /\b(wildlife|aquarium|zoo|farm park)\b/,
    /\b(badminton|squash|tennis|sports)\b/
  ];
  const variety=activityKinds.reduce((count,pattern)=>count+Number(pattern.test(details)),0);
  const destination=/\b(day out|entertainment destination|leisure destination|large indoor)\b/.test(details);
  const relevanceBonus=Math.min(1.55,variety*0.30+(destination?0.35:0));
  return (x.dist==null?1000:x.dist)+(x.approxTown?0.45:0)-relevanceBonus;
}

// On-demand source: one FSA call when searching for pubs. Nothing imported into Wix.
// Keep White Shire listings first, and exclude matching external businesses.
// 22 Dec 2026 (Rotherham hub): the same place arrives under name variants the
// old key missed — hub "The Little Haven Micro Bar" vs FSA "The Little Haven
// Ltd", hub "Dragon's Tap" vs FSA "The Dragon Tap", coffee guide "Smith Street
// Coffee Roasters" vs OpenStreetMap "Smith Street Coffee Shop" (same postcodes).
// Canonical key: drop company/venue descriptor words and stem a trailing
// possessive/plural "s", so those variants compare as one place. Callers still
// require a matching postcode, nearby pin or same town before dropping a copy.
const LISTING_STOPWORDS=new Set(['the','ltd','limited','plc','company','co','micro','bar','pub','inn','hotel','tavern','freehouse','coffee','shop','shops','roaster','roasters','roastery','cafe']);
const listingKey=x=>String(x.n||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim().split(' ')
  .filter(w=>w&&w!=='s'&&!LISTING_STOPWORDS.has(w))
  .map(w=>w.length>4&&w.endsWith('s')&&!w.endsWith('ss')?w.slice(0,-1):w).join('');
// Boot & Shoe, Ackworth: reported closed 31 October 2026, but checked open
// 17 December 2026 (own Facebook 12 December live music; official website
// festive menu, WF7 7DF) - exclusion removed.
// Rustic Arms, Ackworth WF7 7EZ: closed 1 September 2026, long term
// (CAMRA, checked 17 December 2026). Exclude stale FSA/static entries.
const knownClosedPub=x=>{
  if(x?.t!=='pub')return false;
  const key=String(x.n||'').toLowerCase().replace(/\b(?:the|and)\b/g,'').replace(/[^a-z0-9]/g,'');
  return normalPC(x.p)==='WF77EZ' && key.includes('rusticarms');
};
const similarExisting=(candidate,existing)=>{
  if(candidate.t!=='pub'||existing.t!=='pub')return false;
  const a=listingKey(candidate),b=listingKey(existing);
  if(!a||!b)return false;
  const namesAgree=a===b || (Math.min(a.length,b.length)>=7 && (a.includes(b)||b.includes(a)));
  if(!namesAgree)return false;
  const postA=normalPC(candidate.p),postB=normalPC(existing.p);
  if(postA&&postB)return postA===postB;
  if(coordOK(candidate.a,candidate.o)&&coordOK(existing.a,existing.o))
    return hav(candidate.a,candidate.o,existing.a,existing.o)<0.18;
  return candidate.w&&existing.w&&candidate.w.toLowerCase()===existing.w.toLowerCase();
};
// 16 Nov 2026: Town Hubs are the single source for pubs inside hub towns, so the
// Finder and each Town Hub show exactly the same pubs. FSA pubs are only used
// outside hub towns, and FSA registrations that are clubs, venues or caterers
// rather than visitor pubs are left out everywhere.
const HUB_TOWN_RADIUS_MILES=1.5;
const insideHubTown=x=>{
  if(!coordOK(x?.a,x?.o))return false;
  return (state.hubs||[]).some(h=>coordOK(h.a,h.o)&&hav(x.a,x.o,h.a,h.o)<=HUB_TOWN_RADIUS_MILES);
};
const fsaNotAPub=x=>/\b(club|golf|masonic|legion|institute|services|training|recreation|cricket|rugby|football|bowls|bowling|social|wet sales|rlfc|stadium|community centre|working mens|conservative club|labour club)\b/i.test(String(x?.n||''));
async function supplementaryPubs(lat,lng,radius){
  // Round to c.1 km before querying this site's backend; never send raw GPS to FSA.
  const grid=v=>Math.round(v*50)/50;
  const key=[grid(lat).toFixed(2),grid(lng).toFixed(2),radius].join('|');
  if(state.externalCache.has(key))return state.externalCache.get(key);
  const promise=(async()=>{
    const url='/api/external-nearby?lat='+grid(lat)+'&lng='+grid(lng)+'&radius='+radius;
    const r=await fetch(url,{cache:'no-store'});
    if(!r.ok)throw Error('FSA feed unavailable');
    const j=await r.json();if(!Array.isArray(j.items))throw Error('Invalid FSA feed');
    return j.items.filter(x=>x.sourceKind==='external'&&x.t==='pub'&&coordOK(x.a,x.o));
  })();
  state.externalCache.set(key,promise);
  try{return await promise;}catch(e){state.externalCache.delete(key);throw e;}
}
function nearbyHeritageSaved(candidate,existing){
  if(candidate.t!=='heritage'||existing.t!=='see')return false;
  const a=listingKey(candidate),b=listingKey(existing);
  if(a!==b||!a)return false;
  if(coordOK(candidate.a,candidate.o)&&coordOK(existing.a,existing.o))return hav(candidate.a,candidate.o,existing.a,existing.o)<0.45;
  return candidate.w&&existing.w&&candidate.w.toLowerCase()===existing.w.toLowerCase();
}
async function supplementaryHeritage(lat,lng,radius){
  const grid=v=>Math.round(v*50)/50;
  const key='heritage|'+[grid(lat).toFixed(2),grid(lng).toFixed(2),radius].join('|');
  if(state.externalCache.has(key))return state.externalCache.get(key);
  const promise=(async()=>{
    const url='/api/heritage-nearby?lat='+grid(lat)+'&lng='+grid(lng)+'&radius='+radius;
    const r=await fetch(url,{cache:'no-store'});
    if(!r.ok)throw Error('Heritage source unavailable');
    const data=await r.json();if(!Array.isArray(data.items))throw Error('Invalid heritage data');
    return data.items.filter(x=>x.t==='heritage'&&x.sourceName==='Historic England NHLE'&&coordOK(x.a,x.o));
  })();
  state.externalCache.set(key,promise);
  try{return await promise;}catch(e){state.externalCache.delete(key);throw e;}
}
// 21 Nov 2026: OpenStreetMap places are read from a ready-made Yorkshire list
// (data/osm-places.json, built from OpenStreetMap extracts and filtered to places a
// visitor would go out of their way for). Loaded once, filtered on the phone: instant.
let osmPlacesPromise=null;
function loadOsmPlaces(){
  if(!osmPlacesPromise)osmPlacesPromise=(async()=>{
    const r=await fetch('/data/osm-places.json');
    if(!r.ok)throw Error('OpenStreetMap list unavailable');
    const data=await r.json();if(!Array.isArray(data.items))throw Error('Invalid OpenStreetMap list');
    return data.items.filter(x=>x.sourceName==='OpenStreetMap'&&coordOK(x.a,x.o));
  })().catch(e=>{osmPlacesPromise=null;throw e;});
  return osmPlacesPromise;
}
async function supplementaryOsm(type,lat,lng,radius){
  const all=await loadOsmPlaces();
  const miles=type==='shop'?Math.min(radius,10):radius;
  return all.filter(x=>x.t===type).map(x=>({x,d:hav(lat,lng,x.a,x.o)})).filter(z=>z.d<=miles+0.1)
    .sort((p,q)=>p.d-q.d).slice(0,80).map(z=>z.x);
}
// An OpenStreetMap place already listed by The White Shire (same name, close by) is left out.
const osmAlreadyListed=(c,y)=>{
  const a=listingKey(c),b=listingKey(y);
  if(!a||!b)return false;
  const namesAgree=a===b||(Math.min(a.length,b.length)>=7&&(a.includes(b)||b.includes(a)));
  if(!namesAgree)return false;
  // Same full postcode settles it even when the listed copy has no pin and a
  // different town label (Smith Street: Attercliffe guide vs Sheffield OSM).
  const pcA=normalPC(c.p),pcB=normalPC(y.p);
  if(pcA&&pcB&&fullPC(pcA))return pcA===pcB;
  if(coordOK(c.a,c.o)&&coordOK(y.a,y.o))return hav(c.a,c.o,y.a,y.o)<0.5;
  return Boolean(c.w&&y.w&&c.w.toLowerCase()===y.w.toLowerCase());
};
const SHOP_MAJOR_NAME=/\b(market|markets|market hall|shopping centre|shopping center|outlet|designer outlet|outlet shopping|high street|town centre|shopping precinct|retail park|shopping park|village shops|village shopping|independent shopping|shopping street|shopping area|shopping quarter|shopping parade|arcade)\b/i;
const SHOP_MAJOR_DESC=/\b(shopping centre|shopping center|retail park|designer outlet|outlet village|indoor market|market hall)\b/i;
function results(intent,q,limit,maxRadius=state.radius){let picked=[...state.items,...(['pub','heritage','family','see','shop','coffee'].includes(intent)?state.externalItems:[])].filter(x=>categoryMatches(x,intent)&&!knownClosedPub(x));
  // Broad shopping searches mean markets, town-centre shopping and retail centres.
  // Don't present random single shops as though they represent a town's shopping.
  // Explicit requests for a gift or an individual shop can still include them.
  // 12 Nov 2026: individual shops are now included too. Markets, shopping
  // centres and town-centre shopping are listed FIRST (shopMajor), then the
  // individual shops, each group nearest first. Gift/shop-specific questions
  // are simply sorted by distance.
  const shopSpecific=intent==='shop'&&/\b(gift|gifts|giftshop|giftshops|bookshop|bookshops|boutique|boutiques|specific shop|individual shop)\b/i.test(q);
  if(intent==='shop'&&!shopSpecific){
    picked=picked.map(x=>({...x,shopMajor:x.t==='see'||SHOP_MAJOR_NAME.test(x.n||'')||SHOP_MAJOR_DESC.test(x.d||'')}));
  }
  const {a,b}=eventWindow(q);if(intent==='event'){picked=picked.filter(x=>x.sd&&x.ed&&x.sd<=b&&x.ed>=a)}
  // Entertainment: gigs and shows in the date window, plus entertainment venues.
  if(intent==='entertainment'){picked=picked.filter(x=>x.t!=='event'||(x.sd&&x.ed&&x.sd<=b&&x.ed>=a));}
  const outdoor=/outside|outdoor seating|terrace|garden seat/i.test(q);const dog=/dog.friendly|with (my |a )?dog/i.test(q);if(intent==='coffee'&&outdoor)picked=picked.filter(x=>x.outdoor===true);if(intent==='coffee'&&dog)picked=picked.filter(x=>x.dogs===true);
  const seen=new Set();picked=picked.map(x=>{
    let dist=coordOK(x.a,x.o)?hav(state.lat,state.lng,x.a,x.o):null;
    const sameTown=x.w&&state.locName&&x.w.trim().toLowerCase()===state.locName.trim().toLowerCase();
    // A listing with no position must not be assigned a fabricated distance.
    return {...x,dist,matchedTown:sameTown};
  }).filter(x=>{
    // A walk resolved ONLY to a town centre has no verified trailhead. It
    // must not pass the 2/5-mile radius just because its town is nearby.
    // For 10/20-mile searches retain guides for the SAME named town as
    // explicitly area-only suggestions; never quote a distance for them.
    if(x.approxTown){
      // A town-centre marker is not a measured venue position. For short walks
      // omit it entirely; for other categories offer a same-town area guide
      // without quoting an invented radius or placing a venue pin.
      if(x.t==='walk'&&(state.radius<=5 || !x.matchedTown))return false;
      if(!x.matchedTown)return false;
      x.dist=null;return true;
    }
    if(x.dist!=null)return x.dist<=maxRadius;
    // When the postcode-geocoding service is down, retain a venue under its
    // explicitly published town as a distance-UNVERIFIED area suggestion.
    // Never assign it a fake town-centre coordinate or a map pin. A walking
    // route needs a route start, not just a venue's locality, at short radius.
    if(!x.matchedTown)return false;
    if(x.t==='walk')return false; // v57: a walk needs a measured start
    return true;
  });
  // The same place can exist as a family or walk listing and as a place to visit. Keep the dedicated listing.
  if(intent==='family'||intent==='walk'){
    const dedicated=picked.filter(x=>x.t===intent);
    picked=picked.filter(x=>x.t===intent||!dedicated.some(y=>{const a=listingKey(x),b=listingKey(y);return normalPC(x.p)&&normalPC(x.p)===normalPC(y.p)&&a&&b&&(a.startsWith(b)||b.startsWith(a));}));
  }
  picked.sort((a,b)=>{
    if(intent==='entertainment'){
      // Upcoming gigs and shows first, soonest first (then nearest); venues after, nearest first.
      const ev=x=>x.t==='event'?0:1;
      if(ev(a)!==ev(b))return ev(a)-ev(b);
      if(ev(a)===0&&a.sd!==b.sd)return String(a.sd).localeCompare(String(b.sd));
      if(a.dist==null||b.dist==null)return a.dist==null&&b.dist==null?String(a.n||'').localeCompare(String(b.n||'')):(a.dist==null?1:-1);
      return a.dist-b.dist;
    }
    if(intent==='heritage'){
      // Show genuine same-town visitor listings before out-of-town designations.
      // No distance is invented for records lacking a verified venue location.
      const locality=x=>x.matchedTown && x.sourceKind!=='external'?0
        :x.matchedTown?1:x.sourceKind==='external'?3:2;
      const order=locality(a)-locality(b);
      if(order)return order;
    }
    if(a.dist==null||b.dist==null){if(a.dist==null&&b.dist==null)return String(a.n||'').localeCompare(String(b.n||''));return a.dist==null?1:-1;}
    if(intent==='pub'){
      // LOCAL FIRST: widening 2 -> 10 miles must not hide nearby village pubs.
      // Prior code grouped ALL external records after Wix records, even if
      // they were only 0.2 miles away and the Wix pubs were 4 miles away.
      // Small source/town-location adjustments only break near ties.
      const score=x=>x.dist+(x.approxTown?0.30:0)
        +(x.sourceName==='Food Standards Agency'?0.20:(x.sourceKind==='external'?0.07:0));
      return score(a)-score(b)||String(a.n||'').localeCompare(String(b.n||''));
    }
    if(intent==='heritage')return (a.dist+(a.sourceKind==='external'?0.15:0))-(b.dist+(b.sourceKind==='external'?0.15:0))||String(a.n).localeCompare(String(b.n));
    if(Boolean(a.sourceKind==='external')!==Boolean(b.sourceKind==='external'))return a.sourceKind==='external'?1:-1;
    if(intent==='shop'&&Boolean(a.shopMajor)!==Boolean(b.shopMajor))return a.shopMajor?-1:1;
    if(intent==='family')return familyExperienceScore(a)-familyExperienceScore(b) || a.dist-b.dist;
    if(intent==='walk'){const walkScore=x=>x.dist+(x.b?0:(x.s==='Recorded walk'?0:0.75))+(x.approxTown?0.4:0);return walkScore(a)-walkScore(b);}
    return (a.dist+(a.approxTown?0.45:0))-(b.dist+(b.approxTown?0.45:0));
  });
  const unique=picked.filter(x=>{const cleaned=(x.n||'').toLowerCase().replace(/^\d+(?:\.\d+)?\s*(?:mi|mile|miles)\s*/,'').replace(/[^a-z0-9]/g,'').slice(0,48);const key=intent==='walk'?cleaned:cleaned+'|'+normalPC(x.p);if(seen.has(key))return false;seen.add(key);return true});
  // SAME PLACE, DIFFERENT SOURCES (added 11 Nov 2026). One venue can arrive from
  // the Town Hub directory, the approved Finder list and the FSA feed under
  // slightly different names ("The Alma", "Alma", "The Alma Hotel"). At the SAME
  // full postcode, names that match once "the" and a trailing inn/hotel/pub word
  // are removed are one place: keep the White Shire listing, drop the others.
  if(intent!=='walk'&&intent!=='event'){
   const core=x=>listingKey(x); // canonical key above: Ltd/Micro Bar/possessive variants match
   const rank=x=>String(x.id||'').startsWith('directory-')||String(x.id||'').startsWith('coffee-')?0:x.sourceKind==='external'?2:1;
   const samePlace=(a,b)=>{if(a.t==='event'||b.t==='event')return false;const pa=normalPC(a.p),pb=normalPC(b.p);if(!pa||pa!==pb||!fullPC(pa))return false;const x=core(a),y=core(b);if(!x||!y)return false;if(x===y)return true;const [s,l]=x.length<=y.length?[x,y]:[y,x];return s.length>=4&&l.startsWith(s);};
   const kept=[];
   for(const x of unique){const i=kept.findIndex(y=>samePlace(x,y));if(i<0)kept.push(x);else if(rank(x)<rank(kept[i]))kept[i]=x;}
   unique.length=0;unique.push(...kept);
  }
  // Every category shows up to six relevant places; the radius filter still applies.
  return unique.slice(0,limit==null?6:limit);
}
// Listing pages on the White Shire site are the place's own details page: label them 'More info'.
// A link to the White Shire homepage or general business list says nothing about the place, so it is not shown.
function whiteShireLinkLabel(item,url){
 if(!url)return '';
 let path='/';
 try{path=new URL(url,BASE).pathname.replace(/\/+$/,'')||'/';}catch{return '';}
 if(path==='/'||path==='/business-list')return '';
 if(path.startsWith('/town-directory/')||path.startsWith('/independent-coffee-shops/'))return 'More info ↗';
 if(item.t==='walk')return 'View walk ↗';
 if(item.t==='event')return 'Event details ↗';
 return 'View on The White Shire ↗';
}
// v76 (22 Dec 2026): postcode chip always spaced via prettyPC (WF11 8PF, never WF118PF).
function renderCards(items,mapGroup){const container=el('div','result-list');const placed=[];for(const x of items){const card=el('article','result-card');const top=el('div','result-top');top.append(el('div','result-name',x.n));if(x.dist!=null&&!x.approxTown)top.append(el('span','result-distance',(x.dist<0.1?'Nearby':'~'+x.dist.toFixed(1)+' miles')+(x.approxPostcode?' · postcode area':'')));else if(x.approxTown||x.dist==null)top.append(el('span','result-distance','Town area · distance unverified'));card.append(top);
 const isFsa=x.t==='pub'&&x.sourceName==='Food Standards Agency';
 card.append(el('span','result-type',isFsa?'Pub':(x.s||({'coffee':'Café & coffee','pub':'Pub','walk':'Walking & outdoors','event':'What’s on','shop':'Shopping','family':'Family','see':'Places of interest','stay':'Place to stay'}[x.t]||'Explore'))));
 if(x.d&&!isFsa)card.append(el('p','result-desc',x.d));if(x.h)card.append(el('p','result-desc','Opening times: '+x.h));const meta=el('div','result-meta');if(x.w)meta.append(el('span','',x.w));if(x.p)meta.append(el('span','',prettyPC(x.p)||x.p));if(x.t==='event'&&x.sd)meta.append(el('span','',dateFmt(x.sd)+(x.ed!==x.sd?' – '+dateFmt(x.ed):'')));
 if(x.t==='coffee'&&x.outdoor===true)meta.append(el('span','','Outdoor seating listed'));if(x.t==='coffee'&&x.dogs===true)meta.append(el('span','','Dogs listed as welcome'));
 if(meta.childNodes.length)card.append(meta);
 const links=el('div','result-links');const wsLink=safeLink(x.u);addLink(links,whiteShireLinkLabel(x,wsLink),wsLink);if(x.web)addLink(links,x.webLabel||(x.sourceKind==='curated-official'?(x.t==='walk'?'Walk guide / publisher ↗':'Visitor information ↗'):'Official website ↗'),safeExternal(x.web));
 // The CMS sometimes uses the source URL as u, with web intentionally blank.
 // Keep the source accessible, but never mislabel it as a White Shire article.
 if(!wsLink&&!x.web&&x.sourceKind==='curated-official')addLink(links,x.webLabel||'Visitor information ↗',safeExternal(x.u)); // v75: own website keeps its Official website label
 if(x.p){const areaOnly=x.approxTown===true&&!popupAddress(x).street;const query=mapQuery(x)||x.p;const map='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(query);addLink(links,areaOnly?'Map postcode area ↗':'Map ↗',map);}else if(coordOK(x.a,x.o)){const name=x.approxTown?(x.w||x.n)+', Yorkshire':x.a.toFixed(5)+','+x.o.toFixed(5);const map='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(name);addLink(links,'Map area ↗',map);}addPlaceShare(links,x,wsLink);card.append(links);container.append(card);if(mappable(x))placed.push([x,card]);
}
 // The map button sits INSIDE the result list so log.lastElementChild is still the
 // list, which moreResults() relies on when it adds the next six cards.
 // One map per answer: 'Show more' passes the first list's group, so its cards join
 // the same map (numbers carry on 7, 8 ...) instead of starting a second map.
 const group=mapGroup||newMapGroup();
 container.__mapGroup=group;
 addToMapGroup(group,placed,items.length-placed.length,container);
 log.append(container);return container;}

// ---------------------------------------------------------------------------
// SHOW ON MAP (added 7 Nov 2026). Pins only results that already have a measured
// postcode position (the same position used for the distance on the card).
// Town-area results are never pinned: the app's rule is never to invent a venue
// location. The map library (Leaflet 1.9.4) loads only when a visitor taps the
// button, so the Finder is no slower for anyone who doesn't use the map.
// ---------------------------------------------------------------------------
const LEAFLET_CSS='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_CSS_SRI='sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
const LEAFLET_JS='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const LEAFLET_JS_SRI='sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
let leafletLoading=null;
function mappable(x){return Boolean(x)&&coordOK(x.a,x.o)&&x.approxTown!==true&&x.dist!=null;}
function loadLeaflet(){
 if(window.L&&window.L.map)return Promise.resolve(window.L);
 if(leafletLoading)return leafletLoading;
 leafletLoading=new Promise((resolve,reject)=>{
  const css=document.createElement('link');
  css.rel='stylesheet';css.href=LEAFLET_CSS;css.integrity=LEAFLET_CSS_SRI;css.crossOrigin='';
  document.head.append(css);
  const js=document.createElement('script');
  js.src=LEAFLET_JS;js.integrity=LEAFLET_JS_SRI;js.crossOrigin='';js.async=true;
  const timer=setTimeout(()=>{leafletLoading=null;reject(new Error('Map timed out'));},15000);
  js.onload=()=>{clearTimeout(timer);window.L&&window.L.map?resolve(window.L):(leafletLoading=null,reject(new Error('Map missing')));};
  js.onerror=()=>{clearTimeout(timer);leafletLoading=null;js.remove();reject(new Error('Map failed'));};
  document.head.append(js);
 });
 return leafletLoading;
}
function newMapGroup(){return {placed:[],unplaced:0,button:null,box:null,note:null,map:null,L:null,pinned:0,bounds:[]};}
function mapLabel(g){return g.placed.length===1?'Show on map':'Show these '+g.placed.length+' on a map';}
function mapNote(g){return 'Pins move to each place’s address when OpenStreetMap can find it; otherwise they show the postcode area.'+(g.unplaced?' '+g.unplaced+(g.unplaced===1?' result isn’t':' results aren’t')+' shown because '+(g.unplaced===1?'its':'their')+' location isn’t verified.':'');}
// Adds a batch of cards to an answer's map. The button is created with the first
// placeable batch; later batches update its count and, if the map is built, add pins.
function addToMapGroup(g,placed,unplaced,container){
 g.placed.push(...placed);
 g.unplaced+=unplaced;
 if(!g.placed.length)return;
 if(!g.button){container.prepend(mapControl(g));return;} // 12 Nov 2026: map sits above the cards
 if(g.map){addPins(g);if(g.note)g.note.textContent=mapNote(g);}
 else g.button.textContent='⌖ '+mapLabel(g);
}
// 28 Nov 2026: address lines for a pin popup, built only from the listing's own
// address (r), town (w) and postcode (p). Nothing is invented: if the stored
// address isn't a clean street address, the popup shows the town and postcode.
const COUNTY_PART=/^(north|south|east|west)\s+yorkshire$|^east riding( of yorkshire)?$|^yorkshire$|^(uk|united kingdom|england|gb)$/i;
const PC_ANY=/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi,PC_ONE=/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
function prettyPC(p){const c=normalPC(p);return fullPC(c)?c.slice(0,-3)+' '+c.slice(-3):'';}
function popupAddress(x){
 const pc=prettyPC(x.p);
 let town=String(x.w||'').trim();
 if(town.includes(','))town=town.split(',').pop().trim(); // event venues store the whole venue text here
 if(PC_ONE.test(town)||COUNTY_PART.test(town))town='';
 let raw=String(x.r||x.ra||'').trim().replace(/^start(ing point)?\s*:\s*/i,'').replace(/\s*\([^)]*\)/g,'').split(/\s+[—–]\s+(?=[a-z])/)[0],street=''; // a lowercase note after a dash isn't address
 const messy=!raw||raw.length>110||/[;:]|\b(car park|alternative|approx|around|nearest|parking|meet|start(s)? (at|from|by))\b/i.test(raw);
 if(!messy){
  const parts=raw.replace(PC_ANY,'').split(',').map(t=>t.trim()).filter(Boolean).filter(t=>!COUNTY_PART.test(t));
  while(parts.length&&town&&parts[parts.length-1].toLowerCase()===town.toLowerCase())parts.pop();
  if(!town&&parts.length>1)town=parts.pop();
  const nm=String(x.n||'').trim().toLowerCase();
  if(parts.length&&parts[0].toLowerCase()===nm)parts.shift(); // don't repeat the name
  // 28 Nov 2026 (b): an address that starts with the place's own name, then a house
  // number ("The Unicorn Hotel 2 Newbiggin"), starts from the number instead.
  if(parts.length){const core=nm.replace(/^the\s+/,''),first=parts[0],at=first.search(/\d/);
   if(core&&at>0&&first.slice(0,at).toLowerCase().includes(core))parts[0]=first.slice(at).trim();
   else if(core&&at<0){const lf=first.toLowerCase(),i=lf.indexOf(core);
    if(i===0||(i===4&&lf.startsWith('the '))){
     const rest=first.slice(i+core.length).replace(/^\s*(inn|hotel|pub|tavern|bar|arms|house|restaurant|caf[eé]|coffee shop|tea ?rooms?)\b/i,'').trim();
     if(rest&&!/^(road|street|lane|avenue|way|drive|close|terrace|place|square|row|gate|hill|walk|green|crescent|grove|park|court|yard|parade|view|mount|rise|bank|side)\b/i.test(rest)&&(parts.length>1||rest.split(/\s+/).length>=2))parts[0]=rest;}}}
  street=parts.join(', ');
  if(street.toLowerCase()===town.toLowerCase())street='';
 }
 const lines=[street,town,pc].filter(Boolean);
 let dest='';
 // 28 Nov 2026 (b): the place's name goes first so Google opens the business itself.
 // Not for walks or events, whose names aren't places Google knows.
 const named=String(x.n||'').trim()&&!['walk','event'].includes(x.t)?String(x.n).trim():'';
 if(street)dest=[named,street,town,pc].filter(Boolean).join(', ');
 else if(pc)dest=[named,pc].filter(Boolean).join(', ');
 else if(coordOK(x.a,x.o)&&!x.approxTown)dest=x.a.toFixed(5)+','+x.o.toFixed(5);
 else if(town)dest=town+', Yorkshire';
 return {lines,dest,street};
}
function addPins(g){
 const L=g.L,map=g.map;
 for(let i=g.pinned;i<g.placed.length;i++){
  const [x,card]=g.placed[i];
  const n=i+1;
  const icon=pinIcon(L,n,0,0);
  const marker=L.marker([x.a,x.o],{icon,title:x.n||'',alt:n+'. '+(x.n||'')}).addTo(map);
  (g.markers||(g.markers=[])).push({marker,x,n,card,ll:[x.a,x.o],dx:0,dy:0,small:false,lookup:false});
  // Popup built from DOM nodes (never HTML strings), reusing the card's own links.
  const pop=el('div','pin-popup');
  pop.append(el('strong','',n+'. '+(x.n||'')));
  // 28 Nov 2026: full address and a Directions link in every pin popup.
  const ad=popupAddress(x);
  if(ad.lines.length){const box=el('span','pin-addr');ad.lines.forEach(t=>box.append(el('span','',t)));pop.append(box);}
  if(ad.dest){const dir=el('a','pin-directions','Directions ↗');dir.href='https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(ad.dest);dir.target='_blank';dir.rel='noopener';pop.append(dir);}
  const dist=card.querySelector('.result-distance');
  if(dist)pop.append(el('span','pin-dist',dist.textContent));
  const links=card.querySelector('.result-links');
  if(links)pop.append(links.cloneNode(true));
  marker.bindPopup(pop,{maxWidth:240});
  // Number the card to match its pin, once.
  const name=card.querySelector('.result-name');
  if(name&&!name.querySelector('.pin-no'))name.prepend(el('span','pin-no',String(n)));
  g.bounds.push([x.a,x.o]);
 }
 g.pinned=g.placed.length;
 // 12 Nov 2026: zoom to the search point and the first six results only, so
 // the numbered pins are readable; the other results show as dots around them.
 // 19 Nov 2026: when the search area is known, the map shows the whole area
 // for the chosen distance (2, 5, 10 or 20 miles), so a wider search zooms out
 // to show the wider results. Without a search point, keep the 12 Nov view.
 if(!g.fitted){
  const r=Number(state.radius);
  if(coordOK(state.lat,state.lng)&&r>0){
   const dLat=r/69,dLng=r/(69*Math.cos(state.lat*Math.PI/180));
   map.fitBounds([[state.lat-dLat,state.lng-dLng],[state.lat+dLat,state.lng+dLng]],{padding:[12,12],maxZoom:15});
  }else{
   const fit=g.bounds.slice(0,(coordOK(state.lat,state.lng)?1:0)+Math.min(6,g.placed.length));
   if(fit.length===1)map.setView(fit[0],14);
   else map.fitBounds(fit,{padding:[28,28],maxZoom:15});
  }
  g.fitted=true;
 }
 spreadPins(g);
 placeByAddress(g);
}

// ---------------------------------------------------------------------------
// PINS BY ADDRESS (added 11 Nov 2026). One postcode can cover a whole street,
// so places sharing a postcode were stacked on exactly the same spot (e.g.
// two Withernsea pubs on Queen Street, both HU19 2HB). When the map is open,
// each pinned place is looked up ONCE by name and address on OpenStreetMap
// (Nominatim) and its pin moves there - but only if the match is a building or
// venue (not just a road or town) and within 1.5 km of its postcode. Results
// are saved on the device, lookups run no faster than one per second
// (Nominatim's rule), and anything not found stays on its postcode. The
// distance on each card is unchanged. Only business names/addresses are sent,
// never the visitor's location. Pins that still share a spot are fanned out
// slightly so every number can be seen and tapped.
// ---------------------------------------------------------------------------
const ADDRESS_PIN_KEY='wsFinderAddressPins.v1';
const addressJobs=[];let addressRunning=false;let addressLastCall=0;
function addressStore(){try{return JSON.parse(localStorage.getItem(ADDRESS_PIN_KEY)||'{}')||{};}catch{return {};}}
function addressRemember(key,value){try{const all=addressStore();all[key]=value;const keys=Object.keys(all);if(keys.length>800)for(const k of keys.slice(0,keys.length-800))delete all[k];localStorage.setItem(ADDRESS_PIN_KEY,JSON.stringify(all));}catch{}}
function addressKey(x){return [x.n,x.r,x.p,x.w].map(v=>String(v||'').trim().toLowerCase()).join('|');}
function addressQueries(x){
 const name=String(x.n||'').trim(),town=String(x.w||'').trim(),pc=String(x.p||'').trim();
 let addr=String(x.r||'').trim();
 if(pc)addr=addr.replace(new RegExp(pc.replace(/\s+/g,'\\s*'),'i'),'').replace(/[,\s]+$/,'').trim();
 const list=[];
 if(name&&(town||addr))list.push(name+', '+(town||addr));
 if(addr&&/\d|road|street|lane|avenue|terrace|promenade|place|square|parade|row|way|park/i.test(addr))list.push(town&&!addr.toLowerCase().includes(town.toLowerCase())?addr+', '+town:addr);
 return [...new Set(list)].slice(0,2);
}
const ADDRESS_SKIP=new Set(['highway','place','boundary','landuse','railway','waterway','natural']);
function lookupAddress(x){
 const key=addressKey(x);const saved=addressStore()[key];
 if(saved!==undefined)return Promise.resolve(saved);
 return new Promise(resolve=>{addressJobs.push({x,key,resolve});runAddressJobs();});
}
async function runAddressJobs(){
 if(addressRunning)return;addressRunning=true;
 try{
  while(addressJobs.length){
   const job=addressJobs.shift();
   const saved=addressStore()[job.key];
   if(saved!==undefined){job.resolve(saved);continue;}
   let found=null,failed=false;
   for(const q of addressQueries(job.x)){
    const wait=addressLastCall+1100-Date.now();
    if(wait>0)await new Promise(r=>setTimeout(r,wait));
    addressLastCall=Date.now();
    try{
     const r=await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&countrycodes=gb&q='+encodeURIComponent(q),{headers:{'Accept-Language':'en-GB'},signal:AbortSignal.timeout(8000)});
     if(!r.ok){failed=true;break;}
     const hits=await r.json();
     for(const hit of Array.isArray(hits)?hits:[]){
      const a=Number(hit.lat),o=Number(hit.lon);
      if(!coordOK(a,o)||ADDRESS_SKIP.has(hit.category))continue;
      if(hav(job.x.a,job.x.o,a,o)>0.93)continue; // over 1.5 km from its postcode: not this place
      found=[a,o];break;
     }
    }catch{failed=true;break;}
    if(found)break;
   }
   if(!failed)addressRemember(job.key,found);
   job.resolve(found);
  }
 }finally{addressRunning=false;}
}
function placeByAddress(g){
 for(const m of g.markers||[]){
  if(m.lookup)continue;
  m.lookup=true;
  if(m.x.exact)continue; // already placed by its saved exact position
  lookupAddress(m.x).then(pos=>{
   if(!pos||!g.map||!coordOK(pos[0],pos[1]))return;
   m.ll=[pos[0],pos[1]];
   m.marker.setLatLng(m.ll);
   spreadPins(g);
  }).catch(()=>{});
 }
}
function pinIcon(L,n,dx,dy,small){
 // 12 Nov 2026: results whose card isn't showing yet are small gold dots;
 // they become numbered pins when "Show 6 more" reveals their card.
 if(small)return L.divIcon({className:'finder-pin finder-dot',html:'<span></span>',iconSize:[12,12],iconAnchor:[6,6],popupAnchor:[0,-6]});
 return L.divIcon({className:'finder-pin',html:'<span>'+n+'</span>',iconSize:[28,28],iconAnchor:[14-dx,14-dy],popupAnchor:[dx,dy-14]});
}
// Fan out pins that would sit on top of each other on screen at the current
// zoom, so every number can be seen and tapped. Re-checked after each zoom, so
// zooming in lets close pins return to their own spots.
function spreadPins(g){
 const markers=g.markers||[];if(!markers.length||!g.map)return;
 try{g.map.getCenter();}catch{return;}
 if(!g.spreadHooked){g.map.on('zoomend',()=>spreadPins(g));g.spreadHooked=true;}
 const groups=[];
 for(const m of markers){
  const small=Boolean(m.card&&m.card.hidden);
  if(small){
   // Dots are never fanned out; they just sit at their own spot.
   if(!m.small||m.dx||m.dy){m.small=true;m.dx=0;m.dy=0;m.marker.setIcon(pinIcon(g.L,m.n,0,0,true));m.marker.setZIndexOffset(-1000);}
   continue;
  }
  if(m.small){m.small=false;m.dx=null;m.marker.setZIndexOffset(0);}
  const pt=g.map.latLngToLayerPoint(m.ll);
  const home=groups.find(list=>list.pt.distanceTo(pt)<24);
  if(home)home.items.push(m);else groups.push({pt,items:[m]});
 }
 for(const {items} of groups){
  const k=items.length;
  items.forEach((m,j)=>{
   let dx=0,dy=0;
   if(k>1&&k<=8){
    // small bunch: a neat ring just big enough for the pins
    const radius=Math.max(18,Math.ceil(16/Math.sin(Math.PI/k)));
    const angle=2*Math.PI*j/k-Math.PI/2;dx=Math.round(Math.cos(angle)*radius);dy=Math.round(Math.sin(angle)*radius);
   }else if(k>8){
    // big bunch: a tight spiral (never a giant ring); zooming in separates them
    const angle=j*2.39996;const radius=j?Math.min(90,15*Math.sqrt(j)):0;
    dx=Math.round(Math.cos(angle)*radius);dy=Math.round(Math.sin(angle)*radius);
   }
   if(m.dx===dx&&m.dy===dy)return;
   m.dx=dx;m.dy=dy;
   m.marker.setIcon(pinIcon(g.L,m.n,dx,dy,false));
  });
 }
}

// ---------------------------------------------------------------------------
// SHARE (added 11 Nov 2026). "Share this app" in the top bar, and "Share these
// results" after each answer. Phones get the normal share sheet; elsewhere the
// link is copied, and if copying is blocked (e.g. inside the Wix embed) the
// link is shown in a box to copy by hand. A shared results link reopens the
// same town, category and distance. A search made from the phone's GPS shares
// only the category and distance - never the visitor's own location.
// ---------------------------------------------------------------------------
const APP_URL='https://the-white-shire-quick-finder.pages.dev/';
const SHARE_NAMES={entertainment:'Entertainment',pub:'Pubs',coffee:'Cafés & coffee',walk:'Walks',shop:'Shopping',family:'Family days out',see:'Places to visit',heritage:'Historic places',event:'What’s on',stay:'Places to stay'};
function resultsLink(){
 const params=new URLSearchParams();
 if(state.locationSource==='manual'&&state.locName&&state.locName!=='your location')params.set('town',state.locName);
 if(state.intent&&SHARE_NAMES[state.intent])params.set('find',state.intent);
 if([2,5,10,20].includes(state.radius))params.set('radius',String(state.radius));
 const qs=params.toString();
 return APP_URL+(qs?'?'+qs:'');
}
function showShareBox(url,button){
 const holder=button&&button.parentElement;if(!holder)return;
 holder.querySelector('.share-box')?.remove();
 const box=el('div','share-box');
 box.append(el('span','','Copy this link:'));
 const input=document.createElement('input');input.type='text';input.readOnly=true;input.value=url;input.setAttribute('aria-label','Link to share');
 box.append(input);holder.append(box);
 input.focus();input.select();
}
async function shareLink(title,text,url,button){
 if(navigator.share){
  try{await navigator.share({title,text,url});return;}
  catch(e){if(e&&e.name==='AbortError')return;}
 }
 try{
  await navigator.clipboard.writeText(url);
  if(button){const label=button.dataset.label||button.textContent;button.dataset.label=label;button.textContent='✓ Link copied';setTimeout(()=>{button.textContent=label;},2500);}
  return;
 }catch{}
 showShareBox(url,button);
}
function shareApp(button){
 shareLink('The White Shire Quick Finder','The White Shire Quick Finder – find pubs, independent coffee, walks and what’s on near you in Yorkshire.',APP_URL,button);
}
function shareResults(button){
 const what=SHARE_NAMES[state.intent]||'Places';
 const where=state.locationSource==='manual'&&state.locName&&state.locName!=='your location'?' near '+state.locName:' near you';
 shareLink('The White Shire Quick Finder',what+where+' – found on The White Shire Quick Finder',resultsLink(),button);
}
// SHARE ONE PLACE (added 11 Nov 2026). A "Share" link on every result card,
// and so also in its map pin's pop-up (the pop-up copies the card's links).
// MAP LINKS (14 Nov 2026): never let Google guess from a business name or a
// street name. "6 North Promenade" was sending visitors to Cleethorpes, which
// also has a North Promenade. Use the exact pin when we have one, otherwise
// the full UK postcode on its own, which Google always places correctly.
function mapQuery(x){
 // 28 Nov 2026 (c): with a street address AND a full postcode, Map opens the place itself,
 // the same as Directions. The postcode keeps Google in the right town (the Cleethorpes fix).
 {const ad=popupAddress(x);if(ad.street&&fullPC(x.p))return ad.dest;}
 if(x.exact&&coordOK(x.a,x.o))return x.a.toFixed(5)+','+x.o.toFixed(5);
 const pc=String(x.p||'').toUpperCase().replace(/\s+/g,'');
 if(/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(pc))return pc.slice(0,-3)+' '+pc.slice(-3);
 if(coordOK(x.a,x.o)&&!x.approxTown)return x.a.toFixed(5)+','+x.o.toFixed(5);
 return '';
}
// Shares the place's White Shire page when it has one, otherwise a map link.
// One page-wide click handler, because the pin pop-up uses a copy of the card.
function addPlaceShare(links,x,wsLink){
 const name=String(x.n||'').trim();if(!name)return;
 let url=wsLink||'';
 if(!url){const q=mapQuery(x);if(!q)return;url='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(q);}
 const where=x.w?', '+x.w:'';
 const b=el('button','share-place','Share ↗');b.type='button';
 b.dataset.url=url;b.dataset.text=name+where+' – found on The White Shire Quick Finder';
 b.setAttribute('aria-label','Share '+name);
 links.append(b);
}
document.addEventListener('click',e=>{
 const b=e.target.closest&&e.target.closest('.share-place');if(!b)return;
 e.preventDefault();
 shareLink('The White Shire Quick Finder',b.dataset.text||'',b.dataset.url||APP_URL,b);
});
function addShareStyles(){
 if(document.getElementById('finder-share-styles'))return;
 const css=document.createElement('style');css.id='finder-share-styles';
 css.textContent='.share-app{border:1px solid var(--yellow,#f3ca32);background:transparent;color:inherit;padding:6px 10px;border-radius:999px;font:inherit;font-size:12px;font-weight:750;cursor:pointer;white-space:nowrap}'
  +'.share-app:focus-visible,.followup-controls button:focus-visible{outline:2px solid var(--yellow,#f3ca32);outline-offset:2px}'
  +'.share-box{flex-basis:100%;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;margin-top:6px;font-size:12px}'
  +'.share-box input{flex:1 1 220px;max-width:420px;padding:7px 9px;border-radius:8px;border:1px solid var(--yellow,#f3ca32);background:#fff;color:#111b34;font-size:13px}'
  +'.share-app-wrap{display:flex;justify-content:center;flex-wrap:wrap;margin:10px 0}'
  +'.share-place{background:none;border:0;padding:4px 0;color:var(--yellow,#f3ca32);text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:4px;font:inherit;font-size:14.5px;font-weight:800;cursor:pointer}'
  +'.pin-popup .share-place{color:#0b3a8a;font-size:13px;padding:2px 0}'
  +'.result-links .share-box{flex-basis:100%;justify-content:flex-start}';
 document.head.append(css);
}
function addShareAppButton(){
 addShareStyles();
 // (styles also cover the per-place Share links)
 if(document.querySelector('.share-app'))return;
 const button=el('button','share-app','↗ Share this app');
 button.type='button';
 button.setAttribute('aria-label','Share The White Shire Quick Finder');
 button.addEventListener('click',()=>shareApp(button));
 const top=document.querySelector('.top-actions');
 if(top){top.prepend(button);return;}
 const footer=document.querySelector('.site-footer');
 const wrap=el('div','share-app-wrap');wrap.append(button);
 if(footer)footer.before(wrap);else document.body.append(wrap);
}
// ---------------------------------------------------------------------------
// YOU ARE HERE (added 16 Nov 2026). When a search uses the visitor's current
// location, the map shows a blue "You are here" dot. A "Centre on me" button on
// every results map finds the visitor's position (with their permission), moves
// the dot there and centres the map on it. It does not change the search area.
// The position is only used on this device to draw the dot; it is never sent.
// ---------------------------------------------------------------------------
function youAreHereIcon(L){
 return L.divIcon({className:'you-are-here',html:'<span style="display:block;width:18px;height:18px;border-radius:50%;background:#1a73e8;border:3px solid #ffffff;box-shadow:0 0 0 6px rgba(26,115,232,.25),0 1px 4px rgba(0,0,0,.45)"></span>',iconSize:[24,24],iconAnchor:[12,12]});
}
function youAreHere(L,map,ll,old){
 if(old){old.setLatLng(ll);return old;}
 const marker=L.marker(ll,{icon:youAreHereIcon(L),keyboard:false,zIndexOffset:2000,title:'You are here',alt:'You are here'}).addTo(map);
 marker.bindTooltip('You are here',{permanent:true,direction:'top',offset:[0,-12]});
 return marker;
}
function addCentreOnMe(g){
 if(!navigator.geolocation||!g.map||!g.L)return;
 const L=g.L;
 const Control=L.Control.extend({options:{position:'topright'},onAdd(){
  const button=L.DomUtil.create('button','centre-on-me');
  button.type='button';
  button.textContent='◎ Centre on me';
  button.setAttribute('aria-label','Centre the map on your current location');
  button.style.cssText='background:#111931;color:#E7C332;border:1px solid #E7C332;border-radius:8px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.35)';
  L.DomEvent.disableClickPropagation(button);
  // 19 Nov 2026: after centring, the same button becomes "Back to results",
  // which returns the map to the view it had before (the search area).
  const centreLabel='◎ Centre on me',backLabel='↩ Back to results';
  const setMode=back=>{g.centred=back;button.textContent=back?backLabel:centreLabel;
   button.setAttribute('aria-label',back?'Return the map to the search results':'Centre the map on your current location');};
  button.addEventListener('click',()=>{
   if(button.disabled)return;
   if(g.centred&&g.homeView){
    g.map.setView(g.homeView.center,g.homeView.zoom);
    setMode(false);
    return;
   }
   button.disabled=true;button.textContent='Locating…';
   navigator.geolocation.getCurrentPosition(p=>{
    button.disabled=false;
    const ll=[p.coords.latitude,p.coords.longitude];
    if(!coordOK(ll[0],ll[1])){setMode(false);return;}
    g.homeView={center:g.map.getCenter(),zoom:g.map.getZoom()};
    g.me=youAreHere(L,g.map,ll,g.me);
    g.map.setView(ll,Math.max(g.map.getZoom(),15));
    setMode(true);
   },()=>{
    button.disabled=false;setMode(false);
    if(g.box&&!g.box.querySelector('.location-off')){
     const msg=el('p','map-note location-off','Your location isn’t available. Check that location is allowed for this site in your phone or browser settings.');
     g.box.append(msg);setTimeout(()=>msg.remove(),8000);
    }
   },{enableHighAccuracy:true,timeout:15000,maximumAge:60000});
  });
  return button;
 }});
 g.map.addControl(new Control());
}
function mapControl(g){
 const wrap=el('div','map-control');
 const button=el('button','map-toggle','');
 button.type='button';
 button.setAttribute('aria-expanded','false');
 button.textContent='⌖ '+mapLabel(g);
 g.button=button;
 wrap.append(button);
 button.addEventListener('click',async()=>{
  if(g.box){
   const open=g.box.hidden;
   g.box.hidden=!open;
   button.textContent=open?'✕ Hide map':'⌖ '+mapLabel(g);
   button.setAttribute('aria-expanded',String(open));
   if(open&&g.map)setTimeout(()=>g.map.invalidateSize(),50);
   return;
  }
  button.disabled=true;
  button.textContent='Loading map…';
  try{
   const L=await loadLeaflet();
   const box=el('div','map-box');
   const mapEl=el('div','result-map');
   mapEl.setAttribute('role','region');
   mapEl.setAttribute('aria-label','Map of these results');
   box.append(mapEl);
   const note=el('p','map-note',mapNote(g));
   box.append(note);
   wrap.append(box);
   const map=L.map(mapEl,{scrollWheelZoom:false,attributionControl:true});
   L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'}).addTo(map);
   if(coordOK(state.lat,state.lng)){
    L.circle([state.lat,state.lng],{radius:state.radius*1609.344,color:'#f3ca32',weight:1.5,dashArray:'5 6',fillOpacity:0.04,interactive:false}).addTo(map);
    if(state.locationSource==='gps'){
     // 16 Nov 2026: searching from the visitor's own position, so show it clearly.
     g.me=youAreHere(L,map,[state.lat,state.lng]);
    }else{
     const here=L.circleMarker([state.lat,state.lng],{radius:7,color:'#111b34',weight:3,fillColor:'#ffffff',fillOpacity:1}).addTo(map);
     here.bindTooltip('Searching around '+(state.locName||'here'),{direction:'top'});
    }
    g.bounds.push([state.lat,state.lng]);
   }
   g.L=L;g.map=map;g.box=box;g.note=note;
   addCentreOnMe(g);
   addPins(g);
   button.textContent='✕ Hide map';
   button.setAttribute('aria-expanded','true');
   setTimeout(()=>map.invalidateSize(),60);
  }catch(err){
   g.box=null;g.map=null;g.L=null;g.pinned=0;g.bounds=[];
   const fail=el('div','notice','The map couldn’t load just now. Use the “Map ↗” link on each card instead.');
   wrap.append(fail);
   button.textContent='⌖ Try the map again';
   setTimeout(()=>fail.remove(),8000);
  }finally{
   button.disabled=false;
  }
 });
 return wrap;
}
// Every search starts with six relevant places, then lets visitors discover more
// without increasing the search distance or losing the selected town.
// This is deliberately a local pagination of already-fetched records: clicking
// "Show more" never starts another FSA, heritage or Wix request.
function revealInSixes(container,intent){
  if(!container)return;
  const cards=[...container.querySelectorAll('.result-card')];
  if(cards.length<=6)return;
  cards.slice(6).forEach(c=>{c.hidden=true;});
  const controls=el('div','followup-controls');
  const button=el('button','','');
  button.type='button';
  let shown=6;
  const update=()=>{const left=cards.length-shown;button.textContent='Show '+Math.min(6,left)+' more '+(labels[intent]||'places')+' ('+left+' remaining)';};
  button.addEventListener('click',()=>{
    cards.slice(shown,shown+6).forEach(c=>{c.hidden=false;});
    {const g=container.__mapGroup;if(g&&g.map)spreadPins(g);}
    shown=Math.min(cards.length,shown+6);
    if(shown>=cards.length)controls.remove();else update();
  });
  update();
  controls.append(button);
  log.append(controls);
}
function moreResults(intent,available,alreadyShown,mapGroup){
  if(available.length<=alreadyShown)return;
  const controls=el('div','followup-controls');
  const button=el('button','','');
  button.type='button';
  let shown=alreadyShown;
  const update=()=>{
    const left=available.length-shown;
    button.textContent='Show '+Math.min(6,left)+' more '+(labels[intent]||'places')+' ('+left+' remaining)';
  };
  button.addEventListener('click',()=>{
    const next=available.slice(shown,shown+6);
    if(!next.length){controls.remove();return;}
    renderCards(next,mapGroup);
    const added=log.lastElementChild;
    log.insertBefore(added,controls);
    shown+=next.length;
    if(shown>=available.length)controls.remove();
    else update();
  });
  update();
  controls.append(button);
  log.append(controls);
}
function followups(options){const c=el('div','followup-controls');for(const [txt,fn] of options){const b=el('button','',txt);b.type='button';b.addEventListener('click',fn);c.append(b);}log.append(c);}
// Location is the user's choice, not a field we reset on every question.
// Keep it on this device until they change it. A granted browser permission lets
// us silently refresh the GPS on later visits, so people only grant access once.
const LOCATION_KEY='white-shire-qf-location-v2';
const MAX_CACHED_GPS_AGE=24*60*60*1000;
function updateLocationLabel(){
 const valid=coordOK(state.lat,state.lng);
 const selected=state.locationSource==='gps'?'your location'+(state.locNear?' near '+state.locNear:''):state.locName;
 $('location-current').textContent=valid?'Searching around '+selected+' · '+state.radius+' miles':'No search area selected yet';
 $('place-label').textContent=valid?'CHANGE TOWN OR POSTCODE':'ENTER A TOWN OR POSTCODE';
 $('location-note').textContent=valid
   ?(state.locationSource==='gps'?'✓ Found you'+(state.locNear?' near '+state.locNear:'')+' · change it here whenever you like':'✓ Area saved · change it here whenever you like')
   :'Type a place above, or use your phone’s location';
 const button=$('use-location');
 if(!button.disabled)button.innerHTML='<span aria-hidden="true">⌖</span> '+(state.locationSource==='gps'?'Refresh my location':'Use my current location');
 place.placeholder=valid?'Type another town or postcode':'e.g. Ackworth or WF7 7JL';
}
function nearestTownName(lat,lng){
 let best='',bestD=Infinity;
 for(const [name,p] of Object.entries(state.towns||{})){
  if(!coordOK(p?.[0],p?.[1])||name.length<3)continue;
  const d=hav(lat,lng,p[0],p[1]);
  if(d<bestD){bestD=d;best=name;}
 }
 return bestD<=10?best:'';
}
function saveLocation(loc,source='manual',quiet=false){
 if(!coordOK(loc.lat,loc.lng))return false;
 state.lat=loc.lat;state.lng=loc.lng;state.locName=loc.name||'your location';
 state.locationSource=source;state.locationSavedAt=Date.now();
 state.locationPrompted=false;
 // v67: GPS now shows a readable label in the white box too ("My location (near Pontefract)"),
 // so visitors can see it worked. The label matches state.locName, so it is never re-geocoded.
 state.locNear=source==='gps'?nearestTownName(state.lat,state.lng):'';
 if(source==='gps')state.locName=state.locNear?'My location (near '+state.locNear+')':'My location';
 place.value=state.locName;
 updateLocationLabel();
 try{localStorage.setItem(LOCATION_KEY,JSON.stringify({lat:state.lat,lng:state.lng,name:state.locName,source,at:state.locationSavedAt}));}catch{}
 return true;
}
function restoreLocation(){
 try{
  const saved=JSON.parse(localStorage.getItem(LOCATION_KEY)||'null');
  if(!saved||!coordOK(saved.lat,saved.lng))return;
  if(saved.source==='gps'&&Date.now()-saved.at>MAX_CACHED_GPS_AGE)return;
  saveLocation({lat:saved.lat,lng:saved.lng,name:saved.name},saved.source==='gps'?'gps':'manual',true);
  state.locationSavedAt=saved.at;
 }catch{}
}
async function refreshGrantedGPS(){
 if(!navigator.geolocation||!navigator.permissions?.query)return;
 try{
  const permission=await navigator.permissions.query({name:'geolocation'});
  if(permission.state!=='granted')return;
  // Respect a deliberately selected town: don't silently override manual search.
  if(state.locationSource==='manual')return;
  navigator.geolocation.getCurrentPosition(pos=>{
    saveLocation({lat:pos.coords.latitude,lng:pos.coords.longitude,name:'your location'},'gps',true);
    if(state.pendingQuery){const query=state.pendingQuery;state.pendingQuery='';ask(query,true);}
  },()=>{}, {enableHighAccuracy:false,timeout:10000,maximumAge:120000});
 }catch{}
}
const promptForLocation=()=>{
 state.pendingQuery=state.lastQuery;
 if(state.locationPrompted)return;
 state.locationPrompted=true;
 say('Enter a town or postcode in the white box and press “Search this area”, or tap “Use my current location”. I’ll remember it for your next question.');
 // No automatic focus: that was opening the Android keyboard and moving the page.
};
const emptyMessage="We haven't got anything to recommend here just yet, but we're expanding our Yorkshire listings all the time. Check back soon, or try searching a nearby town.";
const labels={entertainment:'live entertainment ideas',coffee:'cafés and coffee spots',pub:'pubs',heritage:'historic places',walk:'walks and outdoor trails',event:'events',family:'family ideas',see:'places to explore',shop:'shopping ideas',stay:'places to stay'};

// 29 Nov 2026 (v61): a map of Yorkshire on the start screen, with the Town Hubs.
// Tapping a hub pin searches that town. It hides once a search runs, and comes
// back with "Start again".
const startMapState={map:null,layer:null,L:null};
async function initStartMap(){
  const box=$('start-map'),canvas=$('start-map-canvas');
  if(!box||!canvas)return;
  try{
    const L=startMapState.L||await loadLeaflet();
    startMapState.L=L;
    if(!startMapState.map){
      // v78: clear the "Loading the Yorkshire map…" placeholder that stops
      // the panel sitting blank while the catalogue loads.
      canvas.replaceChildren();
      const map=L.map(canvas,{scrollWheelZoom:false,attributionControl:true});
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'}).addTo(map);
      map.fitBounds([[53.35,-2.45],[54.6,0.1]]);
      startMapState.map=map;startMapState.layer=L.layerGroup().addTo(map);
    }
    startMapState.layer.clearLayers();
    for(const h of state.hubs||[]){
      if(!coordOK(h.a,h.o)||!h.n)continue;
      const m=L.circleMarker([h.a,h.o],{radius:8,color:'#111b34',weight:2,fillColor:'#f3ca32',fillOpacity:1}).addTo(startMapState.layer);
      const pop=el('div','start-map-pop');
      pop.append(el('strong','',h.n+' Town Hub'));
      const go=el('button','','Search around '+h.n);go.type='button';
      go.addEventListener('click',()=>{const input=$('place-input');if(input){input.value=h.n;applyTypedLocation();}startMapState.map.closePopup();});
      pop.append(go);
      m.bindPopup(pop);m.bindTooltip(h.n,{direction:'top'});
    }
    setTimeout(()=>startMapState.map&&startMapState.map.invalidateSize(),60);
  }catch(e){box.hidden=true;}
}
// v67: the start map follows the SELECTED search area, never the phone by itself.
// A chosen town (e.g. Richmond while you're in Ackworth) gets a white "Searching
// around Richmond" pin; only when you tap "Use my current location" is the selected
// area your own position, shown with the blue "You are here" dot. The dashed ring
// is the chosen distance.
function showStartMapAt(lat,lng){
  const m=startMapState.map,L=startMapState.L;
  if(!m||!L||!coordOK(lat,lng))return;
  showStartMap(true);
  if(startMapState.sel)startMapState.sel.forEach(x=>m.removeLayer(x));
  const r=Number(state.radius)||5;
  const ring=L.circle([lat,lng],{radius:r*1609.344,color:'#f3ca32',weight:1.5,dashArray:'5 6',fillOpacity:0.04,interactive:false}).addTo(m);
  let pin;
  if(state.locationSource==='gps'){
    pin=L.marker([lat,lng],{icon:youAreHereIcon(L),keyboard:false,zIndexOffset:2000,title:'You are here',alt:'You are here'}).addTo(m);
    pin.bindTooltip('You are here',{permanent:true,direction:'top',offset:[0,-12]});
  }else{
    pin=L.circleMarker([lat,lng],{radius:7,color:'#111b34',weight:3,fillColor:'#ffffff',fillOpacity:1}).addTo(m);
    pin.bindTooltip('Searching around '+(state.locName||'here'),{permanent:true,direction:'top'});
  }
  startMapState.sel=[ring,pin];
  setTimeout(()=>{m.invalidateSize();m.fitBounds(ring.getBounds(),{padding:[12,12],maxZoom:14});},80);
  const box=$('start-map');if(box&&box.scrollIntoView)box.scrollIntoView({behavior:'smooth',block:'center'});
}
function showStartMap(show){
  const box=$('start-map');if(!box)return;
  box.hidden=!show;
  if(show&&startMapState.map)setTimeout(()=>startMapState.map.invalidateSize(),60);
}


// v81 (23 Dec 2026): a named place ("Talbot Malton") is a search, not a
// category question. Match listing names directly; the town word only
// ranks same-town copies first, it is never required in the name itself.
function namedPlaceMatches(q){
  const norm=v=>String(v||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
  const townWords=new Set(norm(state.locName).split(' ').filter(Boolean));
  const stop=new Set(['the','in','near','around','at','a','an','please','find','show','me','where','is','what','about']);
  const tokens=norm(q).split(' ').filter(w=>w.length>=3&&!stop.has(w)&&!townWords.has(w));
  if(!tokens.length)return [];
  const phrase=tokens.join(' ');
  const scored=[];
  for(const x of state.items||[]){
    if(!x.n||knownClosedPub(x))continue;
    const name=norm(x.n);
    const nameTokens=new Set(name.split(' '));
    let score=0;
    if(name===phrase||name==='the '+phrase)score=100;
    else if(name.includes(phrase))score=80;
    else if(tokens.every(t=>nameTokens.has(t)))score=60;
    else continue;
    if(x.w&&state.locName&&norm(x.w)===norm(state.locName))score+=20;
    const dist=coordOK(x.a,x.o)&&coordOK(state.lat,state.lng)?hav(state.lat,state.lng,x.a,x.o):null;
    scored.push({...x,dist,matchedTown:Boolean(x.w&&state.locName&&norm(x.w)===norm(state.locName)),_score:score});
  }
  scored.sort((a,b)=>b._score-a._score||((a.dist??1e9)-(b.dist??1e9))||String(a.n).localeCompare(String(b.n)));
  const seen=new Set();
  return scored.filter(x=>{const k=norm(x.n)+'|'+normalPC(x.p);if(seen.has(k))return false;seen.add(k);return true;}).slice(0,18);
}
async function ask(query,rerun=false){showStartMap(false);const q=String(query||'').trim().slice(0,320);if(!q)return;const currentRequest=++state.requestNumber;
  // Only show the current selection. Keeping every previous answer made new
  // categories appear beneath long result lists, where people missed them.
  log.replaceChildren();
  if(!rerun)say(q,'user');
  chat.value='';chat.style.height='auto';if(document.activeElement===chat&&matchMedia('(max-width:760px)').matches)chat.blur();
  state.lastQuery=q;const found=locationFromMessage(q);let location=null;
  if(found)location=await locationFromString(found);
  const typedPlace=place.value.trim();
  // Only treat a changed search-area field as a new location, not every follow-up.
  const placeChanged=typedPlace&&typedPlace.toLowerCase()!==String(state.locName||'').toLowerCase();
  if(!location&&placeChanged)location=await locationFromString(typedPlace);
  if(currentRequest!==state.requestNumber)return;
  if(!location&&(found||placeChanged)){
    const options=townSuggestions(found||typedPlace);
    say(options.length?'I couldn’t confirm that town. Did you mean one of these? Your last search area is unchanged.':'I couldn’t find that town or postcode. Your last search area is unchanged. Try another Yorkshire town or a full postcode.');
    if(options.length)followups(options.map(name=>[name,()=>{place.value=name;ask(q,true)}]));
    return;
  }
  if(location){saveLocation(location,'manual',true);
    if(location.correctedFrom)$('location-note').textContent='Showing '+location.name+' (corrected from “'+location.correctedFrom+'”).';
  }
  const intent=detectIntent(q);
  if(!intent){
    const named=namedPlaceMatches(q);
    if(named.length){
      const start=say(named.length===1?'I found '+named[0].n+(named[0].w?' in '+named[0].w:'')+'.':'I found '+named.length+' places matching “'+q+'”. Here '+(named.length===1?'it is':'they are')+'.');
      const list=renderCards(named);
      {const g=list&&list.__mapGroup;if(g&&g.button&&!g.box&&!g.button.disabled)g.button.click();}
      revealInSixes(list,'see');
      revealAnswer(start);
      return;
    }
    say('I can help you find cafés and coffee, shopping, pubs, walks, events, family activities, places to stay or places to explore. What would you fancy?');return;
  }
  state.intent=intent;
  $$('.quick-questions [data-query]').forEach(b=>{const active=detectIntent(b.dataset.query)===intent;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
  if(state.mode==='loading'){say('I’m still loading the listings. Please try again in a moment.');return;}
  if(state.mode==='unavailable'){say('Our live listings are temporarily unavailable, so I can’t give you a reliable recommendation just now. Please try again shortly.');return;}
  if(intent==='event'&&state.unavailableCollections.includes('WhatsOnMaster')){say('The current events feed is temporarily unavailable. I cannot reliably confirm what is on today or this weekend. Please try again later, or check the events page on The White Shire.');return;}
  if(!coordOK(state.lat,state.lng)){promptForLocation();return;}
  if(state.unavailableCollections.includes('FinderCurated')||state.unavailableCollections.includes('FreePlacesYorkshire')){
    warning('Some approved White Shire places are temporarily missing from the live feed. These results are incomplete; please try again later.');
  }
  if(state.mode==='preview'&&intent==='coffee'&&/outdoor seating|outside|terrace|dog.friendly|with (my |a )?dog/i.test(q)){say('I can find coffee nearby, but the saved listings do not confirm seating or dog-friendly details. I won’t claim a café has those facilities until the live source confirms it. Try asking for coffee generally, then check each venue’s details.');return;}
  if(state.mode!=='live'&&intent==='event'){
    say('For current events I need the live White Shire connection. It is unavailable right now, so I won’t recommend events from saved listings.');
    const c=el('div','followup-controls');const a=el('a','',"Browse What's On ↗");a.href='https://www.thewhiteshire.co.uk/whats-on-in-yorkshire1';a.target='_blank';a.rel='noopener';c.append(a);log.append(c);scroll();return;
  }
  state.externalItems=[];state.externalStatus='';
  if(intent==='pub'&&(state.mode==='live'||state.mode==='preview')){
    try{
      const found=await supplementaryPubs(state.lat,state.lng,state.radius);
      if(currentRequest!==state.requestNumber)return;
      state.externalItems=found.filter(x=>!knownClosedPub(x)&&!fsaNotAPub(x)&&!insideHubTown(x)&&!state.items.some(y=>similarExisting(x,y)));
      // The catalogue already contains a small group of manually researched local pubs.
      // It stays authoritative if one of those is also on the FSA feed.
      state.externalStatus='live';
    }catch(e){
      state.externalStatus='unavailable'; // still show existing Wix pubs
      state.externalItems=[];
    }
  }
  if(intent==='heritage'&&(state.mode==='live'||state.mode==='preview')){
    try{
      const [found,osmSee]=await Promise.all([supplementaryHeritage(state.lat,state.lng,state.radius),supplementaryOsm('see',state.lat,state.lng,state.radius).catch(()=>[])]);
      if(currentRequest!==state.requestNumber)return;
      const he=found.filter(x=>!state.items.some(y=>nearbyHeritageSaved(x,y)));
      // 21 Nov 2026: museums, castles, abbeys and ruins from the OpenStreetMap list also show under Historic places.
      const osmHist=osmSee.filter(x=>!insideHubTown(x)&&!state.items.some(y=>osmAlreadyListed(x,y))&&!he.some(y=>osmAlreadyListed(x,y)));
      state.externalItems=[...he,...osmHist];
      state.externalStatus='live';
    }catch(e){state.externalStatus='unavailable';state.externalItems=[];}
  }
  // 29 Nov 2026 (v60): independent cafés from the ready-made OpenStreetMap list fill the
  // gaps outside hub towns, exactly like family days out and places to see. Inside hub
  // towns the Town Hub cafés stay the only source (insideHubTown), and a café the
  // White Shire already lists is never shown twice (osmAlreadyListed).
  if(['family','see','shop','coffee'].includes(intent)&&(state.mode==='live'||state.mode==='preview')&&coordOK(state.lat,state.lng)){
    try{
      const types=intent==='see'?['see','family']:[intent];
      const found=(await Promise.all(types.map(t=>supplementaryOsm(t,state.lat,state.lng,state.radius).catch(()=>[])))).flat();
      if(currentRequest!==state.requestNumber)return;
      state.externalItems=found.filter(x=>!insideHubTown(x)&&!state.items.some(y=>osmAlreadyListed(x,y)));
      state.externalStatus='live';
    }catch(e){state.externalStatus='unavailable';state.externalItems=[];}
  }
  const available=results(intent,q,Number.MAX_SAFE_INTEGER);
  // 12 Nov 2026: every result is built and pinned on the map; cards show six at a time (revealInSixes).
  const list=available;
  // Short-radius walk searches must show relevant *local guides* before
  // resorting to far-away trails. Being named after a town does NOT verify
  // the trailhead is inside a 2/5-mile radius. Keep these in a distinct,
  // explicitly UNVERIFIED section rather than measured nearby results.
  // v57: walks without a verified start are not shown, so this section is off.
  const localWalkGuides=false
    ? state.items.filter(x=>x.t==='walk' && (x.approxTown || !coordOK(x.a,x.o)) &&
        String(x.w||'').trim().toLowerCase()===String(state.locName||'').trim().toLowerCase())
        .filter((x,i,arr)=>arr.findIndex(y=>
          (x.u&&y.u&&x.u.split(/[?#]/)[0].toLowerCase()===y.u.split(/[?#]/)[0].toLowerCase()) ||
          (x.n||'').toLowerCase().replace(/[^a-z0-9]/g,'')===(y.n||'').toLowerCase().replace(/[^a-z0-9]/g,'')
        )===i)
        .slice(0,4).map(x=>({...x,a:null,o:null,dist:null,approxTown:true}))
    : [];
  if(!list.length){
    if(localWalkGuides.length){
      const first=say(`I found ${localWalkGuides.length} walking ${localWalkGuides.length===1?'guide':'guides'} for ${state.locName}. Their starting points have NOT been verified within your ${state.radius}-mile radius. Open the original route map to check where each walk begins.`);
      renderCards(localWalkGuides);
      revealAnswer(first);
      const actions=[];
      if(state.radius<20)actions.push(['Try a wider area',()=>{setRadius(state.radius===2?5:state.radius===5?10:20);ask(q,true)}]);
      actions.push(['Change location',()=>{place.focus();place.select()}]);
      followups(actions);
      return;
    }
    const nearest=results(intent,q,Number.MAX_SAFE_INTEGER,Math.max(state.radius,40))
      .filter(x=>x.dist!=null&&x.dist>state.radius).slice(0,3);
    if(nearest.length){
      say(state.unavailableCollections.includes('FinderCurated')
        ? `Our approved local listings are temporarily incomplete, so I can't confirm whether ${labels[intent]||'places'} are available within ${state.radius} miles of ${state.locName}. These are alternatives from the sources currently responding, OUTSIDE your chosen search area. Check before travelling.`
        : `We haven't found a verified ${labels[intent]||'place'} within ${state.radius} miles of ${state.locName}. These are the nearest listed alternatives, OUTSIDE your chosen search area. Only the distances printed on the cards are postcode-based approximations; check route starting points on the original map.`);
      renderCards(nearest);
    }else{
      say(state.unavailableCollections.includes('FinderCurated')
        ? 'Approved local White Shire listings are temporarily unavailable, so I cannot reliably confirm what is nearby. Please try again later.'
        : 'No verified local matches within '+state.radius+' miles of '+state.locName+'. '+emptyMessage+' We won’t invent places to fill the gap.');
    }
    const actions=[];
    if(state.radius<20)actions.push(['Try a wider area',()=>{setRadius(state.radius===2?5:state.radius===5?10:20);ask(q,true)}]);
    actions.push(['Change location',()=>{place.focus();place.select()}]);
    followups(actions);return;
  }
  const hasExternal=available.some(x=>x.sourceKind==='external');
  const unlocated=available.filter(x=>x.dist==null).length;
  // Counts are for the chosen search area, not the town alone: say the
  // radius and place with the number, so Finder, Planner and hub totals
  // (different areas) do not look like they disagree.
  const searchArea=state.locationSource==='gps'?'your location':state.locName;
  const intro=unlocated===available.length
    ? `I found ${available.length} ${labels[intent]||'places'} listed for ${state.locName} in your ${state.radius}-mile search, but their exact distances are not verified. Here are the area guides.`
    : list.length>6
      ? `I found ${available.length} ${labels[intent]||'places'} within ${state.radius} miles of ${searchArea}. All ${available.length} are on the map; here are six to start with.`
      : `I found ${list.length} ${labels[intent]||'places'} within ${state.radius} miles of ${searchArea}. Here ${list.length===1?'is one suggestion':'are a few suggestions'}.`;
  const areaCaveat=unlocated&&unlocated<available.length?' Town-area entries with no confirmed distance are labelled separately.':'';
  const answerStart=say(intro+areaCaveat+(hasExternal?' Results include White Shire listings and independently sourced places.':''));
  const mainList=renderCards(list);
  // 12 Nov 2026: open the map straight away (the button still hides/shows it).
  {const g=mainList&&mainList.__mapGroup;if(g&&g.button&&!g.box&&!g.button.disabled)g.button.click();}
  // Cards beyond the first six are built (so their pins and pop-ups are on the
  // map) but kept hidden until the visitor taps "Show 6 more".
  revealInSixes(mainList,intent);
  // Give locally named recorded guides visibility even when a measured
  // route in an adjacent town qualifies. These are NOT counted as within radius.
  if(localWalkGuides.length){
    const measuredUrls=new Set(available.map(x=>String(x.u||'').split(/[?#]/)[0].toLowerCase()).filter(Boolean));
    const extra=localWalkGuides.filter(x=>!measuredUrls.has(String(x.u||'').split(/[?#]/)[0].toLowerCase()));
    if(extra.length){
      warning(`Also recorded for ${state.locName}: these walk starting points are NOT distance-verified for your ${state.radius}-mile search. Use the original route map.`);
      renderCards(extra);
    }
  }
  if(hasExternal&&intent==='heritage')warning('Historic England NHLE records identify nationally protected places, not confirmed visitor attractions. Some are on private land. Check access before setting off. © Historic England / Crown copyright and database right, Open Government Licence v3.0.');
  if(state.mode==='preview')warning('White Shire listings are from a saved snapshot because the live Wix connection is unavailable. Check current opening and availability.');
  if(intent==='pub'&&state.mode==='preview'){
    if(state.externalStatus==='unavailable')warning('Live FSA pub search is unavailable in this preview. The results shown are saved White Shire listings only.');
    else if(state.externalStatus==='live'&&!hasExternal)warning('The FSA source responded, but no additional eligible pubs were included in these results.');
  }
  if(intent==='heritage'&&state.externalStatus==='unavailable')warning('Historic England data is unavailable in this preview. Showing any matching White Shire listings only.');
  if(intent==='heritage'&&state.externalStatus==='live'&&!hasExternal)warning('Historic England responded, but no additional matching heritage records appeared in these results.');
  if(intent==='walk'&&state.blogStatus!=='live')warning('Some walking-blog results use saved records. Follow the walk article and original Komoot map for route details.');
  if(intent==='entertainment')warning('Gig and show details come from published listings. Check with the venue or organiser before you go.');
  if(intent==='event')warning('Event date ranges are taken from published listings; some multi-date programmes run only on selected days. Check the organiser’s event page for the exact session.');
  revealAnswer(answerStart);
  const options=[];if(intent==='walk'&&state.radius<20)options.push(['Search more walks further out',()=>{setRadius(state.radius<=2?5:state.radius<=5?10:20);ask(q,true);}]);/* 12 Nov 2026: Find a coffee / Find a walk / What's on? removed - the category buttons below do this */followups(options);
  addShareResults();
}
function addShareResults(){
 addShareStyles();
 const controls=log.lastElementChild;
 if(!controls||!controls.classList.contains('followup-controls'))return;
 const button=el('button','share-results','↗ Share these results');
 button.type='button';
 button.addEventListener('click',()=>shareResults(button));
 controls.append(button);
}
function setRadius(v){state.radius=v;$$('#radius-options button').forEach(b=>{const selected=Number(b.dataset.radius)===v;b.classList.toggle('selected',selected);b.setAttribute('aria-pressed',selected?'true':'false')});updateLocationLabel();}
async function useLocation(){
 const btn=$('use-location');
 if(!navigator.geolocation){say('Location isn’t available in this browser. Enter a Yorkshire town or postcode instead.');return;}
 if(btn.disabled)return;
 btn.disabled=true;btn.textContent='Locating…';
 navigator.geolocation.getCurrentPosition(p=>{
   btn.disabled=false;
   saveLocation({lat:p.coords.latitude,lng:p.coords.longitude,name:'your location'},'gps');
   updateLocationLabel();
   // Only rerun a pending search or the current search if the user pressed GPS manually.
   if(state.pendingQuery){const query=state.pendingQuery;state.pendingQuery='';ask(query,true);}
   else if(state.lastQuery)ask(state.lastQuery,true);
   else{
     say('Found you'+(state.locNear?' near '+state.locNear:'')+'. Now pick coffee, walks, pubs or something else.');
     showStartMapAt(state.lat,state.lng);
   }
 },err=>{
   btn.disabled=false;updateLocationLabel();
   const message=err?.code===1?'Location access was blocked. Allow it for this site in Chrome settings, or enter a town.':'Couldn’t get a GPS fix. Your last saved location is unchanged; you can also enter a town.';
   say(message);
 },{enableHighAccuracy:false,timeout:12000,maximumAge:120000});
}

async function load(){try{
  // Only the saved core catalogue is mandatory. A network failure of one
  // optional endpoint must NOT leave visitors staring at a broken search.
  // Event recommendations still require the live, dated Wix source.
  // A stalled optional API must not trap visitors on an endless loading screen.
  // We always label saved results as saved; events require a live dated feed.
  const optionalFetch=(url,ms)=>fetch(url,{signal:AbortSignal.timeout(ms)}).catch(()=>null);
  // v80 (23 Dec 2026): the saved preview catalogue (~55 KiB) is only a
  // fallback, so it is no longer downloaded on every load. The small
  // geo/towns/hubs file loads instead; preview items are fetched only if
  // the live catalogue fails, has not arrived within 4 seconds, or the
  // walking-blog feed is unavailable. Fallback labelling is unchanged.
  let previewPromise=null;
  const loadPreview=()=>previewPromise||(previewPromise=fetch('/data/preview.json',{signal:AbortSignal.timeout(12000)})
    .then(async r=>{const j=await r.json();if(!j?.items?.length)throw Error('Missing preview catalogue');return j;}));
  const livePromise=optionalFetch('/api/catalog',25000);
  const slowTimer=setTimeout(()=>{loadPreview().catch(()=>{});},4000);
  const [geoResponse,localResponse,postcodeResponse]=await Promise.all([
    optionalFetch('/data/geo.json',12000),
    optionalFetch('/data/verified-local-pubs.json',8000),
    optionalFetch('/api/curated-postcodes',8000)
  ]);
  const localPubs=localResponse?.ok?(await localResponse.json()).items||[]:[];
  // Unapproved editorial candidates must never bypass the live Wix approval filter.
  // Old data/verified-coverage.json included staged research without approval.
  // Published CMS items arrive from /api/catalog; saved walking-blog excerpts
  // are used *only* when Blog API permission is unavailable, and are labelled.
  let preview=null;
  if(geoResponse?.ok){try{preview=await geoResponse.json();}catch{preview=null;}}
  if(!preview||!preview.geo){preview=await loadPreview();}
  state.geo=preview.geo||{};
  // Batch-geocode new CMS postcodes when the feed changes. No static ZIP postcode list is required.
  const addLivePostcodes=async items=>{
    // v83: only listings without a pin need a postcode position (761 of
    // 1,713 missing postcodes on 24 Dec); pinned listings never wait.
    const list=[...new Set(items.filter(x=>!coordOK(x.a,x.o)).map(x=>normalPC(x.p)).filter(x=>fullPC(x)&&!state.geo[x]))].slice(0,1200);
    if(!list.length)return;
    // Pages adds new postcodes without a redeploy. Limit each request and serve all
    // eligible verified entries, not just the first few hundred.
    const chunks=[];for(let i=0;i<list.length;i+=300)chunks.push(list.slice(i,i+300));
    const results=await Promise.allSettled(chunks.map(async postcodes=>{
      const response=await fetch('/api/live-postcodes',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({postcodes}),signal:AbortSignal.timeout(11000)});
      if(!response.ok)throw Error('Postcode lookup unavailable');
      return response.json();
    }));
    for(const result of results){if(result.status!=='fulfilled')continue;
      for(const [postcode,position] of Object.entries(result.value.geo||{})){
        if(coordOK(position?.[0],position?.[1]))state.geo[postcode]=position;
      }
    }
  };
  // A real published venue/start postcode provides a more useful area location
  // than the centre of its nearest town. The batch is server-cached for a week.
  if(postcodeResponse?.ok){try{const postcodeData=await postcodeResponse.json();for(const [pc,coords] of Object.entries(postcodeData.geo||{})){if(coordOK(coords?.[0],coords?.[1]))state.geo[pc]=coords;}}catch{}}
  state.towns=preview.towns||{};state.hubs=preview.hubs||[];initStartMap();
  // v83: resolve a linked town as soon as town centres arrive, in parallel
  // with the catalogue, instead of after the whole catalogue has loaded.
  applyLinkedLocation().catch(()=>{});for(const [name,postcode] of [['Brockadale','WF83LJ'],['Nostell','WF41QE'],['Wintersett','WF42EB'],['Kippax','LS257LY']]){const loc=state.geo[postcode];if(loc&&coordOK(loc[0],loc[1]))state.towns[name]=loc;}for(const h of state.hubs){if(coordOK(h.a,h.o))state.towns[h.n]=[h.a,h.o];}
  const liveResponse=await livePromise;clearTimeout(slowTimer);
  if(liveResponse?.ok){const live=await liveResponse.json();if((live.mode==='live'||live.mode==='partial')&&Array.isArray(live.items)){
    state.blogStatus=live.blogStatus||'unavailable';
    // The Worker uses a separate field for optional CMS failures (including
    // FinderCurated). Ignoring that field mislabels an incomplete feed as healthy.
    const missingSources=[
      ...(Array.isArray(live.unavailable)?live.unavailable:[]),
      ...(Array.isArray(live.optionalUnavailable)?live.optionalUnavailable:[])
    ];
    state.unavailableCollections=[...new Set(missingSources.filter(x=>typeof x==='string'&&x.length<90))];
    // v80: worker strips the repeated White Shire URL prefix; restore it
    // here so every later comparison and link sees the full URL as before.
    for(const x of live.items){if(typeof x.u==='string'&&x.u.startsWith('/'))x.u=BASE+x.u;if(typeof x.web==='string'&&x.web.startsWith('/'))x.web=BASE+x.web;}
    const combined=[...live.items,...localPubs];
    if(state.blogStatus==='unavailable'){
      const saved=preview.items?preview:await loadPreview();
      combined.push(...saved.items.filter(x=>x.b===true).map(x=>({...x,datedWalkPreview:true})));
    }
    if(Array.isArray(live.hubs)&&live.hubs.length)state.hubs=live.hubs;
    initStartMap();
    for(const x of live.hubs||[]){if(coordOK(x.a,x.o))state.towns[x.n]=[x.a,x.o];}
    state.items=decorate(combined);state.mode='live';
    // v83: postcode positions fill in behind the first answer. Give a fast
    // (cached) fill 400ms to land, then show results; pins improve for the
    // next search once the fill completes and items are redecorated.
    const postcodeFill=addLivePostcodes(combined).then(()=>{state.items=decorate(combined);}).catch(()=>{});
    await Promise.race([postcodeFill,new Promise(r=>setTimeout(r,400))]);
    if(state.unavailableCollections.includes('FinderCurated')){
      warning('Some verified White Shire town and heritage listings are temporarily unavailable. Searches may be incomplete; please try again later.');
    }
    const otherMissing=state.unavailableCollections.filter(x=>x!=='FinderCurated');
    if(otherMissing.length)warning('Some live listing categories are temporarily unavailable: '+otherMissing.join(', ')+'. Available categories remain usable; missing events are not replaced with expired saved events.');
    setStatus(state.unavailableCollections.length?'Live listings · some categories unavailable':state.blogStatus==='live'?'Using live White Shire listings':'Live listings · some walking records from a saved copy',(state.unavailableCollections.length||state.blogStatus!=='live')?'warn':'');return;
  }
  if(live.mode==='unavailable'){state.mode='unavailable';setStatus('Live listings temporarily unavailable','warn');warning('The live Wix feed is temporarily unavailable. Saved results have not been substituted without notice.');return;}}
  const saved=preview.items?preview:await loadPreview();
  state.items=decorate([...saved.items,...localPubs]);state.mode='preview';
  setStatus('Saved listings · live updates unavailable','warn');
 }catch(e){console.error('Quick Finder catalogue failure',e);state.mode='unavailable';setStatus('Listings unavailable','warn');warning('The listing data could not be loaded. Please refresh the page and try again.');}}
form.addEventListener('submit',e=>{e.preventDefault();ask(chat.value)});
chat.addEventListener('input',()=>{chat.style.height='auto';chat.style.height=Math.min(chat.scrollHeight,100)+'px'});
chat.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();form.requestSubmit()}});
$$('[data-query]').forEach(b=>b.addEventListener('click',()=>ask(b.dataset.query)));
$$('#radius-options button').forEach(b=>b.addEventListener('click',()=>{const value=Number(b.dataset.radius);if(value===state.radius)return;setRadius(value);if(state.lastQuery)ask(state.lastQuery,true);else say('Search distance set to '+value+' miles. What would you like to find?');}));
$('use-location').addEventListener('click',useLocation);
// One tap starts recording, one blip confirms it; ending produces two blips.
// The visible state is authoritative when a browser blocks audio feedback.
const speechButton=$('voice-input');
const bigVoiceButton=$('big-voice-action');
const voiceFeedback=$('voice-feedback');
const voiceLiveStatus=$('voice-live-status');
const Recognizer=window.SpeechRecognition||window.webkitSpeechRecognition;
const canRecord=Boolean(navigator.mediaDevices?.getUserMedia&&window.MediaRecorder);
let voiceServerEnabled=false,voiceBusy=false,mediaRecorder=null,mediaStream=null;
let voiceTimer=null,nativeRecognition=null,voiceAudio=null,recognitionStarted=false,recognitionErrored=false;
// Browser speech recognition is preferred where supported, so phone voice does not
// depend on a preview/production Workers AI binding. Failed browser recognition may
// offer the server recorder as a one-tap fallback if that service is available.
let retryWithServerVoice=false;
let silenceCheckTimer=null,voiceAudioSource=null,voiceAnalyser=null,discardRecording=false;
function stopSilenceDetection(){
  if(silenceCheckTimer){clearInterval(silenceCheckTimer);silenceCheckTimer=null;}
  try{voiceAudioSource?.disconnect();}catch{}
  try{voiceAnalyser?.disconnect();}catch{}
  voiceAudioSource=null;voiceAnalyser=null;
}
function autoStopAfterSilence(stream){
  // Web Audio is optional: unsupported devices retain the safety time limit.
  try{
    if(!voiceAudio?.createMediaStreamSource||!voiceAudio?.createAnalyser)return;
    const source=voiceAudio.createMediaStreamSource(stream);
    const analyser=voiceAudio.createAnalyser();
    analyser.fftSize=1024;
    source.connect(analyser);
    voiceAudioSource=source;voiceAnalyser=analyser;
    const buf=new Uint8Array(analyser.fftSize);
    let startedAt=performance.now(),lastSpeech=0,spoken=false,frames=0;
    let floor=0.004;
    silenceCheckTimer=setInterval(()=>{
      if(mediaRecorder?.state!=='recording'){stopSilenceDetection();return;}
      analyser.getByteTimeDomainData(buf);
      let energy=0;
      for(let i=0;i<buf.length;i++){const v=(buf[i]-128)/128;energy+=v*v;}
      const rms=Math.sqrt(energy/buf.length);
      const now=performance.now(),elapsed=now-startedAt;
      if(!spoken&&elapsed<250)floor=0.85*floor+0.15*rms;
      const threshold=Math.max(0.016,floor*2.2);
      if(rms>threshold){frames++;if(frames>=2){spoken=true;lastSpeech=now;}}
      else{frames=0;}
      if(spoken&&elapsed>850&&now-lastSpeech>1800){finishRecorder();}
    },110);
  }catch{stopSilenceDetection();}
}

function voiceNotice(message){
  if(voiceFeedback){voiceFeedback.textContent=message;voiceFeedback.hidden=!message;}
  if(voiceLiveStatus)voiceLiveStatus.textContent=message;
}
function voiceMode(mode){
  const listening=mode==='listening',processing=mode==='processing';
  for(const btn of [speechButton,bigVoiceButton]){
    if(!btn)continue;
    btn.classList.toggle('listening',listening);
    btn.classList.toggle('processing',processing);
    btn.setAttribute('aria-pressed',String(listening));
    btn.setAttribute('aria-label',listening?'Listening — tap to stop early':processing?'Processing voice question':'Ask by voice');
    btn.disabled=processing;
  }
  if(bigVoiceButton){
    const label=bigVoiceButton.querySelector('.voice-label');
    if(label) label.textContent=listening?'Listening — speak naturally':processing?'Understanding your question…':'Tap to ask by voice';
  }
}
// Create or resume AudioContext synchronously within the user's click event.
// Audio may be unavailable in silent mode; visible states work independently.
function unlockVoiceAudio(){
  try{
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)return;
    if(!voiceAudio)voiceAudio=new Audio();
    if(voiceAudio.state==='suspended')voiceAudio.resume().catch(()=>{});
  }catch{}
}
function voiceBlips(count){
  try{
    if(!voiceAudio||voiceAudio.state==='closed')return;
    for(let i=0;i<count;i++){
      const t=voiceAudio.currentTime+.02+i*.19;
      const o=voiceAudio.createOscillator();
      const g=voiceAudio.createGain();
      o.type='sine';o.frequency.setValueAtTime(850,t);
      g.gain.setValueAtTime(.0001,t);
      g.gain.exponentialRampToValueAtTime(.18,t+.015);
      g.gain.exponentialRampToValueAtTime(.0001,t+.11);
      o.connect(g);g.connect(voiceAudio.destination);
      o.start(t);o.stop(t+.125);
    }
  }catch{}
}
function stopTracks(){
  stopSilenceDetection();
  if(mediaStream){mediaStream.getTracks().forEach(t=>t.stop());mediaStream=null;}
}
function finishRecorder(){
  if(voiceTimer){clearTimeout(voiceTimer);voiceTimer=null;}
  if(mediaRecorder?.state==='recording'){
    try{mediaRecorder.stop();}catch{voiceMode('idle');stopTracks();voiceBusy=false;}
  }
}
async function checkVoiceService(){
  try{
    const r=await fetch('/api/voice-status',{cache:'no-store'});
    const body=r.ok?await r.json():{};
    voiceServerEnabled=body.ready===true;
  }catch{voiceServerEnabled=false;}
  if(!voiceServerEnabled&&!Recognizer){
    voiceNotice('Voice needs browser speech recognition or the Cloudflare AI voice binding. You can still type a question.');
  }
}
async function uploadRecording(blob){
  try{
    if(blob.size<500)throw Error('No usable audio was recorded.');
    if(blob.size>2*1024*1024)throw Error('That recording was too long. Try a shorter question.');
    voiceNotice('Understanding your question…');
    const response=await fetch('/api/transcribe',{
      method:'POST',body:blob,headers:{'Content-Type':blob.type||'audio/webm'},cache:'no-store',signal:AbortSignal.timeout(25000)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.message||'Voice transcription is unavailable just now.');
    const heard=typeof data.text==='string'?data.text.trim():'';
    if(!heard)throw Error('I did not catch that. Try speaking again.');
    voiceNotice('Heard: '+heard);
    chat.value=heard;chat.dispatchEvent(new Event('input'));
    await ask(heard);
  }catch(err){
    retryWithServerVoice=false;
    voiceNotice((err?.name==='TimeoutError'?'Voice took too long. Try again.':err?.message||'Voice could not be processed.')+
      (Recognizer?' Tap the microphone again to retry using your browser.':' You can also type your question.'));
  }finally{
    voiceBusy=false;mediaRecorder=null;voiceMode('idle');stopTracks();
  }
}
async function startRecording(){
  if(voiceBusy)return;
  voiceBusy=true;
  try{
    voiceNotice('Allow microphone access if your phone asks.');
    const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
    mediaStream=stream;
    const format=['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
    const rec=format?new MediaRecorder(stream,{mimeType:format}):new MediaRecorder(stream);
    mediaRecorder=rec;
    const chunks=[];
    let failed=false;
    rec.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
    rec.onstart=()=>{
      voiceMode('listening');voiceNotice('● Listening… I’ll stop after you finish speaking. Tap to stop early.');voiceBlips(1);
    };
    rec.onerror=()=>{
      failed=true;voiceNotice('Recording failed. Please try again or use the keyboard microphone.');
      stopTracks();voiceBusy=false;voiceMode('idle');
    };
    rec.onstop=()=>{
      if(voiceTimer){clearTimeout(voiceTimer);voiceTimer=null;}
      stopTracks();
      if(failed||discardRecording){discardRecording=false;mediaRecorder=null;voiceBusy=false;voiceMode('idle');return;}
      voiceBlips(2);voiceMode('processing');voiceNotice('Recording finished. Understanding your question…');
      uploadRecording(new Blob(chunks,{type:rec.mimeType||chunks[0]?.type||'audio/webm'}));
    };
    rec.start();
    autoStopAfterSilence(stream);
    // Safety stop if speech is not detected or Web Audio is unavailable.
    voiceTimer=setTimeout(finishRecorder,15000);
  }catch(err){
    stopTracks();voiceBusy=false;mediaRecorder=null;voiceMode('idle');
    const message=err?.name==='NotAllowedError'?'Microphone access was refused. Allow it in your browser settings.':
      err?.name==='NotFoundError'?'No microphone was found.':'Microphone recording could not start on this device.';
    voiceNotice(message+' You can still type or use your keyboard microphone.');
  }
}
function startBrowserRecognition(){
  if(!Recognizer){
    voiceNotice('Voice recognition is not available on this browser. Use your phone keyboard microphone or type your question.');
    return;
  }
  if(nativeRecognition){try{nativeRecognition.stop();}catch{}return;}
  try{
    const rec=new Recognizer();
    nativeRecognition=rec;recognitionStarted=false;recognitionErrored=false;
    rec.lang='en-GB';rec.continuous=false;rec.interimResults=false;rec.maxAlternatives=1;
    let handled=false;
    const timeout=setTimeout(()=>{
      if(!handled&&nativeRecognition===rec){recognitionErrored=true;voiceNotice('Nothing heard. Please try again.');try{rec.abort();}catch{}}
    },14000);
    rec.onstart=()=>{
      recognitionStarted=true;voiceMode('listening');voiceNotice('● Listening… I’ll stop when you finish speaking.');voiceBlips(1);
    };
    rec.onresult=e=>{
      const heard=e.results?.[0]?.[0]?.transcript?.trim()||'';
      if(heard&&!handled){handled=true;clearTimeout(timeout);chat.value=heard;chat.dispatchEvent(new Event('input'));voiceNotice('Heard: '+heard);try{rec.stop();}catch{}ask(heard);}
    };
    rec.onerror=e=>{
      clearTimeout(timeout);
      if(handled||e.error==='aborted')return;
      recognitionErrored=true;
      // A Chrome speech-service failure is not the same as microphone failure.
      // Let the person choose the independent Cloudflare recorder next time.
      const canUseServer=voiceServerEnabled&&canRecord&&e.error!=='not-allowed'&&e.error!=='audio-capture';
      retryWithServerVoice=canUseServer;
      const problems={
        'no-speech':'No speech was detected.',
        'not-allowed':'Microphone access was blocked. Allow it in your browser settings.',
        'service-not-allowed':'Your browser blocked speech recognition.',
        'network':'The browser speech service could not connect.',
        'audio-capture':'No microphone could be used.',
        'language-not-supported':'English voice recognition is not supported on this device.'
      };
      voiceNotice((problems[e.error]||'Speech recognition failed.')+
        (canUseServer?' Tap the microphone again to try the alternative voice service.':' You can type instead.'));
    };
    rec.onend=()=>{
      clearTimeout(timeout);
      if(nativeRecognition!==rec)return;
      nativeRecognition=null;
      if(recognitionStarted)voiceBlips(2);
      voiceMode('idle');
      if(!handled&&!recognitionErrored)voiceNotice('Stopped listening. No question was received. Try again.');
    };
    rec.start();
  }catch{
    nativeRecognition=null;voiceMode('idle');
    retryWithServerVoice=voiceServerEnabled&&canRecord;
    voiceNotice(retryWithServerVoice
      ? 'Browser speech recognition could not start. Tap the microphone again to try the alternative voice service.'
      : 'Speech recognition could not start. Try typing your question instead.');
  }
}
const voiceTap=()=>{
  unlockVoiceAudio();
  if(mediaRecorder?.state==='recording'){finishRecorder();return;}
  if(nativeRecognition){try{nativeRecognition.stop();}catch{}return;}
  if(voiceBusy)return;
  // Use Chrome/Android's built-in speech recognition first, independent of AI binding.
  if(Recognizer&&!retryWithServerVoice){startBrowserRecognition();return;}
  if(voiceServerEnabled&&canRecord){retryWithServerVoice=false;startRecording();return;}
  retryWithServerVoice=false;
  startBrowserRecognition();
};
for(const btn of [speechButton,bigVoiceButton])if(btn)btn.addEventListener('click',voiceTap);
checkVoiceService();

$('new-chat').addEventListener('click',()=>{
  showStartMap(true);
  if(nativeRecognition){recognitionErrored=true;try{nativeRecognition.abort();}catch{}nativeRecognition=null;}
  if(mediaRecorder?.state==='recording'){discardRecording=true;try{mediaRecorder.stop();}catch{}}
  if(voiceTimer){clearTimeout(voiceTimer);voiceTimer=null;}
  stopTracks();voiceBusy=false;voiceMode('idle');voiceNotice('');retryWithServerVoice=false;
  state.intent='';state.lastQuery='';state.pendingQuery='';state.requestNumber++;
  log.innerHTML='';
  $$('.quick-questions [data-query]').forEach(b=>{b.classList.remove('selected');b.setAttribute('aria-pressed','false');});
  say('Fresh chat, same saved location. What would you like to discover?');
  if(matchMedia('(max-width:700px)').matches){document.querySelector('.voice-hero')?.scrollIntoView({block:'center',behavior:'instant'});}
});
// A separate, unmistakable location form works both with the keyboard Enter
// key and the full-width button. An unsuccessful lookup retains the old area.
async function applyTypedLocation(){
 const name=place.value.trim();
 if(state.locationSource==='gps'&&name&&name===state.locName&&coordOK(state.lat,state.lng)){updateLocationLabel();showStartMapAt(state.lat,state.lng);return;}
 if(!name){
   $('location-note').textContent='Type a town or postcode in the white box first.';
   place.focus();
   return;
 }
 const button=$('apply-location');
 if(button.disabled)return;
 button.disabled=true;
 button.textContent='Finding area…';
 try{
   const loc=await locationFromString(name);
   if(!loc){
     place.setAttribute('aria-invalid','true');
     const options=townSuggestions(name);
     $('location-note').textContent=options.length?'Did you mean: '+options.join(' / ')+'? Choose a suggestion below.':'Area not found. Check the town or postcode and try again.';
     const wrap=$('town-suggestions');wrap.replaceChildren();
     for(const candidate of options){
       const btn=el('button','town-suggestion',candidate);btn.type='button';
       btn.addEventListener('click',()=>{place.value=candidate;applyTypedLocation()});
       wrap.append(btn);
     }
     wrap.hidden=!options.length;
     return;
   }
   $('town-suggestions').hidden=true;$('town-suggestions').replaceChildren();
   place.removeAttribute('aria-invalid');
   if(document.activeElement===place&&matchMedia('(max-width:700px)').matches)place.blur();
   saveLocation(loc,'manual');
   if(loc.correctedFrom)$('location-note').textContent='Showing '+loc.name+' (corrected from “'+loc.correctedFrom+'”).';
   const query=state.pendingQuery||state.lastQuery;
   state.pendingQuery='';
   if(query)await ask(query,true);
   else{say('Searching around '+loc.name+'. Choose a category to see what’s nearby.');showStartMapAt(state.lat,state.lng);}
 }catch(e){
   $('location-note').textContent='Could not change the search area. Try again.';
 }finally{
   button.disabled=false;
   button.textContent='Search this area';
 }
}
$('location-form').addEventListener('submit',e=>{e.preventDefault();applyTypedLocation();});
place.addEventListener('input',()=>{place.removeAttribute('aria-invalid');$('town-suggestions').hidden=true;$('town-suggestions').replaceChildren();});

// A public, read-only connection for the Day Planner and Town Hubs: link to the
// existing Quick Finder with a town, a category and an optional distance.
// No new database, no automatic promotion into a recommended day-out stop.
let linkedLocationPromise=null;
function applyLinkedLocation(){
 if(linkedLocationPromise)return linkedLocationPromise;
 linkedLocationPromise=(async()=>{
  const params=new URLSearchParams(window.location.search);
  const target=String(params.get('town')||'').trim().slice(0,90);
  const radius=Number(params.get('radius'));
  if([2,5,10,20].includes(radius))setRadius(radius);
  if(!target)return true;
  const location=await locationFromString(target);
  if(!location){$('location-note').textContent='Linked town not found. Enter a town or postcode above.';$('location-current').textContent='No search area selected yet';return false;}
  saveLocation(location,'manual',true);
  return true;
 })();
 return linkedLocationPromise;
}
async function initialiseLinkedSearch(){
 const params=new URLSearchParams(window.location.search);
 const find=String(params.get('find')||'').trim().toLowerCase();
 const categories={entertainment:'Find entertainment nearby',event:"What's on nearby?",heritage:'Find historic places nearby',pub:'Find a pub nearby',coffee:'Find a café or coffee nearby',walk:'Find a walk nearby',shop:'Find shopping nearby',family:'Things to do with the family nearby',see:'Find places to visit nearby',stay:'Find places to stay nearby'};
 const ok=await applyLinkedLocation();
 if(ok&&Object.hasOwn(categories,find)&&coordOK(state.lat,state.lng))await ask(categories[find],true);
}

// v66 (6 Dec 2026, owner approved): "What's on now" card. One small, easy-to-close
// card showing a single event on TODAY near the chosen search area, from the same
// live What's On feed the Finder already uses. Shown at most once per visit; if
// nothing qualifies, nothing is shown. Shows/taps/closes are counted (no personal data).
const NOW_KEY='ws-qf-whats-on-now-v1';
let nowShown=false;
function nowSeen(){try{return sessionStorage.getItem(NOW_KEY)==='1';}catch{return nowShown;}}
function nowMark(){nowShown=true;try{sessionStorage.setItem(NOW_KEY,'1');}catch{}}
function nowLog(kind,x){try{const body=JSON.stringify({kind,title:String(x?.n||'').slice(0,150),link:String(x?.u||'').slice(0,300),area:String(state.locationSource==='gps'?'GPS':state.locName||'').slice(0,80)});
 if(navigator.sendBeacon){navigator.sendBeacon('/api/popup-log',new Blob([body],{type:'application/json'}));return;}
 fetch('/api/popup-log',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{});}catch{}}
function nowPick(){
 if(state.mode!=='live'||!coordOK(state.lat,state.lng))return null;
 const day=londonToday();
 const list=state.items.filter(x=>x.t==='event'&&x.sd&&x.ed&&x.sd<=day&&x.ed>=day&&x.n&&safeLink(x.u)&&coordOK(x.a,x.o))
  .map(x=>({...x,dist:hav(state.lat,state.lng,x.a,x.o)}))
  .filter(x=>x.dist<=Math.min(state.radius||5,10));
 if(!list.length)return null;
 // A one-day event happening today beats a long run; then the nearest.
 list.sort((a,b)=>((a.sd===day&&a.ed===day)?0:1)-((b.sd===day&&b.ed===day)?0:1)||a.dist-b.dist);
 return list[0];
}
function whatsOnNow(){
 // v81: never cover result cards the visitor is reading. If a search is
 // already showing, skip this visit's card rather than overlap it.
 if(nowSeen()||document.getElementById('ws-now-card')||log.querySelector('.result-card'))return;
 const x=nowPick();if(!x)return;
 nowMark();
 const day=londonToday();
 const card=el('aside','now-card');card.id='ws-now-card';card.setAttribute('role','complementary');card.setAttribute('aria-label',"What's on now near you");
 const close=el('button','now-close','×');close.type='button';close.setAttribute('aria-label','Close');
 close.addEventListener('click',()=>{card.remove();nowLog('close',x);});
 card.append(close,el('div','now-label',"What’s on now"),el('div','now-title',x.n));
 const when=x.ed===day?'Today':'On today · until '+dateFmt(x.ed);
 const where=[x.w&&x.w.length<60?x.w:'',x.approxTown?'':'~'+x.dist.toFixed(1)+' miles'].filter(Boolean).join(' · ');
 card.append(el('div','now-meta',when+(where?' · '+where:'')));
 const go=el('a','now-go','See details ↗');go.href=safeLink(x.u);go.target='_blank';go.rel='noopener';
 go.addEventListener('click',()=>nowLog('tap',x));
 card.append(go);
 document.body.append(card);
 nowLog('show',x);
}
{const origSave=saveLocation;saveLocation=function(loc,source,quiet){const ok=origSave(loc,source,quiet);if(ok)setTimeout(whatsOnNow,1200);return ok;};}

// Start blank every time: don't bring back the last town or auto-locate. Visitors choose a town or tap "Use my current location".
try{localStorage.removeItem(LOCATION_KEY);}catch{}
addShareAppButton();
load().then(initialiseLinkedSearch).then(()=>setTimeout(whatsOnNow,1200)).catch(err=>console.warn('Linked search unavailable',err));
})();