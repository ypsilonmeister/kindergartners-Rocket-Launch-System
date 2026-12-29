'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createServer}=require('node:http');
const {readFileSync,existsSync,statSync}=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.mp3':'audio/mpeg'};
const KEY='asa_active_routine_v1';

test('resume, offline reload, elapsed/deadline, cross-tab ownership, crash recovery and cancellation', {timeout:120_000}, async t=>{
  const server=createServer((req,res)=>{
    const u=new URL(req.url,'http://localhost'), file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname));
    if(!file.startsWith(root+path.sep)||!existsSync(file)||!statSync(file).isFile()){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/';
  const browser=await chromium.launch({args:['--no-sandbox']});t.after(()=>browser.close());
  const errors=[];
  async function newPage(context,clock){
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.clock.setFixedTime(new Date(clock));await page.goto(url,{waitUntil:'domcontentloaded'});
    page.on('dialog',dialog=>dialog.accept());
    return page;
  }
  async function advance(page,ms){const now=await page.evaluate(()=>Date.now());await page.clock.setFixedTime(new Date(now+ms));await page.evaluate(()=>updateTimerDisplay());}
  const p0='2026-12-29T07:00:00+09:00';
  const c=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Tokyo',isMobile:true,hasTouch:true});
  await c.route('https://fonts.googleapis.com/**',r=>r.fulfill({contentType:'text/css',body:''}));
  let p=await newPage(c,p0);
  await p.locator('#start-btn').click();await p.locator('#sound-toggle').click(); // turn sound off
  await advance(p,120_000);await p.locator('#done-btn').click();
  assert.equal(await p.locator('#task-name-display').innerText(),'歯みがき');
  await advance(p,60_000);
  const before=await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),KEY);
  assert.equal(before.currentTaskIdx,1);assert.equal(before.taskResults[0].actual,120);
  assert.equal(before.voiceEnabled,false);
  // Real service worker caches the new version, then re-open offline.
  await p.evaluate(()=>navigator.serviceWorker.ready);await p.reload({waitUntil:'domcontentloaded'});
  assert.ok(await p.locator('#resume-card').isVisible());
  assert.match(await p.locator('#resume-summary').innerText(),/1\/4.*歯みがき/);
  await p.locator('#target-time').fill('08:00');
  await p.locator('.ts-name-input').nth(1).fill('歯みがき（次回）');
  await p.locator('#target-time').focus();
  await p.locator('#resume-btn').click();
  assert.equal(await p.locator('#task-name-display').innerText(),'歯みがき');
  assert.equal(await p.locator('#timer-time').innerText(),'27:00');
  assert.match(await p.locator('#task-elapsed-time').innerText(),/^1:0[01]$/);
  assert.match(await p.locator('#total-elapsed-time').innerText(),/^3:0[01]$/);
  assert.equal(await p.locator('#sound-toggle').innerText(),'🔇');
  assert.equal(await p.locator('.progress-dot.done').count(),1);
  await p.close();await c.setOffline(true);
  p=await newPage(c,'2026-12-29T07:05:00+09:00');
  assert.ok(await p.locator('#resume-card').isVisible());await p.locator('#resume-btn').click();
  assert.equal(await p.locator('#timer-time').innerText(),'25:00');
  assert.equal(await p.locator('#task-elapsed-time').innerText(),'3:00');
  assert.equal(await p.locator('#total-elapsed-time').innerText(),'5:00');
  // A second tab takes control via resume. First tab must not overwrite it.
  await c.setOffline(false);
  const second=await newPage(c,'2026-12-29T07:05:00+09:00');
  await second.locator('#resume-btn').click();await p.locator('#resume-card').waitFor({state:'visible'});
  assert.equal(await p.locator('#main-screen').isVisible(),false);
  await p.close();
  // The last checkpoint remains if a crash interrupts its deletion.
  await second.evaluate(k=>{
    const remove=Storage.prototype.removeItem;
    Storage.prototype.removeItem=function(key){if(key===k)throw new Error('simulated interruption after history save');return remove.call(this,key);};
  },KEY);
  for(let i=0;i<3;i++){
    await advance(second,60_000);await second.locator('#done-btn').click();
  }
  assert.ok(await second.locator('#complete-screen').isVisible());
  const completed=await second.evaluate(k=>({last:JSON.parse(localStorage.getItem(k)),hist:JSON.parse(localStorage.asa_history)}),KEY);
  assert.equal(completed.last.status,'completed');assert.equal(completed.hist.length,1);
  assert.equal(completed.hist[0].routineId,before.id);
  assert.equal(completed.hist[0].onTime,true);
  assert.equal(completed.hist[0].targetTime,'07:30');
  assert.equal(completed.hist[0].tasks[1].name,'歯みがき');
  assert.deepEqual(completed.hist[0].tasks.map(x=>x.actual),[120,240,60,60]);
  // Close the older tab: it is capable of reading the same completed state.
  await second.reload({waitUntil:'domcontentloaded'});
  assert.equal(await second.evaluate(k=>localStorage.getItem(k),KEY),null);
  assert.equal(await second.evaluate(()=>JSON.parse(localStorage.asa_history).length),1);
  assert.equal(await second.locator('#target-time').inputValue(),'08:00');
  assert.equal(await second.locator('.ts-name-input').nth(1).inputValue(),'歯みがき（次回）');
  await second.locator('#start-btn').click();
  await second.locator('#cancel-routine-btn').click();
  assert.ok(await second.locator('#setup-screen').isVisible());
  assert.equal(await second.evaluate(k=>localStorage.getItem(k),KEY),null);
  assert.equal(await second.evaluate(()=>JSON.parse(localStorage.asa_history).length),1);
  await c.close();

  // Stale routine across midnight: do not silently choose a new deadline.
  const midnight=await browser.newContext({viewport:{width:360,height:740},timezoneId:'Asia/Tokyo'});
  await midnight.route('https://fonts.googleapis.com/**',r=>r.fulfill({contentType:'text/css',body:''}));
  let m=await newPage(midnight,'2026-12-29T23:50:00+09:00');
  await m.locator('#target-time').fill('23:59');await m.locator('#start-btn').click();await m.close();
  m=await newPage(midnight,'2026-12-30T00:01:00+09:00');await m.locator('#resume-btn').click();
  assert.equal(await m.locator('#timer-time').innerText(),'-2:00');
  assert.equal(await m.locator('#timer-label').innerText(),'過ぎちゃった！');
  assert.equal(await m.locator('#total-elapsed-time').innerText(),'11:00');
  assert.equal(await m.evaluate(k=>JSON.parse(localStorage.getItem(k)).deadlineMs,KEY),Date.parse('2026-12-29T23:59:00+09:00'));
  await m.locator('#cancel-routine-btn').click();
  // Corrupt checkpoint cannot overwrite existing settings or history.
  await m.evaluate(k=>localStorage.setItem(k,'{oops'),KEY);
  await m.reload({waitUntil:'domcontentloaded'});
  assert.ok(await m.locator('#resume-card').isVisible());assert.equal(await m.locator('#resume-btn').isVisible(),false);
  assert.equal(await m.locator('#start-btn').isDisabled(),true);
  await m.locator('#discard-resume-btn').click();
  assert.equal(await m.locator('#start-btn').isEnabled(),true);
  assert.equal(await m.locator('#target-time').inputValue(),'23:59');await midnight.close();

  // Failure before history write: retain completed checkpoint, retry once.
  const f=await browser.newContext({timezoneId:'Asia/Tokyo',viewport:{width:1366,height:768}});
  await f.route('https://fonts.googleapis.com/**',r=>r.fulfill({contentType:'text/css',body:''}));
  const q=await newPage(f,p0);
  await q.locator('#start-btn').click();await q.locator('#sound-toggle').click();
  await q.evaluate(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){if(k==='asa_history')throw Error('simulated quota');return set.call(this,k,v);};
  });
  for(let i=0;i<4;i++){await advance(q,60_000);await q.locator('#done-btn').click();}
  assert.ok(await q.locator('#result-storage-notice').isVisible());
  assert.equal(await q.evaluate(k=>JSON.parse(localStorage.getItem(k)).status,KEY),'completed');
  assert.equal(await q.evaluate(()=>localStorage.getItem('asa_history')),null);
  await q.reload({waitUntil:'domcontentloaded'});
  assert.equal(await q.evaluate(()=>JSON.parse(localStorage.asa_history).length),1);
  assert.equal(await q.evaluate(k=>localStorage.getItem(k),KEY),null);
  await f.close();

  // Keep the main actions inside small and large screens in both themes.
  for(const [width,height] of [[320,568],[360,740],[390,844],[1366,768]]){
    const ctx=await browser.newContext({viewport:{width,height},timezoneId:'Asia/Tokyo'});
    await ctx.route('https://fonts.googleapis.com/**',r=>r.fulfill({contentType:'text/css',body:''}));
    const v=await newPage(ctx,p0);
    for(const theme of ['cute','space']){
      await v.locator('#theme-btn-'+theme).click();await v.locator('#start-btn').click();
      const btn=await v.locator('#done-btn').boundingBox();
      const elapsed=await v.locator('#total-elapsed-time').boundingBox();
      const cancel=await v.locator('#cancel-routine-btn').boundingBox();
      assert.ok(btn&&btn.y+btn.height<=height+.5,theme+' at '+width+'×'+height+' done button clipped: '+JSON.stringify(btn));
      assert.ok(elapsed&&elapsed.y+elapsed.height<=height);
      assert.ok(cancel&&cancel.y+cancel.height<=height+.5,theme+' cancel clipped');
      assert.equal(await v.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await v.locator('#cancel-routine-btn').click();
    }
    await ctx.close();
  }
  assert.deepEqual(errors,[]);
});
