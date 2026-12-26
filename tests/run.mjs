import assert from 'node:assert/strict';
import { analyze } from '../src/dedupe.js';
import { classify } from '../src/validate.js';
import { buildReportCsv, buildReportRows, toCsv, buildReportTsv, toTsv } from '../src/report.js';
import { buildOpenList } from '../src/dedupe.js';
import { detectVerification } from '../src/verification.js';
import { runStats } from '../src/stats.js';
import { makeChrome } from './chrome-mock.mjs';

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 4000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await sleep(5); }
}

/* ───────────── A–G: parsing, validation, duplicates, CSV ───────────── */

test('A. mixed URLs and keywords are classified automatically', () => {
  const a = analyze('github.com\nbest pizza near me\nhttps://news.ycombinator.com/item?id=1\nroot canal treatment');
  assert.equal(a.totals.uniqueUrls, 2);
  assert.equal(a.totals.uniqueKeywords, 2);
  assert.equal(a.entries[0].url, 'https://github.com/');
});

test('B. keyword duplicates: case, outer and inner spaces; first occurrence preserved', () => {
  const a = analyze('Dentist in Nagpur\ndentist   in nagpur\n  DENTIST IN NAGPUR  \nother');
  assert.equal(a.totals.uniqueKeywords, 2);
  assert.equal(a.totals.duplicateKeywords, 2);
  assert.equal(a.entries[0].original, 'Dentist in Nagpur');
  assert.equal(a.entries[0].count, 3);
  assert.deepEqual(a.entries[0].lines, [1, 2, 3]);
});

test('C. URL duplicates: host case, default port, fragment, root slash', () => {
  const a = analyze('https://Example.COM\nhttps://example.com/\nhttps://example.com:443/\nHTTPS://EXAMPLE.com/#top\nexample.com');
  assert.equal(a.totals.uniqueUrls, 1);
  assert.equal(a.totals.duplicateUrls, 4);
  assert.equal(a.entries[0].original, 'https://Example.COM');
});

test('D. different query/path/protocol/www are NOT merged', () => {
  const a = analyze([
    'https://a.com/s?q=1', 'https://a.com/s?q=2', 'https://a.com/x', 'https://a.com/x/',
    'http://a.com/x', 'https://www.a.com/x',
  ].join('\n'));
  assert.equal(a.totals.uniqueUrls, 6);
  assert.equal(a.totals.duplicateUrls, 0);
});

test('E. malformed / unsafe URLs are invalid and kept for the report', () => {
  const bad = ['https://', 'http://', 'https:/example.com', 'https://exa mple.com', 'javascript:alert(1)',
    'file:///etc/passwd', 'data:text/html,hi', 'chrome://settings', 'htp://x.com', 'www.', 'https://a..com',
    'https://-bad.com', 'https://user:pw@a.com', 'example.com:99999', 'https://localhost.', 'https://999.1.1.1'];
  for (const s of bad) assert.equal(classify(s).kind, 'invalid', s);
  const a = analyze(bad.join('\n') + '\njavascript:alert(1)');
  assert.equal(a.totals.uniqueValid, 0);
  assert.equal(a.totals.invalid, bad.length + 1);
  assert.equal(a.invalid.find((g) => g.original === 'javascript:alert(1)').count, 2);
});

test('F. protocol-less URLs normalise to https; lookalikes stay keywords', () => {
  assert.equal(classify('www.example.com/path').href, 'https://www.example.com/path');
  assert.equal(classify('example.com/a?b=1#c').href, 'https://example.com/a?b=1#c');
  assert.equal(classify('localhost:3000').href, 'https://localhost:3000/');
  for (const s of ['node.js', 'notes.md', 'main.py', 'e.g', 'Dr.Smith', 'version 2.0', 'user@example.com', 'https: the protocol', 'data: analysis tips', 're:invent'])
    assert.equal(classify(s).kind, 'keyword', s);
});

test('F2. Unicode / IDN domains and keywords', () => {
  const m = classify('münchen.de/straße');
  assert.equal(m.kind, 'url');
  assert.equal(new URL(m.href).hostname, 'xn--mnchen-3ya.de');
  assert.equal(classify('https://例え.jp').kind, 'url');
  assert.equal(classify('नागपुर में दंत चिकित्सक').kind, 'keyword');
  assert.equal(analyze('München\nmünchen').totals.uniqueKeywords, 1);
});

