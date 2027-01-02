// End-to-end test: real migration on local Postgres, real page in Chromium, real server functions,
// with stand-ins for Supabase's HTTP layer and for Morning. Usage: node tests/run.mjs [screenshot dir]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import {createRequire, registerHooks} from 'node:module';
import {execFileSync, spawn} from 'node:child_process'; import assert from 'node:assert/strict';
const root=path.resolve(import.meta.dirname,'..'), shots=process.argv[2];
const require=createRequire(process.env.PW||import.meta.url); const {chromium}=require('playwright');
const DB=process.env.TEST_DB;
const psql=sql=>execFileSync('psql',[DB,'-XqAt','-v','ON_ERROR_STOP=1'],{input:sql,maxBuffer:1e9}).toString().trim();
const lit=v=>v==null?'null':"'"+String(typeof v==='object'?JSON.stringify(v):v).replaceAll("'","''")+"'";
const call=(role,uid,fn,args)=>{const out=psql(`begin; set local role ${role}; set local test.uid='${uid||''}'; select to_json(public.${fn}(${Object.entries(args).map(([k,v])=>k+'=>'+lit(v)).join(',')})); commit;`);return out?JSON.parse(out):null;};
const users={}, mails=[]; let morningDocs={}, lastForm=null, refuse=false;

// server functions: run the deployed files as they are
const env={SUPABASE_URL:'http://supa.test',SUPABASE_SERVICE_ROLE_KEY:'svc',SITE_URL:'http://localhost:8099/',MORNING_API_ID:'id',MORNING_API_SECRET:'s',WEBHOOK_SECRET:'hook'};
let handler; globalThis.Deno={env:{get:k=>env[k]},serve:h=>{handler=h;}};
globalThis.__client=()=>({auth:{getUser:async j=>({data:{user:users[j]?{id:users[j]}:null}})},
  rpc:async(fn,a)=>{try{return{data:call('service_role',null,fn,a),error:null}}catch(e){return{data:null,error:e}}}});
registerHooks({resolve:(s,c,n)=>s.startsWith('npm:')?{url:'data:text/javascript,export const createClient=globalThis.__client',shortCircuit:true}:n(s,c)});
const realFetch=globalThis.fetch;
globalThis.fetch=async(u,o)=>{u=String(u);const J=x=>new Response(JSON.stringify(x));
  if(u.endsWith('/oauth/token'))return J({accessToken:'t'});
  if(u.endsWith('/payments/form')){lastForm=JSON.parse(o.body);return J(refuse?{success:false,errorCode:2600}:{success:true,url:'https://pay.test/x'});}
  const m=u.match(/\/documents\/([\w-]+)$/);if(m)return morningDocs[m[1]]?J(morningDocs[m[1]]):new Response('{}',{status:404});
  return realFetch(u,o);};
await import(root+'/supabase/functions/checkout/index.ts');const checkout=handler;
await import(root+'/supabase/functions/payment-webhook/index.ts');const webhook=handler;

const types={'.html':'text/html','.js':'text/javascript','.webp':'image/webp'};
const srv=http.createServer(async(q,s)=>{
  const u=new URL(q.url,'http://localhost:8099');let b='';for await(const c of q)b+=c;
  const send=(c,o)=>{s.writeHead(c,{'content-type':'application/json'});s.end(o===undefined?'':JSON.stringify(o));};
  const jwt=(q.headers.authorization||'').slice(7), uid=users[jwt];
  try{
    if(u.pathname==='/auth/v1/otp'){mails.push(JSON.parse(b).email);return send(200,{});}
    if(u.pathname==='/auth/v1/verify'){const{email,token}=JSON.parse(b);if(token!=='123456')return send(403,{});
      const id=psql(`insert into auth.users(email) values (${lit(email)}) on conflict (email) do update set email=excluded.email returning id`);const t='jwt-'+id;users[t]=id;
      return send(200,{access_token:t,refresh_token:'r',expires_in:3600});}
    if(u.pathname==='/auth/v1/logout')return send(204);
    if(u.pathname.startsWith('/rest/v1/rpc/')){if(jwt&&!uid)return send(401,{});return send(200,call(uid?'authenticated':'anon',uid,u.pathname.slice(13),JSON.parse(b)));}
    if(u.pathname==='/functions/v1/checkout'){const r=await checkout(new Request('http://x/',{method:'POST',headers:{Authorization:q.headers.authorization||''}}));return send(r.status,await r.json());}
    if(u.pathname==='/config.js'){s.writeHead(200,{'content-type':'text/javascript'});return s.end("window.CONFIG={url:'http://localhost:8099',key:'k'}");}
    const f=path.join(root,u.pathname==='/'?'index.html':u.pathname);s.writeHead(200,{'content-type':types[path.extname(f)]||'text/plain'});s.end(fs.readFileSync(f));
  }catch(e){console.error(String(e.stderr||e));send(500,{});}
}).listen(8099);

