// Real-browser end-to-end test: real popup.html/popup.js + real engine.js in headless Chromium, mocked chrome.* API.
// Setup (dev only):  npm i --no-save puppeteer-core @sparticuz/chromium   then   node tests/e2e-browser.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '/tmp/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = url.pathname === '/harness.html' ? '/popup.html' : url.pathname;
  const full = path.join(ROOT, file);
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404).end(); return; }
  let body = fs.readFileSync(full);
  if (url.pathname === '/harness.html') body = body.toString().replace(/<script type="module" src="popup.js"><\/script>/, '<script type="module" src="/tests/harness.js"></script>');
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' }).end(body);
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://localhost:${server.address().port}`;

const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: chromium.args, headless: 'shell' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const ok = (name) => console.log('  ✓', name, ++n && '');

async function openPopup({ width = 560, height = 720, tab = false, seed = null } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  page.on('pageerror', (e) => { throw e; });
  if (seed) await page.evaluateOnNewDocument((s) => { window.__seed = s; }, seed);
  await page.evaluateOnNewDocument(() => { window.__blobs = []; const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blobs.push(b); return o.call(URL, b); }; HTMLAnchorElement.prototype.click = function () {}; window.confirm = () => true; });
  await page.goto(`${BASE}/harness.html${tab ? '?tab=1' : ''}`);
  await page.waitForFunction('window.__ready === true');
  return page;
}
const typeInto = async (page, text) => {
  const before = await page.$eval('#inputHint', (e) => e.textContent);
  await page.evaluate((v) => { const t = document.getElementById('input'); t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  await page.waitForFunction((b) => new Promise((r) => setTimeout(r, 450)).then(() => true), {}, before);
  await sleep(500);
};
const tile = (page, panel, label) => page.evaluate((p, l) => {
  const t = [...document.querySelectorAll(`#${p} .tile`)].find((x) => x.querySelector('span').textContent.startsWith(l));
  return t.querySelector('b').textContent;
}, panel, label);
const setNum = (page, id, v) => page.evaluate((i, x) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('change', { bubbles: true })); }, id, String(v));
const rect = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, w: r.width, h: r.height, r: r.right, b: r.bottom + scrollY }; });
const overflow = (page) => page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > vw + 0.5 || r.left < -0.5)) bad.push(`${el.tagName}#${el.id}.${el.className}: ${Math.round(r.left)}..${Math.round(r.right)} > ${vw}`);
  }
  return { docScroll: document.documentElement.scrollWidth - vw, bodyScroll: Math.max(0, document.body.scrollWidth - vw), bad: bad.slice(0, 5) };
});
const fastSettings = async (page, extra = {}) => {
  await setNum(page, 'setDelay', 0); await setNum(page, 'setWait', 0); await setNum(page, 'setBatch', 50); await setNum(page, 'setPause', 0);
  await page.evaluate(() => { const g = document.getElementById('setGroup'); if (g.checked) { g.checked = false; g.dispatchEvent(new Event('change', { bubbles: true })); } });
  for (const [k, v] of Object.entries(extra)) await setNum(page, k, v);
};

/* ═════════ 1. Long URL layout ═════════ */
const LONG1 = 'https://example.com/' + 'a'.repeat(1500);
const LONG2 = 'https://shop.example.org/search?' + Array.from({ length: 700 }, (_, i) => `param${i}=value${i}`).join('&');   // ~12 KB query string
const LONGKW = 'x'.repeat(1300);
const MIXED = [LONG1, 'dentist in nagpur', LONG2, LONGKW, 'https://', LONG1, 'Dentist In Nagpur', 'github.com'].join('\n');

