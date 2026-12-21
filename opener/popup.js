// Popup controller: wires events, keeps state, delegates to pure modules.
import { analyze, hashText, buildOpenList } from './src/dedupe.js';
import { buildReportCsv, buildReportRows, buildReportTsv, toTsv } from './src/report.js';
import { runStats, isActive, retryableCount } from './src/stats.js';
import { DEFAULT_SETTINGS, CONFIRM_ABOVE } from './src/constants.js';
import {
  DET_TILES, buildTiles, setTiles, setLabel, detailRows, describeRun, el,
} from './src/ui.js';

const $ = (id) => document.getElementById(id);
try {
  const IS_TAB = new URLSearchParams(location.search).has('tab');
  if (IS_TAB) {
    document.documentElement.classList.add('tab');
    const expandBtn = $('expandBtn');
    if (expandBtn) expandBtn.hidden = true;
  }
} catch (e) {
  console.error('Error setting up tab:', e);
}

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

async function runAnalysis({ force = false } = {}) {
  $('inputHint').textContent = 'Analyzing...';
  if (isActive(S.run)) return;
  const text = $('input').value;
  S.notice = null;

  if (!text.trim()) {
    S.analysis = null;
    S.analysisText = '';
    await chrome.storage.local.remove('analysis');
    if (force) S.notice = { text: 'Nothing to analyze. Paste some URLs or keywords first.', kind: 'error' };
    return render();
  }
  if (text === S.analysisText && S.analysis) {            // unchanged: keep the same batch identity
    if (force) toast('Analysis is already up to date.');
    return render();
  }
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
  $('dupHint').textContent = (active ? 'Locked while a run is in progress. ' : '') + (allow
    ? 'Every valid occurrence opens, in the original order. Duplicates are still recorded in the report.'
    : 'Duplicates are skipped and recorded in the report. Only unique valid entries open.');

  // detection stats follow the selected mode
  const t = a?.totals;
  const tMerged = t ? {
    ...t,
    duplicateUrls: t.duplicateUrls + t.duplicateKeywords,
  } : null;
  setTiles(detTiles, tMerged);
  setLabel(detTiles, 'duplicateUrls', 'Duplicates');

  // open / pause / cancel / retry
  const alreadyDone = Boolean(a && S.run && S.run.analysisId === a.id);
  const n = t ? (allow ? t.validOccurrences : t.uniqueValid) : 0;
  const canOpen = Boolean(n > 0 && !active && !alreadyDone && !S.starting);
  $('openBtn').disabled = !canOpen;

  if (active || S.starting) {
    $('openBtn').textContent = 'Opening…';
  } else if (alreadyDone) {
    $('openBtn').textContent = 'Already opened · edit the input for a new batch';
  } else if (n > 0) {
    const kwCount = a.totals.uniqueKeywords;
    const urlCount = a.totals.uniqueUrls;
    let label = 'Open';
    if (kwCount > 0 && urlCount > 0) label = `Open ${kwCount} keywords & ${urlCount} URLs`;
    else if (kwCount > 0) label = `Open ${kwCount} keywords`;
    else if (urlCount > 0) label = `Open ${urlCount} URLs`;
    else label = `Open ${n} entries`;
    $('openBtn').textContent = label;
  } else {
    $('openBtn').textContent = 'Open Unique Entries';
  }

  const status = S.run?.status;
  for (const id of ['setDelay', 'setWait', 'setBatch', 'setPause']) $(id).disabled = active;

  $('statusLine').textContent = describeRun(a, S.run, allow);
  $('statusLine').style.color = (S.run?.status === 'done') ? 'var(--ok)' : 'var(--muted)';
  $('progressLine').hidden = !isActive(S.run);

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

$('input').addEventListener('input', () => {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => { saveDraft(); runAnalysis(); }, 250);
});
$('input').addEventListener('change', () => {
  saveDraft(); runAnalysis();
});
$('input').addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); clearTimeout(draftTimer); runAnalysis({ force: true }); }
});
$('filter').addEventListener('change', render);

$('openBtn').addEventListener('click', async () => {
  console.log('DEBUG: openBtn clicked', S.starting, isActive(S.run), !S.analysis);
  if (S.starting || isActive(S.run) || !S.analysis) return;
  const n = currentMode() ? S.analysis.totals.validOccurrences : S.analysis.totals.uniqueValid;
  if (n > CONFIRM_ABOVE && !confirm(`Open ${n} tabs? Opening many tabs can slow Chrome down.`)) return;
  S.starting = true;
  render();
  const res = await send('START', { analysisId: S.analysis.id, settings: readSettings(), allowDuplicates: currentMode() });
  if (!res.ok) { S.starting = false; S.notice = { text: res.error, kind: 'error' }; render(); }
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

(function init() {
  chrome.storage.local.get(null, async (items) => {
    try {
      if (chrome.runtime.lastError) throw new Error(chrome.runtime.lastError.message);
      const { draft = '', analysis = null, run = null, settings } = items;
      S.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
      writeSettings(S.settings);
      $('input').value = draft;
      S.run = run;
      if (analysis && draft && analysis.textHash === hashText(draft)) { S.analysis = analysis; S.analysisText = draft; }
      else if (draft.trim()) { await runAnalysis(); }
      render();
      if (run) send('SYNC');
    } catch (e) {
      console.error('init failed:', e);
      const notice = $('notice');
      if (notice) { notice.textContent = 'Extension failed to initialize: ' + e.message; notice.hidden = false; }
    }
  });
})();