test('G. empty lines, spaces, zero-width characters, CRLF', () => {
  const a = analyze('\r\n  \r\n  a b  \r\n\u200b\r\n\t\r\nA B\r\n');
  assert.equal(a.totals.input, 2);
  assert.equal(a.totals.uniqueKeywords, 1);
  assert.equal(analyze('').totals.input, 0);
  assert.equal(analyze('   \n\n ').entries.length, 0);
});

test('multiple URLs on one line split; keyword commas stay whole', () => {
  assert.equal(analyze('https://a.com https://b.com').totals.uniqueUrls, 2);
  assert.equal(analyze('https://a.com, www.b.com; https://c.com').totals.uniqueUrls, 3);
  assert.equal(analyze('best pizza, near me').totals.uniqueKeywords, 1);
  assert.equal(analyze('https://a.com/?q=1,2').totals.uniqueUrls, 1);
});

test('totals invariant: input = unique + duplicate extras + invalid', () => {
  const a = analyze('a\nA\nb\nhttps://x.com\nx.com\nhttps://\nhttps://\njavascript:1\nzzz');
  const t = a.totals;
  assert.equal(t.input, t.uniqueValid + t.duplicateUrls + t.duplicateKeywords + t.invalid);
});

test('CSV: exact headerless 3-column format, ordered by first appearance', () => {
  const a = analyze([
    'dentist in nagpur', 'https://www.google.com', 'Dentist in Nagpur', 'https://invalid-x.com', 'https://',
    'https://www.google.com', 'dentist in nagpur', 'https://', 'unique one',
  ].join('\n'));
  assert.equal(buildReportCsv(a), [
    'dentist in nagpur,3,duplicate keyword',
    'https://www.google.com,2,duplicate url',
    'https://,2,invalid url',
  ].join('\n'));
});

test('CSV: escapes commas, quotes and newlines; never includes unique valid entries', () => {
  assert.equal(toCsv([['a, "b"', 2, 'duplicate keyword']]), '"a, ""b""",2,duplicate keyword');
  const a = analyze('say "hi", there\nsay "hi", there\nonly once');
  assert.equal(buildReportCsv(a), '"say ""hi"", there",2,duplicate keyword');
  assert.equal(buildReportRows(analyze('x\ny')).length, 0);
  assert.equal(buildReportCsv(analyze('x\ny')), '');
});

test('H. large dataset (5,000 lines) analyses quickly and accurately', () => {
  const lines = [];
  for (let i = 0; i < 1000; i++) lines.push(`keyword ${i}`, `KEYWORD ${i}`, `https://site${i}.com/p`, `site${i}.com/p`, `https://bad${i}`);
  const t0 = Date.now();
  const a = analyze(lines.join('\n'));
  assert.ok(Date.now() - t0 < 1500, 'too slow');
  assert.equal(a.totals.uniqueKeywords, 1000);
  assert.equal(a.totals.uniqueUrls, 1000);
  assert.equal(a.totals.duplicateKeywords, 1000);
  assert.equal(a.totals.duplicateUrls, 1000);
  assert.equal(a.totals.invalid, 1000);
  assert.equal(buildReportRows(a).length, 3000);
});

test('input over the cap is truncated with a visible count', () => {
  const a = analyze(Array.from({ length: 10050 }, (_, i) => `k${i}`).join('\n'));
  assert.equal(a.totals.input, 10000);
  assert.equal(a.ignored, 50);
});

test('verification detector: known pages yes, ordinary pages no', () => {
  assert.ok(detectVerification('https://www.google.com/sorry/index?continue=x', ''));
  assert.ok(detectVerification('https://x.com/', 'Just a moment...'));
  assert.ok(detectVerification('https://x.com/cdn-cgi/challenge-platform/h/b', ''));
  assert.ok(detectVerification('https://x.com/', 'Please verify you are human'));
  assert.equal(detectVerification('https://www.google.com/search?q=pizza', 'pizza - Google Search'), null);
  assert.equal(detectVerification('https://example.com/verify-email', 'Verify your email'), null);
});

/* ───────────── engine tests (I–L) ───────────── */

let previousEngine = null;
async function freshEngine(opts, prestore) {
  // Shut the previous test's engine down first: its timers would otherwise act on this test's mock.
  if (previousEngine && previousEngine.handle) { try { await previousEngine.handle({ type: 'RESET_ALL' }); } catch { /* ignore */ } }
  const m = makeChrome(opts);
  if (prestore) Object.assign(m.store, prestore);
  globalThis.chrome = m.chrome;
  const engine = await import(`../src/engine.js?${Math.random()}`);
  await engine.ready;
  previousEngine = engine;
  return { engine, ...m };
}
const FAST = { delayMs: 0, checkWaitMs: 0, batchSize: 3, batchPauseMs: 0, group: true };
async function begin(engine, store, text, settings = FAST, allowDuplicates = false) {
  const analysis = analyze(text);
  store.analysis = analysis;
  const res = await engine.handle({ type: 'START', analysisId: analysis.id, settings, allowDuplicates });
  return { analysis, res };
}
const run = (store) => store.run;
const statusIs = (store, s) => store.run?.status === s;