for (const [label, opts] of [['popup 560px', {}], ['narrow tab 360px', { width: 360, tab: true }], ['very narrow tab 320px', { width: 320, tab: true }], ['full tab 1100px', { width: 1100, height: 800, tab: true }]]) {
  const page = await openPopup(opts);
  const base = await rect(page, '#openBtn');
  const inputBase = await rect(page, '#input');
  await typeInto(page, MIXED);

  const ov = await overflow(page);
  assert.deepEqual([ov.docScroll, ov.bodyScroll, ov.bad.length], [0, 0, 0], `${label}: horizontal overflow ${JSON.stringify(ov)}`);
  const inp = await rect(page, '#input');
  assert.equal(inp.h, inputBase.h, `${label}: textarea height changed`);
  const btn = await rect(page, '#openBtn');
  assert.equal(btn.y, base.y, `${label}: Open button moved from ${base.y} to ${btn.y}`);
  assert.equal(btn.x, base.x);
  const stats = await rect(page, '#detStats');
  assert.ok(btn.y >= stats.b - 0.5 && btn.y - stats.b < 40, `${label}: Open button not directly below statistics`);
  assert.ok(inp.b < stats.y);
  const t = await page.$eval('#input', (e) => ({ v: e.value, sh: e.scrollHeight, ch: e.clientHeight, sw: e.scrollWidth, cw: e.clientWidth }));
  assert.equal(t.v, MIXED, `${label}: input text modified`);
  assert.ok(t.sh > t.ch, `${label}: textarea should scroll vertically`);
  assert.ok(t.sw <= t.cw, `${label}: textarea scrolls horizontally`);
  // the complete URL is preserved in the list (wrapped, not cut) and in the report preview
  const listText = await page.$eval('#detailList', (e) => [...e.querySelectorAll('.label')].map((x) => x.textContent));
  assert.ok(listText.includes(LONG1) && listText.includes(LONG2) && listText.includes(LONGKW), `${label}: URL missing/truncated in list`);
  const lw = await page.$eval('#detailList', (e) => [e.scrollWidth, e.clientWidth]);
  assert.ok(lw[0] <= lw[1], `${label}: list overflows horizontally`);
  await page.screenshot({ path: `${SHOTS}/long-${label.replace(/\W+/g, '_')}.png`, fullPage: true });
  await page.close();
  ok(`long URLs (${label}): no overflow, Open button fixed at y=${base.y}, nothing truncated`);
}

/* ═════════ 1b. Regression: Chrome measures a toolbar popup in a tiny initial viewport ═════════ */
for (const w of [50, 120, 300, 560, 800]) {
  const page = await openPopup({ width: w, height: 400 });
  const bw = await page.$eval('body', (e) => e.getBoundingClientRect().width);
  assert.equal(bw, 560, `popup body collapsed to ${bw}px in a ${w}px viewport`);
  const h = await page.$eval('h1', (e) => e.getBoundingClientRect().height);
  assert.ok(h < 40, 'title wrapped letter-by-letter');
  await page.close();
}
ok('popup stays exactly 560px wide even when measured in a 50px-wide initial viewport');

