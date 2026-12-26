// Popup controller: wires events, keeps state, delegates to pure modules.
import { analyze, hashText, buildOpenList } from './src/dedupe.js';
import { buildReportCsv, buildReportRows, buildReportTsv, toTsv } from './src/report.js';
import { runStats, isActive, retryableCount } from './src/stats.js';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, CONFIRM_ABOVE } from './src/constants.js';
import {
  DET_TILES, buildTiles, setTiles, setLabel, detailRows, describeRun, el,
} from './src/ui.js';

const $ = (id) => document.getElementById(id);
const IS_TAB = new URLSearchParams(location.search).has('tab');
if (IS_TAB) { document.documentElement.classList.add('tab'); $('expandBtn').hidden = true; }

const S = {
  analysis: null,
  analysisText: null,
  run: null,
  settings: { ...DEFAULT_SETTINGS },
  starting: false,
  notice: null,
  forceHint: false,         // user must confirm manually when the tab still looks like a CAPTCHA
  listAt: 0,
};

const detTiles = buildTiles($('detStats'), DET_TILES);
const MAX_ROWS = 300;

/* ───────────── messaging ───────────── */

async function send(type, extra = {}) {
  try {
    const res = await chrome.runtime.sendMessage({ target: 'engine', type, ...extra });
    return res || { ok: false, error: 'No response from the background worker.' };
  } catch (e) {
    return { ok: false, error: e?.message || 'Could not reach the background worker.' };
  }
}

let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2400);
}

/* ───────────── analysis ───────────── */

let draftTimer;
function saveDraft() { chrome.storage.local.set({ draft: $('input').value }); }

async function runAnalysis() {
  if (isActive(S.run)) return;
  const text = $('input').value;
  S.notice = null;

  if (!text.trim()) {
    S.analysis = null;
    S.analysisText = '';
    await chrome.storage.local.remove('analysis');
    return render();
  }
  if (text === S.analysisText && S.analysis) return render();   // unchanged: keep the same batch identity
  S.analysis = analyze(text);
  S.analysisText = text;
  await chrome.storage.local.set({ analysis: S.analysis, draft: text });
  render();
}

/* ───────────── rendering ───────────── */

let raf = 0;
let listTimer = 0;
function render() { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); }

function currentMode() { return isActive(S.run) ? Boolean(S.run.allowDuplicates) : Boolean(S.settings.allowDuplicates); }