test('opens one tab per unique entry: URLs directly, keywords via Google', async () => {
  const { engine, store, calls } = await freshEngine();
  const { res } = await begin(engine, store, 'github.com\nBest Pizza\nbest pizza\nhttps://GitHub.com/\njavascript:alert(1)\nhttps://\ndentist in nagpur');
  assert.ok(res.ok);
  await until(() => statusIs(store, 'done'));
  assert.deepEqual(calls.created, [
    'https://github.com/',
    'https://www.google.com/search?q=Best+Pizza',
    'https://www.google.com/search?q=dentist+in+nagpur',
  ]);
  const s = runStats(run(store));
  assert.deepEqual([s.total, s.created, s.createFailed, s.remaining], [3, 3, 0, 0]);
});

test('I. tab creation failures are recorded; one manual retry only; never infinite', async () => {
  let fail = true;
  const { engine, store, calls } = await freshEngine({ failWhen: (u) => fail && u.includes('bad.example') });
  await begin(engine, store, 'https://a.com\nhttps://bad.example.com\nhttps://c.com');
  await until(() => statusIs(store, 'done'));
  let s = runStats(run(store));
  assert.deepEqual([s.created, s.createFailed], [2, 1]);
  assert.match(run(store).items[1].error, /cannot be created/);
  fail = false;
  assert.ok((await engine.handle({ type: 'RETRY_FAILED' })).ok);
  await until(() => statusIs(store, 'done'));
  s = runStats(run(store));
  assert.deepEqual([s.created, s.createFailed], [3, 0]);
  assert.equal(calls.created.filter((u) => u === 'https://bad.example.com/').length, 1);
  // a second retry has nothing to do
  assert.equal((await engine.handle({ type: 'RETRY_FAILED' })).ok, false);
});

test('I2. five consecutive failures pause the run instead of hammering Chrome', async () => {
  const { engine, store } = await freshEngine({ failWhen: () => true });
  await begin(engine, store, Array.from({ length: 12 }, (_, i) => `https://s${i}.com`).join('\n'));
  await until(() => statusIs(store, 'paused'));
  const s = runStats(run(store));
  assert.equal(s.createFailed, 5);
  assert.equal(s.remaining, 7);
  assert.match(run(store).message, /in a row/);
});

test('J. CAPTCHA detected → pause, notify, never bypass; resume only after manual completion', async () => {
  const { engine, store, calls, navigate, tabFor } = await freshEngine();
  await begin(engine, store, Array.from({ length: 9 }, (_, i) => `https://s${i}.com`).join('\n'), { delayMs: 30, checkWaitMs: 0, batchSize: 3, batchPauseMs: 0, group: false });
  await until(() => calls.created.length >= 2);
  const t = tabFor('https://s1.com/');
  await navigate(engine, t.id, { title: 'Just a moment...', url: 'https://s1.com/', status: 'complete' });
  await until(() => statusIs(store, 'waiting_verification'));
  const opened = calls.created.length;
  await sleep(150);
  assert.equal(calls.created.length, opened, 'must not open more tabs while verification is pending');
  assert.equal(calls.notifications.length, 1);
  assert.equal(runStats(run(store)).verification, 1);
  assert.ok(runStats(run(store)).remaining > 0);

  let r = await engine.handle({ type: 'RESUME' });                 // page still shows the check
  assert.equal(r.ok, false); assert.equal(r.stillBlocked, true);
  assert.ok(statusIs(store, 'waiting_verification'));

  await navigate(engine, t.id, { title: 'Real page', url: 'https://s1.com/home', status: 'complete' }); // user solved it
  r = await engine.handle({ type: 'RESUME' });
  assert.ok(r.ok);
  await until(() => statusIs(store, 'done'));
  assert.equal(calls.created.length, 9);
  assert.equal(new Set(calls.created).size, 9);
  assert.equal(run(store).items[1].status, 'loaded');
});