const ok=n=>console.log('ok  '+n);
const br=await chromium.launch({executablePath:process.env.CHROME||undefined});
const phone={viewport:{width:390,height:844},locale:'he-IL'};
const errors=[];const open=async(url='/')=>{const c=await br.newContext(phone);const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.route(/fonts\.g/,r=>r.abort());await p.goto('http://localhost:8099'+url);return p;};
const shot=async(p,n)=>{if(shots){await p.waitForTimeout(350);await p.screenshot({path:`${shots}/${n}.png`});}};
const signup=async(p,mail)=>{await p.fill('#mail',mail);await p.click('.form .btn');await p.fill('#code','123456');await p.click('.form .btn');await p.waitForSelector('#library:not([hidden])');};
const gatePass=async p=>{const[a,b]=(await p.textContent('label[for=sum]')).match(/\d+/g);await p.fill('#sum',String(a*b));await p.click('#sheet .btn');};
try{
  // visitor
  let p=await open();await p.waitForSelector('#welcome:not([hidden])');await shot(p,'1-welcome');
  assert.equal(await p.locator('.covers .c').count(),3);
  assert.equal(call('anon',null,'get_book',{p_id:'seed'}),null);ok('a visitor sees the welcome page and gets no book');
  await p.fill('#mail','nope');await p.click('.form .btn');assert(await p.locator('.form .err').isVisible());
  await p.fill('#mail','free@example.com');await p.click('.form .btn');await p.waitForSelector('#code');await shot(p,'2-code');
  await p.fill('#code','000000');await p.click('.form .btn');await p.waitForSelector('.form .err:not([hidden])');ok('wrong address and wrong code are refused with a message');
  await p.fill('#code','123456');await p.click('.form .btn');await p.waitForSelector('#library:not([hidden])');
  // free
  assert.equal(await p.locator('a.card').count(),3);assert.equal(await p.locator('.card.more').count(),3);await shot(p,'3-free-shelf');
  const freeId=Object.values(users)[0];
  assert.equal(call('authenticated',freeId,'get_book',{p_id:'brain'}),null);assert(call('authenticated',freeId,'get_book',{p_id:'seed'}));ok('free: 3 books open, the server refuses a paid book');
  await p.click('a.card[href="#rain"]');await p.waitForSelector('.page');for(let i=0;i<8;i++){await p.click('#next');await p.waitForTimeout(450);}
  await shot(p,'4-last-page');await p.click('#next');await p.waitForSelector('#prize .toy');
  assert((await p.textContent('#prize .yay')).includes('עָנָן'));await p.waitForTimeout(2100);await shot(p,'4b-gift');await p.click('#prize .btn');await p.waitForSelector('#mine .toys');
  assert.equal(await p.locator('.toys button').count(),3);assert.equal(await p.locator('.toys button:enabled').count(),1);assert.equal(await p.locator('.toys img').evaluateAll(a=>a.every(i=>i.complete&&i.naturalWidth>0)),true);
  ok('the gift opens a squishy, and it joins the collection');await p.click('#mine .home');await p.waitForSelector('#library:not([hidden])');
  assert.equal(await p.locator('a.card[href="#rain"] .read').count(),1);
  assert.equal(psql("select count(*) from private.events where event_name='book_finish'"),'1');ok('reading a book is recorded once and marked with a star');
  // tapping quickly: each page counts once, and the last tap opens the gift
  await p.goto('http://localhost:8099/#seed');await p.waitForSelector('.page');
  for(let i=0;i<9;i++){await p.click('#next');await p.waitForTimeout(120);}
  await p.click('#prize .home');await p.waitForSelector('#library:not([hidden])');await p.waitForTimeout(500);
  assert.equal(psql("select string_agg(page::text, ',' order by page, id) from private.events where event_name='page_view' and book_id='seed'"),'1,2,3,4,5,6,7,8,9');
  assert.equal(psql("select count(*) from private.events where page=0"),'0');ok('quick tapping records each page once');
  await p.click('a.card[href="#moon"]');await p.waitForSelector('.page img');await p.click('#next');await p.waitForTimeout(500);await shot(p,'5-moon');
  assert.equal(await p.evaluate(()=>[...document.querySelectorAll('.page img')].every(i=>i.complete&&i.naturalWidth>0)),true);ok('the illustrated moon book loads');
  const on=()=>p.locator('.page:nth-child(2) .w.on').allTextContents(),words=await p.locator('.page:nth-child(2) .w').allTextContents();
  const step=k=>p.click(`.page:nth-child(2) .step:${k}-child`);
  assert.deepEqual(await on(),[words[0]]);assert(await p.locator('.page:nth-child(2) .step:first-child').isDisabled());
  await step('last');await step('last');assert.deepEqual(await on(),[words[2]]);await step('first');assert.deepEqual(await on(),[words[1]]);
  for(let i=2;i<words.length;i++)await step('last');assert(await p.locator('.page:nth-child(2) .step:last-child').isDisabled());await shot(p,'5b-last-word');
  await p.click('#next');await p.waitForTimeout(500);await p.click('#prev');await p.waitForTimeout(500);assert.deepEqual(await on(),[words[0]]);ok('the arrows colour one word at a time, and a page starts from its first word');
  const presses=psql(`select event_name||':'||page||':'||word||':'||word_text from private.events where event_name like 'word_%' order by id`).split('\n');
  assert.deepEqual(presses.slice(0,3),['word_next:2:2:'+words[1],'word_next:2:3:'+words[2],'word_back:2:2:'+words[1]]);assert.equal(presses.length,words.length+1);ok('every arrow press is logged with its page and word');
  // progress follows the account to another phone
  let p2=await open();await signup(p2,'free@example.com');assert.equal(await p2.locator('a.card[href="#rain"] .read').count(),1);
  assert.match(await p2.textContent('.hero b'),/מַמְשִׁיכִים/);ok('progress follows the parent to a second phone');
  // sales closed
  await p2.locator('.card.more').first().click();await p2.fill('#sum','1');await p2.click('#sheet .btn');assert(await p2.locator('#sheet .err').isVisible());await gatePass(p2);
  await p2.waitForSelector('.price');assert.equal(await p2.locator('#sheet .btn').count(),0);assert.deepEqual(call('service_role',null,'create_order',{p_auth_user:freeId}),{error:'sales_closed'});ok('parent question works; nothing can be bought while sales are closed');
  // early bird
  psql("update private.offer set sales_open=true, early_bird_spots=1");
  await p2.reload();await p2.locator('.card.more').first().click();await gatePass(p2);await p2.waitForSelector('.price');await shot(p2,'6-offer');
  await p2.route('https://pay.test/**',r=>r.fulfill({body:'pay'}));
  refuse=true;await p2.click('#sheet .btn');await p2.waitForSelector('#sheet .err:not([hidden])');refuse=false;ok('a refused payment page shows a message');
  await p2.click('#sheet .btn');await p2.waitForURL('https://pay.test/**');
  assert.equal(lastForm.amount,Number(psql('select early_bird_price from private.offer')));
  const hook=(url,doc)=>webhook(new Request(url,{method:'POST',body:new URLSearchParams({documentId:doc})}));
  const good=lastForm.notifyUrl;
  assert.equal((await hook(good.replace(/sig=.{4}/,'sig=0000'),'d1')).status,403);
  morningDocs.cheap={amount:1,currency:'ILS'};assert.equal(await(await hook(good,'cheap')).text(),'mismatch');
  assert.equal((await hook(good,'missing')).status,500);
  assert.equal(psql("select plan from private.users where email='free@example.com'"),'free');ok('forged, underpaid and unknown payments open nothing');
  morningDocs.d1={amount:lastForm.amount,currency:'ILS'};assert.equal(await(await hook(good,'d1')).text(),'paid');assert.equal(await(await hook(good,'d1')).text(),'already_paid');
  await p2.goto('http://localhost:8099/?paid=1');await p2.waitForFunction(()=>document.querySelectorAll('a.card').length===25);await shot(p2,'7-paid');
  assert.equal(psql("select plan from private.users where email='free@example.com'"),'early_bird');ok('early bird: payment opens all 25 books, a repeated notice changes nothing');
  assert.deepEqual(call('service_role',null,'create_order',{p_auth_user:freeId}),{error:'already_paid'});
  // regular
  let p3=await open();await signup(p3,'regular@example.com');await p3.locator('.card.more').first().click();await gatePass(p3);await p3.waitForSelector('.price');
  assert.equal(await p3.locator('.price s').count(),0);await p3.route('https://pay.test/**',r=>r.fulfill({body:'pay'}));await p3.click('#sheet .btn');await p3.waitForURL('https://pay.test/**');
  assert.equal(lastForm.amount,Number(psql('select regular_price from private.offer')));
  assert.equal(await(await hook(lastForm.notifyUrl,'d1')).text(),'mismatch');morningDocs.d2={amount:lastForm.amount,currency:'ILS'};assert.equal(await(await hook(lastForm.notifyUrl,'d2')).text(),'paid');
  await p3.goto('http://localhost:8099/');await p3.waitForFunction(()=>document.querySelectorAll('a.card').length===25);
  assert.equal(psql("select plan from private.users where email='regular@example.com'"),'regular');ok('regular: once early-bird places run out, the full price applies');
  psql("select private.mark_refunded(id) from private.orders where plan='regular' and status='paid'");
  await p3.reload();await p3.waitForFunction(()=>document.querySelectorAll('a.card').length===3);ok('a refund returns the account to free');
  // pilot
  let p4=await open('/?k=goodcode');await p4.waitForFunction(()=>document.querySelectorAll('a.card').length===25);let p5=await open('/?k=deadcode');await p5.waitForSelector('#gate h1');ok('pilot links still open everything, a cancelled one does not');
  // invitation links
  const shelfN=q=>q.waitForFunction(()=>document.querySelectorAll('a.card').length===25);
  assert.equal(call('anon',null,'get_shelf',{p_code:'invite1'}).user,null);assert.equal(call('anon',null,'get_book',{p_id:'seed',p_code:'invite1'}),null);
  let f1=await open('/?k=invite1');await f1.waitForSelector('#fam');await shot(f1,'8-invite');
  await f1.click('.form .btn');assert(await f1.locator('.form .err').isVisible());
  await f1.fill('#fam','משפחת לוי');await f1.fill('#mail','Levi@Example.com');await f1.click('.form .btn');await shelfN(f1);
  await f1.click('a.card[href="#seed"]');await f1.waitForSelector('.page');await f1.waitForTimeout(400);
  assert.equal(psql("select u.label||'|'||u.email||'|'||count(e.id) filter (where e.event_name='book_open') from private.users u join private.events e on e.user_id=u.id where u.code='invite1' group by u.id"),'משפחת לוי|levi@example.com|1');
  await f1.goto('http://localhost:8099/?k=invite1');await shelfN(f1);await f1.goto('http://localhost:8099/');await shelfN(f1);ok('invitation: the family registers, all 25 books open, reading shows under its name');
  let f2=await open('/?k=invite1');await f2.waitForSelector('#mail');assert.equal(await f2.locator('#fam').count(),0);await shot(f2,'9-second-phone');
  await f2.fill('#mail','other@example.com');await f2.click('.form .btn');await f2.waitForSelector('.form .err:not([hidden])');
  assert.equal(call('anon',null,'get_book',{p_id:'seed',p_code:'invite1'}),null);
  await f2.fill('#mail','levi@example.com');await f2.click('.form .btn');await shelfN(f2);ok('forwarded link: another family is stopped, the same family can add a phone');
  for(let i=0;i<10;i++)call('anon',null,'register_invite',{p_code:'invite1',p_email:'x@y.zz'});
  assert.deepEqual(call('anon',null,'register_invite',{p_code:'invite1',p_email:'levi@example.com'}),{error:'blocked'});
  psql("update private.users set active=false where code='invite1'");let f3=await open('/?k=invite1');await f3.waitForSelector('#gate h1');assert.equal(call('anon',null,'get_shelf',{p_code:'invite1'}).user,null);
  await f1.goto('http://localhost:8099/?k=invite1');await f1.waitForSelector('#gate h1');ok('guessing is limited, and cancelling a family closes all its phones');
  for(const b of await p4.evaluate(()=>[...document.querySelectorAll('a.card')].map(c=>c.hash))){await p4.goto('http://localhost:8099/'+b);await p4.waitForSelector('.page');
    // every page keeps all its words, with one block of text between two arrows, inside the screen
    const bad=await p4.evaluate(()=>[...document.querySelectorAll('.page:not(.done)')].filter(g=>{const s=g.querySelector('.steps'),k=s?[...s.children]:[],R=x=>x.getBoundingClientRect();
      if(k.length!==3||k[1].className!=='txt'||g.scrollHeight>g.clientHeight+1)return true;const t=R(k[1]);
      return s.querySelectorAll('.w').length!==k[1].innerText.trim().split(/\s+/).length||[...s.querySelectorAll('.w')].some(w=>R(w).right>R(k[0]).left||R(w).left<R(k[2]).right-1)||R(g.querySelector('.art')).height<120;}).length);
    assert.equal(bad,0,b+' layout');}ok('all 25 books open, with every sentence between its arrows');
  // direct access
  for(const [r,q] of [['anon','select * from private.users'],['authenticated','select * from private.orders'],['authenticated',"select public.complete_order(gen_random_uuid(),'x',1,'ILS')"],['anon',"select public.create_order(gen_random_uuid())"]])
    assert.throws(()=>psql(`set role ${r}; ${q}`),/permission denied/);ok('tables and payment functions are closed to the public');
  assert.deepEqual(errors,[]);ok('no page errors');
}finally{await br.close();srv.close();}