function draw() {
  const a = S.analysis;
  const run = S.run && a && S.run.analysisId === a.id ? S.run : null;   // only the run belonging to this analysis
  const active = isActive(S.run);
  const stats = runStats(S.run);
  const allow = currentMode();

  // input panel
  $('input').readOnly = active;
  $('inputHint').textContent = a
    ? `${a.totals.input} ${a.totals.input === 1 ? 'entry' : 'entries'} detected`
    : '0 entries';
  const notice = S.notice || (a?.ignored ? {
    text: `Only the first ${a.totals.input.toLocaleString()} entries were analysed. ${a.ignored.toLocaleString()} more were ignored. Split the input to process them.`, kind: 'warn',
  } : a && !a.totals.uniqueValid && a.totals.invalid ? {
    text: 'No valid entries to open. Check the invalid list below.', kind: 'warn',
  } : null);
  $('notice').hidden = !notice;
  if (notice) { $('notice').textContent = notice.text; $('notice').classList.toggle('error', notice.kind === 'error'); }

  // Allow Duplicates switch
  $('allowDup').checked = allow;
  $('allowDup').disabled = active;
  $('dupSwitch').classList.toggle('locked', active);
  $('dupState').textContent = allow ? 'ON' : 'OFF';
  // detection stats follow the selected mode
  const t = a?.totals;
  setTiles(detTiles, t ? { ...t, toOpen: allow ? t.validOccurrences : t.uniqueValid } : null);
  setLabel(detTiles, 'duplicateUrls', allow ? 'Duplicate URLs · will open' : 'Duplicate URLs · skipped');
  setLabel(detTiles, 'duplicateKeywords', allow ? 'Duplicate keywords · will open' : 'Duplicate keywords · skipped');
  setLabel(detTiles, 'toOpen', allow ? 'Will open (all valid)' : 'Will open (unique)');

  // open / pause / cancel / retry
  const alreadyDone = Boolean(a && S.run && S.run.analysisId === a.id);
  const n = t ? (allow ? t.validOccurrences : t.uniqueValid) : 0;
  const stale = $('input').value !== S.analysisText;                   // typed/pasted but not analysed yet
  const hasText = $('input').value.trim() !== '';
  const canOpen = Boolean(!active && !alreadyDone && !S.starting && (stale ? hasText : n > 0));
  $('openBtn').disabled = !canOpen;
  $('openBtn').textContent = active || S.starting ? 'Opening…'
    : alreadyDone ? 'Already opened · edit the input for a new batch'
    : n ? (allow ? `Open All Entries (${n})` : `Open Unique Entries (${n})`) : 'Open Unique Entries';

  const status = S.run?.status;
  $('pauseBtn').textContent = status === 'paused' ? 'Resume' : 'Pause';
  $('pauseBtn').disabled = !(status === 'running' || status === 'paused');
  $('cancelBtn').disabled = !active;
  $('retryBtn').hidden = !(status === 'done' && retryableCount(S.run) > 0);
  for (const id of ['setDelay', 'setWait', 'setBatch', 'setPause']) $(id).disabled = active;

  // progress + status
  const pct = S.run && stats.total ? Math.round((stats.processed / stats.total) * 100) : 0;
  $('barFill').style.width = pct + '%';
  $('bar').setAttribute('aria-valuenow', String(pct));
  $('bar').classList.toggle('done', status === 'done');
  $('bar').classList.toggle('paused', status === 'paused' || status === 'waiting_verification');
  $('statusLine').hidden = !S.run;                    // nothing to say until a run exists
  $('statusLine').textContent = S.run ? describeRun(a, S.run, allow) : '';

  // CAPTCHA / verification card (manual confirmation, never assumed solved)
  const verifying = Boolean(S.run) && S.run.messageKind === 'verification' &&
    (status === 'waiting_verification' || S.run.items.some((i) => i.verifyActive));
  $('verifyCard').hidden = !verifying;
  if (verifying) {
    $('verifyText').textContent = S.run.message;
    $('verifyHint').hidden = !S.forceHint;
    $('verifyHint').textContent = 'That tab still looks like a verification page. If you have completed it, click again to resume anyway.';
    $('resumeBtn').textContent = S.forceHint ? 'Resume anyway' : 'Resume Processing';
    $('resumeBtn').disabled = status !== 'waiting_verification';
    $('showTabBtn').hidden = !S.run.items.some((i) => i.verifyActive);
  } else { S.forceHint = false; }
  const other = S.run?.message && S.run.messageKind !== 'verification' ? S.run.message : '';
  $('alertBox').hidden = !other;
  $('alertBox').textContent = other;

  // report (tab-separated preview = exactly what "Copy Report" copies)
  const rows = a ? buildReportRows(a) : [];
  const preview = toTsv(rows.slice(0, 100)) + (rows.length > 100 ? `\n… ${rows.length - 100} more rows` : '');
  if ($('csvPreview').textContent !== preview) $('csvPreview').textContent = preview;
  $('reportCount').textContent = a ? `${rows.length} ${rows.length === 1 ? 'record' : 'records'}` : '';
  $('reportEmpty').hidden = !(a && rows.length === 0);
  $('downloadBtn').disabled = !a;
  $('copyBtn').disabled = !a;

  // entries list: heavier, so refresh at most ~4×/second while a run is streaming updates
  const wait = S.listAt + 250 - performance.now();
  if (!active || wait <= 0) { drawList(a, run, allow); }
  else if (!listTimer) listTimer = setTimeout(() => { listTimer = 0; drawList(S.analysis, matchedRun(), currentMode()); }, wait);
}

function matchedRun() { return S.run && S.analysis && S.run.analysisId === S.analysis.id ? S.run : null; }