test('J2. forced resume continues without re-pausing on the same tab', async () => {
  const { engine, store, calls, navigate, tabFor } = await freshEngine();
  await begin(engine, store, Array.from({ length: 6 }, (_, i) => `https://s${i}.com`).join('\n'), { delayMs: 30, checkWaitMs: 0, batchSize: 2, batchPauseMs: 0, group: false });
  await until(() => calls.created.length >= 1);
  const t = tabFor('https://s0.com/');
  await navigate(engine, t.id, { title: 'Attention Required! | Cloudflare', url: 'https://s0.com/', status: 'complete' });
  await until(() => statusIs(store, 'waiting_verification'));
  assert.ok((await engine.handle({ type: 'RESUME', force: true })).ok);
  await navigate(engine, t.id, { title: 'Attention Required! | Cloudflare', url: 'https://s0.com/', status: 'complete' });
  await until(() => statusIs(store, 'done'));
  assert.equal(calls.created.length, 6);
});

test('navigation failure and page load are told apart from tab creation', async () => {
  const { engine, store, navigate, tabFor } = await freshEngine();
  await begin(engine, store, 'https://ok.com\nhttps://dead.invalid-host.com\nhttps://slow.com');
  await until(() => statusIs(store, 'done'));
  await navigate(engine, tabFor('https://ok.com/').id, { url: 'https://ok.com/', title: 'OK', status: 'complete' });
  await navigate(engine, tabFor('https://dead.invalid-host.com/').id, { url: 'chrome-error://chromewebdata/', title: 'dead', status: 'complete' });
  const s = runStats(run(store));
  assert.deepEqual([s.created, s.loaded, s.navFailed], [3, 1, 1]);
  assert.equal(run(store).items[2].status, 'created');       // still loading: not counted as loaded
});

test('K. repeated processing attempts: double click, busy run, re-run of same batch', async () => {
  const { engine, store, calls } = await freshEngine();
  const analysis = analyze(Array.from({ length: 8 }, (_, i) => `https://s${i}.com`).join('\n'));
  store.analysis = analysis;
  const settings = { delayMs: 20, checkWaitMs: 0, batchSize: 4, batchPauseMs: 0, group: false };
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => engine.handle({ type: 'START', analysisId: analysis.id, settings })));
  assert.equal([a, b, c].filter((r) => r.ok).length, 1, 'exactly one start may succeed');
  await until(() => statusIs(store, 'done'));
  assert.equal(calls.created.length, 8);
  const again = await engine.handle({ type: 'START', analysisId: analysis.id, settings });
  assert.equal(again.ok, false);
  assert.equal(calls.created.length, 8, 'duplicates are never opened twice per batch');
  const stale = await engine.handle({ type: 'START', analysisId: 'nope', settings });
  assert.equal(stale.ok, false);
});

test('pause, resume and cancel', async () => {
  const { engine, store, calls } = await freshEngine();
  await begin(engine, store, Array.from({ length: 20 }, (_, i) => `https://s${i}.com`).join('\n'), { delayMs: 25, checkWaitMs: 0, batchSize: 50, batchPauseMs: 0, group: false });
  await until(() => calls.created.length >= 3);
  assert.ok((await engine.handle({ type: 'PAUSE' })).ok);
  await sleep(80);
  const n = calls.created.length;
  await sleep(120);
  assert.equal(calls.created.length, n, 'no tabs while paused');
  assert.ok((await engine.handle({ type: 'RESUME' })).ok);
  await until(() => calls.created.length >= n + 3);
  assert.ok((await engine.handle({ type: 'CANCEL' })).ok);
  await sleep(100);
  const m = calls.created.length;
  await sleep(120);
  assert.equal(calls.created.length, m);
  assert.ok(statusIs(store, 'cancelled'));
  const s = runStats(run(store));
  assert.equal(s.created + s.remaining, 20);
  assert.ok(s.remaining > 0);
});

test('L. popup closed/reopened: state persists; worker restart resumes without duplicates', async () => {
  const first = await freshEngine();
  const urls = Array.from({ length: 12 }, (_, i) => `https://s${i}.com`);
  await begin(first.engine, first.store, urls.join('\n'), { delayMs: 25, checkWaitMs: 0, batchSize: 50, batchPauseMs: 0, group: false });
  await until(() => first.calls.created.length >= 4);
  await first.engine.handle({ type: 'PAUSE' });
  await sleep(60);
  // simulate the service worker being killed and started again with the same storage
  const snapshot = structuredClone(first.store);
  snapshot.run.status = 'running';                       // it was running when the worker died
  const openedBefore = first.calls.created.length;
  const second = await freshEngine({}, snapshot);
  await second.engine.resumeIfNeeded();
  await until(() => statusIs(second.store, 'done'));
  const total = [...first.calls.created, ...second.calls.created];
  assert.equal(second.calls.created.length, 12 - openedBefore);
  assert.equal(new Set(total).size, 12, 'every entry opened exactly once overall');
});

