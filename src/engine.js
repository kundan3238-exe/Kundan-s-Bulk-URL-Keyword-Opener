// Background engine: tab manager + navigation monitor.
// All state lives in one "run" record that is persisted to chrome.storage.local, so the popup
// can close/reopen and the service worker can be restarted without losing progress.
import { DEFAULT_SETTINGS, GOOGLE_SEARCH, VERIFY_TITLE, VERIFY_MESSAGE, AUTO_RESUME_DELAY_MS } from './constants.js';
import { buildOpenList } from './dedupe.js';
import { detectVerification } from './verification.js';
import { ACTIVE_STATES } from './stats.js';

const ACTIVE = new Set(ACTIVE_STATES);
const MAX_ATTEMPTS = 2;                   // initial try + at most one manual retry
const MAX_CONSECUTIVE_FAILURES = 5;       // then pause instead of hammering Chrome

let state = null;                         // the run record (mutable status only; small, rewritten often)
let list = [];                            // immutable per-entry data {type,label,url,line}; stored once under "runList"
let tabMap = new Map();                   // tabId -> item
let loopActive = false;
let starting = false;
let wakeSleep = null;
let saving = null;
let dirty = false;
let failureStreak = 0;
let autoTimer = null;

export const ready = load();

/* ───────────── persistence ───────────── */

async function load() {
  try {
    const { run, runList } = await chrome.storage.local.get(['run', 'runList']);
    state = run || null;
    list = Array.isArray(runList) ? runList : [];
    if (state && list.length !== state.items.length) { state = null; list = []; }   // inconsistent: drop rather than guess
    if (state) {
      for (const it of state.items) {
        if (it.status === 'opening') {   // worker died mid-creation: never guess, never double-open
          it.status = 'create_failed';
          it.error = 'Interrupted before Chrome confirmed the tab. Not retried automatically to avoid duplicates.';
        }
        if (it.tabId != null && !it.closed) tabMap.set(it.tabId, it);
      }
    }
  } catch (e) {
    console.error('Could not restore run state', e);
    state = null;
  }
}

function commit() {
  if (state) state.updatedAt = Date.now();
  refreshBadge();
  dirty = true;
  if (!saving) {
    saving = (async () => {
      try {
        while (dirty) { dirty = false; if (state) await chrome.storage.local.set({ run: state }); }
      } catch (e) { console.error('Could not save run state', e); }
      finally { saving = null; }
    })();
  }
  return saving;
}

function refreshBadge() {
  try {
    let text = '', color = '#1f4fd8';
    if (state?.status === 'running') text = state.queue.length > 999 ? '999+' : String(state.queue.length || '');
    else if (state?.status === 'paused') { text = 'II'; color = '#667085'; }
    else if (state?.status === 'waiting_verification') { text = '!'; color = '#a55b00'; }
    chrome.action.setBadgeText({ text });
    chrome.action.setBadgeBackgroundColor({ color });
  } catch { /* badge is cosmetic */ }
}

/* ───────────── helpers ───────────── */

const err = (error, extra = {}) => ({ ok: false, error, ...extra });

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { wakeSleep = null; resolve(); }, ms);
    wakeSleep = () => { clearTimeout(t); wakeSleep = null; resolve(); };
  });
}
const wake = () => wakeSleep && wakeSleep();

export function clampSettings(input = {}) {
  const n = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; };
  return {
    delayMs: n(input.delayMs, 0, 10000, DEFAULT_SETTINGS.delayMs),
    checkWaitMs: n(input.checkWaitMs, 0, 5000, DEFAULT_SETTINGS.checkWaitMs),
    batchSize: n(input.batchSize, 1, 50, DEFAULT_SETTINGS.batchSize),
    batchPauseMs: n(input.batchPauseMs, 0, 60000, DEFAULT_SETTINGS.batchPauseMs),
  };   // allowDuplicates is a per-run option, not a pacing setting
}

export function googleSearchUrl(keyword) {
  const u = new URL(GOOGLE_SEARCH);
  u.searchParams.set('q', keyword);
  return u.href;
}

const friendly = (e) => (e && e.message ? e.message : 'Chrome refused to create the tab');

/* ───────────── navigation monitor ───────────── */