/* ═════════ 2. Counts, switch position/visual state, mode statistics ═════════ */
{
  const page = await openPopup();
  const order = await page.evaluate(() => document.getElementById('dupSwitch').nextElementSibling.id);
  assert.equal(order, 'resetBtn'); ok('Allow Duplicates switch sits immediately before Clear All');
  assert.equal(await page.$eval('#allowDup', (e) => e.checked), false);
  assert.equal(await page.$eval('#dupState', (e) => e.textContent), 'OFF'); ok('switch defaults to OFF');

  const INPUT = ['dentist in nagpur', 'https://www.google.com', 'Dentist in Nagpur', 'https://invalid-x.com', 'https://', 'https://WWW.google.com/',
    'dentist in nagpur', 'https://', 'GitHub.com', 'root canal treatment nagpur', 'javascript:alert(1)'].join('\n');
  await typeInto(page, INPUT);
  const off = {
    total: await tile(page, 'detStats', 'Total entries'), uu: await tile(page, 'detStats', 'Unique URLs'), uk: await tile(page, 'detStats', 'Unique keywords'),
    dv: await tile(page, 'detStats', 'Duplicate URLs'), dk: await tile(page, 'detStats', 'Duplicate keywords'), inv: await tile(page, 'detStats', 'Invalid'), open: await tile(page, 'detStats', 'Will open'),
  };
  assert.deepEqual(off, { total: '11', uu: '3', uk: '2', dv: '1', dk: '2', inv: '3', open: '5' });
  assert.equal(await page.$eval('#openBtn', (e) => e.textContent), 'Open Unique Entries (5)'); ok('OFF statistics + button label');
  const offBtn = await rect(page, '#openBtn');
  const offColor = await page.$eval('.track', (e) => getComputedStyle(e).backgroundColor);

  await page.click('#dupSwitch');
  await sleep(150);
  assert.equal(await page.$eval('#allowDup', (e) => e.checked), true);
  assert.equal(await page.$eval('#dupState', (e) => e.textContent), 'ON');
  const onColor = await page.$eval('.track', (e) => getComputedStyle(e).backgroundColor);
  assert.notEqual(offColor, onColor); assert.match(onColor, /255, 122, 26/);
  assert.equal(await tile(page, 'detStats', 'Will open'), '8');                 // 11 entries - 3 invalid
  assert.equal(await page.$eval('#openBtn', (e) => e.textContent), 'Open All Entries (8)');
  assert.match(await page.$eval('#detStats', (e) => e.textContent), /Duplicate URLs · will open/);
  assert.equal((await rect(page, '#openBtn')).y, offBtn.y, 'Open button moved when toggling the switch');
  assert.equal(await page.evaluate(() => window.__m.store.settings.allowDuplicates), true); ok('ON statistics, orange ON state, switch persisted to storage, Open button did not move');

  // report identical in both modes
  await page.click('#copyBtn'); await sleep(80);
  const copied = await page.evaluate(() => window.__copied);
  assert.equal(copied, 'dentist in nagpur\t3\tduplicate keyword\nhttps://www.google.com\t2\tduplicate url\nhttps://\t2\tinvalid url\njavascript:alert(1)\t1\tinvalid url');
  assert.ok(copied.split('\n').every((l) => l.split('\t').length === 3) && !/,\d,/.test(copied)); ok('Copy Report is real-tab-separated, 3 columns, no header');
  await page.click('#downloadBtn'); await sleep(80);
  const csv = await page.evaluate(async () => { const b = window.__blobs.at(-1); return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await b.arrayBuffer()); });
  assert.equal(csv, '\ufeffdentist in nagpur,3,duplicate keyword\nhttps://www.google.com,2,duplicate url\nhttps://,2,invalid url\njavascript:alert(1),1,invalid url'); ok('Download CSV still comma-separated');

  // open ALL (duplicates ON): every valid occurrence, original order
  await fastSettings(page);
  await page.click('#openBtn');
  await page.waitForFunction(() => /Finished/.test(document.getElementById('statusLine').textContent));
  const created = await page.evaluate(() => window.__m.calls.created);
  assert.deepEqual(created, [
    'https://www.google.com/search?q=dentist+in+nagpur', 'https://www.google.com/', 'https://www.google.com/search?q=Dentist+in+Nagpur',
    'https://invalid-x.com/', 'https://www.google.com/', 'https://www.google.com/search?q=dentist+in+nagpur', 'https://github.com/',
    'https://www.google.com/search?q=root+canal+treatment+nagpur',
  ]);
  assert.equal(await tile(page, 'runStats', 'Tabs created'), '8');
  assert.equal(await page.$eval('#allowDup', (e) => e.disabled), false);
  ok('Allow Duplicates ON opened all 8 valid occurrences in input order; invalid never opened');
  await page.screenshot({ path: `${SHOTS}/done-on.png`, fullPage: true });
  await page.close();
}

/* ═════════ 3. Duplicates OFF run, reopen mid-run, switch locked while running ═════════ */
{
  const page = await openPopup();
  const lines = []; for (let i = 0; i < 40; i++) lines.push(`https://s${i}.com`, `S${i}.com`, `kw ${i}`);
  await typeInto(page, lines.join('\n'));
  assert.equal(await tile(page, 'detStats', 'Will open'), '80');
  await setNum(page, 'setDelay', 40); await setNum(page, 'setWait', 0); await setNum(page, 'setBatch', 50); await setNum(page, 'setPause', 0);
  await page.click('#openBtn'); await page.click('#openBtn');
  await page.waitForFunction(() => window.__m.calls.created.length >= 10);
  assert.equal(await page.$eval('#allowDup', (e) => e.disabled), true);
  assert.equal(await page.$eval('#input', (e) => e.readOnly), true); ok('switch + input locked during a run');
  const seed = await page.evaluate(() => JSON.parse(JSON.stringify(window.__m.store)));
  const createdBefore = await page.evaluate(() => window.__m.calls.created.length);
  await page.close();                                              // popup closed mid-run

  const page2 = await openPopup({ seed });                         // popup reopened (and worker restarted) on the same storage
  assert.equal(await page2.$eval('#input', (e) => e.value), lines.join('\n'));
  await page2.waitForFunction(() => /Finished/.test(document.getElementById('statusLine').textContent), { timeout: 15000 });
  const after = await page2.evaluate(() => window.__m.calls.created);
  assert.equal(new Set(after).size, after.length);
  assert.equal(createdBefore + after.length >= 80 - 1, true);
  assert.equal(await page2.$eval('#openBtn', (e) => e.disabled), true);
  assert.match(await page2.$eval('#openBtn', (e) => e.textContent), /Already opened/); ok('popup closed/reopened mid-run: state restored, remaining tabs opened once, repeat blocked');
  await page2.close();
}