test('L2. an item caught mid-creation by a worker restart is never silently re-opened', async () => {
  const snapshot = {};
  const analysis = analyze('https://a.com\nhttps://b.com');
  snapshot.analysis = analysis;
  snapshot.runList = [{ type: 'url', label: 'https://a.com', url: 'https://a.com/', line: 1 }, { type: 'url', label: 'https://b.com', url: 'https://b.com/', line: 2 }];
  snapshot.run = { runId: 'x', analysisId: analysis.id, status: 'running', settings: { ...FAST, group: false }, message: '', batchCount: 0, queue: [1], grouped: false,
    items: [
      { status: 'opening', attempts: 1, tabId: null, verifyActive: false, verifyFlagged: false },
      { status: 'pending', attempts: 0, tabId: null, verifyActive: false, verifyFlagged: false },
    ] };
  const { engine, store, calls } = await freshEngine({}, snapshot);
  await engine.resumeIfNeeded();
  await until(() => statusIs(store, 'done'));
  assert.deepEqual(calls.created, ['https://b.com/']);       // b opens once; ambiguous a is NOT guessed/re-opened
  assert.equal(run(store).items[0].status, 'create_failed');
  assert.match(run(store).items[0].error, /Interrupted/);
});

test('reset clears the run and allows a new batch of identical text', async () => {
  const { engine, store, calls } = await freshEngine();
  const text = 'https://a.com\nhttps://b.com';
  await begin(engine, store, text);
  await until(() => statusIs(store, 'done'));
  assert.ok((await engine.handle({ type: 'RESET' })).ok);
  assert.equal(store.run, undefined);
  const { res } = await begin(engine, store, text);
  assert.ok(res.ok);
  await until(() => statusIs(store, 'done'));
  assert.equal(calls.created.length, 4);
});

test('H2. 500 unique entries open exactly once each with accurate counters', async () => {
  const { engine, store, calls } = await freshEngine();
  const lines = [];
  for (let i = 0; i < 250; i++) lines.push(`https://s${i}.com`, `kw ${i}`, `KW ${i}`);
  await begin(engine, store, lines.join('\n'), { delayMs: 0, checkWaitMs: 0, batchSize: 50, batchPauseMs: 0, group: true });
  await until(() => statusIs(store, 'done'), 15000);
  assert.equal(calls.created.length, 500);
  assert.equal(new Set(calls.created).size, 500);
  const s = runStats(run(store));
  assert.deepEqual([s.total, s.created, s.remaining, s.createFailed], [500, 500, 0, 0]);
});


/* ───────────── v3: Allow Duplicates, TSV, CAPTCHA resume order, persistence, speed ───────────── */

test('TSV: real tab characters, exact 3-column format, no header/summary', () => {
  const a = analyze(['dentist in nagpur', 'https://www.google.com', 'dentist in nagpur', 'Dentist in Nagpur', 'https://', 'https://www.google.com',
    'unique', 'root canal treatment nagpur', 'root canal treatment nagpur', 'root canal treatment nagpur', 'root canal treatment nagpur', 'https://'].join('\n'));
  const tsv = buildReportTsv(a);
  assert.equal(tsv, [
    'dentist in nagpur\t3\tduplicate keyword',
    'https://www.google.com\t2\tduplicate url',
    'https://\t2\tinvalid url',
    'root canal treatment nagpur\t4\tduplicate keyword',
  ].join('\n'));
  for (const line of tsv.split('\n')) assert.equal(line.split('\t').length, 3);
  assert.ok(!tsv.includes(','.repeat(2)));
  assert.equal(buildReportTsv(analyze('a\nb')), '');
});

