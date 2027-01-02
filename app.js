'use strict';
(()=>{
const {url:URL_,key:KEY}=window.CONFIG, APP_VERSION='2027-01-02.1';
const $=id=>document.getElementById(id);
const gate=$('gate'),welcome=$('welcome'),lib=$('library'),reader=$('reader'),nav=$('nav'),dots=$('dots'),
  prev=$('prev'),next=$('next'),conf=$('confetti'),sheet=$('sheet'),prize=$('prize'),mine=$('mine');
const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
const store={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},
  set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const uuid=()=>crypto.randomUUID?crypto.randomUUID():'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));
const el=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids);return n;};
const nis=n=>'₪'+Number(n).toLocaleString('he-IL');

/* ---- sign-in ---- */
let auth=null;try{auth=JSON.parse(store.get('auth')||'null')}catch(e){}
const saveAuth=t=>{auth=t&&{access:t.access_token,refresh:t.refresh_token,until:Date.now()+(+t.expires_in||3600)*1000};
  if(auth)store.set('auth',JSON.stringify(auth));else store.del('auth');};
const post=(path,body,token,keep)=>fetch(URL_+path,{method:'POST',keepalive:!!keep,
  headers:{apikey:KEY,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
let refreshing=null;
const token=async()=>{
  if(!auth)return null;
  if(auth.until-Date.now()>60000)return auth.access;
  refreshing=refreshing||post('/auth/v1/token?grant_type=refresh_token',{refresh_token:auth.refresh}).then(async r=>{
    if(r.ok)saveAuth(await r.json());else if(r.status<500)saveAuth(null);else throw new Error('auth '+r.status);
  }).finally(()=>{refreshing=null;});
  await refreshing;return auth&&auth.access;
};
// A sign-in link from the email returns here with the tokens after the #.
if(location.hash.includes('access_token=')){saveAuth(Object.fromEntries(new URLSearchParams(location.hash.slice(1))));history.replaceState(null,'',location.pathname+location.search);}
const query=new URLSearchParams(location.search);
const invite=query.get('k');
if(invite)store.set('family-code',store.get('invite-'+invite)||invite); // a registered phone uses its own key, not the link's code
const code=()=>auth?null:store.get('family-code');
const rpc=async(fn,body)=>{const r=await post('/rest/v1/rpc/'+fn,{...body,p_code:code()},await token());if(!r.ok)throw new Error(fn+' '+r.status);return r.status===204?null:r.json();};

/* ---- reading log ---- */
let device=store.get('device-id');if(!device){device=uuid();store.set('device-id',device);}
let shelf=null,version=null;
const session=()=>{const now=Date.now();let s=store.get('session-id');
  if(!s||now-(+store.get('session-last')||0)>30*60000){s=uuid();store.set('session-id',s);}store.set('session-last',String(now));return s;};
const log=async(name,book,page,extra)=>{if(!shelf||!shelf.user)return;
  const e={event_uuid:uuid(),event_name:name,book_id:book||null,page:page||null,session_id:session(),device_id:device,
    client_at:new Date().toISOString(),app_version:APP_VERSION,content_version:version,...extra};
  try{await post('/rest/v1/rpc/log_reading',{p_event:e,p_code:code()},auth&&auth.until>Date.now()?auth.access:await token(),true);}catch(x){}};
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')log('library_hide',book&&book.id,book&&cur+1);});

/* ---- welcome and sign-up ---- */
const message=(title,text,again)=>{gate.replaceChildren(el('h1',{textContent:title}),el('p',{textContent:text}));
  if(again)gate.append(el('button',{className:'btn',textContent:'לנסות שוב',onclick:()=>location.reload()}));gate.hidden=false;};
const legal=()=>{const p=el('p',{className:'small legal'});p.append(el('a',{href:'terms.html',textContent:'תנאי שימוש'}),el('a',{href:'privacy.html',textContent:'פרטיות'}));return p;};
const signIn=()=>{
  const form=el('form',{className:'form',noValidate:true}),err=el('p',{className:'err',hidden:true});err.setAttribute('role','alert');
  const fail=t=>{err.textContent=t;err.hidden=!t;};
  const step1=()=>{
    const mail=el('input',{type:'email',id:'mail',autocomplete:'email',required:true,placeholder:'name@example.com'});
    const go=el('button',{className:'btn',textContent:'לקריאה בחינם'});
    form.replaceChildren(el('label',{htmlFor:'mail',textContent:'כתובת המייל של ההורה'}),mail,go,err,
      el('p',{className:'small',textContent:'נשלח אליכם מייל עם קוד כניסה. אין צורך בסיסמה.'}));
    form.onsubmit=async e=>{e.preventDefault();fail('');
      if(!mail.checkValidity()){fail('כתובת המייל לא נראית תקינה. בדקו אותה ונסו שוב.');mail.focus();return;}
      go.disabled=true;
      try{const r=await post('/auth/v1/otp?redirect_to='+encodeURIComponent(location.origin+location.pathname),{email:mail.value.trim(),create_user:true});
        if(r.ok)step2(mail.value.trim());
        else fail(r.status===429?'נשלחו יותר מדי מיילים. חכו דקה ונסו שוב.':'לא הצלחנו לשלוח מייל לכתובת הזאת. נסו שוב בעוד כמה דקות.');
      }catch(x){fail('אין חיבור לאינטרנט. בדקו את החיבור ונסו שוב.');}
      go.disabled=false;};
  };
  const step2=email=>{
    const box=el('input',{id:'code',inputMode:'numeric',autocomplete:'one-time-code',maxLength:10,required:true});
    const go=el('button',{className:'btn',textContent:'כניסה לספרייה'});
    form.replaceChildren(el('p',{className:'small',textContent:'שלחנו מייל אל '+email+'. הקלידו את הקוד שמופיע בו, או לחצו על הקישור שבמייל.'}),
      el('label',{htmlFor:'code',textContent:'קוד הכניסה'}),box,go,err,
      el('button',{type:'button',className:'link',textContent:'שינוי כתובת או שליחה מחדש',onclick:()=>{fail('');step1();$('mail').value=email;}}));
    box.focus();
    form.onsubmit=async e=>{e.preventDefault();fail('');go.disabled=true;
      try{const r=await post('/auth/v1/verify',{type:'email',email,token:box.value.replace(/\D/g,'')});
        if(r.ok){saveAuth(await r.json());await open();return;}
        fail('הקוד לא נכון או שפג תוקפו. בדקו אותו, או בקשו קוד חדש.');
      }catch(x){fail('אין חיבור לאינטרנט. בדקו את החיבור ונסו שוב.');}
      go.disabled=false;};
  };
  step1();return form;
};
const showWelcome=()=>{
  const covers=el('div',{className:'covers'});covers.setAttribute('aria-hidden','true');
  shelf.samples.forEach(b=>{const c=el('div',{className:'c',innerHTML:b.cover});c.style.setProperty('--bg',b.bg);covers.append(c);});
  welcome.replaceChildren(el('div',{className:'home-in'},
    el('div',{className:'brand',textContent:'קריאה בקטנה'}),el('h1',{textContent:'ספרים קצרים לילדים שקשה להם לקרוא'}),covers,
    el('p',{textContent:'משפט אחד ואיור אחד בכל עמוד, בניקוד מלא, לכיתות א–ב. הספרים מסבירים איך דברים עובדים: גשם, ירח, מטוסים ודינוזאורים. הם נבנו לילדים עם קשיי קשב, וקוראים אותם בטלפון של ההורה.'}),
    el('p',{textContent:`${shelf.samples.length} ספרים פתוחים בחינם אחרי הרשמה, מתוך ${shelf.total}.`}),signIn(),legal()));
  gate.hidden=true;lib.hidden=true;welcome.hidden=false;
};

/* ---- family link: the first family registers, later phones confirm the same email ---- */
const INVITE_ERR={name:'כתבו שם, כדי שנדע מי קורא.',email:'כתובת המייל לא נראית תקינה. בדקו אותה ונסו שוב.',
  wrong_email:'זו לא הכתובת שנרשמה בקישור הזה. נסו כתובת אחרת, או בקשו קישור משלכם ממי ששלח לכם אותו.',
  blocked:'היו יותר מדי ניסיונות. בקשו ממי ששלח לכם את הקישור לפתוח אותו מחדש.',
  too_many_devices:'הקישור כבר פתוח בשישה מכשירים. בקשו עזרה ממי ששלח לכם אותו.',inactive:'הקישור הזה כבר לא פעיל. בקשו קישור חדש ממי ששלח לכם אותו.'};
const showInvite=(link,first)=>{
  const name=el('input',{id:'fam',autocomplete:'name',maxLength:60,dir:'rtl'}),mail=el('input',{type:'email',id:'mail',autocomplete:'email',maxLength:200,placeholder:'name@example.com'});
  name.style.cssText='text-align:right;direction:rtl';
  const err=el('p',{className:'err',hidden:true}),go=el('button',{className:'btn',textContent:'כניסה לספרייה'});err.setAttribute('role','alert');
  const fail=k=>{err.textContent=INVITE_ERR[k]||'לא הצלחנו לפתוח את הספרייה. בדקו שיש אינטרנט ונסו שוב.';err.hidden=false;};
  const form=el('form',{className:'form',noValidate:true},
    ...(first?[el('label',{htmlFor:'fam',textContent:'שם ההורה'}),name]:[]),
    el('label',{htmlFor:'mail',textContent:first?'כתובת המייל של ההורה':'כתובת המייל שבה נרשמתם'}),mail,go,err,
    el('p',{className:'small',textContent:first?'אין צורך בסיסמה. בטלפון נוסף פותחים את אותו קישור ומקלידים את אותה כתובת מייל.':'ככה אנחנו יודעים שזו אותה משפחה.'}));
  form.onsubmit=async e=>{e.preventDefault();err.hidden=true;
    if(first&&!name.value.trim()){fail('name');name.focus();return;}
    if(!mail.value.trim()||!mail.checkValidity()){fail('email');mail.focus();return;}
    go.disabled=true;
    try{const r=await post('/rest/v1/rpc/register_invite',{p_code:link,p_email:mail.value,p_name:first?name.value:null});
      if(!r.ok)throw new Error(r.status);const d=await r.json();
      if(d.token){store.set('invite-'+link,d.token);store.set('family-code',d.token);await open();return;}
      if(first&&d.error==='wrong_email'){showInvite(link,false);return;} // another family registered meanwhile
      fail(d.error);
    }catch(x){fail();}
    go.disabled=false;};
  welcome.replaceChildren(el('div',{className:'home-in'},el('h1',{textContent:first?'ברוכים הבאים לקריאה בקטנה':'הקישור הזה כבר רשום'}),
    el('p',{textContent:first?`כל ${shelf.total} הספרים פתוחים לכם בחינם. נרשמים פעם אחת ומתחילים לקרוא.`:'אם נרשמתם בטלפון אחר, הקלידו את אותה כתובת מייל והספרייה תיפתח גם כאן.'}),form,legal()));
  gate.hidden=true;lib.hidden=true;welcome.hidden=false;
};

/* ---- shelf ---- */
const isRead=id=>store.get('read-'+id)==='1';
const LOCK='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h1a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zm2.5 0h5V7a2.5 2.5 0 0 0-5 0z"/></svg>';
const showShelf=()=>{
  const star=$('star').innerHTML;
  const last=store.get('last-book'),started=b=>b.id===last&&!isRead(b.id)&&+store.get('at-'+b.id)>0;
  const cont=shelf.books.find(started),pick=cont||shelf.books.find(b=>!isRead(b.id));
  const acct=el('button',{className:'acct',type:'button',innerHTML:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4.5" fill="currentColor"/><path d="M3.5 21a8.5 7 0 0 1 17 0z" fill="currentColor"/></svg>',onclick:showAccount});
  acct.setAttribute('aria-label','החשבון של ההורה');
  const toys=el('a',{className:'acct toys-link',href:'#'+MINE,innerHTML:GIFT});toys.setAttribute('aria-label','הָאֹסֶף שֶׁלִי');
  lib.replaceChildren(el('div',{className:'top'},el('h1',{textContent:'קְרִיאָה בַּקְטַנָה'}),toys,acct));
  if(pick){const h=el('a',{className:'hero',href:'#'+pick.id});h.style.setProperty('--bg',pick.bg);
    h.append(el('div',{className:'hero-cover',innerHTML:pick.cover}),el('div',{className:'hero-t'},el('b',{textContent:cont?'מַמְשִׁיכִים?':'סֵפֶר חָדָשׁ'}),el('h2',{textContent:pick.title}),el('p',{textContent:pick.pages+' עַמוּדִים'})));
    lib.append(h);}
  const levels=[...new Set([...shelf.books.map(b=>b.level),...Object.keys(shelf.locked).map(Number)])].sort();
  for(const lv of levels){
    const mine=shelf.books.filter(b=>b.level===lv),locked=shelf.locked[lv]||0;
    const dotsEl=el('span',{className:'lv',innerHTML:'<i></i>'.repeat(lv)});dotsEl.setAttribute('aria-hidden','true');
    const title=el('h2',{className:'row-t'},dotsEl,'רָמָה '+lv);
    if(!locked&&mine.every(b=>isRead(b.id)))title.append(el('span',{className:'done-star',innerHTML:star}));
    const strip=el('div',{className:'strip'});
    for(const b of mine){const c=el('a',{className:'card',href:'#'+b.id,innerHTML:b.cover});c.style.setProperty('--bg',b.bg);
      if(isRead(b.id))c.append(el('span',{className:'read',innerHTML:star+'קָרָאתִי'}));
      c.append(el('h2',{textContent:b.title}),el('p',{textContent:b.pages+' עַמוּדִים'}));strip.append(c);}
    if(locked)strip.append(el('button',{type:'button',className:'card more',innerHTML:LOCK+`<span>עוֹד ${locked} סְפָרִים</span>`,onclick:()=>parentGate(showOffer)}));
    lib.append(el('section',{className:'row'},title,strip));
  }
  gate.hidden=true;welcome.hidden=true;welcome.replaceChildren();lib.hidden=false;lib.scrollTop=0; // a hidden copy of a cover would break its clip-path
};

/* ---- squishies: one for every finished book ---- */
// The name completes "I got a squishy ...". A book that is not listed here has no squishy and ends with the plain library button.
const SQUISHY={seed:'זֶרַע',butterfly:'פַּרְפַּר',airplane:'מָטוֹס',bread:'לֶחֶם',bike:'אוֹפַנַיִם',volcano:'הַר גַעַשׁ',rainbow:'קֶשֶׁת',ants:'נְמָלָה',
  seasons:'עֵץ',brain:'מֹחַ',penguins:'פִּינְגְוִין',shadow:'כֶּלֶב',rain:'עָנָן',sea:'תְמָנוּן',space:'שַׁבְּתַאי',teeth:'שֵׁן',turtles:'צָב',magnet:'מַגְנֵט',
  dinosaurs:'דִינוֹזָאוּר',bees:'דְבוֹרָה',lightning:'בָּרָק',change:'עַכְבָּר',trees:'קוֹף',moon:'יָרֵחַ',body:'לֵב'};
const MINE='my-squishies',GIFT=$('gift').innerHTML,HOME='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11 L12 3 L21 11 V21 H14 V15 H10 V21 H3 Z" fill="#2B1B4A" stroke="#2B1B4A" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const toy=id=>el('img',{src:`squishies/${id}.webp`,alt:'',draggable:false});
const homeLink=()=>{const a=el('a',{className:'home',href:'#',innerHTML:HOME});a.setAttribute('aria-label','לַסִפְרִיָה');return a;};
const replay=(n,c)=>{n.classList.remove(c);void n.offsetWidth;n.classList.add(c);};
let newest=null;
const closeSquishies=()=>{prize.hidden=mine.hidden=true;prize.replaceChildren();mine.replaceChildren();};
const openGift=()=>{
  const id=book.id,t=el('button',{type:'button',className:'toy'},toy(id)),box=el('div',{className:'box',innerHTML:GIFT});
  t.setAttribute('aria-label','סְקְוִישִׁי '+SQUISHY[id]+', לוֹחֲצִים וּמוֹעֲכִים');
  const stage=el('div',{className:'stage open'},t,box);
  t.onclick=()=>{stage.classList.remove('open');box.remove();replay(t,'squish');};
  prize.replaceChildren(homeLink(),stage,el('p',{className:'yay',textContent:`קִבַּלְתִי סְקְוִישִׁי ${SQUISHY[id]}!`}),
    el('button',{type:'button',className:'btn',textContent:'לָאֹסֶף שֶׁלִי',onclick:()=>{newest=id;location.hash=MINE;}}));
  conf.innerHTML='';nav.hidden=true;prize.hidden=false;t.focus({preventScroll:true});
};
const showMine=()=>{
  const grid=el('div',{className:'toys'}),bar=el('div',{className:'again',hidden:true});let fresh=null;
  for(const b of shelf.books.filter(b=>SQUISHY[b.id])){
    const got=isRead(b.id),c=el('button',{type:'button',disabled:!got},toy(b.id));
    c.setAttribute('aria-label',got?'סְקְוִישִׁי '+SQUISHY[b.id]:'עוֹד לֹא קָרָאתִי: '+b.title);
    c.onclick=()=>{replay(c.firstChild,'squish');bar.replaceChildren(el('p',{textContent:b.title}),el('a',{className:'btn',href:'#'+b.id,textContent:'לִקְרֹא שׁוּב'}));bar.hidden=false;};
    if(b.id===newest){c.classList.add('new');fresh=c;}
    grid.append(c);}
  newest=null;
  mine.replaceChildren(homeLink(),el('h1',{textContent:'הָאֹסֶף שֶׁלִי'}),grid,bar);
  gate.hidden=true;welcome.hidden=true;lib.hidden=true;mine.hidden=false;mine.scrollTop=0;
  if(fresh){fresh.scrollIntoView({block:'center'});fresh.firstChild.classList.add('join');}
};

/* ---- parent screens ---- */
const openSheet=(title,...kids)=>{
  const x=el('button',{className:'x',type:'button',textContent:'×',onclick:()=>sheet.close()});x.setAttribute('aria-label','סגירה');
  sheet.replaceChildren(el('div',{className:'sheet-in'},x,el('h2',{textContent:title}),...kids));if(!sheet.open)sheet.showModal();};
const parentGate=then=>{
  const a=6+Math.floor(Math.random()*4),b=6+Math.floor(Math.random()*4);
  const ans=el('input',{id:'sum',inputMode:'numeric',autocomplete:'off',maxLength:3}),err=el('p',{className:'err',hidden:true,textContent:'התשובה לא נכונה. נסו שוב.'});
  const f=el('form',{className:'form'},el('label',{htmlFor:'sum',textContent:`כמה זה ${a} כפול ${b}?`}),ans,el('button',{className:'btn',textContent:'המשך'}),err);
  f.onsubmit=e=>{e.preventDefault();if(+ans.value===a*b)then();else{err.hidden=false;ans.select();}};
  openSheet('השלב הזה להורים',f);ans.focus();
};
const showOffer=()=>{
  const o=shelf.offer,n=Object.values(shelf.locked).reduce((x,y)=>x+y,0),early=o.plan==='early_bird';
  const price=el('div',{className:'price'},el('b',{textContent:nis(o.price)}));
  if(early&&+o.price<+o.regular_price)price.append(el('s',{textContent:nis(o.regular_price)}));
  const err=el('p',{className:'err',hidden:true});err.setAttribute('role','alert');
  const buy=el('button',{className:'btn',type:'button',textContent:'מעבר לתשלום'});
  buy.onclick=async()=>{buy.disabled=true;err.hidden=true;
    try{const r=await post('/functions/v1/checkout',{},await token());const d=await r.json();
      if(r.ok&&/^https:/.test(d.url)){location.href=d.url;return;}
      if(d.error==='already_paid'){await open();sheet.close();return;}
      err.textContent='לא הצלחנו לפתוח את עמוד התשלום, ולא חויבתם. נסו שוב בעוד כמה דקות.';
    }catch(x){err.textContent='אין חיבור לאינטרנט. בדקו את החיבור ונסו שוב.';}
    err.hidden=false;buy.disabled=false;};
  openSheet(`פתיחת עוד ${n} ספרים`,price,
    el('p',{textContent:early?'מחיר למצטרפים הראשונים. '+(o.spots_left===1?'נשאר מקום אחד במחיר הזה.':`נשארו ${o.spots_left} מקומות במחיר הזה.`):'תשלום אחד, בלי מנוי.'}),
    el('p',{textContent:'משלמים פעם אחת, וכל הספרים שבספרייה היום נשארים פתוחים בחשבון שלכם. הקבלה מגיעה במייל.'}),
    ...(o.sales_open?[buy,err]:[el('p',{className:'small',textContent:'המכירה עוד לא נפתחה.'})]),legal());
};
const PLAN={free:'חינם',early_bird:'מצטרפים ראשונים, כל הספרים פתוחים',regular:'כל הספרים פתוחים'};
const showAccount=()=>{
  const u=shelf.user,kids=[];
  if(u.email)kids.push(el('p',{textContent:u.email}));
  kids.push(el('p',{textContent:'סוג החשבון: '+PLAN[u.plan]}));
  if(u.plan==='free')kids.push(el('button',{className:'btn',type:'button',textContent:'לפתיחת כל הספרים',onclick:()=>parentGate(showOffer)}));
  if(!u.by_code)kids.push(el('button',{className:'link',type:'button',textContent:'יציאה מהחשבון',onclick:async()=>{
    try{await post('/auth/v1/logout',{},await token());}catch(x){}
    saveAuth(null);Object.keys(localStorage).filter(k=>/^(read-|at-|last-book$)/.test(k)).forEach(store.del);location.href=location.pathname;}}));
  openSheet('החשבון שלי',...kids,legal());
};

/* ---- word by word: arrows beside the sentence colour one word at a time ---- */
let toFirstWord=()=>{};
// centres each sentence between its arrows; the lines stay aligned to the right
const centreWords=()=>{for(const box of reader.querySelectorAll('.steps')){const [back,txt,fwd]=box.children;txt.style.transform='';
  const r=[...txt.querySelectorAll('.w')].map(w=>w.getBoundingClientRect()),right=back.getBoundingClientRect().left-Math.max(...r.map(x=>x.right)),left=Math.min(...r.map(x=>x.left))-fwd.getBoundingClientRect().right;
  if(left>right)txt.style.transform=`translateX(${(right-left)/2}px)`;}};
const arrow=(label,d)=>{const b=el('button',{type:'button',className:'step',
  innerHTML:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`});b.setAttribute('aria-label',label);return b;};
const wordByWord=pages=>{
  const first=pages.map((pg,n)=>{
    const box=pg.querySelector('.words');
    if(!box||pg.classList.contains('done'))return ()=>{};
    const txt=el('div',{className:'txt'},...box.children),ws=[]; // a page can hold a title and more than one sentence
    for(const line of txt.children){const own=line.textContent.trim().split(/\s+/).map(t=>el('span',{className:'w',textContent:t}));
      line.replaceChildren(...own.flatMap((w,i)=>i?[' ',w]:[w]));ws.push(...own);}
    const back=arrow('הַמִלָה הַקוֹדֶמֶת','M4 12h15M13 5l7 7-7 7'),fwd=arrow('הַמִלָה הַבָּאָה','M20 12H5M11 5l-7 7 7 7');
    box.classList.add('steps');box.append(back,txt,fwd); // right to left: back sits on the right, forward on the left
    let at=0;
    const mark=i=>{at=i;ws.forEach((w,k)=>w.classList.toggle('on',k===i));back.disabled=at<=0;fwd.disabled=at>=ws.length-1;};
    const press=(name,i)=>{mark(i);log(name,book.id,n+1,{word:i+1,word_text:ws[i].textContent});};
    back.onclick=()=>press('word_back',at-1);fwd.onclick=()=>press('word_next',at+1);ws.forEach((w,i)=>{w.onclick=()=>mark(i);});
    mark(0);return ()=>mark(0);});
  toFirstWord=i=>first[i]();centreWords();
};
document.fonts.ready.then(centreWords);document.fonts.addEventListener('loadingdone',centreWords);window.addEventListener('resize',centreWords);

/* ---- reader ---- */
let book=null,pages=[],cur=0,lastView='',io=null;
let goal=null; // page a button is scrolling to; pages passed on the way are not page views
const cache={};
const load=async id=>{
  if(cache[id])return cache[id];
  const r=await rpc('get_book',{p_id:id});if(!r)return null;
  const bytes=Uint8Array.from(atob(r.html),c=>c.charCodeAt(0));
  version=r.version;
  return cache[id]=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
};
const show=i=>{
  const grew=i>cur;cur=i;
  if(i>0&&i<pages.length-1)store.set('at-'+book.id,i);store.set('last-book',book.id);
  const v=book.id+':'+i;if(v!==lastView){lastView=v;toFirstWord(i);log('page_view',book.id,i+1);}
  dots.style.setProperty('--p',(pages.length>1?i/(pages.length-1)*100:100)+'%');
  const st=dots.querySelector('i');if(grew&&!calm){st.classList.remove('pop');void st.offsetWidth;st.classList.add('pop');}
  prev.disabled=i===0;const last=i===pages.length-1;
  next.textContent=last?'לַסִפְרִיָה':'הַבָּא';next.setAttribute('aria-label',last?'חֲזָרָה לַסִפְרִיָה':'הָעַמוּד הַבָּא');next.classList.toggle('to-lib',last);
  const gift=last&&!!SQUISHY[book.id];next.classList.toggle('gift',gift);if(gift){toy(book.id);next.innerHTML=GIFT;next.setAttribute('aria-label','לִפְתֹחַ אֶת הַמַתָנָה');}
  if(last&&grew){if(!isRead(book.id)){log('book_finish',book.id,pages.length);}celebrate();}
};
const go=i=>{if(i<0||i>=pages.length)return;goal=i;pages[i].scrollIntoView({inline:'start',block:'nearest'});show(i);};
const colors=['#FF006E','#FFB703','#3A86FF','#06D6A0','#8338EC','#FB8500'];
const celebrate=()=>{
  store.set('read-'+book.id,'1');store.set('at-'+book.id,0);
  const done=pages[pages.length-1];done.classList.remove('cheer');void done.offsetWidth;done.classList.add('cheer');
  if(calm)return;
  conf.innerHTML=Array.from({length:60},()=>`<i style="left:${Math.random()*100}%;background:${colors[Math.floor(Math.random()*colors.length)]};animation-delay:${(Math.random()*.6).toFixed(2)}s"></i>`).join('');
  setTimeout(()=>conf.innerHTML='',2800);
};
const route=async()=>{
  if(!shelf||!shelf.user)return;
  const id=location.hash.slice(1),b=shelf.books.find(x=>x.id===id);
  if(io)io.disconnect();conf.innerHTML='';reader.replaceChildren();nav.hidden=true;book=null;closeSquishies();
  if(id===MINE){showMine();return;}
  if(!b){showShelf();return;}
  let html;try{html=await load(id);}catch(e){message('אֵין חִבּוּר','לא הצלחנו לפתוח את הספר. בדקו שיש אינטרנט ונסו שוב.',true);return;}
  if(location.hash.slice(1)!==id)return;
  if(!html){location.hash='';return;}
  const m=el('main',{className:'book',innerHTML:html});goal=null;
  for(const t of ['touchstart','pointerdown','wheel'])m.addEventListener(t,()=>{goal=null;},{passive:true});reader.append(m);lib.hidden=true;nav.hidden=false;
  book=b;pages=[...m.querySelectorAll('.page')];wordByWord(pages);lastView='';log('book_open',id,1);
  const at=isRead(id)?0:Math.min(+store.get('at-'+id)||0,pages.length-1);
  m.style.scrollBehavior='auto';pages[at].scrollIntoView({inline:'start',block:'nearest'});m.style.scrollBehavior='';cur=at;show(at);
  io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting&&e.intersectionRatio>.6&&pages.includes(e.target)){const i=pages.indexOf(e.target);if(goal!==null&&i!==goal)continue;goal=null;if(i!==cur)show(i);}},{root:m,threshold:[.6]});
  pages.forEach(p=>io.observe(p));
};
prev.onclick=()=>go(cur-1);
next.onclick=()=>{if(cur===pages.length-1){if(SQUISHY[book.id])openGift();else location.hash='';}else go(cur+1);};
document.addEventListener('keydown',e=>{if(!book||!prize.hidden)return;if(e.key==='ArrowLeft')go(cur+1);if(e.key==='ArrowRight')go(cur-1);});
window.addEventListener('hashchange',route);

/* ---- start ---- */
const open=async()=>{
  shelf=await rpc('get_shelf',{});
  if(!shelf.user){
    const c=code();
    if(c){
      const r=await post('/rest/v1/rpc/get_invite',{p_code:c});if(!r.ok)throw new Error('get_invite '+r.status);
      const state=await r.json();if(state){showInvite(c,state==='open');return;}
      store.del('family-code');if(invite)store.del('invite-'+invite);message('הגישה לא פעילה','הקישור האישי הזה כבר לא פעיל. אפשר להירשם עם מייל ולקרוא את הספרים החינמיים.',true);return;}
    showWelcome();return;}
  shelf.read.forEach(id=>store.set('read-'+id,'1'));
  if(shelf.last&&!store.get('last-book')){store.set('last-book',shelf.last.book);if(!isRead(shelf.last.book))store.set('at-'+shelf.last.book,shelf.last.page-1);}
  welcome.hidden=true;log('library_open');await route();
};
const afterPayment=async()=>{
  const paid=query.get('paid');history.replaceState(null,'',location.pathname);
  if(paid==='0'){openSheet('התשלום לא הושלם',el('p',{textContent:'לא חויבתם. אפשר לנסות שוב מתי שנוח.'}));return;}
  for(let i=0;i<10&&shelf.user&&shelf.user.plan==='free';i++){
    openSheet('פותחים את הספרים…',el('p',{textContent:'התשלום התקבל. זה לוקח בדרך כלל כמה שניות.'}));
    await new Promise(r=>setTimeout(r,2000));shelf=await rpc('get_shelf',{});}
  if(shelf.user&&shelf.user.plan!=='free'){showShelf();openSheet('כל הספרים פתוחים',el('p',{textContent:'תודה! הקבלה נשלחת אליכם במייל.'}));}
  else openSheet('הספרים עוד לא נפתחו',el('p',{textContent:'התשלום עדיין בבדיקה. נסו לרענן בעוד כמה דקות. אם הספרים עדיין סגורים, כתבו לנו ונפתח אותם.'}));
};
open().then(()=>{if(query.has('paid')&&shelf.user)return afterPayment();})
  .catch(()=>message('אין חיבור','לא הצלחנו לפתוח את הספרייה. בדקו שיש אינטרנט ונסו שוב.',true));
})();