function drawList(a, run, allow) {
  S.listAt = performance.now();
  const filter = $('filter').value;
  const openList = a ? buildOpenList(a, run ? Boolean(run.allowDuplicates) : allow) : [];
  const all = detailRows(a, run, filter, openList);
  $('detailList').replaceChildren(...(all.length ? all.slice(0, MAX_ROWS) : [emptyRow(filter, Boolean(a))]));
  $('detailNote').textContent = all.length > MAX_ROWS ? `Showing the first ${MAX_ROWS} of ${all.length}. Duplicates and invalid entries are complete in the report.` : '';
}

function emptyRow(filter, hasAnalysis) {
  const text = !hasAnalysis ? 'Nothing analysed yet.'
    : filter === 'attention' ? 'Nothing needs attention.'
    : filter === 'duplicates' ? 'No duplicates found.'
    : filter === 'invalid' ? 'No invalid entries found.' : 'No valid entries.';
  return el('li', 'empty', text);
}

/* ───────────── events ───────────── */

// Analysis is automatic: instantly after a paste, and a moment after typing stops.
const analyseNow = () => { clearTimeout(draftTimer); saveDraft(); return runAnalysis(); };
$('input').addEventListener('input', () => { clearTimeout(draftTimer); draftTimer = setTimeout(analyseNow, 120); render(); });
$('input').addEventListener('paste', () => setTimeout(analyseNow, 0));
$('filter').addEventListener('change', render);

$('openBtn').addEventListener('click', async () => {
  if (S.starting || isActive(S.run)) return;
  await analyseNow();                                     // never open from a stale analysis
  if (!S.analysis || !(currentMode() ? S.analysis.totals.validOccurrences : S.analysis.totals.uniqueValid)) {
    S.notice = { text: 'There are no valid entries to open.', kind: 'error' };
    return render();
  }
  const n = currentMode() ? S.analysis.totals.validOccurrences : S.analysis.totals.uniqueValid;
  if (n > CONFIRM_ABOVE && !confirm(`Open ${n} tabs? Opening many tabs can slow Chrome down.`)) return;
  S.starting = true;
  render();
  // Pin the run to THIS window so tabs never jump to another window (e.g. out of Incognito).
  let windowId;
  try { windowId = (await chrome.windows.getCurrent()).id; } catch { /* fall back to Chrome's default */ }
  const res = await send('START', { analysisId: S.analysis.id, settings: readSettings(), allowDuplicates: currentMode(), windowId });
  if (!res.ok) { S.starting = false; S.notice = { text: res.error, kind: 'error' }; render(); }
});

$('pauseBtn').addEventListener('click', async () => {
  const status = S.run?.status;
  const res = await send(status === 'running' ? 'PAUSE' : status === 'paused' ? 'RESUME' : 'NOOP');
  if (!res.ok && status) toast(res.error);
});

// Manual confirmation after a CAPTCHA: we never assume it was solved.
$('resumeBtn').addEventListener('click', async () => {
  $('resumeBtn').disabled = true;
  const res = await send('RESUME', { force: S.forceHint });
  if (res.stillBlocked) { S.forceHint = true; render(); }
  else if (!res.ok) toast(res.error);
  else S.forceHint = false;
  $('resumeBtn').disabled = false;
});

$('cancelBtn').addEventListener('click', async () => {
  const res = await send('CANCEL');
  if (!res.ok) toast(res.error);
});

$('retryBtn').addEventListener('click', async () => {
  const res = await send('RETRY_FAILED');
  toast(res.ok ? `Retrying ${res.count} failed ${res.count === 1 ? 'tab' : 'tabs'}…` : res.error);
});

$('showTabBtn').addEventListener('click', async () => {
  const res = await send('FOCUS_VERIFY');
  if (!res.ok) toast(res.error);
});

function wipeUi() {
  clearTimeout(draftTimer);
  $('input').value = '';
  S.analysis = null; S.analysisText = ''; S.run = null; S.notice = null; S.starting = false; S.forceHint = false;
}

// Clear All: input, report and progress. Saved settings stay.
$('clearBtn').addEventListener('click', async () => {
  if (isActive(S.run) && !confirm('Cancel the current run and clear everything?')) return;
  await send('RESET');
  wipeUi();
  await chrome.storage.local.remove(['analysis', 'draft']);
  render();
  $('input').focus();
});