test('TSV: quoting only when needed so Sheets/Excel restore the original text', () => {
  assert.equal(toTsv([['plain, with comma', 1, 'invalid url']]), 'plain, with comma\t1\tinvalid url');   // commas are NOT quoted
  assert.equal(toTsv([['say "hi"', 2, 'duplicate keyword']]), '"say ""hi"""\t2\tduplicate keyword');
  assert.equal(toTsv([['a\tb', 2, 'duplicate keyword']]), '"a\tb"\t2\tduplicate keyword');
  // simulate a spreadsheet paste parser (RFC-4180 with tab delimiter) and compare to the originals
  const parse = (txt) => { const out = []; let row = [], f = '', q = false;
    for (let i = 0; i < txt.length; i++) { const c = txt[i];
      if (q) { if (c === '"' && txt[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
      else if (c === '"' && f === '') q = true; else if (c === '\t') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); out.push(row); row = []; f = ''; } else f += c; }
    row.push(f); out.push(row); return out; };
  const rows = [['say "hi" x', 2, 'duplicate keyword'], ['a\tb', 3, 'duplicate keyword'], ['https://x.com/?a=1,2', 2, 'duplicate url']];
  assert.deepEqual(parse(toTsv(rows)), rows.map((r) => r.map(String)));
});

test('CSV download format is unchanged (comma separated)', () => {
  const a = analyze('dentist in nagpur\ndentist in nagpur\nhttps://');
  assert.equal(buildReportCsv(a), 'dentist in nagpur,2,duplicate keyword\nhttps://,1,invalid url');
});

test('Allow Duplicates OFF/ON: open list, order, own text per occurrence, statistics', () => {
  const a = analyze('Best Pizza\nhttps://X.com\nbest pizza\nhttps://x.com/\nzebra\nbad://\nBEST PIZZA');
  assert.equal(a.totals.uniqueValid, 3);
  assert.equal(a.totals.validOccurrences, 6);
  assert.deepEqual(buildOpenList(a, false).map((x) => x.label), ['Best Pizza', 'https://X.com', 'zebra']);
  const on = buildOpenList(a, true);
  assert.deepEqual(on.map((x) => x.label), ['Best Pizza', 'https://X.com', 'best pizza', 'https://x.com/', 'zebra', 'BEST PIZZA']);
  assert.deepEqual(on.map((x) => x.line), [1, 2, 3, 4, 5, 7]);                    // original input order
  assert.equal(on.filter((x) => x.type === 'url').every((x) => x.url === 'https://x.com/'), true);
  // duplicates are still recorded and invalid entries stay invalid in both modes
  assert.equal(buildReportCsv(a), 'Best Pizza,3,duplicate keyword\nhttps://X.com,2,duplicate url\nbad://,1,invalid url');
});

test('Allow Duplicates ON opens every valid occurrence once, in order, each with its own search text', async () => {
  const { engine, store, calls } = await freshEngine();
  const { res } = await begin(engine, store, 'Pizza\nhttps://a.com\npizza\nhttps://A.com/\nbad://\nPIZZA', FAST, true);
  assert.ok(res.ok);
  await until(() => statusIs(store, 'done'));
  assert.deepEqual(calls.created, [
    'https://www.google.com/search?q=Pizza', 'https://a.com/', 'https://www.google.com/search?q=pizza',
    'https://a.com/', 'https://www.google.com/search?q=PIZZA',
  ]);
  assert.equal(run(store).allowDuplicates, true);
  assert.equal(runStats(run(store)).total, 5);
});

test('Allow Duplicates OFF (default) skips duplicates', async () => {
  const { engine, store, calls } = await freshEngine();
  await begin(engine, store, 'Pizza\nhttps://a.com\npizza\nhttps://A.com/');
  await until(() => statusIs(store, 'done'));
  assert.equal(calls.created.length, 2);
  assert.equal(run(store).allowDuplicates, false);
});

test('CAPTCHA resume: continues from first unprocessed entry, same order, nothing reopened or skipped', async () => {
  const { engine, store, calls, navigate, tabFor } = await freshEngine();
  const text = Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? `kw ${i}` : `https://s${i}.com`)).join('\n') + '\nkw 0\nhttps://s1.com';
  await begin(engine, store, text, { delayMs: 20, checkWaitMs: 0, batchSize: 4, batchPauseMs: 0, group: false }, true);
  await until(() => calls.created.length >= 5);
  const flaggedUrl = calls.created[4];
  await navigate(engine, tabFor(flaggedUrl).id, { title: 'Just a moment...', url: flaggedUrl, status: 'complete' });
  await until(() => statusIs(store, 'waiting_verification'));
  assert.equal(run(store).messageKind, 'verification');
  assert.match(run(store).message, /^Automation has been paused\. Please switch to the verification tab/);
  assert.match(run(store).message, /Processing resumes automatically as soon as it is solved\.$/);
  assert.match(calls.notifications[0].title, /CAPTCHA \/ Verification Detected/);
  const frozen = calls.created.length;
  const snapshot = run(store).items.map((i) => [i.status, i.tabId]);
  await sleep(120);
  assert.equal(calls.created.length, frozen);
  await navigate(engine, tabFor(flaggedUrl).id, { title: 'ok', url: flaggedUrl + 'home', status: 'complete' });
  const [r1, r2] = await Promise.all([engine.handle({ type: 'RESUME' }), engine.handle({ type: 'RESUME' })]);   // double click
  assert.equal([r1, r2].filter((r) => r.ok).length, 1, 'resume must not execute twice');
  await until(() => statusIs(store, 'done'));
  const expected = buildOpenList(analyze(text), true).map((x) => (x.type === 'url' ? x.url : `https://www.google.com/search?q=${encodeURIComponent(x.label).replace(/%20/g, '+')}`));
  assert.deepEqual(calls.created, expected);
  assert.equal(snapshot.slice(0, frozen).every((s, i) => run(store).items[i].tabId === s[1]), true);
});