// Updates one item from a tab snapshot. Returns true when anything changed.
function evaluate(it, tab) {
  if (!tab) return false;
  const url = tab.url || tab.pendingUrl || '';
  const title = tab.title || '';
  const before = `${it.status}|${it.verifyActive}|${it.verifyFlagged}`;
  const reason = detectVerification(url, title);

  if (reason && !it.verifyAcknowledged) {
    if (!it.verifyActive) {
      it.verifyActive = true;
      it.verifyFlagged = true;
      it.verifyReason = reason;
      onVerification(it);
    }
  } else {
    if (it.verifyActive) { it.verifyActive = false; it.verified = true; }
    if (url.startsWith('chrome-error://')) {
      it.status = 'nav_failed';
      it.error = 'The page could not be loaded (network, DNS or server error).';
    } else if (tab.status === 'complete' && url && url !== 'about:blank') {
      it.status = 'loaded';
      it.error = '';
    }
  }
  return before !== `${it.status}|${it.verifyActive}|${it.verifyFlagged}`;
}

function onVerification(it) {
  state.message = VERIFY_MESSAGE;
  state.messageKind = 'verification';
  if (state.status === 'running' || state.status === 'paused') {
    state.status = 'waiting_verification';       // stop opening further tabs
    wake();
  }
  try {
    chrome.notifications.create('verification-needed', {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: VERIFY_TITLE,
      message: VERIFY_MESSAGE,
      priority: 2,
    });
  } catch { /* notification is best-effort */ }
}

// After the user solves a CAPTCHA the tab leaves the challenge page. Once no tab looks like a check any more
// (and that stays true for a moment) the queue continues by itself, from the first unprocessed entry.
function scheduleAutoResume() {
  clearTimeout(autoTimer);
  autoTimer = null;
  if (!state || state.status !== 'waiting_verification' || state.items.some((i) => i.verifyActive)) return;
  autoTimer = setTimeout(async () => {
    autoTimer = null;
    if (!state || state.status !== 'waiting_verification') return;
    await reconcile();                                                // re-read the live tabs before trusting it
    if (!state || state.status !== 'waiting_verification' || state.items.some((i) => i.verifyActive)) return;
    failureStreak = 0;
    state.status = 'running';
    state.message = '';
    state.messageKind = '';
    commit();
    runLoop();
  }, AUTO_RESUME_DELAY_MS);
}

export async function onTabUpdated(tabId, info, tab) {
  await ready;
  const it = tabMap.get(tabId);
  if (!it || !state) return;
  if (info.status === undefined && info.url === undefined && info.title === undefined) return;
  if (evaluate(it, tab)) { commit(); scheduleAutoResume(); }
}

export async function onTabRemoved(tabId) {
  await ready;
  const it = tabMap.get(tabId);
  if (!it || !state) return;
  it.closed = true;
  it.verifyActive = false;
  tabMap.delete(tabId);
  commit();
  scheduleAutoResume();                                                // closing the check tab also counts
}

// Re-reads live tabs to catch events that fired before we knew the tab id.
async function reconcile() {
  if (!state) return;
  const targets = state.items.filter((i) => i.tabId != null && !i.closed && (i.status === 'created' || i.verifyActive));
  await Promise.all(targets.map(async (it) => {
    try { evaluate(it, await chrome.tabs.get(it.tabId)); }
    catch { it.closed = true; it.verifyActive = false; tabMap.delete(it.tabId); }
  }));
  commit();
}

/* ───────────── tab manager ───────────── */

async function openItem(idx) {
  const it = state.items[idx];
  it.status = 'opening';
  it.attempts = (it.attempts || 0) + 1;
  it.error = '';
  await commit();             // the "opening" marker is on disk BEFORE Chrome is asked, so a restart can never double-open
  if (!state || state.items[idx] !== it) return;
  try {
    const opts = { url: list[idx].url, active: false };
    if (state.windowId != null) opts.windowId = state.windowId;        // always the window the run was started in
    const tab = await chrome.tabs.create(opts);
    if (!state || state.items[idx] !== it) return;           // run was reset meanwhile
    it.tabId = tab.id;
    it.status = 'created';
    tabMap.set(tab.id, it);
    failureStreak = 0;
    evaluate(it, tab);
    commit();
    try { evaluate(it, await chrome.tabs.get(tab.id)); } catch { /* tab already gone */ }
    return await settle(it);
  } catch (e) {
    if (!state || state.items[idx] !== it) return;
    if (/no window|window .*(closed|not found)/i.test(friendly(e))) {         // the start window was closed
      it.status = 'pending';
      it.attempts = Math.max(0, it.attempts - 1);
      state.queue.unshift(idx);                                                // nothing is lost or skipped
      state.status = 'paused';
      state.message = 'The window this run was started in was closed. Cancel and start again from the window you want.';
      state.messageKind = 'info';
      commit();
      return;
    }
    it.status = 'create_failed';
    it.error = friendly(e);
    failureStreak++;
    if (/no window|window.*(closed|exist|found)/i.test(it.error) && state.status === 'running') {
      state.status = 'paused';                        // never silently fall back to a different window
      state.message = 'The window this run started from was closed. Cancel, or reopen a window and start a new batch.';
      state.messageKind = 'info';
    }
    if (failureStreak >= MAX_CONSECUTIVE_FAILURES && state.status === 'running') {
      state.status = 'paused';
      state.message = `Paused after ${MAX_CONSECUTIVE_FAILURES} tab failures in a row. Check Chrome, then resume.`;
      state.messageKind = 'info';
    }
  }
  commit();
}