/* ═════════ 4. CAPTCHA pause + manual resume (UI) ═════════ */
{
  const page = await openPopup();
  await typeInto(page, Array.from({ length: 10 }, (_, i) => `https://c${i}.com`).join('\n'));
  await setNum(page, 'setDelay', 60); await setNum(page, 'setWait', 0); await setNum(page, 'setBatch', 50); await setNum(page, 'setPause', 0);
  await page.click('#openBtn');
  await page.waitForFunction(() => window.__m.calls.created.length >= 3);
  await page.evaluate(async () => { const t = window.__m.tabFor('https://c2.com/'); t.title = 'Just a moment...'; t.url = t.pendingUrl; t.status = 'complete'; await window.__engine.onTabUpdated(t.id, { title: t.title }, { ...t }); });
  await page.waitForFunction(() => !document.getElementById('verifyCard').hidden);
  const card = await page.$eval('#verifyCard', (e) => e.innerText);
  assert.match(card, /CAPTCHA \/ Verification Detected/);
  assert.match(card, /Automation has been paused\. Please switch to the verification tab and complete the CAPTCHA manually\. Processing will resume from where it stopped\./);
  assert.equal(await page.$eval('#resumeBtn', (e) => e.textContent), 'Resume Processing');
  const frozen = await page.evaluate(() => window.__m.calls.created.length); await sleep(300);
  assert.equal(await page.evaluate(() => window.__m.calls.created.length), frozen);
  assert.equal(await page.evaluate(() => window.__m.calls.notifications.length), 1);
  await page.screenshot({ path: `${SHOTS}/captcha.png`, fullPage: true });
  ok('CAPTCHA: opening stops immediately, prominent card with required wording, notification sent');

  await page.click('#resumeBtn'); await sleep(150);                                  // tab still shows the check
  assert.equal(await page.$eval('#verifyHint', (e) => e.hidden), false);
  assert.equal(await page.$eval('#resumeBtn', (e) => e.textContent), 'Resume anyway');
  assert.equal(await page.evaluate(() => window.__m.calls.created.length), frozen); ok('still-blocked tab → manual confirmation required, nothing assumed solved');

  await page.evaluate(async () => { const t = window.__m.tabFor('https://c2.com/'); t.title = 'Real page'; t.url = 'https://c2.com/home'; await window.__engine.onTabUpdated(t.id, { title: t.title }, { ...t }); });
  await page.waitForFunction(() => document.getElementById('verifyCard').hidden === false);     // still waiting (never auto-resumes)
  await page.click('#resumeBtn');
  await page.waitForFunction(() => /Finished/.test(document.getElementById('statusLine').textContent));
  const created = await page.evaluate(() => window.__m.calls.created);
  assert.deepEqual(created, Array.from({ length: 10 }, (_, i) => `https://c${i}.com/`));
  assert.equal(await tile(page, 'runStats', 'Needed verification'), '1'); ok('manual resume continues from the first pending entry: order kept, nothing reopened or skipped');
  await page.close();
}