// Reset: factory reset. Wipes ALL extension data, including saved settings.
$('factoryBtn').addEventListener('click', async () => {
  if (!confirm('Reset the extension?\n\nThis stops any run and erases the input, report, progress and all saved settings. It cannot be undone. Tabs already opened stay open.')) return;
  const res = await send('RESET_ALL');
  if (!res.ok) return toast(res.error);
  wipeUi();
  S.settings = { ...DEFAULT_SETTINGS };
  writeSettings(S.settings);
  render();
  toast('Extension reset to factory defaults.');
  $('input').focus();
});

$('downloadBtn').addEventListener('click', () => {
  if (!S.analysis) return;
  const csv = buildReportCsv(S.analysis);            // comma-separated, RFC 4180 escaping
  // A UTF-8 byte-order mark lets Excel show Hindi/Marathi/other non-Latin text correctly.
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `duplicate-and-invalid-report-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(csv ? 'CSV downloaded.' : 'Report is empty. Downloaded an empty CSV.');
});

$('copyBtn').addEventListener('click', async () => {
  if (!S.analysis) return;
  const tsv = buildReportTsv(S.analysis);            // real TAB characters between the 3 columns
  if (!tsv) return toast('The report is empty. Nothing to copy.');
  try {
    await navigator.clipboard.writeText(tsv);
  } catch {
    const t = document.createElement('textarea');
    t.value = tsv; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast(`Copied ${buildReportRows(S.analysis).length} rows (tab-separated).`);
});

$('expandBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?tab=1') });
});

/* settings */
function readSettings() {
  return {
    delayMs: Number($('setDelay').value),
    checkWaitMs: Number($('setWait').value),
    batchSize: Number($('setBatch').value),
    batchPauseMs: Number($('setPause').value) * 1000,
    allowDuplicates: $('allowDup').checked,
  };
}
function writeSettings(s) {
  $('setDelay').value = s.delayMs;
  $('setWait').value = s.checkWaitMs;
  $('setBatch').value = s.batchSize;
  $('setPause').value = s.batchPauseMs / 1000;
  $('allowDup').checked = s.allowDuplicates;
}
const clampNum = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
function saveSettings() {
  const s = readSettings();
  s.delayMs = clampNum(s.delayMs, 0, 10000, DEFAULT_SETTINGS.delayMs);
  s.checkWaitMs = clampNum(s.checkWaitMs, 0, 5000, DEFAULT_SETTINGS.checkWaitMs);
  s.batchSize = clampNum(s.batchSize, 1, 50, DEFAULT_SETTINGS.batchSize);
  s.batchPauseMs = clampNum(s.batchPauseMs, 0, 60000, DEFAULT_SETTINGS.batchPauseMs);
  S.settings = s;
  writeSettings(s);
  chrome.storage.local.set({ settings: s });
  render();
}
for (const id of ['setDelay', 'setWait', 'setBatch', 'setPause', 'allowDup']) {
  $(id).addEventListener('change', saveSettings);
}

/* live updates from the background worker (works even if the popup was closed and reopened) */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.run) return;
  S.run = changes.run.newValue || null;
  S.starting = false;
  render();
});

/* ───────────── init ───────────── */

(async function init() {
  const { draft = '', analysis = null, run = null, settings } = await chrome.storage.local.get();
  // Settings saved by an older version carried slower pacing: keep only the duplicate preference from them.
  const saved = settings && settings.v === SETTINGS_VERSION ? settings : { allowDuplicates: Boolean(settings?.allowDuplicates) };
  S.settings = { ...DEFAULT_SETTINGS, ...saved };
  writeSettings(S.settings);
  $('input').value = draft;
  S.run = run;
  if (analysis && draft && analysis.textHash === hashText(draft)) { S.analysis = analysis; S.analysisText = draft; }
  else if (draft.trim()) { await runAnalysis(); }
  render();
  if (run) send('SYNC');                                   // refresh tab states after reopening
})();
