const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const root = join(__dirname, '..');
const oldRelease = '10bc7a596a02352e91a7670fdc75b9552d567cee'; // April release, before task editing.
const assets = {
  'index.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'sw.js': 'text/javascript; charset=utf-8',
  'style.css': 'text/css; charset=utf-8',
  'manifest.json': 'application/manifest+json',
  'icons/icon-192.png': 'image/png',
  'icons/icon-512.png': 'image/png',
};

test('the April PWA updates offline assets and retains saved data', { timeout: 65_000 }, async (t) => {
  const previous = Object.fromEntries(Object.keys(assets).map((asset) => [
    asset,
    execFileSync('git', ['show', `${oldRelease}:${asset}`], { cwd: root }),
  ]));
  let release = previous;
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const asset = path === '/timer/' ? 'index.html' : path.replace(/^\/timer\//, '');
    if (!Object.hasOwn(assets, asset) || !path.startsWith('/timer/')) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': assets[asset],
      'Cache-Control': asset === 'sw.js' ? 'no-cache' : 'max-age=86400',
    }).end(release[asset]);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({timezoneId:'Asia/Tokyo'});
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css',body:''}));
  await context.route('https://fonts.gstatic.com/**', route => route.abort());
  // No network or external font dependency for the service-worker regression.

  const page = await context.newPage();
  const url = `http://127.0.0.1:${server.address().port}/timer/`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active), null, {timeout:10000});
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('#add-task-btn').count(), 0);

  const data = {
    asa_settings: JSON.stringify({ targetTime: '08:15', taskMinutes: { breakfast: 21 } }),
    asa_theme: 'space',
    asa_history: JSON.stringify([{ date: '2026-04-25', onTime: true, totalPlanned: 1200, totalActual: 840 }]),
  };
  await page.evaluate(async (saved) => {
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
    const oldScript = await caches.match('./app.js', { cacheName: 'shitaku-timer-v1' });
    const unrelatedCache = await caches.open('other-app-v1');
    await unrelatedCache.put('./app.js', oldScript);
  }, data);

  release = Object.fromEntries(Object.keys(assets).map((asset) => [asset, readFileSync(join(root, asset))]));
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
  });
  await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting), null, {
    timeout: 5000,
  });
  assert.deepEqual((await page.evaluate(() => caches.keys())).sort(), [
    'other-app-v1', 'shitaku-timer-v1', 'shitaku-timer-v5',
  ]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('#add-task-btn').count(), 0);

  const observer = await context.newPage();
  await observer.goto(new URL('/observer', url).href);
  await page.close();
  await observer.waitForFunction(async (scope) => {
    const registration = await navigator.serviceWorker.getRegistration(scope);
    return registration?.active?.state === 'activated' &&
      !(await caches.has('shitaku-timer-v1'));
  }, url, { timeout: 5000 });

  const updated = await context.newPage();
  // The saved April fixture must be evaluated on its own calendar day, not today's wall clock.
  await updated.clock.setFixedTime(new Date('2026-04-25T08:00:00+09:00'));
  for (const offline of [false, true]) {
    await context.setOffline(offline);
    const response = await updated.goto(offline ? new URL('index.html', url).href : url, {
      waitUntil: 'domcontentloaded',
    });
    assert.equal(response.fromServiceWorker(), true);
    assert.equal(await updated.locator('#add-task-btn').count(), 1);
    assert.equal(await updated.locator('#target-time').inputValue(), '08:15');
    assert.equal(await updated.locator('html').getAttribute('data-theme'), 'space');
    assert.equal(await updated.evaluate(() => state.tasks[0].minutes), 21);
    await updated.locator('#stats-btn').click();
    assert.equal(await updated.locator('.streak-number').textContent(), '1');
    assert.deepEqual(await updated.evaluate(() => ({ ...localStorage })), data);
  }
  assert.deepEqual((await updated.evaluate(() => caches.keys())).sort(), ['other-app-v1', 'shitaku-timer-v5']);
});