// Gives the new page a short, bounded chance to load so a CAPTCHA can be spotted BEFORE the next tab opens.
// Returns the milliseconds spent waiting (it counts towards the inter-tab delay, so it adds no extra time).
async function settle(it) {
  const cap = state?.settings.checkWaitMs || 0;
  const t0 = Date.now();
  while (state && state.status === 'running' && Date.now() - t0 < cap) {
    if (it.status !== 'created' || it.verifyActive || it.closed) break;    // loaded / failed / flagged / closed
    await sleep(Math.min(20, cap - (Date.now() - t0)));
  }
  return Date.now() - t0;
}

async function runLoop() {
  if (loopActive) return;
  loopActive = true;
  try {
    await ready;
    while (state && state.status === 'running' && state.queue.length) {
      const idx = state.queue.shift();
      const waited = (await openItem(idx)) || 0;
      if (!state || state.status !== 'running') return;
      state.batchCount = (state.batchCount || 0) + 1;
      if (!state.queue.length) break;
      const { delayMs, batchSize, batchPauseMs } = state.settings;
      if (state.batchCount >= batchSize) { state.batchCount = 0; commit(); await sleep(Math.max(0, batchPauseMs - waited)); }
      else await sleep(Math.max(0, delayMs - waited));
    }
    if (state && state.status === 'running') await finish();
  } catch (e) {
    console.error(e);
    if (state && state.status === 'running') {
      state.status = 'paused';
      state.message = `Paused after an unexpected error: ${friendly(e)}`;
      commit();
    }
  } finally {
    loopActive = false;
    if (state && state.status === 'running') queueMicrotask(runLoop);   // resumed while exiting
  }
}

async function finish() {
  await sleep(Math.min(state.settings.batchPauseMs, 400));   // let late CAPTCHA pages show up
  if (!state || state.status !== 'running') return;
  await reconcile();
  if (!state || state.status !== 'running') return;
  state.status = 'done';
  if (!state.items.some((i) => i.verifyActive)) state.message = '';
  commit();
}

/* ───────────── commands from the popup ───────────── */

async function start({ analysisId, settings, allowDuplicates, windowId }) {
  if (starting) return err('A start request is already being processed.');
  starting = true;
  try {
    if (state && ACTIVE.has(state.status)) return err('A run is already in progress.');
    const { analysis } = await chrome.storage.local.get('analysis');
    if (!analysis || analysis.id !== analysisId) return err('The input changed. Click Analyze and try again.');
    if (state && state.analysisId === analysisId) return err('This batch was already processed. Edit the input or clear it to start a new batch.');

    const allow = Boolean(allowDuplicates);
    const newList = buildOpenList(analysis, allow).map((e) => ({
      type: e.type, label: e.label, line: e.line,
      url: e.type === 'url' ? e.url : googleSearchUrl(e.label),
    }));                                                         // ordered; built once, never re-parsed
    if (!newList.length) return err('There are no valid entries to open.');
    tabMap = new Map();
    failureStreak = 0;
    clearTimeout(autoTimer); autoTimer = null;
    state = {
      runId: Date.now().toString(36),
      analysisId,
      allowDuplicates: allow,
      windowId: Number.isInteger(windowId) ? windowId : null,
      status: 'running',
      startedAt: Date.now(),
      settings: clampSettings(settings),
      message: '',
      messageKind: '',
      batchCount: 0,
      queue: newList.map((_, i) => i),
      items: newList.map(() => ({
        status: 'pending', attempts: 0, tabId: null, error: '',
        verifyActive: false, verifyFlagged: false,
      })),
    };
    list = newList;
    await chrome.storage.local.set({ runList: list });          // written once; per-tab updates stay small
    commit();
    runLoop();
    return { ok: true };
  } finally { starting = false; }
}