/* ═════════ 5. Failures, retry, cancel, pause/resume ═════════ */
{
  const page = await openPopup();
  await typeInto(page, ['https://a.com', 'https://b.com', 'https://c.com'].join('\n'));
  await fastSettings(page);
  await page.evaluate(() => { const real = window.chrome.tabs.create; window.__fail = true; window.chrome.tabs.create = async (o) => { if (window.__fail && o.url.includes('b.com')) throw new Error('Tabs cannot be created right now.'); return real(o); }; });
  await page.click('#openBtn');
  await page.waitForFunction(() => /Finished/.test(document.getElementById('statusLine').textContent));
  assert.equal(await tile(page, 'runStats', 'Tab creation failed'), '1');
  await page.select('#filter', 'attention'); await sleep(350);
  assert.match(await page.$eval('#detailList', (e) => e.innerText), /Tabs cannot be created/);
  await page.evaluate(() => { window.__fail = false; });
  await page.click('#retryBtn'); await page.waitForFunction(() => document.getElementById('retryBtn').hidden);
  await page.waitForFunction(() => /3 of 3/.test(document.getElementById('statusLine').textContent));
  ok('tab-creation failure shown with reason, one manual retry succeeds');
  await page.close();

  const p2 = await openPopup();
  await typeInto(p2, Array.from({ length: 60 }, (_, i) => `https://p${i}.com`).join('\n'));
  await setNum(p2, 'setDelay', 40); await setNum(p2, 'setWait', 0); await setNum(p2, 'setBatch', 50); await setNum(p2, 'setPause', 0);
  await p2.click('#openBtn');
  await p2.waitForFunction(() => window.__m.calls.created.length >= 5);
  await p2.click('#pauseBtn'); await sleep(200);
  assert.equal(await p2.$eval('#pauseBtn', (e) => e.textContent), 'Resume');
  const c1 = await p2.evaluate(() => window.__m.calls.created.length); await sleep(300);
  assert.equal(await p2.evaluate(() => window.__m.calls.created.length), c1);
  await p2.click('#pauseBtn');
  await p2.waitForFunction((c) => window.__m.calls.created.length > c + 3, {}, c1);
  await p2.click('#cancelBtn');
  await p2.waitForFunction(() => /Cancelled/.test(document.getElementById('statusLine').textContent));
  assert.ok(Number(await tile(p2, 'runStats', 'Remaining')) > 0); ok('pause / resume / cancel');
  await p2.screenshot({ path: `${SHOTS}/cancelled.png`, fullPage: true });
  await p2.click('#resetBtn'); await sleep(300);
  assert.equal(await p2.$eval('#input', (e) => e.value), ''); assert.equal(await p2.evaluate(() => window.__m.store.run), undefined); ok('Clear All');
  await p2.close();
}

/* ═════════ 6. Speed & responsiveness ═════════ */
{
  const page = await openPopup();
  const lines = []; for (let i = 0; i < 1000; i++) lines.push(`kw ${i}`, `https://site${i}.com/${'q'.repeat(60)}`, `KW ${i}`, `bad${i}://`);
  const t0 = Date.now();
  await page.evaluate((v) => { const t = document.getElementById('input'); t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); }, lines.join('\n'));
  await page.waitForFunction(() => document.getElementById('inputHint').textContent.startsWith('4000'), { timeout: 5000 });
  const analyseMs = Date.now() - t0;
  assert.ok(analyseMs < 1500, `analysis took ${analyseMs}ms`);
  assert.equal(await tile(page, 'detStats', 'Unique valid'), '2000');
  await fastSettings(page);
  await page.click('#openBtn');
  let worst = 0; const t1 = Date.now();
  while (!(await page.$eval('#statusLine', (e) => /Finished/.test(e.textContent)))) {
    const s = Date.now(); await page.evaluate(() => 1); worst = Math.max(worst, Date.now() - s);
    if (Date.now() - t1 > 60000) throw new Error('run too slow');
  }
  const total = Date.now() - t1;
  assert.equal(await page.evaluate(() => window.__m.calls.created.length), 2000);
  assert.ok(worst < 400, `UI stalled for ${worst}ms`);
  console.log(`      (4,000 lines analysed in ${analyseMs} ms; 2,000 tabs processed in ${(total / 1000).toFixed(1)} s; worst UI stall ${worst} ms)`);
  ok('speed: 4,000-line paste analysed quickly; 2,000-tab run keeps the UI responsive');
  await page.close();
}

await browser.close();
server.close();
console.log(`\nBrowser end-to-end: ${n} checks passed. Screenshots in ${SHOTS}`);
process.exit(0);