test('page check: the next tab does not open while the previous page is still being checked', async () => {
  const { engine, store, calls, navigate, tabFor } = await freshEngine();
  await begin(engine, store, 'https://a.com\nhttps://b.com\nhttps://c.com', { delayMs: 0, checkWaitMs: 600, batchSize: 50, batchPauseMs: 0, group: false });
  await until(() => calls.created.length === 1);
  await sleep(150);
  assert.equal(calls.created.length, 1, 'waits for the first page before opening the second');
  await navigate(engine, tabFor('https://a.com/').id, { title: 'Just a moment...', url: 'https://a.com/', status: 'loading' });
  await until(() => statusIs(store, 'waiting_verification'));
  await sleep(150);
  assert.equal(calls.created.length, 1, 'CAPTCHA seen before any further tab opened');
});

test('page check ends early once the page has loaded (adds no extra delay)', async () => {
  const { engine, store, calls, navigate, tabFor } = await freshEngine();
  await begin(engine, store, 'https://a.com\nhttps://b.com', { delayMs: 0, checkWaitMs: 3000, batchSize: 50, batchPauseMs: 0, group: false });
  await until(() => calls.created.length === 1);
  const t0 = Date.now();
  await navigate(engine, tabFor('https://a.com/').id, { title: 'A', url: 'https://a.com/', status: 'complete' });
  await until(() => calls.created.length === 2);
  assert.ok(Date.now() - t0 < 400);
});

test('the "opening" marker is already persisted when Chrome is asked to create the tab', async () => {
  const seen = [];
  const { engine, store } = await freshEngine({ onCreate: (url, st) => seen.push(st.run.items[st.runList.findIndex((e) => e.url === url)].status) });
  await begin(engine, store, 'https://a.com\nhttps://b.com\nkw');
  await until(() => statusIs(store, 'done'));
  assert.deepEqual(seen, ['opening', 'opening', 'opening']);
});

test('speed: analysing 10,000 mixed lines takes well under a second', () => {
  const lines = [];
  for (let i = 0; i < 2500; i++) lines.push(`kw ${i}`, `KW ${i}`, `https://example.com/p/${i}?q=${'x'.repeat(40)}`, `bad${i}://`);
  const t0 = performance.now();
  const a = analyze(lines.join('\n'));
  const ms = performance.now() - t0;
  assert.ok(ms < 800, `took ${ms}ms`);
  assert.equal(a.totals.input, 10000);
});

test('very long URLs (5,000+ chars) are preserved exactly and never truncated', () => {
  const long = 'https://example.com/path?' + Array.from({ length: 400 }, (_, i) => `param${i}=value${i}`).join('&');
  assert.ok(long.length > 5000);
  const a = analyze(long + '\n' + long);
  assert.equal(a.entries[0].original, long);
  assert.equal(a.totals.duplicateUrls, 1);
  assert.equal(buildReportRows(a)[0][0], long);
});

/* ───────────── v4: window pinning, automatic CAPTCHA resume, factory reset, no tab groups ───────────── */

test('tabs open in the window the run started from (e.g. Incognito), not the focused one', async () => {
  const { engine, store, calls, tabs } = await freshEngine();
  const text = Array.from({ length: 8 }, (_, i) => `https://w${i}.com`).join('\n');
  const analysis = analyze(text); store.analysis = analysis;
  const r = await engine.handle({ type: 'START', analysisId: analysis.id, settings: { ...FAST }, allowDuplicates: false, windowId: 77 });
  assert.ok(r.ok);
  await until(() => statusIs(store, 'done'));
  assert.equal([...tabs.values()].length, 8);
  assert.ok([...tabs.values()].every((t) => t.windowId === 77), 'every tab must be in window 77');
});