function pause() {
  clearTimeout(autoTimer);
  if (!state || state.status !== 'running') return err('Nothing is running.');
  state.status = 'paused';
  state.message = '';
  state.messageKind = '';
  wake();
  commit();
  return { ok: true };
}

async function resume({ force } = {}) {
  clearTimeout(autoTimer);
  if (!state || !['paused', 'waiting_verification'].includes(state.status)) return err('Nothing to resume.');
  if (state.status === 'waiting_verification') {
    await reconcile();
    if (!state || state.status !== 'waiting_verification') return err('Nothing to resume.');
    const blocked = state.items.filter((i) => i.verifyActive);
    if (blocked.length && !force) {
      return err('A tab still looks like a verification page.', { stillBlocked: true, count: blocked.length });
    }
    blocked.forEach((i) => { i.verifyActive = false; i.verifyAcknowledged = true; });
  }
  if (!state || !['paused', 'waiting_verification'].includes(state.status)) return err('Nothing to resume.');
  failureStreak = 0;
  clearTimeout(autoTimer); autoTimer = null;
  state.status = 'running';
  state.message = '';
  state.messageKind = '';
  commit();
  runLoop();
  return { ok: true };
}

function cancel() {
  clearTimeout(autoTimer);
  if (!state || !ACTIVE.has(state.status)) return err('Nothing to cancel.');
  state.status = 'cancelled';
  state.message = '';
  state.messageKind = '';
  wake();
  commit();
  return { ok: true };
}

function retryFailed() {
  if (!state || state.status !== 'done') return err('Retry is available once a run has finished.');
  const idxs = [];
  state.items.forEach((it, i) => { if (it.status === 'create_failed' && it.attempts < MAX_ATTEMPTS) idxs.push(i); });
  if (!idxs.length) return err('Nothing to retry. Each entry is retried at most once.');
  idxs.forEach((i) => { state.items[i].status = 'pending'; state.queue.push(i); });
  failureStreak = 0;
  state.status = 'running';
  state.message = '';
  state.messageKind = '';
  commit();
  runLoop();
  return { ok: true, count: idxs.length };
}

async function reset() {
  clearTimeout(autoTimer);
  if (state && ACTIVE.has(state.status)) { state.status = 'cancelled'; wake(); }
  state = null;
  tabMap = new Map();
  dirty = false;
  list = [];
  await saving;
  await chrome.storage.local.remove(['run', 'runList']);
  refreshBadge();
  return { ok: true };
}

// Factory reset: stop everything and erase ALL extension data (run, input, report, settings).
async function resetAll() {
  clearTimeout(autoTimer); autoTimer = null;
  if (state && ACTIVE.has(state.status)) { state.status = 'cancelled'; wake(); }
  state = null;
  list = [];
  tabMap = new Map();
  dirty = false;
  failureStreak = 0;
  await saving;
  await chrome.storage.local.clear();
  refreshBadge();
  try { chrome.notifications.clear('verification-needed'); } catch { /* best effort */ }
  return { ok: true };
}

async function focusVerification() {
  await reconcile();
  const it = state?.items.find((i) => i.verifyActive && i.tabId != null && !i.closed);
  if (!it) return err('No verification tab is open.');
  try {
    const tab = await chrome.tabs.update(it.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return { ok: true };
  } catch (e) { return err(friendly(e)); }
}

export async function handle(msg) {
  await ready;
  switch (msg.type) {
    case 'START': return start(msg);
    case 'PAUSE': return pause();
    case 'RESUME': return resume(msg);
    case 'CANCEL': return cancel();
    case 'RETRY_FAILED': return retryFailed();
    case 'RESET': return reset();
    case 'RESET_ALL': return resetAll();
    case 'FOCUS_VERIFY': return focusVerification();
    case 'SYNC': await reconcile(); return { ok: true };
    default: return err('Unknown command.');
  }
}

export async function resumeIfNeeded() {
  await ready;
  refreshBadge();
  if (state?.status === 'running') { commit(); runLoop(); }
  else scheduleAutoResume();
}

export const _debug = { get state() { return state; } };
