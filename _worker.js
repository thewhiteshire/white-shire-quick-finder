/*
 * The White Shire Quick Finder — standalone Cloudflare Pages Worker (advanced mode)
 * Separate project: NEVER deploy this to the existing Day Planner or Wix site.
 * Read-only Wix CMS via WIX_API_KEY secret. No user data or chat histories stored.
 * The UI falls back to clearly labelled, undated preview records when unconfigured.
 */
const WIX_URL = 'https://www.wixapis.com/wix-data/v2/items/query';
const DEFAULT_SITE_ID = '74aafc6c-8fd2-4f61-bdb8-2f77dfd1f37a';
const SITE = 'https://www.thewhiteshire.co.uk';
const collections = [
  ['IndependentCoffeeShops', 'coffee'],
  ['town-directory', 'directory'],
  ['Items', 'business'],
  ['WalkMapRoutes', 'routes'],
  ['MysteryWalks', 'mysteries'],
  ['WhatsOnMaster', 'events'],
  ['town-hubs', 'hubs'],
  ['FreePlacesYorkshire', 'free'],
  ['FinderCurated', 'curated']
];
const REQUIRED_COLLECTION_COUNT = 7;
const asText = (x,max=250) => typeof x === 'string' ? x.trim().replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').slice(0,max) : '';
const safeHttps = (x) => { try {const u=new URL(x); return u.protocol==='https:' && !u.username && !u.password ? u.href : ''; } catch {return '';} };
const pathLink = (x,prefix) => {
  const p=typeof x==='string'?x:'';
  return p.startsWith('/'+prefix+'/') && !p.includes('..') && !p.includes('//') && !/["<>\\]/.test(p) ? SITE+p : '';
};
const dateVal = x => typeof x==='object' && x ? x.$date : x;
const londonDay = date => {const p=new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/London'}).formatToParts(date);const get=k=>p.find(x=>x.type===k)?.value||'';return `${get('year')}-${get('month')}-${get('day')}`;};
const json = (v,status=200) => new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'}});

// 4 Dec 2026: read 1,000 rows per Wix call (Wix's maximum) instead of 100. A full catalogue
// refresh needed about 48 Wix calls, close to Cloudflare's 50-per-request limit, so a single
// retry could make later collections fail and the Finder (and Town Hub links) work only
// some of the time. Now about 16 calls.
// v69 (18 Dec 2026): NO ROW CAP. The old 3,000-row cap (maxPages*100) made the whole
// town-directory read fail once the hubs passed 3,029 rows, so every hub pub, walk,
// attraction and hotel vanished from the Finder (third time a cap has done this).
// Each collection is now read to its reported total. The only stop is 20,000 rows,
// which is the whole Wix database limit, so it can never be reached by one collection.
const WIX_PAGE=1000;
const WIX_DATABASE_LIMIT=20000;
async function wixQuery(env,collection,maxPages=15,filter=null){
  let all=[];
  const maxRows=WIX_DATABASE_LIMIT; // maxPages kept in the signature for existing callers only
  for(let p=0;p*WIX_PAGE<maxRows;p++){
    const payload={dataCollectionId:collection,query:{...(filter?{filter}:{}),paging:{limit:WIX_PAGE,offset:p*WIX_PAGE}},returnTotalCount:true};
    const request=()=>fetch(WIX_URL,{method:'POST',headers:{'Authorization':env.WIX_API_KEY,'wix-site-id':env.WIX_SITE_ID||DEFAULT_SITE_ID,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
    let r=await request();
    // One retry for a temporary Wix response. A single failed page would otherwise drop the whole collection.
    if(r.status===429||r.status>=500)r=await request();
    if(!r.ok)throw new Error(`${collection}: HTTP ${r.status}`);
    const d=await r.json();
    if(!Array.isArray(d.dataItems))throw new Error(`${collection}: unexpected response`);
    all.push(...d.dataItems);
    const total=Number(d.pagingMetadata?.total);
    // A short page before the reported total is an incomplete read, not the end of the collection.
    if(d.dataItems.length<WIX_PAGE&&Number.isFinite(total)&&all.length<total)throw new Error(`${collection}: incomplete page`);
    if(d.dataItems.length<WIX_PAGE || all.length>=(Number.isFinite(total)?total:Infinity))return all;
  }
  throw new Error(`${collection}: page limit exceeded`);
}
// Include the original White Shire walking blog library, not only the small Town Hub walk selection.
const BLOG_WALK_CATEGORIES = new Set([
  '113c5c04-04cf-4931-9d8a-7cec13637eda', // Walks
  '14953eae-5cfa-4cc4-961d-a61898ce3b2a', // North Yorkshire Walks
  '239d8a8e-3458-4537-8550-a4f1e3379030', // South Yorkshire Walks
  '3e61671e-0ece-45a3-b33a-8b7997863140', // West Yorkshire Walks
  '7c97e67f-44ac-4a5c-9432-a2bd83bec090'  // East Yorkshire Walks
]);
async function wixBlogWalks(env) {
  // Wix Blog V3 uses cursor paging, not the CMS offset-paging shape.
  // Query only published articles in the five existing walking categories.
  // Fewer calls, no duplicate first pages, and no loss of older Yorkshire walks.
  const url='https://www.wixapis.com/blog/v3/posts/query';
  const headers={'Authorization':env.WIX_API_KEY,'wix-site-id':env.WIX_SITE_ID||DEFAULT_SITE_ID,'Content-Type':'application/json'};
  const found=[];
  let cursor='',pageCount=0;
  do {
    // Wix carries the initial walk-category filter in its pagination cursor.
    // Subsequent requests must supply the cursor alone, per the Blog API.
    const query=cursor
      ? {cursorPaging:{limit:100,cursor}}
      : {filter:{categoryIds:{$hasSome:[...BLOG_WALK_CATEGORIES]}},
         cursorPaging:{limit:100}};
    const r=await fetch(url,{method:'POST',headers,
      body:JSON.stringify({fieldsets:['URL','CONTENT_TEXT'],query}),
      signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('Blog posts: HTTP '+r.status);
    const j=await r.json();
    if(!Array.isArray(j.posts))throw Error('Blog posts: invalid response');
    found.push(...j.posts);
    cursor=j.pagingMetadata?.cursors?.next||'';
    if(++pageCount>15)throw Error('Blog posts: pagination safety limit');
  } while(cursor);
  return found.filter(x=>(x.categoryIds||[]).some(c=>BLOG_WALK_CATEGORIES.has(c)));
}
function normalizeBlogWalk(p) {
  const title=asText(p.title,150),raw=String(p.contentText||''),url=p.url?.base+p.url?.path;
  if(!/\b(walk|walks|circular|loop|trail|hike)\b/i.test(title))return null;
  if(/\b(roundup|top walking routes|interactive walking map|walking yorkshire|walking with|eight yorkshire|our favourite walks|guide to walks|how to)\b/i.test(title))return null;
  const link=safeHttps(url);
  if(!link||!link.startsWith(SITE+'/post/'))return null;
  // Only a postcode explicitly tied to the walk start is safe for approximate location searching.
  const start=raw.match(/(?:Start(?:\s*\/\s*Finish|\s*Point)?|Parking(?:\s*at)?)[^.!?\n]{0,120}\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i);
  const pc=start?.[1]||'';
  return {id:'blog-'+p.id,n:title,t:'walk',s:'Mick & Lyn’s recorded walk',w:'',p:pc,a:null,o:null,u:link,d:asText(p.excerpt||raw,240),b:true};
}
function normalize(row,type){
  const d=row?.data||{};let n={id:`${type}-${asText(row.id,110)}`,n:'',t:type,s:'',w:'',p:'',a:null,o:null,u:'',d:'',r:'',web:'',outdoor:null,dogs:null,sd:'',ed:''};
  const num=x=>Number.isFinite(x)&&x>=-180&&x<=180?x:null;
  if(type==='coffee'){
    if(d.active!==true || /online.only/i.test(`${d.coffeeFocus||''} ${d.address||''}`))return null;
    n.n=asText(d.title,150);n.w=asText(d.town,90);n.p=asText(d.postcode,20);n.r=asText(d.address,240);
    n.d=asText(d.coffeeFocus||d.visitorInformationText||d.fullDescriptionText,300);n.s='Independent coffee shop';
    n.a=num(d.latitude);n.o=num(d.longitude);n.outdoor=d.outdoorSeating===true;n.dogs=d.dogFriendly===true;
    n.u=pathLink(d['link-independent-coffee-shops-title'],'independent-coffee-shops')||(/^[a-z0-9%-]+$/i.test(d.slug||'')?SITE+'/independent-coffee-shops/'+d.slug:'');
    n.web=safeHttps(d.website);
    // v82 (24 Dec 2026): coffee copies carry openingHours too (same Wix field
    // as directory/Planner). Without this, dedupe kept the coffee copy and
    // dropped the directory copy's hours (Autism Plus, Easingwold).
    if(d.openingHours)n.h=asText(d.openingHours,240);
  }else if(type==='directory'){
    if(d.status!=='ACTIVE' || /advertise\s+here|add\s+your\s+business/i.test(d.name||''))return null;
    const categories={
      'Cafés & Coffee Shops':'coffee','Pubs':'pub','Walks & Outdoors':'walk',
      'Family Activities':'family','Places of Interest & Free Places to Visit':'see',
      'Entertainment':'see','Shopping & Markets':'shop','Places to Stay':'stay'
    };
    if(!categories[d.category])return null;
    n.t=categories[d.category];if(d.category==='Entertainment')n.ent=true;n.n=asText(d.name,150);n.w=asText(d.townName,90);n.p=asText(d.postcode,20);n.r=asText(d.address,240);
    n.d=asText(d.description||d.visitorInformationText||d.fullDescriptionText,300);n.s=d.category;n.web=safeHttps(d.website);
    // v65 (4 Dec 2026): opening times come from the same Wix field the Town Hubs and Day Planner use.
    if(d.openingHours)n.h=asText(d.openingHours,240);
    n.u=pathLink(d['link-town-directory-townId'],'town-directory');
    if(!n.u && /^[a-z0-9%-]+$/i.test(d.listingSlug||''))n.u=SITE+'/town-directory/'+d.listingSlug;
    if(n.t==='walk'){
      let word=(n.n+' '+n.d).toLowerCase();
      // v73 (21 Dec 2026): the hub's own category decides. Listings such as parks,
      // nature reserves and strolls were dropped for not containing "walk", "trail" etc.
      // Bike shops and golf clubs stay out; the v57 start-point rule still applies below.
      if(/cycle shop|bike hire|cycle hire|bicycle shop|bike rental/.test(word) || /\bgolf (club|course|(&|and) country club)\b/i.test(n.n))return null;
    }
  }else if(type==='business'){
    // The White Shire's separately maintained business listings include
    // real local gift shops which are not present in the Town Hub directory.
    // Never turn an online-only business into a nearby physical destination.
    if(d.active!==true || d.category!=='Gifts')return null;
    if(/online[ -]?only|online shop only|no (workshop )?visits|no physical shop/i.test([d.address,d.shortDescription,d.featuredDescription].join(' ')))return null;
    n.t='shop';n.g='gift';n.n=asText(d.title,150);n.w=asText(d.town,90);n.p=asText(d.postcode,20);n.r=asText(d.address,240);
    n.d=asText(d.shortDescription||d.featuredDescription,300);n.s='Gift shop';n.web=safeHttps(d.website);
    n.u=pathLink(d['link-business-listing-title'],'business-listing')||pathLink(d['link-items-title'],'items')||safeHttps(d.blogFeatureUrl);
  }else if(type==='routes'){
    const lat=num(d.startLatitude),lng=num(d.startLongitude);
    if(lat==null||lng==null)return null;
    n.t='walk';n.n=asText(d.title,150);n.w=asText(d.region,90);n.a=lat;n.o=lng;
    n.d='GPS walk route with more details on The White Shire.';n.s='Recorded walk';n.u=safeHttps(d.blogUrl);
  }else if(type==='mysteries'){
    if(d.landingActive!==true)return null;
    n.t='walk';n.n=asText(d.title,150);n.w=asText(d.town,90);n.d=asText(d.landingSummary,300);
    n.s='Interactive Mystery Walk';n.u=safeHttps(d.cloudflareGameUrl);
    // v57: a walk needs a real start. Use the postcode in the published start point.
    const startText=asText(d.walkStartPoint,200);
    const startPc=startText.toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/);
    if(startPc)n.p=startPc[1]+startPc[2];
    if(startText)n.r=startText;
  }else if(type==='free'){
    // Public pages maintained by The White Shire. Never show an unverified or paid entry.
    const postcode=asText(d.postcode,16).toUpperCase().replace(/\s+/g,'');
    if(d.onlineCheckStatus!=='MATCHED'||d.freeAdmission!==true||
       !/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(postcode))return null;
    const page=pathLink(d['link-free-places-yorkshire-name'],'free-places-yorkshire');
    if(!page)return null;
    const cat=asText(d.category,120);
    n.t=/\b(playground|play area|family activity|children)\b/i.test(cat)?'family':
       /\b(walk|trail)\b/i.test(cat)?'walk':'see';
    n.n=asText(d.name,150);n.w=asText(d.town,100);n.p=postcode;
    n.u=page;n.web=safeHttps(d.officialWebsite)||safeHttps(d.sourceUrl);
    n.s=cat||'Free place to visit';n.d=asText(d.shortDescription,300);
    n.sourceKind='curated-official';n.sourceName='The White Shire verified places';
    n.approxPostcode=true;
  }else if(type==='curated'){
    // Editorially approved only: staged research never goes public by mistake.
    if(d.publishApproved!==true||d.reviewStatus!=='APPROVED'||d.futureDated===true||
       !/^20\d{2}-\d{2}-\d{2}$/.test(String(d.sourceDate||''))||
       d.sourceDate>londonDay(new Date()))return null;
    // v71 (18 Dec 2026): curated stays/entertainment for non-hub pockets.
    // Accept plain and hub-style category labels; entertainment matches hub
    // behaviour (type 'see' + ent flag) so the Entertainment search finds it.
    const curatedCats={'walk':'walk','family':'family','shop':'shop','see':'see','pub':'pub','coffee':'coffee',
      'stay':'stay','places to stay':'stay','place to stay':'stay','hotel':'stay','hotels':'stay',
      'b&b':'stay','bed and breakfast':'stay','guest house':'stay','guesthouse':'stay','accommodation':'stay',
      'entertainment':'see'};
    const rawCat=asText(d.category,60).toLowerCase().trim();
    if(!curatedCats[rawCat])return null;
    n.n=asText(d.name,150);n.t=curatedCats[rawCat];n.w=asText(d.town,100);
    if(rawCat==='entertainment')n.ent=true;
    n.p=asText(d.postcode,16).toUpperCase().replace(/\s+/g,'');
    if(n.p&&!/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(n.p))n.p='';
    n.s=n.t==='stay'?'Places to Stay':(rawCat==='entertainment'?'Entertainment':(asText(d.sourceName,120)||'Yorkshire visitor guide'));
    n.d=asText(d.summary,300);
    if(d.openingHours)n.h=asText(d.openingHours,240);
    // v75 (22 Dec 2026): a curated card's visitor link must be the place's own
    // website/social page. whiteShireUrl is only honoured when it really is a
    // White Shire page; an external value there (e.g. a tourism directory) is
    // ignored so it can never become the card link. The place's own website
    // field wins over sourceUrl, and a directory/tourism/booking host is
    // never labelled "Official website" even if sourceName claims it.
    const wsCandidate=safeHttps(d.whiteShireUrl);
    const wsUrl=wsCandidate&&(wsCandidate.startsWith(SITE+'/')||wsCandidate===SITE+'/')?wsCandidate:'';
    const ownWeb=safeHttps(d.website)||safeHttps(d.sourceUrl);
    n.u=wsUrl||ownWeb;
    {const ra=asText(d.hubAddress,240);if(ra)n.ra=ra;}
    n.web=ownWeb;if(n.web===n.u)n.web='';
    const ownHost=(()=>{try{return new URL(ownWeb).hostname.toLowerCase();}catch{return '';}})();
    const directoryHost=/(^|\.)(visitnorthallerton\.org\.uk|visitnorthyorkshire\.com|visiteastyorkshire\.co\.uk|camra\.org\.uk|tripadvisor\.|booking\.com|hotels\.com|airbnb\.|sykes\.|laterooms\.|expedia\.|yelp\.|google\.|facebook\.com|instagram\.com)/.test(ownHost);
    n.webLabel=ownWeb&&!directoryHost&&/official/i.test(String(d.sourceName||''))?'Official website ↗':'';
    if(directoryHost&&(ownHost.endsWith('facebook.com')||ownHost.endsWith('instagram.com')))n.webLabel='Own social page ↗';
    n.approxTown=d.approxTown===true||!n.p;
    n.approxPostcode=Boolean(n.p)&&d.coordinateVerified!==true;
    n.sourceKind='curated-official';n.sourceVerified=String(d.sourceDate);
    n.g=n.t==='shop'&&/town centre/i.test(n.n)?'town-centre':'';
  }else if(type==='events'){
    if(d.active!==true)return null;
    const start=dateVal(d.startDate),end=dateVal(d.endDate)||start;
    if(!start||!end||Number.isNaN(Date.parse(start))||Number.isNaN(Date.parse(end)))return null;
    const today=londonDay(new Date()),first=londonDay(new Date(start)),last=londonDay(new Date(end));
    const upper=new Date(today+'T12:00:00Z');upper.setUTCDate(upper.getUTCDate()+28);
    if(last<today||first>upper.toISOString().slice(0,10))return null;
    n.t='event';n.n=asText(d.title,150);n.w=asText(d.location,150);n.p=asText(d.postcode,20);
    n.r=asText(d.location,240);n.d=asText(d.description||d.eventDetails,300);
    n.s=asText(d.category||d.seasonalCategory,90)||'Upcoming event';n.sd=first;n.ed=last;
    n.u=pathLink(d['link-what-s-on-master-title'],'what-s-on-master');n.web=safeHttps(d.website);
    // Live entertainment (11 Nov 2026). Drum & Bass listings stay separate, as on the site.
    if(d.isLiveEntertainment===true&&!/dnbevents/i.test(`${d.source||''} ${d.sourceCollection||''}`)){
      n.ent=true;n.et=asText(d.entertainmentType,60);
    }
  }
  // EXACT POSITIONS (added 11 Nov 2026): listings whose address has been placed
  // on the map are saved in Wix as latitude/longitude. Use them instead of the
  // postcode area, so pins and distances are exact for every visitor.
  if(['directory','curated','free'].includes(type)){
    const la=num(d.latitude),lo=num(d.longitude);
    if(la!=null&&lo!=null&&GEO_YORKSHIRE(la,lo)){
      n.a=la;n.o=lo;n.exact=true;n.approxPostcode=false;
      if(type==='curated'&&n.p)n.approxTown=false;
    }
  }
  if(!n.n||!n.u)return null;
  return n;
}
function normalise(rows){
  const data=[];const hubs=[];const byType=Object.fromEntries(rows.map(r=>[r.type,r.items]));
  for(const item of byType.hubs||[]){
    const d=item?.data||{},a=Number.isFinite(d.latitude)?d.latitude:null,o=Number.isFinite(d.longitude)?d.longitude:null;
    if(d.name && a!=null && o!=null)hubs.push({n:asText(d.name,100),slug:asText(d.slug,100),a,o});
  }
  for(const section of rows){if(section.type==='hubs')continue;
    for(const row of section.items){const n=normalize(row,section.type);if(n)data.push(n);}
  }
  for(const p of byType.blogWalks||[]){const n=normalizeBlogWalk(p);if(n)data.push(n);}
  // ONE LISTING, ONE ENTRY (sync fix 14 Nov 2026). The Town Hub directory
  // (town-directory) is the authoritative copy of a town listing. The same
  // place can also sit in the curated, free-places, mystery or blog feeds, or
  // in the separate coffee database. Show it once:
  //  - coffee database copy replaces the Town Hub café copy (unchanged rule,
  //    now matching accents and "– Town" name suffixes properly);
  //  - any other copy of a Town Hub listing is dropped in favour of the hub copy.
  const hubWords=hubs.map(h=>h.n.toLowerCase()).filter(Boolean);
  const fold=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/&/g,' and ');
  const placeKey=(name,town)=>{
    let x=' '+fold(name).replace(/[^a-z0-9]+/g,' ')+' ';
    for(const w of [...hubWords,fold(town)].map(w=>w.replace(/[^a-z0-9]+/g,' ').trim()).filter(Boolean))x=x.split(' '+w+' ').join(' ');
    return x.replace(/^\s*the\s+/,'').replace(/[^a-z0-9]/g,'');
  };
  const townKey=t=>fold(t).replace(/[^a-z0-9]/g,'');
  const src=x=>x.id.split('-')[0];
  const keyOf=x=>{const p=placeKey(x.n,x.w);return p.length>=3?townKey(x.w)+'|'+p:'nokey|'+x.id;};
  const coffeeKeys=new Set(data.filter(x=>src(x)==='coffee'&&x.w).map(keyOf));
  // v78 (23 Dec 2026): the town label differs between copies of one place
  // (hub town "Easingwold" vs village "Husthwaite"/"Crayke"/"Coxwold"), so
  // the town key above missed exact duplicates (Plum & Partridge, The
  // Durham Ox, Coxwold Tearoom). Same type + same name + same full
  // postcode is the same place whatever town label each copy carries.
  // Type is in the key: a pub and a stay at one address are two listings.
  const pcKeyOf=x=>{
    const pc=String(x.p||'').toUpperCase().replace(/\s+/g,'');
    if(!/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(pc))return '';
    const name=fold(x.n).replace(/[^a-z0-9]+/g,' ').trim().replace(/^the\s+/,'').replace(/[^a-z0-9]/g,'');
    return name.length>=3?x.t+'|'+name+'|'+pc:'';
  };
  const masterPcKeys=new Set(data.filter(x=>['directory','coffee'].includes(src(x))).map(pcKeyOf).filter(Boolean));
  const hubKeys=new Set(),hubPosts=new Set();
  for(const x of data){if(src(x)!=='directory')continue;
    if(x.t==='coffee'&&coffeeKeys.has(keyOf(x)))continue;
    hubKeys.add(keyOf(x));
    if(/^https:\/\/www\.thewhiteshire\.co\.uk\/post\//.test(x.web||''))hubPosts.add(x.web.split(/[?#]/)[0].replace(/\/$/,'').toLowerCase());
  }
  // A listing switched off (or removed) on the Town Hub must not reappear
  // in the Finder through an older curated, free-places or mystery copy.
  const hubOff=new Set();
  for(const row of byType.directory||[]){const d=row?.data||{};
    if(d.status!=='ACTIVE'&&d.name){const p=placeKey(d.name,d.townName);if(p.length>=3)hubOff.add(townKey(d.townName)+'|'+p);}}
  // v86 (25 Dec 2026): Michael approved fixing all duplicate Finder walk
  // copies (v85 did Otley/Esholt only). One walk post showed up to four
  // times: hub directory copy/copies (page /town-directory/..., post in
  // x.web; a walk on two hubs has two), its WalkMapRoutes recorded copy
  // (town label is the region, post in x.u) and sometimes a curated copy,
  // so the walk-article key below, which reads x.u, never matched them.
  // Measured before: 99 extra copies (89 routes, 3 curated, 7 extra hub
  // copies). Rule: a White Shire walk post shows once in the Finder, as
  // its best hub directory copy (exact pin, then full postcode, then hub
  // town named in the walk title). Recorded/curated copies drop only
  // while a hub copy for the same post exists, so no walk can vanish;
  // the recorded copy's exact start pin is carried onto the kept hub
  // copy when that copy has no pin. Records are untouched: hub pages
  // keep every hub copy and the walks map keeps its pins.
  const postOf=x=>{for(const v of [x.u,x.web]){
      const p=String(v||'').split(/[?#]/)[0].replace(/\/$/,'').toLowerCase();
      if(/^https:\/\/www\.thewhiteshire\.co\.uk\/post\/[^/]+$/.test(p))return p;}
    return '';};
  const walkScore=x=>(Number.isFinite(x.a)&&Number.isFinite(x.o)?2:0)
    +(/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(String(x.p||'').toUpperCase().replace(/\s+/g,''))?1:0)
    +(x.w&&fold(x.n).includes(fold(x.w))?1:0);
  const bestDirWalk=new Map();
  for(const x of data){if(src(x)!=='directory'||x.t!=='walk')continue;
    const p=postOf(x);if(!p)continue;const cur=bestDirWalk.get(p);
    if(!cur||walkScore(x)>walkScore(cur)||(walkScore(x)===walkScore(cur)&&x.id<cur.id))bestDirWalk.set(p,x);}
  for(const x of data){if(src(x)!=='routes')continue;
    const keptWalk=bestDirWalk.get(postOf(x));
    if(keptWalk&&!(Number.isFinite(keptWalk.a)&&Number.isFinite(keptWalk.o))
      &&Number.isFinite(x.a)&&Number.isFinite(x.o)){
      keptWalk.a=x.a;keptWalk.o=x.o;keptWalk.exact=true;
      keptWalk.approxTown=false;keptWalk.approxPostcode=false;keptWalk.startSource='komoot';}}
  const kept=data.filter(x=>{const k=src(x),post=postOf(x);
    if(k==='routes'&&post&&hubPosts.has(post))return false;
    if(k==='directory'){
      if(x.t==='coffee'&&coffeeKeys.has(keyOf(x)))return false;
      if(x.t==='walk'&&post&&bestDirWalk.get(post)!==x)return false;
      return true;}
    if(['curated','free','mysteries'].includes(k)&&x.t==='walk'&&post&&hubPosts.has(post))return false;
    if(['curated','free','mysteries'].includes(k)&&((x.w&&(hubKeys.has(keyOf(x))||coffeeKeys.has(keyOf(x))||hubOff.has(keyOf(x))))||masterPcKeys.has(pcKeyOf(x))))return false;
    if(k==='blog'&&post&&hubPosts.has(post))return false;
    return true;
  });
  const seen=new Map();
  for(const x of kept){
    // A walk article is one route, even when the editorial feed and Wix Blog
    // both contain it. Prefer the approved editorial record with its town
    // context; otherwise keep the first published source.
    const link=(x.u||'').split(/[?#]/)[0].replace(/\/$/,'').toLowerCase();
    const blogArticle=x.t==='walk' && /^https:\/\/www\.thewhiteshire\.co\.uk\/post\/[^/]+$/.test(link);
    const key=blogArticle ? 'walk-article|'+link : x.id;
    if(!seen.has(key)){seen.set(key,x);continue;}
    if(!blogArticle)continue;
    // v57: a WalkMapRoutes start-only row gives the exact start; the blog or
    // editorial copy gives the better title and description. Combine them.
    const kept=seen.get(key);
    const hasPos=v=>Number.isFinite(v?.a)&&Number.isFinite(v?.o);
    if(src(kept)==='routes'&&src(x)!=='routes'){
      seen.set(key,{...x,a:kept.a,o:kept.o,exact:true,approxTown:false,approxPostcode:false,startSource:'komoot'});
    }else if(!hasPos(kept)&&hasPos(x)){
      seen.set(key,{...kept,a:x.a,o:x.o,exact:true,approxTown:false,approxPostcode:false});
    }
  }
  // v57 (27 Nov 2026): EVERY walk needs a verified, usable start point: an exact
  // position, or a full postcode for its start. No town-centre substitutes.
  const fullStartPc=p=>/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(String(p||'').toUpperCase().replace(/\s+/g,''));
  const items=[...seen.values()].filter(x=>x.t!=='walk'||
    (Number.isFinite(x.a)&&Number.isFinite(x.o))||fullStartPc(x.p));
  // v80 (23 Dec 2026): lossless catalogue slimming. Empty/null/false fields
  // carry no information (the client checks ===true / truthiness), White
  // Shire URLs lose their repeated prefix (client re-expands a leading /),
  // and pins round to 5dp (~1m). Same items, same ids, no row cap.
  const slim=x=>{const o={};for(const[k,v]of Object.entries(x)){
    if(v===''||v===null||v===false||v===undefined)continue;
    if((k==='u'||k==='web')&&typeof v==='string'&&v.startsWith(SITE+'/'))o[k]=v.slice(SITE.length);
    else if((k==='a'||k==='o')&&Number.isFinite(v))o[k]=Math.round(v*1e5)/1e5;
    else o[k]=v;}return o;};
  // v83: stable order so the content ETag survives rebuilds (Wix paging
  // order varies between calls).
  items.sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  hubs.sort((a,b)=>String(a.n).localeCompare(String(b.n),'en-GB'));
  return {mode:'live',fetchedAt:new Date().toISOString(),items:items.map(slim),
    hubs:hubs.map(h=>({...h,a:Math.round(h.a*1e5)/1e5,o:Math.round(h.o*1e5)/1e5}))};
}
// Preserve Promise.allSettled semantics and source ordering while capping
// requests that can be active at once. One failed optional source is reported
// without discarding the other verified results.
async function settleLimited(tasks,limit=4){
  const results=new Array(tasks.length);
  let next=0;
  await Promise.all(Array.from({length:Math.min(limit,tasks.length)},async()=>{
    while(next<tasks.length){
      const i=next++;
      try{results[i]={status:'fulfilled',value:await tasks[i]()};}
      catch(error){results[i]={status:'rejected',reason:error};}
    }
  }));
  return results;
}
function eventWindowFilter(){
  const day=86400000,now=Date.now();
  const from=new Date(now-day).toISOString().slice(0,10)+'T00:00:00.000Z';
  const to=new Date(now+31*day).toISOString().slice(0,10)+'T23:59:59.999Z';
  return {$and:[{active:true},
    {$or:[{endDate:{$gte:{$date:from}}},{endDate:{$exists:false}}]},
    {$or:[{startDate:{$lte:{$date:to}}},{startDate:{$exists:false}}]}]};
}
async function liveCatalog(env,ctx,host,req){
  if(!env.WIX_API_KEY)return json({mode:'preview',message:'Live Wix connection unavailable. Saved listings may be displayed; current event information is not provided.'});
  // v86 (25 Dec 2026): catalogue cache v19, all duplicate walk copies deduped.
  // v82 (24 Dec 2026): catalogue cache v16, coffee/curated openingHours.
  // v78 (23 Dec 2026): catalogue cache v14, so the v78 dedupe (same type,
  // name and full postcode, any town label) shows straight away instead of
  // waiting out a cached v13 snapshot with the Easingwold duplicates in it.
  // v77 (22 Dec 2026): catalogue cache v13. The Hawthornes exact pin was added
  // to FinderCurated at 09:17 but the v12 catalogue snapshot fetched 09:12
  // (s-maxage=600) kept serving a/o null, so the live card showed no pin.
  // Bumping the cache key forces a fresh catalogue on deploy. CMS pin fixes
  // still take up to 10 minutes to appear while a snapshot is cached.
  const cache=caches.default,key=new Request('https://quick-finder-cache.thewhiteshire.co.uk/catalog/v19/'+encodeURIComponent(host));
  let hit=await cache.match(key);
  if(hit){
    // v83: serve the cached catalogue at once. Once it is over 10 minutes
    // old, refresh it behind this visit instead of making this visitor wait
    // for a full Wix rebuild (2-4s measured 24 Dec 2026).
    const cachedAt=Date.parse(hit.headers.get('x-ws-cached-at')||hit.headers.get('date')||'');
    if(hit.headers.get('x-ws-healthy')==='1'&&Number.isFinite(cachedAt)&&Date.now()-cachedAt>600000)
      ctx.waitUntil(buildCatalog(env,cache,key).catch(e=>console.warn('Catalogue background refresh failed',String(e?.message||e).slice(0,120))));
    // v80: repeat visits revalidate with the ETag instead of re-downloading
    // the whole catalogue; unchanged means a 304 with no body.
    const etag=hit.headers.get('ETag');
    if(etag&&req&&(req.headers.get('If-None-Match')||'').replace(/^W\//,'')===etag.replace(/^W\//,''))
      return new Response(null,{status:304,headers:{'ETag':etag,'Cache-Control':hit.headers.get('Cache-Control')||'public, max-age=120, s-maxage=86400, stale-while-revalidate=86400'}});
    return hit;
  }
  return buildCatalog(env,cache,key,ctx,req);
}
async function buildCatalog(env,cache,key,ctx=null,req=null){
  // For accuracy, never use an old CMS snapshot disguised as live if a feed fails.
  // Cloudflare Workers have a limit on simultaneously open outbound sockets.
  // Run at most four Wix feed paginations at once rather than opening eight
  // live calls simultaneously and risking the entire catalogue failing.
  // town-directory passed 1,200 rows (the old 12-page limit) on 4 Dec 2026, which
  // dropped every Town Hub listing from the Finder. Other collections now read up
  // to 30 pages (3,000 rows).
  // WhatsOnMaster grew past 2,000 rows (the old read limit), which made the whole
  // events feed fail and the Finder report 'partial'. Read only active events that
  // have not finished and start within the next month - the only ones the Finder
  // can show (11 Nov 2026).
  const tasks=[...collections.map(([id,type])=>async()=>({type,items:await wixQuery(env,id,type==='events'?25:30,type==='events'?eventWindowFilter():null)})),
    async()=>({type:'blogWalks',items:await wixBlogWalks(env)})];
  const results=await settleLimited(tasks,4);
  // Blog read permission can differ from Wix CMS permission. Keep coffee, pubs and events usable.
  const failures=results.slice(0,collections.length).map((r,i)=>r.status==='rejected'?collections[i][0]:null).filter(Boolean);
  // One transient Wix error must not blank every otherwise healthy category.
  // Never backfill missing live event rows with undated saved records.
  // A total live CMS outage is different: return an explicit unavailable status.
  const coreFailures=failures.filter(x=>collections.slice(0,REQUIRED_COLLECTION_COUNT).some(c=>c[0]===x));
  const optionalFailures=failures.filter(x=>!coreFailures.includes(x));
  if(coreFailures.length===REQUIRED_COLLECTION_COUNT){
    console.warn('Quick Finder: all seven Wix collections unavailable');
    return json({mode:'unavailable',message:'Live White Shire listings are temporarily unavailable.',unavailable:failures},503);
  }
  if(failures.length)console.warn('Quick Finder: partial Wix source outage',failures.join(','));
  const blogResult=results[collections.length];
  const payload=normalise(results.filter(x=>x.status==='fulfilled').map(x=>x.value));
  payload.mode=coreFailures.length?'partial':'live';
  payload.unavailable=coreFailures;
  payload.optionalUnavailable=optionalFailures;
  payload.blogStatus=blogResult?.status==='fulfilled'?'live':'unavailable';
  if(payload.blogStatus==='unavailable')console.warn('Walking Blog not accessible with this API key; serving other live categories, walking blog fallback will be labelled dated preview.');
  const body=JSON.stringify(payload);
  // v83: ETag over content only; fetchedAt changes every rebuild and was
  // defeating every 304 revalidation.
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({mode:payload.mode,items:payload.items,hubs:payload.hubs,unavailable:payload.unavailable,optionalUnavailable:payload.optionalUnavailable,blogStatus:payload.blogStatus})));
  const etag='"'+[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,32)+'"';
  const healthy=!failures.length&&payload.blogStatus==='live';
  const cacheControl=healthy?'public, max-age=120, s-maxage=86400, stale-while-revalidate=86400':'public, max-age=0, s-maxage=60';
  const output=new Response(body,{headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':cacheControl,'ETag':etag,'X-Content-Type-Options':'nosniff','x-ws-cached-at':new Date().toISOString(),'x-ws-healthy':healthy?'1':'0'}});
  if(ctx?.waitUntil)ctx.waitUntil(cache.put(key,output.clone()));else await cache.put(key,output.clone());
  if(req&&(req.headers.get('If-None-Match')||'').replace(/^W\//,'')===etag)
    return new Response(null,{status:304,headers:{'ETag':etag,'Cache-Control':cacheControl}});
  return output;
}

/*
 * Supplementary automatic source — FSA live FHRS records (pubs only).
 * Does not import or write any record to Wix. Deliberately conservative:
 * only pubs with located premises, recent published inspection and rating 4/5.
 * FSA registration/rating does NOT certify that the premises is currently open.
 */
const GEO_YORKSHIRE = (lat,lng) => Number.isFinite(lat)&&Number.isFinite(lng)
  &&lat>=53.30&&lat<=54.65&&lng>=-2.65&&lng<=0.20;
const milesBetween=(a,b,c,d)=>{
  const d2r=Math.PI/180,dy=(c-a)*d2r,dx=(d-b)*d2r;
  const q=Math.sin(dy/2)**2+Math.cos(a*d2r)*Math.cos(c*d2r)*Math.sin(dx/2)**2;
  return 3958.7613*2*Math.atan2(Math.sqrt(q),Math.sqrt(Math.max(0,1-q)));
};
const cleanPostcode = value => String(value||'').toUpperCase().replace(/\s+/g,'').slice(0,9);
// A hygiene entry is NOT an operating-business record. Suppress specific closed
// premises reported by White Shire's local editors until a reopening is verified.
// FHRS 313469: The Boot And Shoe / The Bakehouse, Wakefield Road, Ackworth.
const FSA_NOT_VISITOR_LISTINGS = new Set(['313469']);
// Some hygiene names are unfinished venue references: 'Ego @' and
// 'Mug & Martini @'. They are not independently identified pubs. The latter
// is a coffee/cocktail offering inside the Mason's Arms, not another pub.
const incompleteVenueName = value => /(?:\s|^)@\s*$/.test(String(value||''));
async function fsaNearbyPubs(req,ctx){
  const params=new URL(req.url).searchParams;
  const lat=Number(params.get('lat')),lng=Number(params.get('lng'));
  const distance=Number(params.get('radius')||5);
  if(!GEO_YORKSHIRE(lat,lng)||!Number.isFinite(distance)||distance<1||distance>20)
    return json({error:'Choose a Yorkshire location and a radius of 1–20 miles.'},400);
  // Coordinates are rounded by the app before leaving the browser; no personal data stored.
  const nearLat=Math.round(lat*50)/50,nearLng=Math.round(lng*50)/50;
  const key=new Request('https://quick-finder-cache.thewhiteshire.co.uk/fsa-pubs/v3/'+
    nearLat.toFixed(2)+'/'+nearLng.toFixed(2)+'/'+distance);
  const cache=(typeof caches!=='undefined' && caches.default)||null;
  const hit=cache&&await cache.match(key);
  if(hit)return hit;
  try{
    const seen=new Set(),out=[];
    const since=new Date();since.setUTCFullYear(since.getUTCFullYear()-4);
    let totalPages=1;
    for(let page=1;page<=Math.min(3,totalPages);page++){
      const url=new URL('https://api.ratings.food.gov.uk/Establishments');
      Object.entries({latitude:nearLat,longitude:nearLng,maxDistanceLimit:Math.min(25,distance+2),
        businessTypeId:7843,sortOptionKey:'distance',pageNumber:page,pageSize:100}).forEach(([k,v])=>url.searchParams.set(k,String(v)));
      const res=await fetch(url.toString(),{
        headers:{'x-api-version':'2','Accept':'application/json'},signal:AbortSignal.timeout(9000)
      });
      if(!res.ok)throw new Error('FSA HTTP '+res.status);
      const data=await res.json();
      if(!Array.isArray(data.establishments))throw Error('Unexpected FHRS response');
      totalPages=Math.max(1,Math.min(3,Number(data.meta?.totalPages)||1));
      for(const row of data.establishments){
        if(!/pub\s*\/\s*bar\s*\/\s*nightclub/i.test(row.BusinessType||''))continue;
        if(!['4','5'].includes(String(row.RatingValue||'').trim()))continue;
        if(!row.RatingDate||isNaN(Date.parse(row.RatingDate))||new Date(row.RatingDate)<since)continue;
        const id=String(row.FHRSID||''),name=asText(row.BusinessName,120),pc=cleanPostcode(row.PostCode);
        const a=Number(row.geocode?.latitude),o=Number(row.geocode?.longitude);
        if(!/^\d{4,12}$/.test(id)||!name||!GEO_YORKSHIRE(a,o)||!pc||seen.has(id)||FSA_NOT_VISITOR_LISTINGS.has(id)||incompleteVenueName(name))continue;
        if(milesBetween(lat,lng,a,o)>distance+0.1)continue;
        seen.add(id);
        const addr=[row.AddressLine1,row.AddressLine2,row.AddressLine3,row.AddressLine4]
          .map(x=>asText(x,90)).filter(Boolean).join(', ');
        out.push({id:'fsa-'+id,n:name,t:'pub',s:'FSA hygiene listing · opening not confirmed',
          w:asText(row.AddressLine3||row.AddressLine4,90),p:pc,r:addr,a,o,
          u:'',web:'https://ratings.food.gov.uk/business/'+id,webLabel:'View food hygiene rating ↗',
          d:'Food Standards Agency inspection: '+new Date(row.RatingDate).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})+'. Check current opening before visiting.',
          sourceKind:'external',sourceName:'Food Standards Agency',
          lastInspection:new Date(row.RatingDate).toISOString().slice(0,10)});
      }
    }
    // Pubs nearest first; cap automatic additions and avoid unbounded payloads.
    out.sort((a,b)=>milesBetween(lat,lng,a.a,a.o)-milesBetween(lat,lng,b.a,b.o));
    const response=new Response(JSON.stringify({source:'FSA',updatedAt:new Date().toISOString(),items:out.slice(0,50)}),{
      headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=0, s-maxage=14400',
        'X-Content-Type-Options':'nosniff'}});
    if(cache && ctx?.waitUntil)ctx.waitUntil(cache.put(key,response.clone()));
    return response;
  }catch(error){
    console.warn('Optional FSA pubs feed unavailable',String(error).slice(0,140));
    return json({source:'FSA',items:[],error:'External source temporarily unavailable.'},503);
  }
}
/*
 * Automatic heritage discovery — Historic England NHLE protected-site data.
 * Registered battlefields, registered parks/gardens, and carefully selected
 * scheduled monuments. These are NOT assertions of public access, opening,
 * facilities or recommendation. No import to the Wix CMS or local database.
 * OGL attribution to Historic England and Crown copyright is shown in UI.
 */
const NHLE_URL='https://services-eu1.arcgis.com/ZOdPfBS3aqqDYPUQ/ArcGIS/rest/services/National_Heritage_List_for_England_NHLE_v02_VIEW/FeatureServer';
const NHLE_LAYER_CONFIG=[
  {id:8,label:'Registered battlefield'},
  {id:7,label:'Registered historic park or garden'},
  {id:6,label:'Scheduled monument',where:"Name LIKE '%castle%' OR Name LIKE '%abbey%' OR Name LIKE '%priory%' OR Name LIKE '%fort%' OR Name LIKE '%roman%' OR Name LIKE '%stone circle%' OR Name LIKE '%tower%' OR Name LIKE '%earthwork%'"}
];
function heritagePlaceName(value){
  const name=asText(value,130);
  if(name.length<5 || /^\d+$/.test(name) || /(?:^|\s)(?:buffer zone|part of|multiple sites)(?:\s|$)/i.test(name))return '';
  return name;
}

// ---------------------------------------------------------------------------
// OPENSTREETMAP LIVE FEED (added 20 Nov 2026). Like the FSA pubs feed: read on
// demand for family days out, places to see and independent shops near the
// search point. Nothing is imported into Wix. Chains (OSM brand tags), private
// places and unnamed places are left out. © OpenStreetMap contributors (ODbL).
// ---------------------------------------------------------------------------
const OSM_ENDPOINTS=['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter'];
const OSM_QUERIES={
  family:['["leisure"="playground"]','["leisure"="park"]["name"]','["tourism"="zoo"]','["tourism"="theme_park"]','["leisure"="water_park"]','["leisure"="miniature_golf"]','["leisure"="trampoline_park"]','["tourism"="attraction"]["animal"]','["leisure"="farm"]["name"]'],
  see:['["tourism"="museum"]','["historic"="castle"]','["historic"="ruins"]["name"]','["tourism"="viewpoint"]["name"]','["leisure"="nature_reserve"]["name"]','["tourism"="gallery"]','["leisure"="garden"]["garden:type"!="residential"]["name"]["access"!="private"]','["historic"="monument"]["name"]'],
  shop:['["shop"~"^(gift|books|antiques|art|craft|boutique|clothes|deli|farm|cheese|chocolate|confectionery|toys|florist|interior_decoration|second_hand|music|jewelry|outdoor|bicycle|garden_centre|pottery|tea|coffee|wine|bakery|butcher|greengrocer|frame|fabric|sewing|hobby|games|houseware|kitchen|candles|perfumery|cosmetics)$"]']
};
const OSM_SHOP_LABEL={gift:'Gift shop',books:'Bookshop',antiques:'Antiques',art:'Art shop',craft:'Craft shop',boutique:'Boutique',clothes:'Clothes shop',deli:'Deli',farm:'Farm shop',cheese:'Cheese shop',chocolate:'Chocolate shop',confectionery:'Sweet shop',toys:'Toy shop',florist:'Florist',interior_decoration:'Interiors shop',second_hand:'Second-hand shop',music:'Music shop',jewelry:'Jeweller',outdoor:'Outdoor shop',bicycle:'Cycle shop',garden_centre:'Garden centre',pottery:'Pottery',tea:'Tea shop',coffee:'Coffee merchant',wine:'Wine shop',bakery:'Bakery',butcher:'Butcher',greengrocer:'Greengrocer',frame:'Framing shop',fabric:'Fabric shop',sewing:'Sewing shop',hobby:'Hobby shop',games:'Games shop',houseware:'Homeware shop',kitchen:'Kitchen shop',candles:'Candle shop',perfumery:'Perfumery',cosmetics:'Cosmetics shop'};
const OSM_MATCH={
  family:t=>['playground','park','water_park','miniature_golf','trampoline_park','farm'].includes(t.leisure)||['zoo','theme_park'].includes(t.tourism)||(t.tourism==='attraction'&&Boolean(t.animal)),
  see:t=>['museum','viewpoint','gallery'].includes(t.tourism)||['castle','ruins','monument'].includes(t.historic)||['nature_reserve','garden'].includes(t.leisure),
  shop:t=>Boolean(t.shop)&&Object.prototype.hasOwnProperty.call(OSM_SHOP_LABEL,t.shop)
};
function osmLabel(type,t){
  if(type==='shop')return OSM_SHOP_LABEL[t.shop]||'Independent shop';
  if(t.leisure==='playground')return 'Playground';
  if(t.leisure==='park')return 'Park';
  if(t.tourism==='zoo')return 'Zoo or wildlife park';
  if(t.tourism==='theme_park')return 'Theme park';
  if(t.leisure==='water_park')return 'Water park';
  if(t.leisure==='miniature_golf')return 'Crazy golf';
  if(t.leisure==='trampoline_park')return 'Trampoline park';
  if(t.animal||t.leisure==='farm')return 'Animal farm';
  if(t.tourism==='museum')return 'Museum';
  if(t.historic==='castle')return 'Castle';
  if(t.historic==='ruins')return 'Historic ruins';
  if(t.tourism==='viewpoint')return 'Viewpoint';
  if(t.leisure==='nature_reserve')return 'Nature reserve';
  if(t.tourism==='gallery')return 'Gallery';
  if(t.leisure==='garden')return 'Garden';
  if(t.historic==='monument')return 'Monument';
  return 'Place to visit';
}
async function osmNearby(req,ctx){
  const q=new URL(req.url).searchParams;
  const type=String(q.get('type')||'');
  if(!OSM_QUERIES[type])return json({error:'Unknown type.'},400);
  const lat=Number(q.get('lat')),lng=Number(q.get('lng')),radius=Number(q.get('radius')||5);
  if(!GEO_YORKSHIRE(lat,lng)||![2,5,10,20].includes(radius))return json({error:'Choose a Yorkshire location and 2, 5, 10 or 20 miles.'},400);
  const nearLat=Math.round(lat*50)/50,nearLng=Math.round(lng*50)/50;
  const searchMiles=type==='shop'?Math.min(radius,10):radius;
  const key=new Request('https://quick-finder-cache.thewhiteshire.co.uk/osm/v1/'+type+'/'+nearLat.toFixed(2)+'/'+nearLng.toFixed(2)+'/'+searchMiles);
  const cache=(typeof caches!=='undefined'&&caches.default)||null;
  const hit=cache&&await cache.match(key);
  if(hit)return hit;
  const metres=Math.round(searchMiles*1609.34);
  const around='(around:'+metres+','+nearLat+','+nearLng+')';
  const body='[out:json][timeout:25];('+OSM_QUERIES[type].map(f=>'nwr'+f+around+';').join('')+');out center tags 400;';
  let data=null,lastErr='';
  for(const endpoint of OSM_ENDPOINTS){
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json',
        'User-Agent':'TheWhiteShireQuickFinder/1.0 (+https://www.thewhiteshire.co.uk/)'},body:'data='+encodeURIComponent(body),signal:AbortSignal.timeout(20000)});
      if(!r.ok){lastErr='HTTP '+r.status;continue;}
      data=await r.json();break;
    }catch(e){lastErr=String(e?.message||e).slice(0,80);}
  }
  if(!data||!Array.isArray(data.elements)){
    console.warn('Optional OSM feed unavailable',lastErr);
    return json({source:'OpenStreetMap',items:[],error:'OpenStreetMap is temporarily unavailable.'},503);
  }
  const out=[],seen=new Set();
  for(const el of data.elements){
    const t=el.tags||{};
    const a=Number(el.lat??el.center?.lat),o=Number(el.lon??el.center?.lon);
    const name=asText(t.name,120);
    if(!name||!GEO_YORKSHIRE(a,o))continue;
    if(t.access==='private'||t.access==='no'||t.disused||t['disused:shop']||t.abandoned)continue;
    if(!OSM_MATCH[type](t))continue;
    if(type==='shop'&&(t.brand||t['brand:wikidata']||t['operator:wikidata']))continue; // chains
    const dedupe=name.toLowerCase().replace(/[^a-z0-9]/g,'')+'|'+a.toFixed(3)+'|'+o.toFixed(3);
    if(seen.has(dedupe))continue;seen.add(dedupe);
    const label=osmLabel(type,t);
    let pc=cleanPostcode(t['addr:postcode']||'');if(!/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(pc))pc='';
    const town=asText(t['addr:city']||t['addr:town']||t['addr:village']||t['addr:suburb']||'',90);
    const street=[t['addr:housenumber'],t['addr:street']].map(x=>asText(x||'',90)).filter(Boolean).join(' ');
    const addr=[street,town].filter(Boolean).join(', ');
    const web=safeHttps(t.website||t['contact:website']||'');
    out.push({id:'osm-'+el.type+'-'+el.id,n:name,t:type,s:label+' · OpenStreetMap',w:town,p:pc,r:addr,a,o,
      u:'',web,webLabel:web?'Website ↗':'',
      d:label+(town?' in '+town:'')+'. Listed on OpenStreetMap; check opening times and access before visiting.',
      sourceKind:'external',sourceName:'OpenStreetMap',dist:milesBetween(lat,lng,a,o)});
  }
  out.sort((x,y)=>x.dist-y.dist);
  const items=out.filter(x=>x.dist<=searchMiles+0.1).slice(0,80).map(({dist,...x})=>x);
  const response=new Response(JSON.stringify({source:'OpenStreetMap',attribution:'© OpenStreetMap contributors',updatedAt:new Date().toISOString(),items}),{
    headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=0, s-maxage=86400','X-Content-Type-Options':'nosniff'}});
  if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(key,response.clone()));
  return response;
}
async function heritageNearby(req,ctx){
  const q=new URL(req.url).searchParams;
  if(!q.has('lat')||!q.has('lng'))return json({error:'A Yorkshire town or postcode is required.'},400);
  const lat=Number(q.get('lat')),lng=Number(q.get('lng')),radius=Number(q.get('radius')||5);
  if(!GEO_YORKSHIRE(lat,lng)||![2,5,10,20].includes(radius))return json({error:'Choose a Yorkshire location and 2, 5, 10 or 20 miles.'},400);
  const nearLat=Math.round(lat*50)/50,nearLng=Math.round(lng*50)/50;
  const cacheKey=new Request('https://quick-finder-cache.thewhiteshire.co.uk/nhle/v1/'+nearLat.toFixed(2)+'/'+nearLng.toFixed(2)+'/'+radius);
  const cache=(typeof caches!=='undefined'&&caches.default)||null;
  const hit=cache&&await cache.match(cacheKey);
  if(hit)return hit;
  const dLat=radius/69.0*1.20,dLng=radius/(69*Math.max(.2,Math.cos(nearLat*Math.PI/180)))*1.20;
  const extent=[nearLng-dLng,nearLat-dLat,nearLng+dLng,nearLat+dLat].join(',');
  const output=[];let successful=0;
  try{
    const results=await Promise.all(NHLE_LAYER_CONFIG.map(async layer=>{
      const url=new URL(NHLE_URL+'/'+layer.id+'/query');
      const params={f:'json',where:layer.where||'1=1',geometry:extent,
        geometryType:'esriGeometryEnvelope',inSR:'4326',outSR:'4326',
        spatialRel:'esriSpatialRelIntersects',outFields:'Name,ListEntry,hyperlink',
        returnGeometry:'false',returnCentroid:'true',resultRecordCount:'200',
        orderByFields:'OBJECTID ASC'};
      for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
      const r=await fetch(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(8000)});
      if(!r.ok)throw Error('NHLE '+layer.id+' HTTP '+r.status);
      const body=await r.json();
      if(body.error||!Array.isArray(body.features))throw Error('Invalid NHLE layer '+layer.id);
      return {layer,features:body.features};
    }).map(p=>p.catch(e=>({error:String(e?.message||e)}))));
    const seen=new Set();
    for(const item of results){
      if(item.error)continue;
      successful++;
      for(const feature of item.features){
        const a=feature?.attributes||{},centroid=feature?.centroid||{};
        const id=Number(a.ListEntry),name=heritagePlaceName(a.Name);
        const la=Number(centroid.y),lo=Number(centroid.x);
        if(!Number.isSafeInteger(id)||id<1||!name||!GEO_YORKSHIRE(la,lo)||seen.has(id))continue;
        if(milesBetween(lat,lng,la,lo)>radius+.1)continue;
        seen.add(id);
        output.push({id:'nhle-'+id,n:name,t:'heritage',s:item.layer.label+' · access not confirmed',
          w:'',p:'',r:'',a:la,o:lo,u:'',
          web:'https://historicengland.org.uk/listing/the-list/list-entry/'+id,
          webLabel:'Historic England record ↗',
          d:'Nationally protected heritage site. The designation does not confirm public access, opening times, paths or facilities.',
          sourceKind:'external',sourceName:'Historic England NHLE'});
      }
    }
    if(!successful)throw Error('Historic England source unavailable');
    output.sort((a,b)=>milesBetween(lat,lng,a.a,a.o)-milesBetween(lat,lng,b.a,b.o));
    const response=new Response(JSON.stringify({source:'Historic England NHLE',updatedAt:new Date().toISOString(),
      partial:successful<NHLE_LAYER_CONFIG.length,items:output.slice(0,60)}),{
      headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=0, s-maxage=86400',
        'X-Content-Type-Options':'nosniff'}});
    if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(cacheKey,response.clone()));
    return response;
  }catch(e){
    console.warn('Optional heritage feed unavailable',String(e?.message||e).slice(0,160));
    return json({source:'Historic England NHLE',items:[],error:'Heritage records temporarily unavailable.'},503);
  }
}

// Ordnance Survey Open Names via postcodes.io. Searches only a place
// explicitly submitted by a visitor: no background bulk geocoding.
// Cache successful name lookups for a week so repeated searches are cheap.
// This geocodes the centre of a populated place, NOT walk start points.
const YORKSHIRE_LOCAL_AUTHORITY=/yorkshire|leeds|bradford|calderdale|kirklees|wakefield|barnsley|doncaster|rotherham|sheffield|kingston upon hull|hull|city of york/i;
// One-edit Damerau distance corrects one wrong/missing/extra letter or
// adjacent transposition. Only a unique Yorkshire OS place is auto-selected.
function townNameDistance(a,b){
  a=String(a||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]/g,'');
  b=String(b||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]/g,'');
  if(Math.abs(a.length-b.length)>1)return 2;
  const rows=[Array.from({length:b.length+1},(_,i)=>i)];
  for(let i=1;i<=a.length;i++){
    const line=[i],previous=rows[i-1],before=rows[i-2];
    for(let j=1;j<=b.length;j++){
      let n=Math.min(previous[j]+1,line[j-1]+1,previous[j-1]+Number(a[i-1]!==b[j-1]));
      if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])n=Math.min(n,before[j-2]+1);
      line.push(n);
    }rows.push(line);
  }return rows[a.length][b.length];
}
// A place counts as Yorkshire when OS Open Names puts it in the Yorkshire and
// the Humber region, or names a Yorkshire authority in ANY of its council
// fields, and its centre is inside the Yorkshire bounding box.
// (Metropolitan districts such as Calderdale, Wakefield or Leeds have no
// county_unitary value: their council is in district_borough. Checking only
// county_unitary rejected every West and South Yorkshire place.)
function isYorkshirePlace(x){
  const lat=Number(x?.latitude),lng=Number(x?.longitude);
  if(!GEO_YORKSHIRE(lat,lng))return false;
  if(/^yorkshire and the humber$/i.test(String(x?.region||'').trim()))return true;
  const councils=[x?.county_unitary,x?.district_borough,x?.county].map(v=>String(v||'')).join(' ');
  return YORKSHIRE_LOCAL_AUTHORITY.test(councils);
}
const SETTLEMENT_TYPE=/^(city|town|village|hamlet|suburban area|other settlement)$/i;
// Fallback: OpenStreetMap Nominatim, used only when the OS lookup is
// unavailable or finds nothing. Exact settlement names only, inside Yorkshire.
async function nominatimPlace(raw,norm){
  const url=new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format','jsonv2');url.searchParams.set('countrycodes','gb');
  url.searchParams.set('limit','10');url.searchParams.set('addressdetails','1');
  url.searchParams.set('q',raw+', Yorkshire');
  const r=await fetch(url.toString(),{headers:{Accept:'application/json','Accept-Language':'en-GB',
    'User-Agent':'TheWhiteShireQuickFinder/1.0 (https://www.thewhiteshire.co.uk/)'},signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error('Fallback place provider status '+r.status);
  const list=await r.json();
  const ok=(Array.isArray(list)?list:[]).filter(x=>{
    const type=String(x.addresstype||x.type||'').toLowerCase();
    const name=String(x.name||'');
    return /^(city|town|village|hamlet|suburb|neighbourhood|locality)$/.test(type)
      &&norm(name)===norm(raw)&&GEO_YORKSHIRE(Number(x.lat),Number(x.lon));
  });
  const rank=x=>['city','town','village','suburb','hamlet','neighbourhood','locality'].indexOf(String(x.addresstype||x.type||'').toLowerCase());
  ok.sort((a,b)=>rank(a)-rank(b));
  const best=ok[0];
  if(!best)return null;
  const a=best.address||{};
  return {name:String(best.name),lat:Number(best.lat),lng:Number(best.lon),
    county:asText(a.county||a.city||a.state_district||'',90),source:'OpenStreetMap Nominatim (fallback)'};
}
async function placeNameLookup(req,ctx){
  const raw=(new URL(req.url).searchParams.get('name')||'').trim().replace(/\s+/g,' ');
  if(raw.length<3||raw.length>75||!/^[a-zA-Z\s'’.,-]+$/.test(raw))return json({message:'Enter a Yorkshire town or village name.'},400);
  const cache=(typeof caches!=='undefined'&&caches.default)||null;
  const key=new Request('https://quick-finder-cache.thewhiteshire.co.uk/os-places/v3/'+encodeURIComponent(raw.toLowerCase()));
  if(cache){const hit=await cache.match(key);if(hit)return hit;}
  const norm=x=>String(x||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]/g,'');
  const respond=(body)=>{
    const output=new Response(JSON.stringify(body),{
      headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public,max-age=0,s-maxage=604800','X-Content-Type-Options':'nosniff'}});
    if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(key,output.clone()));
    return output;
  };
  let primaryFailed=false;
  try{
    const fetchPlaces=async q=>{
      const url=new URL('https://api.postcodes.io/places');
      url.searchParams.set('q',q);url.searchParams.set('limit','100');
      const r=await fetch(url.toString(),{headers:{Accept:'application/json'},signal:AbortSignal.timeout(6000)});
      if(!r.ok)throw Error('Place provider status '+r.status);
      const j=await r.json();return (Array.isArray(j.result)?j.result:[]).filter(isYorkshirePlace);
    };
    let places=await fetchPlaces(raw);
    let results=places.filter(x=>norm(x.name_1)===norm(raw));
    if(!results.length&&norm(raw).length>=4){
      // Only on a failed exact lookup, widen the OS search to a short prefix.
      const prefix=raw.trim().slice(0,Math.min(4,raw.length-1));
      const additional=await fetchPlaces(prefix);
      places=[...places,...additional];
      results=places.filter(x=>townNameDistance(raw,x.name_1)===1);
      const distinct=[...new Set(results.map(x=>norm(x.name_1)))];
      if(distinct.length>1)return json({message:'More than one Yorkshire place has a similar spelling.',
        suggestions:[...new Set(results.map(x=>String(x.name_1)))].slice(0,5)},409);
    }
    if(results.length){
      results.sort((a,b)=>{
        const score=x=>SETTLEMENT_TYPE.test(String(x.local_type||''))?0:1;
        return score(a)-score(b);
      });
      const best=results[0];
      return respond({name:best.name_1,lat:Number(best.latitude),lng:Number(best.longitude),
        county:asText(best.county_unitary||best.district_borough||best.county,90),source:'Ordnance Survey Open Names via postcodes.io',approximate:true,
        ...(norm(best.name_1)!==norm(raw)?{correctedFrom:raw}:{})});
    }
  }catch(e){primaryFailed=true;console.warn('Primary Yorkshire place search failed',String(e?.message||e).slice(0,110));}
  try{
    const fb=await nominatimPlace(raw,norm);
    if(fb)return respond({...fb,approximate:true});
  }catch(e){console.warn('Fallback place search failed',String(e?.message||e).slice(0,110));
    if(primaryFailed)return json({message:'The town lookup is temporarily unavailable. Try the full postcode.'},503);}
  return json({message:'No matching Yorkshire town or village found.'},404);
}

// Batch postcode centres for curated editorial records. One 3rd-party request,
// shared Cloudflare cache, no personal GPS data and no Wix writes.
const CURATED_POSTCODES = ["BD161AT","BD164DS","BD183LF","BD206LH","BD214HP","BD231UA","BD249PQ","BD24BX","DL104QL","DL104QW","DL62UZ","DL63AA","DL78JZ","DL82PS","DL83TH","DN123BU","DN145DS","DN146XL","DN25DY","DN48DB","DN57TU","DN93QY","HD14HS","HD47AY","HD58DJ","HG11RH","HG43DA","HG43DY","HG44EB","HG44EN","HG44JH","HG44YD","HU11PS","HU13DX","HU13RA","HU14DP","HU170DP","HU178BE","HU181AB","HU181DA","HU192DY","HU192QA","HU88JU","LS213DE","LS260JY","LS299EU","S105AG","S12HH","S12PP","S265PQ","S364GY","S367GN","S38LE","S38RY","S601DX","S652AA","S654NU","S65FE","S705LJ","S711HS","S714BB","S730YF","S748ES","S754AT","TS135AD","WF101BB","WF128DD","WF26PZ","WF26QP","WF27DS","WF27EQ","WF44LG","WF46ET","WF50LW","WF58BE","WF58BH","WF62AR","WF62HB","WF75BB","WF75DF","WF91FE","WF92EF","WF95JB","YO104LA","YO104PB","YO111HY","YO112PS","YO127TY","YO130NE","YO140PH","YO149DZ","YO149ET","YO149HB","YO149HY","YO149JL","YO149PG","YO151EA","YO151JF","YO152PB","YO152QQ","YO153QY","YO176RT","YO176UX","YO177AB","YO178HW","YO179TD","YO187TJ","YO188DU","YO188RA","YO19RY","YO19WT","YO224JT","YO225JE","YO225QE","YO258RT","YO264XJ","YO306WP","YO322SF","YO323EA","YO421SR","YO422QF","YO519AN","YO519LR","YO613AN","YO625AB","YO625AH","YO71PL","YO88GX"];
async function curatedPostcodes(ctx){
  const cache=(typeof caches!=='undefined'&&caches.default)||null;
  const key=new Request('https://quick-finder-cache.thewhiteshire.co.uk/curated-postcodes/release-01nov/v15');
  const hit=cache&&await cache.match(key);if(hit)return hit;
  try{
    const geo={};
    const batches=[];
    for(let i=0;i<CURATED_POSTCODES.length;i+=75)batches.push(CURATED_POSTCODES.slice(i,i+75));
    const responses=await Promise.allSettled(batches.map(async batch=>{
      const r=await fetch('https://api.postcodes.io/postcodes',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({postcodes:batch}),signal:AbortSignal.timeout(8000)
      });
      if(!r.ok)throw Error('Postcode service status '+r.status);
      const data=await r.json();
      if(!Array.isArray(data.result))throw Error('Postcode service response invalid');
      return data.result;
    }));
    for(const response of responses){
      if(response.status!=='fulfilled')continue;
      for(const x of response.value){
        const v=x?.result,pc=String(x?.query||'').toUpperCase().replace(/\s+/g,'');
        if(v&&CURATED_POSTCODES.includes(pc)&&GEO_YORKSHIRE(Number(v.latitude),Number(v.longitude)))
          geo[pc]=[Number(v.latitude),Number(v.longitude)];
      }
    }
    if(!responses.some(r=>r.status==='fulfilled'))throw Error('All postcode batches unavailable');
    const out=new Response(JSON.stringify({geo,source:'postcodes.io postcode area centres',count:Object.keys(geo).length}),{
      headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public,max-age=0,s-maxage=604800','X-Content-Type-Options':'nosniff'}});
    if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(key,out.clone()));
    return out;
  }catch(e){console.warn('Curated postcode lookup unavailable',String(e?.message||e).slice(0,100));
    return json({geo:{},message:'Approximate postcode locations are temporarily unavailable.'},503);}
}

// Self-hosted fonts 23 Dec 2026 (was Google Fonts render-blocking ~1.5s on mobile).
// woff2 embedded base64 because the GitHub connector push is text-only; served same-origin,
// immutable-cached, browser downloads only the weights it uses. Latin subset, same weights.
const FONT_FILES={'archivo-700.woff2':'d09GMgABAAAAACp8AA8AAAAActgAACodAAIAQgAAAAAAAAAAAAAAAAAAAAAAAAAAGi4bqUwcegZgP1NUQVRaAIR+EQgKgaE0/U0BNgIkA4cQC4NKAAQgBYR0ByAbHl5VR32PgwBtzSeK0rAKUZQvzsLk/w8JnIwB1rhpIrWNiEF7rPZZ1aOGBgzHvgp17tJOvK5TZnxse3dkYRKNLIwd/Ko8OqoOf73WPWGMlY9wxTI8BrHaBetR030f+QiNfZLL89+P/W/tcx9ilrz5dBPNUJlOJmTTErQRTRORyL9DNGfNxkmIQSBGTAhRAiEJBAsWRxMaNECAoFqoCdYWKdSMypeqfpXaSXvX8/bu2vOeKn6vLXRmwTD/ZOCSsA5CbxDsrQwM2oSl1ghcUdPn9fn7uZWykAmZ0EidZpkROdIg7pYwTyI2w/wj9lAfOOeBcQOv7leavZLA+Qe7fT64oLDFbc0LBHMtk2cy1ZaTQ0Qx7pBW6p79h/kH57Jk48S2PEJWBE9CvXNDOCJId/+/zj7b98YD8kdrib04swSn5zBWm1TJnv7NfZb1pOf1iAakWfDMkvUnYPjgXda3JOvP8RKyZn7A/4dpglABQDVtTsr0WC90Kf9WXcoUFddbNH2aImdPH6Lvb7yWBnj4MLeyDjBo/GMAmI291u+IklYIYW3x2ver6/6bKyw8vTGEYUWsfUdIvRh6/3k/Nv+xiu9vizQ2mQhHnNOvKgGMBUBBgqSDZOoE6dYH5oILIJdcAoEAowlFg63faM8HhOtnOpoAAQKglhzh2oW2JoABlmtCgKVhsK2UZ6WfeYH1q56/2OWkhxs89q5P9WDjn4q/goCwEDfiqLMj+/I0/xQWNt1QAMIBgYHXsM+SUBFYIsko6cTRs3OrFtBlwEpTttrmsCOOOu0ZpMmOXog90o2OyCufdi3ELJ12uvM2QNV20FhuU4668qdDf4CczjKoG+ktsM5GnhJHYGBAAwqp5VMwR1FMJYDsgBqCjgI7wi6B+NT+DKXP6Ibltn67aDJhO8Ch4OETEBIRk5CKohQjVhw9e5r7b1q062gXdLcHevU9EKb6BoNQwAAOAQkFDZO4/i59VnawZwaBuhEMHAISChrmj9m3gRvttDGxqYI25AlwCEgoaJiY+y1p0mXIlMXCynZ09NMK+yuLeFsExUqUKlPOp6KVdfytRmuwOvtzD+zLBC2XAl0DISsSS2RyBcerqKlraGoZm5gtlm90j+RT/1z7skqTLkOmLBZWNkWKlShVppxPBb8auzM5bM4g8w2zrm5DmZ06lyQ0nQOepAPJmHZB5MarmccBC2QpqzyUn9ORJ2BdOlyGk945c5hzXZY3s+zzDhS+pEu+kdP9mPLfDUUjGqn+MtJ7rkyaiS4FcdRI3TzJjI2gCqh9Vj6djKeMo8CVEEh+6L4ew5VNATMUB6/tThfK0j7oKKdRNAl3gGRgHklPluGsAqoUKGjmCFzSjktVewPikvgrpc6ErIy2UvKwwpsoZ0O9vI4b6KdOOI9maDz4meQ9n8Thlmh17Y/zASLVmYEowY/9sSbznIkKXgxrK3XQnOUAhnWsTbUECKHAybrV1uAVFI0MBW8xAzpQuiKzPXIuyumqU1vCJ7stebSKtkqiNChboocZqPxcXZi5Rrn4FACIdc+aCn0moU7WZKG0xYkOd1CinCMd0Rl1MNAyho8n35Jy96MBwYkBjlHn7vSoY3h81LTrMedQ6WCgsjfjPro2KWAB2glPI0mea9FgBTO4kWvmypMMx82qOiTxy7J5kAxHNic41hD3IcQpZLklN6ZZwY7sEz17ePOaBt54y9tU3y7k+RtD0Dqr6TVC8zDO/6ll38ztnHqkE9m9xtLXL1pIUVUmx/dbP/K29MO/lB6XIzFtfv4IEv4LReAq9vCVdLhJUUgv+GlgLtb/3+YxCJcilUoGOw03N70iVQyq1TALCEjXrEuGAas5bTat0F4HeB10SKljjil3wik+MFoQNBgMDLggQciwcDCC4UEIQsCFChWCgiJUhAgULCxheCQgUlJwkWSCRIkCkZMLp6BApaREo6KFFCMWlo4OXRw9HAMDhhQpEDLZINjZ4bm5sVWogFCtGk+NGnwBASLNWqC0aiXVpgNKp06RunTBGzBAZtAgriWWkFhqKbFllmFZbrkIK6wgtNJKAquswrTaahybTQu21wFoBx1CcswxBCecQHDSKUQwJhAMOCwcGAoKGCamcDxSMFGiwCRIBD0eQQcxYVRSj2oUMxtICBvNAZHN6aK4edTEhbwwilSAVELEqBJR/BwSK4GxeWohogSqBeo0QQqXCMZigmqJdh2C5cPSw/ZB67cYVsTHF5kQ7bIwwd85aeJRY/A22CjEJsfxstpkMxCx9nCSxDbOHHgo2BTHwUOFTlDsMA8gYrx9HGA/Z77g9Ss1PozgkOM6/x1DCkYRgU+qG5ydS4+f9ugCU3pZdOkjUREC1SKKXZchAQi13nJb33A+ifYX+0W7BSwGXAWMBNi1w2kB1+GHemvqSmCwPVsAAajxsDnAQnDQ2TQMTNXvyAqwm+c7aiEIgJuXajsgAPJloHcQYoBBCcEGASpUVQBDT5CRsMuAAsutxASowpVl55AvIqru9+06XAg0eCoGgxaiSV5drjv1fn24MIg7lcvgsrl8rpir5Rq5aVwHj8/byBvnh/DD/lvoIuNwqRntiia55I2mcGnciGcVzTX8njwF2AHQFwBDC/70P+q/YR8/+roJ4OuNDfd/7Z6R9PzUl4Tn8c+OfT6cCyDAGsBe7wO5w76UuZ0NHm17adxJW1zy0BtO2W6HGdeN2WvUVhtsdMctt016HSQIVjCCUBRhwjFFYGHj4IkURU5BSSVGLJ04Brtts8d9sz5ilMosXSY7ByeXAm4ehRYpUsmvWo2AOs1atGrTaaf37DLvjAkXXHHRVe977ENP9Jtzzz5v+dRTd621zjMPvGmzF9ZY7JhhQ0ZMQYKBQ0NAwcAJQURCxkBFQ4fHJcInICF0g5iWmkY0PZlaieIlSGaSJEUamywWVvly5MqTwatMsRI+pW4q16Reg0btqnSQqvA/Rx102BGHQKD+rysgXgLkFZA7wKy/ACxaBABYCIACB4dwGHZmCEwTcMjUwTAkc1DVCfNDgsDbKW0oePkwhKBjqt0Gi8CVvzmH+zl4rB5l5xCCS83OYfLM70pOBi0b2S6++07Iyx4lTBgMIgfjcR6SJvTMKCBhAoGmVIh11qTMnY6TBo5EGXVMlZBrkqdpggBKUhWMvC9n+cEoIEHiNECoddVcc8hZLiVvQUkpDaSApb5mYpiJN+ZgREwEEwg0pUKtexjOk37fUfdBXOc6ExOkA7SBO4S6coz2S2EVFpVKSMU2RjGOQSHUuHHMeVIkEpt+18578sIDQ6wdmUaDGgDPZkw46dB6oa1JYzM71oZdG9WUUrVmeACGBqaRHVxSQzJsEaCtVA0Ys+OxEJG81p3BROj3LL6nzgCKALRSSRdqQanRykKKYf4z8fHPpp1QY03ZCquIEUDe32gSSjk4+S8D7FYbKdrBbiOenhjZwT1QG65R7dBbR5lBM78uX34GgUHMr6egL3SL+ITNC6cHCPeVZNo1DBS1JvRuSpvQi1NulxJVRPBc5drRgR1rnMzvSi2jpB17d5GRLTUUSpU+ErW4qTaKL7cWbyIWqYWN40DCYYNSC5umMDV+f2D88A6aNLZU4psQha470q/ECAGTijouHYw3rsIGQeLQ/+gZOQiWzTSMbPuFX/AT04/RN/BRJGdFM7YgjbzrWzE4/HjyfN5r8hRKo+PNpJfiIXzSWFil+nCyqfGRYE/3tuOIhL7c/m0OMgurTOyJN0GJTOUoJG9lVi1++KSuwD+pCzQvNQ1ELZukA1dkULgM8/1gjiwo3N5szJgptSZV/ZmsvZN/5bGbfRd9W29f8yuxbOEIV0m9S3gTZOdHovYPO3OrfkujAWGXbtlZ2xxGAlDZzCTDkV4o7Kn+meVEERWymjgN8h8YqTbCoQd9hZJJGg2B8Mk6D/5xGUxZjzW7oDo8wTSb2TnpwjekHdMN5hPKkV5WeAWUIFR28VUstFsg1M1zcWimyb/QVlvssfeHwv5tAVlsAUCoJZxSq/IeNk0ix9/Jl2xAJ2liialskoGQx6MZb3EYlMJdSQpp1IAjn4lct5xOhrqVkp3Wz+SRrktgXJevJqG9Fb+lsZ28Zz0moGwm/Qh778foBKm3eU1hCzVJBV/DwKEanIJW+az6K8BjRpbLOPIb4dkt7kozFJm4JB7phqjXxzhQjGSAZBs4EgDQBdCWKLvsQiHIiY24VCq1kOM7FY5XswoaghosCQb8+EWWfTkNJTQGNvTDV7hs7IDJVr5zExnfqq3u09sitfb6ceOkyucoGJN7L/E7cOIhsdGIs52J/qFhFBYUN52v5PsQLSUIu8so/PDbjmX8SpnqJZr2Mbl8hCLEzzeeDtu0wcCU/gJz35GE1zXb6WAUYuVMd/KCPC+ZZnF7311zPZrdsaKjL7bKn7Qjffc56ojW1VW0HpbgtKrHOcJgz7k9TjiZNNVD6Q2YdBq5MFh2Go0/aZqORQJJNsBu5NV5bE4NTN7S8tLab59iEbzU2MkT3l5K9UhWTn4M9d6sM/uhi3RjGEzCpm2PEsOnyyTZL5O8K9Ugm8ygCYgkDFTSNhkES9bExMIwdBNOBG2pLTnottheHjU43bab6/8rt4++UObNZwTGvfXSf+0xYutuMf2bln8mCqTBaUFTgTNJjwEJhbuAH5dWz8ecpgPq6ZTNn4eik1u4I/cYmVrweiQFYIY3LS4OhpAXYvza/agjMuxu/THLfuuKLDuyUOLyQ+iHQ1GnUvveE2oaqd2uE+yHqgBEbmYe4RUUxJ16mCn5gCIyca3OGLOkLP2QAkARPIcTfdwArNZ+dVYeBkAsUlLD0wmRRS/7TGc6yBgJ3nkmfaK4qUBh4tUAWbPpYMGZaKFK8EgxyBAtN2/s9Jznl3N24hyrpPbnmwEmm99MMjJ/hDrvG8EkmJ2+nsdu0Sg6LIR3kliKfWalS6+Fi2B3dRckUC+cTtg2DciAM0OhiB8JMw/gAxXXotrzzr1n4Osf1T9dfp3PcXi2vOGdrCK4rAufmuQSGnt+PgSGJdaUErFIINUvC1wKPi6etBEmEwOB+Joj3RBftfuJAjyJHBSLdEM9NjiDryXWZ41/Xri8Eno2eKXzqu/WsKd7SgV73toZ8vDKehw3jjvIrhce8DUKPCgr3tntd5DygytBhyIEKgBJi35x5LyMUvQumnu8IfQl3EEWlg6wXoBcbPboQFFxix+nRhz2vPcN+oF3u/OJyEAi10DwPerJxoj7fmImo6xX1NLbExzv0wFSwYF+J2Wdybx1UQgPIBUEKn5usaI7TecJfE+0e0uL/VMvJfCXVY/eQXgETymfv3QR2ecbS25LFgMnzyBH6s5D20P2C3aEt308dXYiA3nX9faefv1/c/ZlIwTAULjot2WpbG1bDlLIxcHN6XHcIL6u0n9JNHNI7uqJ20iuwY4qdrgaK4wcB9MbWnJZ74B7ybpUmWlLzv9ascPbqynwdvKZhbUMffi99CeXgtUIHy+1RSp0qfjruFWFBGvyzzxXo9KUjke7vsJxE3qdRmgQin2V7AEEgDbhXAj4TvzuCXMk+4EqQDoCO4l7J3mx12BQCDZbbcDldpxK5TO7CMRWvDd9qT5gb7kYQoiHHUkWvdPWHd2NhXZGV1vzqxPGz0zomSSCOMU7lRYMDpB1MOehEzwYYZnI+nHyzNyQxy5I8upPfSSexieVA1jGV7z9FCMZpw/cEaVcXW926mY8OX3iF8GFMlQBCl6MiL31ojv8whwLTYPdZViQ6QiSAjS5A2A+zpxS6SAyq7HudOCuA99p9Fkw/3w6kukAHH0JS5rzYs1Npq121kEb/NnifKPFWcnU8cl51afWpsY2s7nWUzuig523jLrvxp9iPKB33Pix71qsWxtjTmp8XtfYb8adQDhGj1t4lFYiYcdNA43FEdRjVQwUxjZQWu/NOvxD8SYpa4QVo0GyBZiuvTR09iGtVWsnSRO2yQjmEBHxrmBQliIWUD7kCNbJixplDnqHRdWp9AO+gStmjrIxx4qc0WZOsGFTJoFqk3welH//06fxVOo6jafTlKnTFbRNMXm7e6txX13wUgkaycSO+3SWuLkqucUq8x5tqStTog91B/u8pGPndrC6ffJz6jCmMYrQ5h2L/zTxR6VmB0O2MJbfHITCEf72RL7537yXeFSEo8mhxXEy5MZ5OFZ03ETG+f2J0s0UYDk6NYwkXoMC44zqir/tfy68ya++o6Q2y14AI/PsOAZpJbNUxn8+hksIm5U/K4Ui6SAdJYtWDQj5qhl+6LIarRkNvZ2nzK2rhIFNfH0FJoNTx6UtRFn1JCQRGP64gpHMz2dHSs7eTkvJgGdwuaxIgN3M8e0nRbRD1Fe0ODbT5nNQp5syK4eIuZmZs/PlMUiZelRSSzZNU6TrYBjWetTAsKm/sCH91QZwR9fnyCbIviWnuLBqFyspolVL5r1LdNzM5BWeZirnQa8uWZFZ3Ni5UqjqeDY71+CH/or6tS36/5NwwnjuzMdBh5/++zurv4eXr8b9ATlHhHYvZSsuMzavXONu4R6Pf2lhFXVZi7Wzq3OR+Ka8pfuNbV1L4ROHw6rVynm5fF6p+rPtrymrQ0PWUELXNL+6p495ncWreVMQ8eObNKJKkMmteSxgQjdoRB4fINKPNvcNS6djeilRB1j94/w1yoQ1Lf99mLJQRkXJwpBh3viiMGCfW6tzR2ps2sjnkX8iPEf4aapEfV5JpPHn3ndEX8kZsR2cNzruMNP4VMms4AEYxNVvtjq3950+Pre7cCg+u7toSi1OyeCrknM14vIMTpakPFudHG3hSVLUG4qc3UNGvqkqOsbcl6ctoxQSg/+mRRHKc30tx7bT6Rt8d4B9jlY/acme6urM3qx/G9Yv71uuSKc/ptq1bC3V/jidoVgOxA19DQoR6w9snxP2jc6U95bPTvQX3Kn707yVE/CupRU/+PynzSvXNq3scftbPFW1Fed+6uzuLDQBT035/U9bu5fCJ/kr6a8+/+Gk3iQyWIHbM/e/s71523baW8ydLK8pujh5M+fYwvNOjIMhpufo2LaoMo8yRZfL/VaBftTma68ItnyYJsoLAfa5SZKaNKkcrppbwOcu7tCnuSsnfyzd8H87KZksLe1/9dPUpCXqiyn4fk0COs7VpDSWZHE2cZRyrUaTbLoxdSPP0NQUy7gcvSDuPDIcO3Xymqqp8mGprfIuuf45+YWvNPfUDS2GtONMra/k+dx4ugJ4YWYshvE1KaWmrm95fW/+lw8LMFjICjl56cA+ty601U37XYwk8/BtI3Pr6H3bc7KQRBa+v94I+cGgReaPn6DQ98rzWMiAHtMImhAwhGvc7sjb3t2bt227vbF5m11rvd2xltscTb0aC5NKz47hxNJzwjdNox63HU7LieXE0LKpjeE2SB36Rd0NkXLC5R1j0hhF/a0rx7ExSsy+DvBpzK1MtlX4AlcrDdLG1S7n1XzCh6nfBVbgGmccru3dva5tM/bGpFpmg0LYNzbj6/XNTvbLFPW1ETr5UwHsc35rhS66Ii0tpsofZ33wfeCcSqTmFc3yzgHX3FTDdUvFmtpKc3qcznZxxT+zKrGGU/z6RWZB6LLm7vIf0PVbnLnbux7r3hoo2pknmpm0fN/6/yz32KtiNeVJ5vjq9UMh+3v+vPZXy+uKcBXbO8l5HbhxCfXU3BhlthGJg03AsAhulDlMwboj980Smby7tlAXxca+JDCrtTKLQ+UPT9BXhts0MltM8EYM89dJiezYd2E05R0b2RVmY10WpChdtrIVUeBXzYcDroGPNKADV7o6PrPHe2Rq1upwWixOp3V26og3s2d1fL218zv/5pttX/J3LcEP4M4vtb7wn0sVdnb7pYwJ+a6te2noBED8vn7Mxs8Yd2yPQhmHRxLGz2794yi4curojsppaW4BG8mIsmaiiqdPlk5H5hRNkcXqoVVMj50+erhqv6Iqj4VgpVfKK/eDoN9qn6WdHXkXOfzukedpPL3O7vsXufdfkFCCZo4eCkUeDN2LnqGQ/HqwLI1IrvzZ1idX/23mp4Z+cB/HOJKIVcapMgul/USbhPqJmccbwxCD1yCC0Mq4VL8gzVIhirHovw9JxvOKJrawWdefFaARxGQyojbi+IdBNJbeQxBwQ+gsdX9jCD/mrtgA616qNq7zx5YVA80r2j1V+vMhI90MAB+Fuh8qkv/arPixsWspbMOhTP9SPi1XnNtaq5CvvUtZFypQQlcYytqGBnv/wmPvK5efwfU8FjJgb1KJXAH4BsfJwD2rV8Vp0oukS4nOabN2keAa7bF1awWZpkXM+38XMHSugF7XVSqsYS1JlFGLzj2hro3mWz5202LTqoS/FFy3hTCqWd/jgxjM+BJ8BZcis4tePmV/sDWBKsRsAn6cNl86g8ZmtD0ZWkD99nwHP7HYoO0pK4vuLTU2tMpAWEo0NTosFcjYEwfeE4SoqOZQIMbltxqNfSVlxp62+Dydm/4r16kbEpbc5UtDqekxVC0tPVrGv7uEv1LLdX3mYXI1aUrqPsZ/4lJKjdresrKYnmKDiT/3+m+ohfSkDZuBnsmTolslcKpZFSK4d3aCJSOFpfb/gc4pJKDHebqNCT0lBbHd1YmWsM1U7Vufw3fjMyvQRDlOu2UyyTUzHZzpQY0a6jl9mSWmni6ju17RSjNrqVqauVWh9NHN2rAYepoPKHGeTmN8b2lZfE+HsSC7UR/XVSpsZo055bT6cz9T10YLLD8U0o7ZnrG/2WqniqV7hO7D0i9yV4yFdC8Vdk1fNK8Y/NWl3jhkGf2a3yw0ZH7j0hd2+PdwDBTutdXbjFERqb/GEuGf7y2OptVQY3z1vr1g8pLgQ49ELvyn4V6EZGlGhjRDbtA76qQWligjfR9xmWh/iGTyilAf66yITM+mtZDwqbQPUp3ZSWqNxRNpuFZ8IeTyb0TGn7RrtG+o1FdtrRq5TCbXqOUypucUSH4ytIBGfLdbEOMQyXJSy4es9JPV9DAO6xRfC5K8PUM9672EIQJI/mWMOj0n6oKCil+czSsGm3QH+AtKza9KEnUitGQU7mzoBhkq7WODeUElCML3FUVTe2jKIYOUkXIHJL81tPvc+3tPPbqctLPnI5tlolPKkym2HZuJDvpsLz86SxJ/S/36RPCGBZHZyf4hO31PzHvkiCsr+Nr8mvdCmI8kvouli34WP41/hp/LWchzfyJg/vApjcgNyeS6EXGcBufuNpr6SspMPXoNd2GXcY2yElNfrade6aOna2na/qAKpaIiO259XBbjO42Gy33Cpd9pP1wF/Z3/jlS4wmb3d6Ma7q344cj1+vwzXGKt/GN88GPE71F9Q8iEbqT4QCF2GBNSCT0dS0kqE8B+LuEnZjcAe7c6/JhTRku8iPnBQ9MllfLh8LKimnp5Cj1dGx5zqTDLo3Jp6d5qLCNH8/x9eP9oiGh7QNKJ6224DPSWPIk2tdQQ3Vteou0tNibydzz/DfWqmfqalaqZQBJKNavJgndnJx4eZnSIgPryxHFBLJAvybnXUVMH6a0kyVjjZ+eFZBU1jQImTrxC/fZsJ99UXYjpLSmf3/5SQ4o2X7oOjctou/4nlT0xOy8gq6lmuESFGE3V0Mn8b0AOeuavP7nksxWDUZyPf34hQAMKLs5DfR8nRmCg1TAEDPMMz6TNfxFKC3xvoZopvnBZZMIX+SEapSvkdDgfHQytwoQUjrAoyP7rweRb/941OEPMnC3RamFKisRDBhYoQZqXHltE1eo81P94qfK4+DyA+CmjKjlRX1qtTfM2WLjPNrA5G//lZraZGYUBhjQmhi+9xseCD3HRTy6LIlPqM+iTDVPl9eUhtEK6pvjUbzHgK1x2iaeifMjCOOl3vh/707zoIUJbUCZaKvqFwpJ5fbt/yhNu9MK4f+b+VQGP7Z/RqvGCc6v5m/hx+0fZaFYhsvofTO79gQfDt/Bgdh9+UwpkHmmnorXrV9MTFzYmA1PPtBLFWrUmKRm+ei9+zPB19NURLiqoY8+S+K9B0FXS8X9mK7cjq7ZvP/H3JfK+1pPI1pNg6JII6ys10bveqnqEH1/0U/anv6UhTZOz+0zWn4dP/vKN2G7M4G72hcZxm+A8+yEEDE38WFDjQc2P9RcNUG1wQyziewrX0BHgT/s19OB0Wa7fu2cvT9+jmBImt/paYPAXJn8Md3t71ves8xLWE5BpX6F7nqx/AoYtVI5RKvy4z4FVsQmrSsLChjZgsYUQFq50xqYov4QE+/DfoMMNuQcodH8ngkLDpIQjQsIppEV/hOP3WMAti84mEeckJYmzbWJdnFWse+2U5VglujTlKxU+OkguD9IQlP+CMS6xRJiYy15TWcVenZhXIkhMKhKAQKuqjJMcK8ovv17+jFyWlWghlz+Xy78nl1r+Prr2Hahq2Te5Px/mpnmEwsSkmRagFSo4lgFznGE0K16RJqPEHRaK/hjmCVcjyHhLakmbwpJaKCwOz+CpeA6D2ZX4WvPI/cXmfhCFy2/VGooSyGtC5bv1uhMxkj95bFMgIeLWIR5n7U0W68VmNnEVXW/Mr1dmZtZFGfONkgd/fIsoS8s34xI8zWqQOxXb3GheZ5wJzR07Jg5oaqK9ivQf/39gkz0Rb072FDYXTgEZztmmM/kz1gkOJAj4+PMyyT4sj1F+bvtiInPxtn4pdsusxilIKNXEVdgtCYEmPdDhksoFZgdvaUmAN5bsLhMl2avi1OXJawTqGa4KkEpA6szQW8LMcr2qMjUzsbpBZ68X/dfFF3b+JxISOoWCLjyYzBFvNY/lL72Zv/jf3MhMX3KDtoPVlxgLInGeFq3OazDqsrv/kdnV+lh3QGOz1mri3Hq13PHNmthso0HnbdEW1MXuV2lOx8Se1qj2x2oVS5TKcqUqW6ksA1ycvSpO40teK9BMc1U/kEpByrqhW6LMsji1PznL5G/UZSb5+KkOfhatysWmWhGhWiD0E0TChU79ddz5H7idy/Je9MTyvvmJLmXkZoHoc3T2lbdafzdFELPoZO9pUkg2PAItcr0jVeW00hiRHxfL5zce2mkB54+YM+KjMblYyn4Gue8Uify4m8BL5eHjThEIe/QEfOEJfFAOgY2fFkum/+FEvN2HuIfjEogXwHs4xG3PqYMxXDM3/HYKrtXH9/lO/Hteb7P7OPGhsk0fTl2edVfyQ2XrQrtx56uPr7pNDc/fTJJvk6fJrfp0UOT1/hTeztx/TM7YxjFgPWhcwX7EMu2hl5kibWkSUDqYMjYMxpH36drZKoPHm7CcRR+7IurlNa3q5nkvt/Ffts4Pjw6DzF2GufG5G+eNjI6A7x+ohBXiQaWfhiuSZXP4K5w+IhqPWofkBQscy99yhWpkWYTR/kUC+bbhN5dOMlmrHvBoiiOpjzVxZLFFEDWy9cbO1Qz2ErWgUjSqqmTg6iOTubzxxDZ8EB6xDhUSJHQsf+KiNCl2LZRRh0dU7QePpI8V0kjFE35rnpgipabHYG8Gdnm1VZLWqmuNAzFD2GWuFdau3RbXpmu5HHwgOGGr8jGXu/xVsrsB8C6PZUfIeze/KiA6QaynLGUI6y7vAZrgJ6QycUCUehxTBr7anltc+EV/P2JzvYXFpgneDoedt0sfVAKWPY9u7vPcosKGhKl28HYmTDaAvB0aB7b4nPxR+KEt4Z7w9RfDHirONjqC1PbQ6Xcx6LuQNAEr/aMZmBrM/DQFxDxTP8ENrzns8OEwT9iWC+EP5XdLfoT30I9Hpr25tWHAv2vpR4sCjwJe8PszeKXkzb5/+7yRD/y/+D36cnpvK0YVg9RZfRsRRKStHxpIkNpSxGv7DyF/0TCO3A/sOwp0qytJDiH0FWo+kNqvbyew4HgsAQDA8SkJeBKANDl42L/p3qa7Nd13u+91Bm3VRdCG3zR/pGq651Od4/NqNXjSFwBTxPF7481S8ibCV42vHY9Y1eWfgLkKnRyExBANRGZPfmu8ofcdAGpFceJLnmutxnMCCQvvJNhglZbnenvqQEnpQjVAs0dG0lx91fw152x0qdROn1pj7lpPdcqkVMeoZ2HtRQe9iMi2749z5OlyqTWKZWlRHpVBmMSIM8BfPVhh2D33lW/VKVx8gO0xJS76JjvbjCZhgogYs/m2/zrR604IsE3cu2saxBimOpd9Cfsi+zcUGRNERv2W/QL7IIejZgaJ6zffA7KW1Lncuty6lOjCSkVWeoU8tiCFtD6UkWZmMHK1tM6pus34o7Et4POJmzk3k29mTzes3bjmh10lFwa/Pa9HZF141uC9MLXkyztbiyezrydfz7k+Ab75B3vbQfDDK3VXHgUeXa27+hA4HwZeBsAhttU6tQ9ZLJsvbLN926Y3b560WiangPNB3cs6xd2WrpbO9bCBU/fEePGUVijs6Bo7ajtf3h4EkS9vDWq1E1suwE3cu1J35V7g3tW6q/dEE8lvb8Ld9mu7zwrYKVIfm3vg8WvtcycPCFk5s5ZTn4CH5w+ONv4ZBqqVOwfbzyO2BIJrgkHSpfuPqmtRuPhbuGMq7nVA7PAhnEYR1gVuvzha+fKoMifWKhA7UlPFTis/VmfhawiR5Re3SifkZNbheYZ4fxRZvg9xcGvRyhepInAskkmYeZAZtx/cf/3BsEZ/4lbYWaof0TwA37/u/iM2DGnul90f1hiO3wLvzqy87q4+v6HHsn95zUFlWdkuWZc3ddSfxqpSpb2XEsKWSRdLkD8ND4rD4j94W6be6RTXEZNFocc/4XCSzuEIbYggVOQ/Hq4hNY8faVZ/SPWFsqsFxTl13uXbTYHOw86iHX0HDxw8FpGFScNn5XZnBGeiyJiIlm0XGSS1A/sxh/zuR8CLW7RMne4xpVtydiIoyekJCeb8AXlBXr/SnK+nryaxUTcVPIeUQmW9C2fZAk7OUoxYEJESrtYm055z774K+L2pJt9ALID27y33qePL022J5Q3y1ChrIrYEa8MC8RllNvm2SIAKhtYhCGea0WGccguRqrmUyczgXjbJOO09A78NyGXGZEl+iFrpIr+d3m09En+6+fc5SwzJ/znmdg++txFO5mgIG1uewkjEDoay/valMsAynGNZTGlp7DKHQ4gmxB0YjknE1NrGknLlkpKsTCI0ZUkGq4hv0bl5Xwk4WkVySojScITHKcCyc5V8a1ZUfH7BcrttlbsAscttBQUrbdZVBW7ragRs65TYjbsXUr3bbi2f8TS9NArkHyq1bPFs/aSYvhBRe8UoBm/TJ5Ys4iG9vMUTBXxEMc9VIkKIPSBjnaPWsS4D3B2NNEsk5kiZxEyEIZwpi3zPbOzDbM4hNvsQh3UE8ODk60tDzFdGuVKzDGC7Oe2fBjb3gH+gisFvDoh0/JcRCYuXVsRwLoPSFxvrhfPz9t6uF6Oc65OJ6Pa3VPhT5dNy+YdqJC/cCZ2hnDj0ElFmwKL3QdV+j9YD6i99YhVCa58IjhrIPkl8wTzg3hexmoAAJXXLPXVLGTHhHwYO/xLgw/8IHwD+7HEF1tWDgQEVMBwMQIDvQLDnFcLQVkC99p76WUPs9RaUK2uv+qce1w1/RAHiC/Y9B/WAHTWVND5t/YSBKCDZX+Bfyv+oIrx6uxa7xFp2Ci9Wo1MIg5N6HYJ4gYtY/L4yq2/6MvR6JUtv96zgdktQ3ei4tFeNiKg0PKFN76DKJZeJGJe/rG0UlUX8FpIOX2WI5ZUcnEMJyYUGHs+/CWZhWMa41voB6RSeLT+x0G7DMCSwxVmsf9lykupjiRupFkmAyQQQjQ1WCYJCGXaMBtRqhW+LZ5VrmRnFzToRlUdd+SoFa115FWDFsRxrsFKJirmRaWdyWLtTldkuaN1MaVW0ctK2uJTZRe0RbAUL0lnlF/+OpcehPBfkZTNuFaJGDjjxusS0LOtI07EpVa0wW7gUnF+Ac/z7rOEAZCZzvoR22pqVzJjWxM/YU5N5Jv+ufAtA74U6vB2oA9RcIantQcdrZ1SeICs7Vsu4XLQsxIUdadiEk8ZqqkRyrs4vEtUE7SuK+oexanW1m64hABtILs6cDbQO4seNtf3LvuNVQDYCfgo5IXiXzAW0MukvT1ysgQSkjn1T4+wBBw2CAHAXCDeBcB3cBIZgfhO4NE83QVCHsQkSI9aNUZSp2goEwNhs2gQC2OzYBAMwOahQ6zqOKwx0XK5mwmae+Usj+Dy9Sw+oUasDVzS1s7nyo9jvpmhTSW5Al+YZZ7vN6vgzvCNF7NSRbtamnUvZ7A4tkcMbqajUCCS5nSooG8ubNVJxKaUpq1TwD6+dQr5eLfxUnY4fOQg3j19jBKe6DarkdnaNTjt9fNpEU1JT04jn4uBkEc+zeDOOAoJ1Oh63GXbzC6AEapQmlocRZtfMQ/LxUDxGrZJOJnCnzHYjHxQLwHcDKuXmwBzQBM6+JA3kAAAAAA==','archivo-800.woff2':'d09GMgABAAAAACqQAA8AAAAAcuwAACozAAIAQgAAAAAAAAAAAAAAAAAAAAAAAAAAGi4bqUwcegZgP1NUQVRaAIR+EQgKgaE8/UQBNgIkA4cQC4NKAAQgBYR+ByAbH14T7jBsHBCASe6QKGrTXMWjKJ+cuZL/Q/JkiH60ClZOuN5FKAhnDsoHGw4iopyMNPqXa30tHxK8VSuvRB3MfFvYq2MKWZeD8oZlF4/Q2Ce5EPVjv333xQySZynFSyQUIkwnBYZMSkTzqpkdHubWv61hsNGDFctiDFbUihWMGhuyjdGDFomSUBTESjDAwCgQ9QIbjL5E+67/fetavSiiYljr2f2clHthKFR2IFNSWSNDUm8cDgflMQYhkUhu/Uj3v5+JIHPuol7UFD29reRmn2qL6AY8Ab+imH8RbSuO5DSYBs/aNG7CxFko4S8U8PP1FQpo1lLJypZ15fX9zqV1lMpDMwE4jGdSSeAD27T2p/iW4BIapjZz5GitzYLvtjNLb60QVUIikcq7nLyoE/l7c2n7FxRAEVydVN05xqIJIbce167/vs+Hz1/QLbsgsaAAdw6cIug0Y+TIatnlxOAUQpX3TiFmh1x5XObQumni9FbR2Z2b0qXbXIZUNL2bwqPO8ODv96vvIKLpbqiG4uuapTHWv9j9iqSLqETTJI0KmVA1icbCCJGIyX5+MQTQ/kqMMRTZvfsr/W+vrg8y6sZDpJQSwoj4isjR7j/dxsxD7ZwupqOizwiGWP85RQKoAgAEBAgjCJNWEO26QM2YAXHWWRAQgDImGeilyxkOgH1+p6UBYMEBaCUnevZgUQNAA29dwEFroAK7SDKbX3hh5ftGX7PbSXeqP/HQ15GI/XD8meCQQAg17Egzloncz6cIhI40EkDEgoCCtbDHSDgSMh4+sUQKShmcKlVr02OZrXbY6YijjjvtcwhbBjtESc80R3nA/QkAf67Z5fSENADZ2hoJhngrxz0ubmTxM4jTDDKkJwh00DD3icNVMAAFJTHNfQLquAg1OAAxBr2EiAhoMXYz6L2fiwh+Tgxack1GpI0SBQ6AGScCGnQYMGHBhgMXAWLkJKBASYZonAwLaaZFtoF22QE66VIQxGFxEIgIUAADDgIkKNBCMUGUYtkAezMHgMw0UGDAQYAEBfou4rQCs3YQ6xwbJaOPBh2AAQcBEhRooZ9dDBhJx4QZC1ZshTNnhYIBFlAo3cCDlyJ8FFNCqSxro0JWQvox2TrP3Na9RAG1QE3WQYMmLdp06NFnwJARY6bMmLNgiTXW2ZzcHoSSxSOAm8wd+unDgJF0TJixYMWGGw9eivBRTAmlVOC/G7ojBAfq33avEXzd/Xm9nN9GqQmAUBN+2J4Knb5IhzJu2yS2QbUnpuu32hmhw0mntwK8dcTQu+Fq4xJXN5kRwxpOYP8xPXXR5uCJOcxWpV+7OS8HT5v2SLVOUS1EcnHtXcHMXdws+axexP9clvk9KPjbsTf8DeF3ctCoH2C0w2V6Xa/ESaoPb4XzOohZPQEaAb8F03PtKiqTrXEAO3E5D/riiFg+AXDJDTqrniNFTm1Im427rXNmaU3GKLhbXBvsL+dCGqdB6r0X0tZyiixPxjvoP6rushGlHZ4NqOw992duSDPU1r1WQ5I3UMwpmyXjss7a30qMFvsC55pprXtvoM5BipVk2diCVHf1hTmMOmIDYwlbi/XWDUH3RaJpsCaylz0CuPdSAY1fcldm+LpeKsw8GxYNSS/Z70me8kc0AcoAUyxIrahoLQpkMccCujRYAq8IgWNSKJ8NkKgDv1rAbb7PD8jh6XGGacOkxHFRswwA/9G4FrUmDjJBlhDdSDEPBe3g3QWAI7ksETpjyFsU0Iao+wBuOoXPhT8lyDXRGyNxDh05Jpdm/IrNsd1dtXq7VU0K5V6PU7XfMj8/Mphus6rpQl+d09+7fKwkU1JfdzfsGpoy1yJJJTWxpQDGpWVfv67V6l9Lu2TZmaicnINYf0VhuomtvpgmQ8gVfg1givxXCo1KFC0diXQZ4jg5KbmVU6nkp1etmlGjNul6DLLbZkSBfQ4odMhhRaZMKTbtlBJQ8SBQoNDQYAIECBUIAy1IMAisMDDhwoWJECEcCUkEMrJINBwQXFwwPHwBBAQghISiiIjgiYlFk4iHIJcgUKJEMRSUMFRUCLS04Exs4DJkCObkRFGqFFylSjR+fnTVqrE0WgipSROuRVogtWrF06ZNsB49+Hr1ourTh6NfP7YlliBbaimSAQOYllmGYbnliAYNirXNiCDMnChniIANTosRnXQKDlQyCABaEhQbDYr42moUGi4oQXkoBs6AbWNb45zqoA5bRdKzgcjwomR6KewNSE4u0XyBQmhupSDK4EUr9yJVcAha7aE1mip4kaobM9RogEDOGSSwMQbnaNYiCD837gm7oHRbLBDFbfOcrO1nOunbDWl+rXWCrbdBmI1eCsZVCzUKb6C9UgjGGsYkpHDQIpwAD0e6vQgt0m140e5hmL+fedjnT/wlAlyCcJRI7uUJQRMioeNqB5MhS4dY49IGGuxM3ixd2PRCQCYOr/imQgDxq1YCnJM7Tn/I/Al7ys6AFYBjgCIA+1ftFnBJ8EK6anhA9kq2AyQAYgc6CbAEBlJMSUBXmJFN0Lf3W6ogEABOHlW1QABIfww0gxACKKQwFBCACF454GCjIK3DqEAQWlqLCBAihN+5BBG98Kr5pN1BBRctmIRKr/+owojzoOeg16CPoU+pAdQIKoFKodKpbGo8VU01UI/R6LQNtE30MHok2vxrVaCGSkptd+KSa73OITWaSjogGVX1CXkJsAuADOB/URlV8v/mvvz+5UYA4OnNuvu/bJ8+JHHqi6SEJj71+RHIDAjAFsCRx0C6wI5g+pT1/mm7sslJ2511x0dO2WXMqEvW2WetHdbb4JorrtriQxABAgXBChchUhQiEjKKWDQ8AkIiYhJyCRIpqOyx0163HPQZNR09I5MMmeyy5HNyKbCAW5kKlfyq1Wi0UJNFWo17ZLcb3rHZjPPOuOCxTzz1qW6Tbpow72v3XbfCsM/d9rFtvjFksSmrrbLGVghQMChwSGgYYXBChCLAixYjGBULHQMH0xy2eFJxZJT4qqTQSJImWSotAxszCyuHHLnypCvk4+FVoshlxRrUqlOvWbkWXKWOOe6QI446DAIyVRoAybcApN9AugBGfwFYPgMAgCUAgAADA+cC9MIQUIrBIYORSoAEXBDSBlqEFZH0QclIQO9OgCBIIdlhKBn11BhoxYdgOiOb7UIQjI47BKViMUPAuJD0gGDDDt8Gonfe5DtIRRYRwqDjOiuZ3cooIlYBSbY22gb1hch4HIyHxyajgdkafHTLpobAQFZhG8sY61n1YhQRY5tICPmhUzlJpKw4650jCiqiDAz5uvYiJGe/M/KMowpIsrUxP7x4qfLZLNCG51lPekKMKQJQdbgnrl3gPxtqsW+3oyfTDGUoIwQhL6wyqfI6Z9vi8xRipMgRmGx16ft96gOy3Sac3AFj3zv1Rea3j+5iomnX2snWL+7AwsNH3OF2oAPbR/Dl6QL9dLVi1nRztE2jOcymis/neA5LAHKzKVPdRrPfyxKyEfnxmuxLi3HMU99SVksJAfCdKmJrA4L5NdXitI5vOP8Y3AJO/lvDW26ReZE7bHdomUEleEszCGwMzJvnYCdex1K+IcUHU71AeOZWpq4ycKlVoIeJF+Ffffx0E5MyMoK3R+R8686JBFneSDWjOJ0oPr2cNIZikKpquQd60kxo3E5jmecDLaoWFU4XC8dq00JFk5os1/tQNswEOymGDwLLeR5QMPCc3i5DcNekEXLIbEQTVlGBYHE4tD8vQLDa9WUE/L+jLhf/IVysF7aBErOimR2SSDeegwPXyXxpP+k30uzo3+he0QEfy0XgNRFNll8JetJrTncZm17qp5GFVST27TyPSRGpGInEtUjzhPOxWOATjYHIft8AfNwn+eYyDAr1NMQIiREFh1ubRzYruSb4ii2qepNPiOiLKdmHmr5iewCRBhcXMsl7QlKS7nIPhMetg+sGu7MAUUz37FzL4bYFYGslYz8cukehJ/jXO6vt8tBj7j4S58HsPUOChiW7E7wseaOIWgAUc9Ov10HxOZzuzGJ4BhX6mV2SDfzjbIV10Eco/hXi3MWCMN7Eqm1AOM5L4TBz89eb62JH5wh1DX0+yCNAEOqNHyrN5UKoKLYl/sEzvWUIaDTAXWy75EyHIOQb05csjodJhTeSJNqIA0NwUE82bCfeYNjpjxPjN3qhDRkJ2ymrMdSbdIRFm43xHiNoY+RTXPQNdSOSt5ImarTEZPA5DBwy66S0iufabwCPmajmi+SJ8HyNN9KMIlPuPzi5NliMyejiMtKBpAVeCADoFKgRFcd9PiPJ2+O8q0qtEuJyPhdP14wJsgeVVhOx+Ol85I1uTkkZwcCSvur2y23rSmq6KGTFOJDrB3NRXq/MUG3od1QitUIoiCMKvFGKfp13jmPb+EbBmE1cZvnPmhcixlpSEPrlCn4iZS0oQZcvJw4U/EH1MBAK+nm5kjeYjlBpQLOcRe7MtbcaxrebEcFIxMrH2Vm102ki6GvSYbMZszt7jqTZvS+4nWjKButI/7YM5wVtQ8dp6B41QDWzcK1qC+1iBS+/jw4rxEN3QWDNG/V1S2ZDcomjY2GsDI6c/DFDIIkm+TwX0h9O1hHdFV3r1dl/CXkPS8oNP9nTXA8XA9kPpOaw0cefdwLWaFSpdgclkh8ut4vBI4kLwsxOpTFE4wwaISTGpMR5ZHvHQLHv6TJpcvQviBZa4l3W9egrRK4z+PAYl4t+Goyvq1MFsnaW9JrEVvOuZSxEgNQ0L1kp0290HU0yAncmX6+tYxkLQ5ulH4VQtD2bM6nbqYXGc0Ey4rfbE/5iBiB1B/szkpAvefX0SuQLndu1iNBvd8KBtHVDlrfZPHPJiIhDEhJlKVXWDmdCXIPo7SmzZIKsb2iOrtQA0NUbQSt5lonNtnN1syBADJaRkNJugFXt33Xx2ZMpL5lsLyVsiJXEgEgY/c2bgdOQmDJBMCsOAexHC4BHQkGSuJFRkWKAvGRvr/OdJPyKFSDeVuwbdbLiGIneCWAMpslXRPTDlOyokMd0eWx52BgfNDMX60jGc0fbcwnaaR0aiIEUZQtJ1okSaps1cSuyj/NH8wK8+6+a4OvWlXLuK3thRRkILg3hU5aYLRMPL0OgZWoVKZUoCaQWKwKPQ/vyfAEV4e7BIhPZfExyZwZQ9Z0FFGAvYlKW5BvcecBW+PvM+qLxzHPMkwoHUtF8vdCHQch3IAY0IPl+4jzhCbIfUr2GJPij7NOz2ttyfnBrmJCAwE3oY03HVaYznVH0XxTdhv/EQ0C5YIIJr28LIPQ0E8w1/ieXdmEwP0fOJdx3azUZEUj0hkA3wrVkMAadsV5RTbfLlKFbHCUqZEnl2hSIQhVUnChwfV7Ofx26GwDfM9l+X8WYcqOBPQK7hxteQbi5674pwi4KtuzTyNbgFLByucKx2fOKuO7N4TZnkcyjn/sn6D3yzZjkfxXG/NM0BEtv2xrJA/Kk4jqOg2dASX+DKiki7W4Vzms2yhyVao0CQcOnwfRAw5+dHUgPn7cGZ/XEvtjiSccbX4om3HZLPKwRfutnWZxeAlZpflOWqjjWMug+ls06KKwFvvq6HJnmTHjU+0/quHBHPauEaEG+7ocAsNIiLtVwtlGJm+cr7sj7DhrSCKzdulCtYaNeqfSnmFUWI02YshVbGxCEJn4zNIZVwZdzoZdxO23da8PGQjuj09YY91+AfLWHbk/iEhf0WU4nBvVyFuYh7sKfM5wTRbXjB3Mmo/BAua+bIw4EnzjvYL5UMT4qI13QT5+BVOUF1aAbG38kbk4DfhEBUSW99bza1MvuxQfDZVHUbM9oYrMWJAloeY2H4zhzgtOtl1n12wyAN1q+Ta3IhiFr6WVWBkT6cE5WmVutMh9vY5d10AY/NrlstDgrvj5pvM59bq1qlL7iVk+uxRp7bKlzHT/xXpAJpHLsAz/jQTn6bsUZF8rxtwSnJ/++sj3Wvi0hA5SYRpCExWQNCbRAbeIp9I1sggXZa4TNfUQiJA0AAs76EQ1f9zDVgQPpGROStfA2cqqCTJRxcihVkQh8pXqBZH2yiQeuW+TyDrrjMW2cSkgNkhKW0NbPsSLntL57KNjE4qJcJV+3U2R4eoonaXVKXpEmJqcNOCZUbsc3UMnM5SJP7llc4Kal47lvrvHGyHuQ/7M2KfmId6q2b5w4ujQQwMRwH4sx5s2p+OGxv001OxiyibF8cTQSR/Rbh3wt3ZkPLM9HOOlkc7LJq4BIEBeZHSM/psDx/kzVwxXwFb4hfksA3hOpFTuE8/fx148hZ+Cfb+pJuHfuJf4ZAaSQQZpHFWjiU2EmSVTE4v8XJl7GE0nZT1YVBP3hzKO6vV+lw5Hz/bF2dDcEQKoVYzi6vqbenUXZ4E9H1iHibn8CaiKJ7pqLtw/3soGAdUncCAzvqradco6IMDY0LDHVGR9BEx339sohYsl8U+fj8zHImTaSSS7RlKxIAoXZLiVwUFXqd2pIvjkwtFmLNT5GNBJ6p1zhQscbCL5MaHkqHE7JcSXjV3gqOT8G8dT1izndSF3x59u7qnWd3PKOPfGplN7/eip5btYe/vEzh/rv5/25vWJTNwGxV3bz+/QV4vfK/8v4Hg4qr487Z3Fx7/LeLC6a854eLuwd6odO3tqILdIXItFLadwTkf8YF94WGtYaHtZ6jkNbJce+2cs46mCTZWGEkFyZjX7WqF062JpC82QAmjg5uLqX2i8YDmSsjl19lNweGtde+fd51Ss4j0+AIyKsalUEsE1NJOTzZLZ40Y+cP+Cm9+lGmUaR6xaofh2+TK3gRAJI9KW+U1Ff4aKoeeR3wSCmcXtG1q7OkydPHPSuS8le7J0Sir8SKU0iWn6yKJnmTBcqpbpYsfCw1969NlllqRXPULTI/ISycBcu+E88P6ShYEVO/3oicWnJQWCbil243ZK9ta01e0TaLqxdVcN/sCtcL+SLxlfTrgf8GkDtGOhQxAq+6MwpxeplS/KG89asWt0QrXvmF/qOM377zBH0vTm3f+hd1pv9ndf3PDuvPusZ6oceB7Yp3GrPZtmwDAkGMAeOTZ1ud+zca282dsZ6U+KL0k4Qu471xorT8R9HmaTCNE5+Nl8jNhMnWIiZXn9nVYjpZTrLEQpsU6fQePQpkYjERzZIU48nOPDMOTAJHepnGfKzjoHRtdFyr0/l8bVK8MmJ7FOSn/U2z1fYccDE5LVJk8uzoo5GiW8JBVeVs6fm8pMbWuUv44nDST//L8C3zB8jNlWdatVI3k3HL5ARuXFZ95+Y0LLTjwvypP9OTbIEwAUxhaDFN17ll5WvLy/XP7ipRwdArJBsJgvYpsb/SPHXF5nTonjY1ANTY+isD0tq0kJomOz+MQpeMs4a2GRdWEyozo2xFmG3GdO0256/q709f6fkTYWwE+2yW7hKoI2ZjTSJhOKdzc6yQMhseo6LhSJi01QaaYVW5QdoqCRaMqNVHQPb39Kgz5TGUH1/Q+/ybSyNEXV5FeSU5jkn4TBrE6yaS1MqI7XgBBd2mIz1wrvFbvVYd245SVIZsVCgXL08iOIpgsLLU8Pa4rm3TXWllyrl5Yb0xIpyZfrlZ4tG+Rf4FJaDPAoyp05Xn27wKOQVjoSq6b6AIY+AxH4zQwCztL4z+yNk7WhWzljL8wPVVTiWy9k+6oCO/l/ldRkVSllpsi6psm4Yd6Pp512/tM+wLvGICXLCDPBjtE1Rzvg4Rwo8EHochoZRkSe4UXmPGiaweNE+S2hWuIV8nG6ISxTZs+Oqo5I0lfgsmTADEXQMhV8awWKJDodFCU5ZQuxhFtI5ulaSm1E2KAK/7ftiU9OmL0hgEFO2NtnW7dl/eo/OaDMYTDbdnlP7PbbuNcn90ROvk1vRYmfkvga7orljuD9TX9GcUfRrF1yaiLeTl3oGNO/eSEXZD7yb3LNs5s0kOH1s8lxeVXROhQQeo7aa0Paqy9lVvKsqMZxgZjGanaia6huubnJzGRlOzisTObsB6m3154ZHPdcR7y3f/sLwtvrx5leItwpEhgSNfTgKECPgSsBYSBnb9yyecwl6xxdJqzPFv8x4V4OPMLRX1EdClcRUyO3HZdPwFCqZUJsYErAbjkJK1MZ6lt1Sx0ixJH0VysDSKyZe0ehUrAPFkOhCQhdG99yARTJUObhpQjj3T3PfMdRn+csOw4b6zWbWPOtYtv79LbPEU9zv9WmPdf7oBl8azd82g886hvphh27zZE/ER0Sio+I3nvKO3A7rCA/vCMM3JiK8faDkhhf0VFcNJYTkxaEztD7n4DV4tqBLQrFSavSwB3C5NDw2m0Lqdo60Jt1GVpbGF/NHjDMmIa9JpW73MRoCFvzDwWsGL0bsltKsaTJ3jCa9jsFs/igjPKwxZudzWBRdk4/9mBChJEg+u0q41kmKpF3vAV2Y+HzedhTGPDg/8Rfy9d1eqtanie/w+uI7izWtfaw7Kj5DoLrLIpYN7KFE8zIugUSMq1OT1uX1ars6NU5lUUx6AitHtYde+w6N/aNXzBR5KRz6lcX07QpWrjHBR5CqVE3m1qT9D/QlmvhOn1fe4dNoY9fcfYP8a2J+EGNGHcnjgT7mpQxeNGW6uYzIuqsSMPiqOyANU7BYo+v05KrbalMzwv1vjXNXft6HtZQGyOr/ZBxrsRef2RhstSOt6iraYqtH17lYU9DGk9QKWaI6MY9HqROyhHWxIBVT2KPWdfq82s5ujcvZpkpu9zG6+J1kfox76xcR41K6VS8rjjmR+Qnh2rAQz/xt10tDxEvnwKG/uFbLv3a7XnYOrOsY6Pf6+j1FJmL6n4PTavVf0PMvO4f6oYeBc8TWbhMomGYLIxEXz9nnl5L8MZyy9rIRsPEK43Mzm8/9p+EOibOlKlGo5yen2ZqYFvK3zPZPceu478Yp9z9lqJQZZRytnbQbG7yIfDszx6mPV2R4+KrzZcdDd36Hi/kDfwL/Ao9/Vdsn+D+b852A95YTI2sCKfMT/6Lg2BNUlZ3Hy9N6JoxRkwmPwslndlLkIDm/d6J3Xz5uAgdSvin7s6yNhqChV2hWh/1c673QGvs3/2hGWuLQrM7maNghbcsp4Fcirsx/2R9PWExkTchlFJORBVLuTWyf/vTSmY9mk8+23DGnD84qOL81O4SxogicTxmJNr7mNGff0BU2Ljc3zTeRHjUWMRNCWOmhyOuojsrdtFqhDWctxxzPmGqy6WcNbIosLCY0pWANTEoKhGSX1+viwQUkdIa63N1VJ0L1Gldcv593dRKJKP9ba1onecat31rdOuXYwIvNsU5R7fl2E617PvK92PJhheuDCmXH/y5BO7IO0boeMXJIjctoIBHj7IJBT1pn1wwmFVFiYz2UpPwWlabdx1gYsCCYg7clb1u6VSsriklK8VHElMZp1LRxfvSImCLvjxz2v14RS+T5T37/xrZsgiLpD9aAlJmbg8Fm1LFcTry+WBPfWeSN7/RptNSeu2+QP5WLCPF7qu+wEuME9wyUgeSZzRMhqBv7NtF1PimHXIgVUO3Z56fuHJtQOjBNieZmfgy2zPyEjDjfG6tNuF72Ft2bgRKNPt7BH0YFmwdvokXEsuZpZEgzWXfU/arqrpv+f0E26gyfExt2v2ydPPbLTz6m/QViMfLCSAOvngdHQXdAEVDEsXOE8IOfhkcaP2Bz0sP3KgRidpqeUxAqE+eG6pgFbEQgdDs6NN+Dx13p+DEIt/H2AVNOiJlyJ0HGMRi57lBggmn4eeYEL14WXxBpEHKMUrki9yv4XmN5qk5TVB1nzO5QkI72kshrj5ITemTRkQl45gdC8v4OEg68RXw6RSQkGtuttNHF2/3t/l9JXrK88nJVM3iFyfd4SzwTxsiphOdh5DNjJPkEbijAiorx6yIEonw3hJsQPOM2d7I2wR8bKAFmE7zRHncKXgPAjavYKd0N+++kaqQf83uO9sa+a1hw8gR2KvFR2u7jKcj8XUdTEx4eSnyUvOuiDEU9ekGqeDJ+AjuR+Enc+R2pcMLyqU7FpwB1Ofzkn3OeLQjvlvdO/3Ux7FLtMUTdMbDhCrNwX5WR1FGq/RA7lfmd7+tvDcjkzVv3Jev+v++dP4K5WV0Z1Mc4BBY5uw9Dzcv0hg8QbfGKiUr+ufDb9o80v3r+ad9zQvtb2ymwDsm9LG0vHZkY2T8itTsTlcD0rPYVelg7Hv8eA4zHJJhY+YRxysn3m3nWDVtIUgKb/eWRnMB4AnafJyyiZjIgoAoSABPnKWzidHwTe0fwE3RUau6N6NjBFqTcBUyRX8aG46X898KDTyjAVbMym8vLSUnlZWdzlCoyYymnpljYtlPa+PeEkaJveLz541gE3wElxlzBT3WSl3vcjCXWSbO5XNXO7cH4a83Uxr0V4tTbDSGum1zuzVCnIdMQ6roFKpdMNO4vWVRE9HDT0yQ7lgAZT0izjKer1WtMirvsCOYQnf6wm0IZQWADzdqSDpkjzUObIZk5EppNo8tK+rzRmmdSrQUqTGGHXFOoDhsJZ3UrFLkS2pbdBO1CdUxpBZnonCATLw9EB2+KSUxyNEntmY1ijUPBOvb8FXyh1qkNSC5olQH3xrQ+hWEweTQie38nq1hWqiyUW51Xdu1ZN0B1WBa4e90bQRLG1aVMq0wfpW4gMBh/bWYyN/xJI5e0d60MJfW+uy4BvdzB2MPRlcUrK6zpqTWtGqDDGCpZ6Vn0/kI/fa3BVcnRZ9UnqsqMowzvNorwZYhT99mjdZT0CrmiWG/V+VsVOW2MxyU0eslTBv1lMYNW8hKMZjI2pa7MWXwvez3RqTGVptbENRHbUxRAgSloj0tekKxRZph/5pjEScmuBqnN2ihNcSVJuOb/CpQZmuSUBe1xrjbpOpF4TCIeE4v6JEL+sFBQKxTaBMIFQIqx1yeqy4zb6faDFOGTEJf2zqP+JU22RGfVVrUl2g1+ljGL0edOodkm+otiOr3kCYP+ZKF8Hj8Gyvcyyqa8yhJvgpUT7ckAce/FkH9EbsQLo3FmQmjtOzhcASwAwdLpCGLJ2CwphvvfctKN/kP7ssHlo1ZLkiSgIDB0ghS+agKHmzYFs3S0IM4ebPBeCxZbMItBOYPJ5OcC/s0gCvFBF+xREDU29k9wBfPgWuE7BS5iHgJD4WCCepbik3ZVEOOQtZucRl5Yf2HZHsdy/bOc+UvftsVpybMeTZ+JXxhbYjkmzPuyWLs4DJ4i3i81S61W50N+Xvzn8KFp/qk2H5w8CAwn05fW95EcB49vSZPmZgtAtv+sHDz2IQIyy7vqaYzwI4IbmIO7WdgzVlD9hPnJNOuTZU/G948D/bhiFVPVEdz4gcfl2dM4khVa9K8jKrga/0MMmUZsxKGCkbuQoRhW48k0Rna4VGgNubi2lskdXjnduz6SMPp0pojoaM49NVY92jW9tp9veOtqx+rxKHo6BMVYdDBiJz4sgNV38tec8B7i1KnJh4/tGQPPLgt0bJZWIGDpdCyBGUtRM609NrDbgOmtNPMtTfKmRL55xYaU/8DMCW84B3RqQHog87izqp7Y665p4l9bKLjWIlCjXX5NNaHXW9XKOt4wZrUxjqsjW63cViAN0ofUcAKIJA+LWgNejDk8hf/v7i585nBX1CVto43brLTdSVvrwaov87QobyP1mq203dbHTrOtDrjGFTmBNXu5n0WOrIxyRK48HPmEO12bE5DoDK28gkRdD41SBrIfNgDUDcS7lWFA/IUiN7DwzlYiRrdHOiJWzgh7NqxwhlW+g0AjpMAS0JNzhoPC8f5fffVz9T4Q9pk0gHN7+J9hIf1x6+vWgJ59tA/4o/xAdSKtNCuNnLl9fGWKKMfC33jlSURa7k5d3plMK0F2z3CqMCk4Dnt0ZAqibKAqTyu1az0axV0o90qT8LRccmnA00kYMbjWuePWjpvtfTf7btVKd6/3Zu8t0I/V6MwvAMZCx4x7A3V40zPJGF4mnoE5rBwbIKqpWiq1z9mpSev0FjH2I3SqimKMcnauci+95tq/eRFLWI/j0q4upu1QsB2umTpQV+DoqMNbeTy8vaq9fWiLLZrLo7ktHznSVhWVyefiM+r8huEVmTF8Xkb0ofUifhqPaeQ6ZiBc0aKWyzLweWxjGheACL5StN6Tzu/ryxhFFdGtMrixC5yZqGA0OhiVmb8Aqy90q6uJSq4+YKg7ajFVYiNWvHmS/xMCi0YD+I/OJ29arUQJdTG+830DBsh6tTtdza6yFHlhVVxWRlWcoiA5agIfRf05KgpCiawZal4RskPWC15svOa6prjm2tx/aX3ft+fzJz2PZ5Rwy8xta97kqe4vr+3p2ei6orjiurIRPME8uOZ+eA0E3pptmb3VcmuuZe4WMN9s/a0VHAjLzd31jOfkjB3YmE6Nj43tFOPaOQbMN1p+a1Fe7Oju6FrssSUkRt4+QRbIQ/Q1rhxz+99cXw7kCIFH3r8xCwSMz8624ngts3Otc7PycfMZiZ/t+vDrh4zY5qqlVNqDX7/ovPirAg18HB7+Aq4fnVzXHywGvqSJpr79TT3+15WvQfLFD89jx3oz7ytyuBIdnxrWDu7dmKwiO0ueOpPNticns7NkllqdwWZlaZllh63KytzEwxMPH4xm7pMp3r7oI9WMk2VJFYRgZkywJIQzwU065N7LtwFXPphdLU5970rkzFJPXWfBDx+kJHO1c5uY+9UKHuxYftFV8f6GDuuBpf7DEp9vt6C9UL+uwkAqlxhuasOovMRjFsTPq/vY+MwPrnKk45nsKlwqLXxsmhSL24/BdsEDkLygArpal8/g6+Pm8SVhlCjKAnuVq3e7urJ5v61we8fE3n1HSWa0MdjsGUoPMqNCgkm+uhXRISJTwGQs7voF0IXxr5SZFmh0xrx++McpZqXK6FwmLfIul5ociTEjONTPsyJ6cjSIIG7cHe1qKiX8OEGLfaGNkiWmRZ8jX8U2teboUyqWJ4L/UkK/L0Hl0xqTiv2yNG9R2pu6N643QPGuwBFiYAxxEAHQnfCgU577odHufFxk1lkLwUS7k8mnHxzRvN3JF+1K5zhDxcK8CdvYgQia81wLjdnIbTPBTDu33nvtGcjV9rGOF7VhRFSjnpjyyE2u34vHAoYw9iXyoiL50sxM+RLpWirHFvIJS9hSYJ1vXasrEPO9JjMvvQKRTpPF5tkUVeS3MLJ0dTJWwK6OJcuRxHIZx5bFT81x9GdYl+Xnu3dhvy3PscRmGch3WpYtyQh0TjKTpj8rrAW7bml1BiVXM5d3qEW7VbvtO1PkOXz0kSgTuEHauCUTjchAb9hYiYVnB7uysXBcE1APuVpdQ2pwfR1Pz+Ho0XxvY+Dw+DoOV8/nOSxt+FnkDhKpnUwcSmNYAWIhITc3hZuvPoSLVRnrzfHmcZ+Tt6R5ySJymCzgq5lf09KWrqxSxOpfAedlTxjcgQpn32yZzuyOgfXtA/0eX7+3CFRpRWdEorMi8a1qz5OwFcIKV3hE+ZzbEUouVL6XoNij8IDWq7dZO3VoTbE9zOfTUb9OhacQCEDQPcy4c8GXJP0rwmDPALj9T5oC4POmC3JHuDSwRAXIgwJAAv79gf1ocC1O4EXP7q+3KtnqBTTP6V+sxPO25E+IwPsrtsMH8VNm/hK2lojrcHSPBdyTdOSzog25oZCrEe7eWOIbXis+UcDS6bY6g4S6LFOv+eE3Zwhrn+jGAQu5ox7B9qdQ9aWLfgrdWkcQqgo1oM8Vq06pVY5FZ0sH8KoW650Uw1SH4GqVEupKSwqcC9IrSTowoZjSt/VhhFZrrbqxAvqxcRmqQ4qMZGWbpv/1WsGUJSKrlYbclwLabpAqh5KtUBIvqg7B9I2Q6r8z60RntfBqInJUIJsU1CJEwLeL9WaY5GSIipCVljo40j5AJaRJYRbG2OUoez+0UOsgDFVO9pAmmZz5RH62hZiOihiAyDc0BoA5KUkDNyS1x8GFrteAEv9hnADplDo/gQ8+scwEgptKgozcPKIJKtl5QLvrjltYe7xo726kwFQ1i6GnSdUGrXu4NcyyOs4h+6YiR2Uvzs+mfsiQ1yj99xT9PVFLaWstUTVL7BDM1d3zJFlPZgo1dS4qANgyWQOk277R3rVz7XnPefsfUbP8jR8C6Hdgr9XsBQNZCgCAC4CmQlAdSoXCupEKY3A/FU4aQioCIdYUJHHKc0EAqGZjKgQEZiw1AITlkMS3+Z6RBPhek8Se7k/o/1+Ezoer+VVpQSUj5YrKYVIhtS2yTKtqbT2RVNmqUU25u0wLjWzVIhot0uzgOnuuxULN1CQk/KpfJluVEm//rVE9iSz1GlQr1aqZiEOnhSpIgh7PW8Rkngr1BrrJOuVyB+XXqv9OiUVkxKSk4mhkyWRnoXGz/XCMCPYW9Djq2O1UgcBt1Ro1oC5jP0PbXJs1H9KlHOXYKaMO2b9Iia3DjriqVwKbBUZR51WZ3JJhGG4Aw5pTQQgA','fahkwang-400.woff2':'d09GMgABAAAAACS8AA4AAAAAT9wAACRlAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGkAblTQcgQgGYACEehEICvEg2VcBNgIkA4ceC4NYAAQgBYNcByAbSEFFB2LYOADssd5GFMHGARExzmf/lwlUDrvyBA+NUAmFQTw541yIw4gBplqMsXJt71So0NjwdxfuV3lfc7DhVViUKhtg9RgNjSQmUf1+/Ns7e98HgjApBiEB2TIJg5bQRQGAQpW41DtDsM0OwUAbA3WKGAVICa1Ui4CSJaANGLVIV+3mSpf1S13kb+/+e9vnto+qzcrckItvpKqoPZnWB/h979RmJedgRoqTIuKuNrbuqrKSuocs/8rvvgqMTgFIKxUQCuAfavw9gXlEjz8nsHISx8PD8fl8NivT+q+2b+hAfWigOdSYFWQjM0WXGTDDUnWPWtWlWqmHnkpagtagepaoWyv7tXQk8xxgtKEBs4EjgNiUUQaRL/Nz6CSx84jo5Q6y2LGtDaumqmEFMEukCTIECa7beH2eeP+3rSnsi9oZhmMFjDz77jK2ei8qDSS0GSOMvz4KsAjmjwQwRhBmvmC2GAgOGhLjUjQhpk2IqybELCD3FlhAwAZ67PGqZpB1mTvaCdDXBd0hgAMDPreEz/6Q7xUDeun54U6QxbWAUgmbJwiVPHXOvf4gLV0H7uaEl9KHfg7JKk6Jahxx1KYcyb4eyzcNG0AV0e3dlxc60df7lYkyCSYVNoCo+iL4YyQBXKJ0OdDKUa5CpSrVMHBI6BiYRMSklFQaqDXSsPNr0SEsasAGG20BcXogpIxVFsQibeSLvjDOKutTXxMShQwKONCRGt4ioxendSxY1Kh0YrFVJIqtizhBPBIARyKSejdsG7GFz8LsOg4sVFFFz2AIpnKXVz1F059JL7ZEHAW5A4VCMQKORCTtmDpUHhWKSlShGhjBEcEFeOBDACFEkEIOJVRogBqmVHs4Lxfc8MALn2jZqm3VmUUX0Y0eEa4jKvqA/t7BGoq+aay7Kp4XQgghBAAAAAAAAIAG56x2Pl2KbvTI8GwYhr5x6IMl2e98YRWagjIBQ7Coc3AiuOAJvkAghAoRpJBDCRUaoIYTLrjhgRc+sYHYiC0yZoRg3yswpA9WDKYScOEffGDyS1UjS6vuGH4i/3pztqewJu5HCeaLHS1OEY8EwJGIJEW3cvksrIbD4ZpvBQUdJyPZhUzFopmCJcIUEVx+TEYwIGfljGQ5wHVVykzGCyWd1dPI/rYD3KETiF70vUC+KBkT2bz1mXsq1PGNuNct649vcrpQ4jW+roP9Oe9ntaiPS+xmILlxserq5VzkzQDs8Q2uFUV6+qsifCbJg6z1sgV03ph2ytjO+s6b6KxCTUF9i1BpoVAWOO4KHhEJWS0KKho6Jha2GClmAQkspCZAQ4tRJqBBYA6BSyYc3oQimjCk1FhkNHHoZiKmTPIS8UHkt0XiFkyRCgKZZIbQGBnjQ2MolMJoLE2liGqcekIEJaQSyCQVTkEtkeaK4KzsMjl4JPHdzCRBE641NUuHHsnCZproDcvWq1+KmBoHA+rrEKXeXNCF4NTYNYwzC7zpd2WNT0CNsKjlmBgQkN1bw1N3GaXu5XgNItiBPhS8ZBUXGTJqe9pAvqP5OH1um0/LU8FM1hd2incxH6qD+qbe77u1IhFqCsrxFPCmMDNLZ6UZMg9Y5B/RYQ4KdhpQKEYqJkCEeiMaPysTaARIKFYojMbKWDE0jiYiiWmZjJKxeAMGhl3SVSJOZQJCaQyNoxAKp4k0iSbLpLRoikzBJk2SME/Gp3KGx/ZXn3HZxQF36Bz1JOx6XAKI/L4x4iQblLp+tLSIujmNYInWOrFA7okJcMogqc5ArgqXf3b3unPdomOOVaLBdWCH1dCfZq8D0x91L+1e9UdmKttAAZbgetwqUBATlpbvv0OgweQAFiNgmusFhFRNmcndvJ8Pt2Wh89EodAm6Al2LZqFF6GPFJcXrizeWIEqyX7wAi6ERsewpUukyzXJcJjoXXfCOyWjmU1njd8DpAKMEYLboedrzJc+eAMDPt+y+//ZfFdOfnr3V6Sn7ycmbqwEC4IA/8miyHqlNdsV6YHOqeA992+q8XaY98IYLJk3Z6bqNDtpgt002u+u2O7Z5HUyyUxYZbkekXHlQih66WInnrlwRpnbv/289S5399jjgFUd9qZ6YhIxCIw0tHRMzCysbhxZBIa3adQiLiOo1YK/37HPPReMuueKyq973li+8bdgZ9x3yjq888rKVVvnUrDdN+MwKI85aZ631tksQK06ieHBJUmVDyJSlUL45CqQrVaVcBYxKN1WjtUm3lK1GGz4OLiEeAREp9U/N7wWjZnoGcnYeTi4+brd49ejUpVufgH5Yfh/6wCmnHXPCScdBQMYLSwH8CVBfAv4FYOl+wOr5APRdwCOz22r3uhlDglZRmcQJkDWJwKUTQr3d2kn7N/N7vWHHtPQPOjL+1GWLNRva7JBdybENnLzbkfBAx8cho9PTSLJgWezoWKF1Op3FsxgxU6o+4tO8ji2SI7Xt520DeaXqhz7h1kKPoABudUCpZBOMsKpGJS4yFhZKd7gLE9v2mfgBhch/QAoiONAutc+UcgcRuVgN51uWPk9fymRJ+b0Bsu+carybbT8gauDgzqn2araEOAChBurgWyJy7v2OY1qRmHLitxuH8Lr/TcFlXiAkSIiuiuegGX+uxR2hoi9CaB9rKiWtjwS7D8A14udaV8BS0cPYdKXfGRxTVIRWsuA3zQTj6LLvKzNhvI7jHTOjwAu4Gl4qGm4mYukQUUvMiyo0NzWijBIYhugH4CnKRJKCAF+N1vBu287Q/Xz8Lg2zlFnD0ryCDOPzNCzhxrjh2Kf3LXVkpJs3UvIIcMKJgwHZLOQ+h/COwPrZuAEdGTJTOx2gQ5qpUwx1nnDymAotUpE+00nznO9ywJzHGpfGT/B8E3L/iu10IU6Kq6go5SADEduEE+G5Y1ZG+bLTyn/6nPItjpJkZyGJv1aLe3YmHlzcyhqv6DeoZ7H74Qgb78xMeD/iHh+HqsVHDd2MzOT1DgF9jwJWVkm7o/py3XJbBTXXyJ7H75LZ9XavVG3A1ZubVN02wmQO5wmeVc2tUahKLjp9MLRAOm6PEkrNSBksDkYdWpUXXgccKkpRYZJfHxJf4agF48kCdCdSwqbxE67ErWhYl31doQm5CMpT/oaqYbYJrBE4v0rlMquYx4nqjYaab8ld3oB6sCbVfSlssVHJn/I7yi8zli7QHcqSsBXbAkmdqxObc1h9jMVZfvLepSEkRymiQtzGePPY2h9wZGqN5HcYyZIs3D+0OJMnBzRVQoKmxQOFspJ1CJ1yrroacHM/jjZWJQmV2lda7RbfDUCVUMN36Lc6IfnA1uPgbaOGGKRWktv3xpFzbYH1Wq8Js2vD5eRkMLQVZqlTV8s01ENrNby1l6X3maQ94O3GbmeBNn1f4HqXluuUYdhMmtXqccQTJsMcgQ2gRUUWgLsTHknw1CqtM951Duh20FnSc8394fbegbjDW96jICuVhlUmynNAfZycSI/gaA3vWeNz7JAWNjhuox/bWaoA1hyioGwTZKNcutr0LwlWiS5y09q39OB4yWKssrwt7oQNmq46IaE2ZPrNt5zccdmWeY5jVZKkGDmPPsuOsFNrLQV1beOUBRd7nkuCa1qyQYtsWDChjtZpOS3LzsihCsnwKwrQNaqa481KRhx11LAeFofMUB2krxoOUn0Rw5zt3giWXtN+sve5pyvhkrXVcXYVs+EeOW3uoWvZem46B5Kd+Wl/AGBOieKKsH9USiFb65YUOxmVkW8bR1zlOEzvr2RCriO0wku92DbnxCwsGUvO/RcwzmApihEgINPHMzE9ZZtg8PlyfKSw6qB5pDrae64I8Sv5lFH+xioaLO5l6cyA74yYn8NW/lAR5Z8473wb/BWeUaytQZuU9EbZRg51ErscB9mxU01Jw2uRPHVJbjiL/nkw5vECfvx8JROMa6/OeWfkuagVrdiyR+E02dD5VsW8EheZSxoBAkrGGwVfrWbpNWWyqnYlijVRlakN9hdZt1vQLrJCOWfDy4HlAo5BTHnrbHu+UGKWAn8t+usr2K8jqhlFXTeAmDEXHnQ6AOb+zy6kgk5rOyuWJL6uoeciRpGTmcuWlhQWcSn4ZxGLu5wAOcpjD6Me4iVAtLyA46OoCBU4tiUdFiiXEYvUhfMv1lyA/sE2bMchGKqyOLUE+Pt1+WnzyroVbGPNM7fUTPAOEIjMQ1eYPt/qtmx7m15Qdo4dQpY/r9rcC7o1bFVe5UXG0nfuAG4YbN29EGLeoj2tQezYt4TlpBfvbcPPgZQBHq3j4XHIBfjOyqDyjKddRWT9WUcdxdcrdra05WAuBsnzc6yhgsdtb8U1K4TA5fKp81onItvULgNkKn4hRqAa18C9sMOwLiPPx+SIrsN3uZLyyM7DejFf3/BOI3YGeKn/pF7xifZrHK71t2vuRS0bY8G3sCrNZ4iyyWpM8p2agqBZCaeCV1nxRtzSoZVdyqy18Fu2XmyVQUZaubx5v/nDuSsT4DoFXrllpbMnXM25prcvVS0+J7t1llybB7eRucePvINkoUiMW0ndeAY1BOgn7ymtkUIO52KYxR+1t2I0HVfvWTCvTI4by36A7232E4weAy7vPCUjeGXneyc7FBejz7u0XuUT7bOWvdy081qHPpPFNUxRwv1HHG4ucWwvvOoqTs0DZ/ybYa/kLJKkBJzsoGFkMVVfJ23XQAg4KtPy/LN/eMcSzjhTvidV29jMsSUiw4ya2bH8zgDDSHpl9M9La5LixV12s3lyb3RaPVcYlEezFtJJPO0rmzqfolp7Q4aWqC3H4J/4GepptjSbXYufcTSEu7zQXnmksP2v1f9XUE8B42EvEfMHyuNWdTvqU3zlr1rdYLuqaF1pwNVN5q+vgwiol2/n/a2WrStvUWZfi7kWHRNaXvFX0AWYtOeIEnZLuc6JKs7RtM5Sa+u8LZXPAG+GDn2GpoZwEfaaqIKdlrfMfkPplUF5RxC/aWfjmWfnpGKyYnV9gaP2ZFmxHR98Emjx6+QiuUQuVM7jhmJwY9B76ObJqmz9Zcui3leR6F6/uMH05SvLYYo+rrrgw8S75XmH56m5lYuDHF5ZX4xxK+FX7daPfKdtU5Lb+qSOtLGOfJ96sOa7Hd/B5P+ZD6QQW0gz4C5eoPWdN9yb/gV/4egxaM5RIJ+WzN1oVPFDNn1yT2K/rsm62bXGUbTQ3yaTcPzs4DT8hY7blWL5fNm8M6XgD/i16ZNHr146s/7cYHq7JV2/yOVbuGL35vGVU4t8C5zpBkt6O7l2LUCUv/z2SWs5OLgIhvv5aFUND0/gTjn7y+f8mcvwQf0Y+f6405cP8blXQDGdfnv26IHjD2au5JQSlqyZHF+7csPYjA2gpv1qbA24Bko6Mxtcgr2D+8w1A+TTWuLX/58inIoeUbt5ojjER/9vJGx0BQEPfrzZOtndbZ48bOhdc34I0WbJMC5wBBas37dx86apZdxA/nef/l5jR56YIrmbdgzW3KgJzgRdN7wXnp7uIFgD77fAmpwQnowjEEkaGv4LftU+0tMPaozDwx8Wd160dKEFVVi/c5jxBq+6SEQDqm5mJqhKU5JKm5o5M/053EQu/XiEDqOKTDOUJy63CbDgh/XmqXC3ec/hpr6+Q03mPd1h89Qhfd8Cwuq9Wzet2rNo0erdm7cumy8CnxrFmzzLi4/qq9latqqVVyPa7GO78khzFVnCFjkgXWV99NAv/3lYihtY9n+NrePyxtCvPLwXvLvyeQGugKwnXtGtjBIULeNG3d7ODt3kuKFFEcWv0FwhuoOtKuYat4u5ulUpk7YoaavcHtqaFqUUyKfh63aGOtonQhsm04KJnNsHDt7e2wAY3wdXT67d1e1v2dm9bvKlYOInLq9ep/PqXXs14EPpoMyIQKymFvOjGK365w0Zk5e3l7J2/4WZffG4t0z7ooXbf19Bn6lChE3oiLmfPEfO1OzIv1QSnClet8MXnDhRrqPL1vxy5faunben2eAn+PHehHZLnLXPEA20S4VVm33Vlox1czaYtJaDluUrt3uSjOZUWSff4/TU04vtjnJjRlv2wlq+juc4FFwPiCuriBeIlauC4DP49u0btgVPdYd6+3tbI+FTwW0btm0/AaDTkRw1Vi0K3qGB2On2MxlXMuqvV1ytqP/1Du1O7e3aGlD7ZeW/lcpSPdI/9GH+z/kKpKw4DAgE7Mqe52qEWk4f4QZB7ucLbxFl8M8XvkU0gp1wX4OsYVDTu6GsXs6VCBrrAjK4sl/r6+61GKYMqQrDsSq2c4moQoHBSHHiQVMzg03nM3hg/fDP56afF+DrhDwBX8EOyhKVYa1L6qQVn2qn8yPzF8X074f47BEN18h/V5mhGjU4ZF31Bw9H2NpGTJy22SiVmMzxjSehZp1QFDGoyAzqJQYohntrb9hsR21Fp0I0UXjxsj4VJ9LDVf3p6vd47D1amo6Kc/Pc7qgW/AqfWy8Mq9XC8Gi9PrjUkKZSvuvgC00tYa+3JWwSOPnvKtNUywwtYDXq+Y2lyucbXDFzTP+bhVV0w+cv6RDyOIMv4FEeL6JQ1Ye7uQphgPJ6ge2ozXzNQ+bzKzUUnIvLx3l0FJrGEfbwsW4NlQoCv6nEkfkcvX4eJwuVJvPuB8lmarOFs01E6CTZ/2SaigTlS9gEc2VYMffBvJuP/D0+H2qz2aeI7z8OMIay8e8pEaplBo9uqF4QVqn5kSGOdmhsUUz/xVivs9ukPmo1wTWORK3JKAfh6/6LZqpAKZbTMu4L0OU7qrhjh0Zv2ADpOywhuZYup8jCrgj09EtpKZNR2JGlIh5RJJlb0azpQ/NYlZhGRlPiwzO5ufqXBBm8RpZynrkVn3NInFdZNc58ByHncTlyvlgk53O4Mp64ebKXgseFaCZbJ5eMcVQ3AtERW9G6Fhrf1erQ82xyjlDIbXQE9Kk20FahLSjQolCTF/7Q9o0NOL9uGg56gC48WXhqHIup0BjesM306KKNYPbNBKNqxnbUdhzxrfTusX/qgPPI5kEF4q8tTVYLkS21satabUy+y+8w1dsk9SIpS9TY7f3TMkcvsvD4KlcTkvCG2QzDvlquu8tnYNqEfKlEoLJ4tGT7H3BIRvTzn2T+5zVVQTDB2Ir3cUIuhu85Qqc3rON0yqmuxMwvfpVer59L+epPw5/y2F7Ow7uPtz7wszpCBs/gPZz6cEMDJxzmNMi6+LOzPXxF3/yFkIH9cV5zl0Zg4r2nRKiHmt0NvfxL73fw5Noqc9TtxiSlyhzxeB5ylRISN8xgksj0hgQdEH1ts14NUgW9i5f2DSwZi4r81JuFNsEHWhrWw/c4urVUvdAeZ4T3Hpm21ZR+dtysFEVRRnGgjzl3ryBAfc1qO2RzfeCKFhkwTpGq5bIbDFjbn2MqEHxtC1Xo2Gzk3rVfzhEpe4w/2sAV+NzGZKkqYmLJxTo6vlyKaUppSvGUnKng9MnagvPVcIlqoZ4p4KpwFcgJUbYwKZIZkNRLFqqjoBEuyRuP+pdVy3lGkVRpqtNi1BiShi1TCkQaRUvbrP3evNG5Q60L7CY6SyfM0CXZnCpzf3s72AfnSpUM07vK0uX0FcvvjUisojIEdj0bHIJ3+sw0G08okQpUNqD/0P7GZhjxkvkg/mvf7IqXV9D+/hULEr92T7SujtbsHN0TYTz6FTsRXR2tBnsP3TtxT/jGT2/8Fdpzbeoa/9YXj2MAv95VeOrEgsxiAaZaWFry32dHW+6vuLaC9dtfhtNhMHZd8e6Ftuv+r94CKbYbn9yw3TDB2Zy0izi3jfRmMDgj0s6QrGClteMFaZHiKniG+rj5zXIGme6oM1pyqv8h1IwJGD4DU9ZgELDDnCU8fTZRXkIUlPD5tFIz5XBF6YVysMbc5WlqwiS7rdur0yXZ3pQ0SCRMCXFmaj0XlH5d+gPFrPdMZ2qlFlyDH7p8/Lga3DFxJQdrAtXh/ePjciQY9P77AjTF5yvlkBCrVzPTAljy4dGFQnW1WVwpw2uczRZ7qw2isST5d/eO6ufXSp2cWlJzWO+nispUVJH2Eb4RPIRPBaBWM1TW1ejxBJo16hZ5u2Q7s7zOGVHzOU5Js7VbBxVb8lSmxURD0wKcVFNLb26WZ1ybs8kz2bkWXO+bKH0bSyjprOnsD+5bKloCXoVv8UPtIajUrdG52lxGU6fX42lgWstcz2u25/8hqw6Yl9ClAVHH3qH14LX35zMlrVK5sns5xzJx9KX9Ee2hreagJIJVqc+as3kugVgSlDOXmDP+nsfVyS61tVqtbe1WS2ubzRYKWcGMGrfOt1vvZwhw8qQPahqrKGaFsW+V5/FoCJAc7XZevca6keRzryGojHWSUIstS4NWqoiN22yLtcOVQhmR4tY1Z6f22bjdxcJchRJDcter1Y46MiKxVysuve2tMeRaGxHNGpai3+wF39zJXo84WnK6hCYRkjO+Kvy3dJ3GUJRllouhHLrWHP+Rb2+3gGGrIz+dE089oQY0hdaqKQ8hy3AcEmF9h2SNR6LW2UV1eA5PU370ICmzKgQ2wD1cmqT8CIl6FYu5Qq9owWlL6UeqiikE0opsCc3N1TTameRy3d9DyU62X2QA8ebfEOVNBXx2ObtBDem5f/wewF+jTfXFLRpomP/DOuTz3LznyNzneaDuzk3VJLDNi3LezEE+yCv4q5xAMItB6xcpK1e9DbEuWbc2d12RNH0WkRidcW1K3P1P+dxvIu+H3AvmgU0nvxVTdtdKC6IrWE+S1Lpc5LpUiHXV2ykr9wUvvtgpePVO9baIEMMTK+p5CnWs3BhvHQr6OoY9RjJZYVdRLLyy2CkhS3Jng1L58EvN+Il1e3BR00wgNNPpyDJzSv8k+vsPWJdGenbk56tWyPP36fL2r1Hkqnbl9/UIKIot8i3gvd05ezoxkcJ36p5yYlDqx4zsMyHssWLx5EQ/xwTIfYNS8AUFwBOKrv+8HN3bA/3a12xhIq+LPju6gPmQEyQC9ArDXsUFowdG5Ig0qxX7Bzg/HNYI+GRvIzaXh51D5SI42GPZx7AcBJc6B5/La6xqQJJQnFxCMiJHXaJ+AHlQolYjs5Px2RIJHgmqV+Elkmx8cjZyM0cOIpmQy0GRkA1tZ5XLw/MD9sZiG8D+vWZn6xchs9OHjHoPkcpJh7xRQaGXnI/WoS9aiwFQm+XH+KOJw+BMDoZzcU8xT0FLKaYUrLmlHG+DPIL8QheSfBogu3RQXbD2nctrD689crn84b0Eansikwym31n7cBAzCcdrA4TIpx0Qf5BgSNCnZ0sRCFl2WgJPMMbb86fsPg2QVcDqhT3Ky5EO6m2wdmJ7X+zY0p4eZLnUQew4XMSAPk3ag5yTKDUWJB7UH2CJWlr0qgP6g4nbuYg+Mf2geAtTGAjI1VvEB/NftXecFIqzvl6yzFz4+UsHN9yToRWQVmrb4vjxSLz/J+NXxLDFPALtpHbMg672JDX91/hrCa7N8bDWc8SB9fN2jmUtqJutzshEJtbOYtLHdm2ad77uoCJH02JUNXXMS4nEzf6fiMzMgM/+md7a2dsMjgzlacUcEr88fmDQiuPydWQ8yUNvLJdOFDVlD+HakOoqQ8TrVTno5/v+EhDJTAGPXpbC+/JD3Cv4dGFFdmndC5QrwhzU77XmFEax5W+gCjqLwU7xjqqphqnqqUPBQ/uq9zXsq9qY3/u74gPoDcGZ7+4A/eJ31u9AB+bXE8usY9WBM9//+P0P6d99/8336d/+8O2P6Z4tVwiqzy5GFS5Bo5cUohajCwc57f+/+AoC7EQds24VrgZE6QfvVVJSHMNr0Cwe7I8dAVr8O/P313WvyzVv6H6ri/f47Xu4PiD5KacJpz44aqExiz+Vwp5llfKwmfdDNiYB/B/6mcmtVIPaKdb9TartvB08FdhQ0NLZ4sckh8Pf6W+pcSAKJqYbTQ1eQjM2NUldW0vPhD5yXBOqHMSqylfVEv3fO3hv5i6vqEJcVypFlYilnIoj2A/o4DpWxKoQFS/5kP5h/kyFmF0mQ4HnPa+d2N/rPXneMdw1qdSv9soJHQY2Ez/uE/LKq1hCkUiMb9fXMUoQq0qpv+ahFqELLxfVSbpdGsXQUqHZs06nnmhbu3vXVubKgui8ZauK2MkPabw5Dmw5tBBtRNmpxNw80IU893F/uWBkpdckM4QsFfZSSbXM3qxTWwUsrlFjqOpZPtSdLcbs1VemM8q8yAaRGPfO7i9J6AfwAoaqCjdZ0TNPyV7UO7LFW98jN2nU4O4GGsisVlUzNga7RkNchttD4WZUWsDtmjFdQoOm38IRsAy4mkp9lTa5M71HzSY0CnmpT/mUatESoTdE8NINLKJayE+7HTKEjoYjWlkKoY6CI1nZClBfeNLpPtrdbUtZbo9Ezu08hHFd0xaPh4zLvd6tJFt/p6rvCdAZPgGP4QnQhJoeTTJfclRBqZXpLQ2NeruMrKTOCuH8sFYLSt/zfVVefjwPXKL+ECdToG5tuQj375LsO6rSC+qwuzo7Lu76ZdCP+7e6/E+cHxRPR0njY6KxcaaLdEmqONaYd0ghjpcrO2o8YQQrx8xGicRskko1E+cySik8IZXGE1AoKNKo59OBAsR4wlphwJSRRkxJ/qbTM110Gf34520Bx/m9RUD4zDBpOB7U+YbdhoUG8PBzXbEiJZqeM4NEfp+L+rsET7ZlgQ8IX5UQyNasV7xoeWoz4oldv8sFSwmzOTkfPs6eRd4/73ewf7s5Oyk1XiW0alspGLkfQqWlUmnzeGspKLknGR4ndYQ6QiRQk3UAiz2Ixx+UrQ7gT5cWFPBBAsfdq/EF+8Ip11LzJah80pqaQo/7v5H0onDSHJB7f3lhKiopO/Si2o/8+Sv+JMVMwap+9W8PP+DRSzl14VcycfiZ0LNQSwrv/uY5r6TgKGB2oldVeR1gBzDAXE+z2FvF2z6rFekfNT8xpX9sfKIy/GivkREfZvpH6glp3uynNYm3feZg+kfqCVTJYDrfKKNHjbL4aaZ/1PyExieK7EBXG+T4RqZ/pJ5QsXqoD/WieQwWeNtnRUr/qPkJ0z82PlEKP0o1FHE20z9ST0ibZj+tMbztM2vSP1JPoGyDKdVwUInhiKuY/lHzExqfqA4Hijc64hSmf6SeUPX2KCRtojAx10pvlpmxWnC2zhULrmRXY/WGc6DWFFo5ubx6nG/wCrDBXawCU1rglpjbpv/IDei7AaiHVIqYPBljI1DHjuJ1kB6tXbZBX7bxv3WQHrJ/qL9x/Bc/eWllG3c7xigw9+dD65B7UJk/odJiv+pbwPsfpoOUI4Fl9i3nAx3oeRoTrQI141jfMAWQZ20YE4UASMSrm4EEcXyLQDvrlC3GQ8B3PTu+3GH08UdjSluMiVaBWiJMISMWjYlCgFUYkI8hmFhels9g3G+1Gcb75h4kiG0Y9wub4buAOgtd41Vu71bSeArUAX3GDOAtIhnJvh5G0AgiGJWMRbFmsLNxv7BZphMGN2QwXFHVkNeE/0HWUNZ6z8vx/7ot12nEzLcy9xDGH/bUr7dE1BTHM8Lh9TwQkwlb3snN7pJ01nvdudtl50KswUhZfQMC6E066L4PVju+7r+EeOhXAF/d9ikWe60F/f/c53WxI9PZD0XEWGb7f/W9meca5Fu+Rffx34NU97z8Aj15vRDAF3sqIT9QdCW6JkopP+LxPBcoxDoLuFuWU5RaBEgg0B3Gw7AhcgMYEXty/gVPVrvROyeFl3GayzDZiSsz/8PKffAR9WX7GADrT8TldB7JO/hYrYWIF3PRnlGTjcQZRFJsxLZX0nuzSi81i1UmRFxZJFXApV3jR3yz80yVjUvhEte26MskaQP3awSdU7w13savN6naCKNGzpSm8ktJCEu350posaRk5fawodEKWounpltqbVFQ7yqyBi9A5qIJETWCalSI2ivQgkQ371y0bqmqk7IqHeqWv1cmOTFkvdFrjJKzSV5H8EZWutJR/guI8KygVPL6PPUxSr2pNgs4n3z8V7zxR9WoYW9xWVB6MUWhYhCvlrlN7MwBr6W8jFLAB7DVA1ysq3hmxTONgZEgsdwozkslEYB3YeUm44dJcJvkvKNCPj6YkaHNJjhK4hLcDZ9eKdkNvsl26h/g6lsj0qftiPnDZ6HExLXtgcOO/yipA8i+sOUG8SxPiJ5Zv7mVegUYNmCWQv7oGm5sFbr6DVtlPiuDRVzWU4EA/ix64znFRvZb1mIAc1lAQSY4AF4CzhMg0h07IUaqmROgaF45AQZd4IRYguKAFnG1O+4h1KXboLCQgKAoNDIiEga05gv8/MtVNahNf9adAtQa4a7xVn5eu+brFRG86rCIoEpEo+guNAshVQJCzWAvDzyviX/YsJzq5hPRpVP4r5NubQjDVtZQhtbVE2gd/7F4r3ZuYSR4xBRkExJRsjXb3qIm1G+9InTFwL+MDE3XjB4g0ctVWrjXFl3huJBOUdlnOnc01cOHoPb3Nn7IAAA=','fahkwang-500.woff2':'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','fahkwang-600.woff2':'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'};
function fontResponse(name){
  const b64=FONT_FILES[name]; if(!b64)return null;
  const bin=atob(b64); const bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return new Response(bytes,{headers:{'Content-Type':'font/woff2','Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff'}});
}
export default {async fetch(req,env,ctx){
  const p=new URL(req.url).pathname;
  if(p.startsWith('/assets/fonts/')){const r=fontResponse(p.slice(14)); if(r)return r;}
  // The audio is sent only after an explicit user tap and never stored.
  if(p==='/api/voice-status'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    return json({ready:Boolean(env.AI&&typeof env.AI.run==='function')});
  }
  if(p==='/api/transcribe'){
    if(req.method!=='POST')return json({message:'Method not allowed'},405);
    // Only accept browser requests originating from this Pages application.
    const origin=req.headers.get('origin');
    if(origin&&origin!==new URL(req.url).origin)return json({message:'Request origin not allowed.'},403);
    if(!env.AI||typeof env.AI.run!=='function')return json({message:'Voice needs a Workers AI binding named AI in Cloudflare Settings > Bindings.'},503);
    const ctype=(req.headers.get('content-type')||'').split(';')[0].toLowerCase();
    if(!['audio/mp4','audio/webm','audio/ogg','audio/mpeg','audio/wav','audio/x-wav'].includes(ctype))return json({message:'Unsupported recording format.'},415);
    const declared=Number(req.headers.get('content-length')||0);
    if(declared>2*1024*1024)return json({message:'That recording was too long.'},413);
    try{
      const input=await req.arrayBuffer();
      if(input.byteLength<500||input.byteLength>2*1024*1024)return json({message:'Please record a short question (up to 12 seconds).'},413);
      const bytes=new Uint8Array(input);
      let binary='';
      for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      const result=await env.AI.run('@cf/openai/whisper-large-v3-turbo',{
        audio:btoa(binary),task:'transcribe',language:'en'
      });
      const answer=typeof result?.text==='string'?result.text.trim().slice(0,320):'';
      if(!answer)return json({message:'I could not make out any speech. Please try again.'},422);
      return json({text:answer});
    }catch(error){
      console.error('Quick Finder voice transcription failed',String(error?.message||error).slice(0,140));
      return json({message:'The voice service could not understand that recording. Please try again.'},502);
    }
  }
  // v66: count "What's on now" card shows/taps/closes in Wix (QuickFinderPopupLog). No personal data.
  if(p==='/api/popup-log'){
    if(req.method!=='POST')return json({message:'POST required'},405);
    const origin=req.headers.get('origin');
    if(origin&&origin!==new URL(req.url).origin)return json({message:'Request origin not allowed'},403);
    if(Number(req.headers.get('content-length')||0)>2000)return json({message:'Too large'},413);
    try{
      const b=await req.json();
      const kind=['show','tap','close'].includes(b?.kind)?b.kind:'';
      if(!kind||!env.WIX_API_KEY)return json({ok:false},400);
      const link=typeof b.link==='string'&&b.link.startsWith(SITE+'/')?b.link.slice(0,300):'';
      const item={kind,title:asText(b.title,150),eventLink:link,area:asText(b.area,80)};
      const write=fetch('https://www.wixapis.com/wix-data/v2/items',{method:'POST',headers:{'Authorization':env.WIX_API_KEY,'wix-site-id':env.WIX_SITE_ID||DEFAULT_SITE_ID,'Content-Type':'application/json'},body:JSON.stringify({dataCollectionId:'QuickFinderPopupLog',dataItem:{data:item}}),signal:AbortSignal.timeout(8000)})
        .then(r=>{if(!r.ok)console.warn('Popup log write failed',r.status);}).catch(e=>console.warn('Popup log write failed',String(e?.message||e).slice(0,80)));
      ctx.waitUntil(write);
      return json({ok:true});
    }catch{return json({ok:false},400);}
  }
  if(p==='/api/curated-postcodes'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    return curatedPostcodes(ctx);
  }
  if(p==='/api/osm-nearby'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    return osmNearby(req,ctx);
  }
  if(p==='/api/heritage-nearby'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    return heritageNearby(req,ctx);
  }
  if(p==='/api/external-nearby'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    return fsaNearbyPubs(req,ctx);
  }
  if(p==='/api/catalog'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    try{return await liveCatalog(env,ctx,new URL(req.url).hostname,req);}catch(error){console.error('Quick Finder catalog unavailable',String(error).slice(0,180));return json({mode:'unavailable',message:'The live listings are temporarily unavailable. Please try again shortly.'},503);}
  }
  if(p==='/api/place'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    return placeNameLookup(req,ctx);
  }
  if(p==='/api/postcode'){
    if(req.method!=='GET')return json({message:'Method not allowed'},405);
    const pc=(new URL(req.url).searchParams.get('code')||'').toUpperCase().replace(/\s+/g,'');
    if(!/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(pc))return json({message:'Enter a full UK postcode.'},400);
    try{
      const r=await fetch('https://api.postcodes.io/postcodes/'+encodeURIComponent(pc),{signal:AbortSignal.timeout(7000)});
      const data=await r.json();const x=data?.result;
      if(!r.ok||!Number.isFinite(x?.latitude)||!Number.isFinite(x?.longitude))return json({message:'We could not find that postcode.'},404);
      return json({lat:x.latitude,lng:x.longitude,postcode:x.postcode});
    }catch{return json({message:'Postcode lookup is temporarily unavailable.'},503);}
  }
  if(p==='/api/live-postcodes'){
    if(req.method!=='POST')return json({message:'POST required'},405);
    const origin=req.headers.get('origin');
    if(origin&&origin!==new URL(req.url).origin)return json({message:'Request origin not allowed'},403);
    if(Number(req.headers.get('content-length')||0)>12000)return json({message:'Postcode batch is too large'},413);
    try {
      const body=await req.json();
      const list=[...new Set((Array.isArray(body?.postcodes)?body.postcodes:[])
        .slice(0,300).map(x=>cleanPostcode(x))
        .filter(x=>/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(x)))];
      if(!list.length)return json({geo:{}});
      // v83: postcode positions barely change; cache each batch for a week
      // instead of calling postcodes.io on every Finder load.
      const sorted=[...list].sort();
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(sorted.join(',')));
      const pcKey=new Request('https://quick-finder-cache.thewhiteshire.co.uk/live-postcodes/v1/'+[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,32));
      const pcCache=typeof caches!=='undefined'?caches.default:null;
      const pcHit=pcCache?await pcCache.match(pcKey):null;
      if(pcHit)return pcHit;
      const geo={};
      // Postcode coordinates are approximate addresses, never a walk starting point.
      const chunks=[];for(let i=0;i<list.length;i+=75)chunks.push(list.slice(i,i+75));
      const requests=await settleLimited(chunks.map(part=>async()=>{
        const r=await fetch('https://api.postcodes.io/postcodes',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({postcodes:part}),signal:AbortSignal.timeout(8000)});
        if(!r.ok)throw Error('Postcode response '+r.status);
        const data=await r.json();if(!Array.isArray(data.result))throw Error('Invalid postcode response');
        return data.result;
      }),3);
      for(const batch of requests){if(batch.status!=='fulfilled')continue;
        for(const entry of batch.value){const v=entry?.result;
          if(v&&GEO_YORKSHIRE(Number(v.latitude),Number(v.longitude)))
            geo[cleanPostcode(entry.query)]=[Number(v.latitude),Number(v.longitude)];
        }
      }
      const pcOut=new Response(JSON.stringify({geo}),{headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=0, s-maxage=604800','X-Content-Type-Options':'nosniff'}});
      if(pcCache)ctx.waitUntil(pcCache.put(pcKey,pcOut.clone()));
      return pcOut;
    } catch(e){console.warn('Live postcode lookup failed',String(e?.message||e).slice(0,100));
      return json({geo:{},message:'Geocoding unavailable'},503);}
  }
  return env.ASSETS.fetch(req);
}};