test('if the start window is closed the run pauses; nothing opens elsewhere and no entry is lost', async () => {
  const { engine, store, calls, tabs, closeWindow } = await freshEngine();
  const analysis = analyze(Array.from({ length: 12 }, (_, i) => `https://w${i}.com`).join('\n')); store.analysis = analysis;
  await engine.handle({ type: 'START', analysisId: analysis.id, settings: { delayMs: 25, checkWaitMs: 0, batchSize: 50, batchPauseMs: 0 }, windowId: 77 });
  await until(() => calls.created.length >= 3);
  closeWindow(77);
  await until(() => statusIs(store, 'paused'));
  const opened = calls.created.length;
  assert.match(run(store).message, /window/i);
  await sleep(150);
  assert.equal(calls.created.length, opened);
  assert.ok([...tabs.values()].every((t) => t.windowId === 77), 'no tab may leak into another window');
  const s = runStats(run(store));
  assert.equal(s.created + s.remaining + s.createFailed, 12, 'every entry is still accounted for');
  assert.equal(s.createFailed, 0, 'the entry that hit the closed window stays queued');
});

test('CAPTCHA solved → processing resumes by itself, in order, without clicking Resume', async () => {
  const { engine, store, calls, navigate, tabFor } = await freshEngine();
  const urls = Array.from({ length: 9 }, (_, i) => `https://a${i}.com/`);
  await begin(engine, store, urls.join('\n'), { delayMs: 20, checkWaitMs: 0, batchSize: 3, batchPauseMs: 0 });
  await until(() => calls.created.length >= 4);
  const t = tabFor(urls[3]);
  await navigate(engine, t.id, { title: 'Just a moment...', url: urls[3], status: 'complete' });
  await until(() => statusIs(store, 'waiting_verification'));
  const frozen = calls.created.length;
  await sleep(1800);                                                         // challenge still showing → must NOT auto-resume
  assert.ok(statusIs(store, 'waiting_verification'));
  assert.equal(calls.created.length, frozen);
  await navigate(engine, t.id, { title: 'Results', url: urls[3] + 'ok', status: 'complete' });   // user solved it
  await until(() => statusIs(store, 'done'), 6000);                          // no RESUME message was sent
  assert.deepEqual(calls.created, urls);                                      // order kept, nothing reopened, nothing skipped
});

test('closing the verification tab without solving also lets the run continue', async () => {
  const { engine, store, calls, navigate, tabFor, close } = await freshEngine();
  await begin(engine, store, Array.from({ length: 6 }, (_, i) => `https://z${i}.com`).join('\n'), { delayMs: 20, checkWaitMs: 0, batchSize: 3, batchPauseMs: 0 });
  await until(() => calls.created.length >= 2);
  const t = tabFor('https://z1.com/');
  await navigate(engine, t.id, { title: 'Just a moment...', url: 'https://z1.com/', status: 'complete' });
  await until(() => statusIs(store, 'waiting_verification'));
  await close(engine, t.id);
  await until(() => statusIs(store, 'done'), 6000);
  assert.equal(calls.created.length, 6);
});

test('Reset (factory reset) stops the run and erases ALL extension data', async () => {
  const { engine, store, calls } = await freshEngine();
  store.settings = { v: 4, allowDuplicates: true, delayMs: 999 };
  store.draft = 'some pasted text';
  await begin(engine, store, Array.from({ length: 30 }, (_, i) => `https://r${i}.com`).join('\n'), { delayMs: 30, checkWaitMs: 0, batchSize: 50, batchPauseMs: 0 });
  await until(() => calls.created.length >= 3);
  assert.ok((await engine.handle({ type: 'RESET_ALL' })).ok);
  assert.deepEqual(Object.keys(store), [], 'storage must be completely empty');
  const n = calls.created.length;
  await sleep(200);
  assert.equal(calls.created.length, n, 'no tab opens after a reset');
  assert.deepEqual(Object.keys(store), [], 'nothing is written back after the reset');
  const again = await engine.handle({ type: 'START', analysisId: 'x', settings: FAST });
  assert.equal(again.ok, false);
});

test('Clear All (RESET) keeps settings but removes run data', async () => {
  const { engine, store } = await freshEngine();
  store.settings = { v: 4, allowDuplicates: true };
  await begin(engine, store, 'https://a.com');
  await until(() => statusIs(store, 'done'));
  await engine.handle({ type: 'RESET' });
  assert.equal(store.run, undefined); assert.equal(store.runList, undefined);
  assert.deepEqual(store.settings, { v: 4, allowDuplicates: true });
});

test('no tab grouping: engine never calls the tab-group API', async () => {
  const { engine, store, calls } = await freshEngine();
  await begin(engine, store, 'https://a.com\nhttps://b.com\nhttps://c.com');
  await until(() => statusIs(store, 'done'));
  assert.equal(calls.groups.length, 0);
});

for (const [name, fn] of tests) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue;
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
