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
  const kept=data.filter(x=>{const k=src(x);
    if(k==='directory')return !(x.t==='coffee'&&coffeeKeys.has(keyOf(x)));
    if(['curated','free','mysteries'].includes(k)&&((x.w&&(hubKeys.has(keyOf(x))||coffeeKeys.has(keyOf(x))||hubOff.has(keyOf(x))))||masterPcKeys.has(pcKeyOf(x))))return false;
    if(k==='blog'&&hubPosts.has((x.u||'').split(/[?#]/)[0].replace(/\/$/,'').toLowerCase()))return false;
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
  return {mode:'live',fetchedAt:new Date().toISOString(),items,hubs};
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
async function liveCatalog(env,ctx,host){
  if(!env.WIX_API_KEY)return json({mode:'preview',message:'Live Wix connection unavailable. Saved listings may be displayed; current event information is not provided.'});
  // v78 (23 Dec 2026): catalogue cache v14, so the v78 dedupe (same type,
  // name and full postcode, any town label) shows straight away instead of
  // waiting out a cached v13 snapshot with the Easingwold duplicates in it.
  // v77 (22 Dec 2026): catalogue cache v13. The Hawthornes exact pin was added
  // to FinderCurated at 09:17 but the v12 catalogue snapshot fetched 09:12
  // (s-maxage=600) kept serving a/o null, so the live card showed no pin.
  // Bumping the cache key forces a fresh catalogue on deploy. CMS pin fixes
  // still take up to 10 minutes to appear while a snapshot is cached.
  const cache=caches.default,key=new Request('https://quick-finder-cache.thewhiteshire.co.uk/catalog/v14/'+encodeURIComponent(host));
  let hit=await cache.match(key);if(hit)return hit;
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
  const output=new Response(JSON.stringify(payload),{headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':failures.length||payload.blogStatus!=='live'?'public, max-age=0, s-maxage=60':'public, max-age=0, s-maxage=600','X-Content-Type-Options':'nosniff'}});
  ctx.waitUntil(cache.put(key,output.clone()));return output;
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

export default {async fetch(req,env,ctx){
  const p=new URL(req.url).pathname;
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
    try{return await liveCatalog(env,ctx,new URL(req.url).hostname);}catch(error){console.error('Quick Finder catalog unavailable',String(error).slice(0,180));return json({mode:'unavailable',message:'The live listings are temporarily unavailable. Please try again shortly.'},503);}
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
      return json({geo});
    } catch(e){console.warn('Live postcode lookup failed',String(e?.message||e).slice(0,100));
      return json({geo:{},message:'Geocoding unavailable'},503);}
  }
  return env.ASSETS.fetch(req);
}};
