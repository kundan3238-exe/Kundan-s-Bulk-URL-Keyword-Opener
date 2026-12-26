// Pure DOM rendering helpers. Everything user-supplied goes through textContent.
import { runStats, isActive } from './stats.js';

export const DET_TILES = [
  ['input', 'Total entries', ''],
  ['uniqueUrls', 'Unique URLs', 'url'],
  ['uniqueKeywords', 'Unique keywords', 'kw'],
  ['uniqueValid', 'Unique valid entries', ''],
  ['duplicateUrls', 'Duplicate URLs', 'dup'],
  ['duplicateKeywords', 'Duplicate keywords', 'dup'],
  ['invalid', 'Invalid URLs', 'inv'],
  ['toOpen', 'Will open', 'strong'],
];
export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

export function buildTiles(container, defs) {
  const refs = {};
  for (const [key, label, tone] of defs) {
    const tile = el('div', `tile ${tone}`.trim());
    const num = el('b', null, '0');
    const lab = el('span', null, label);
    tile.append(num, lab);
    container.append(tile);
    refs[key] = { num, lab };
  }
  return refs;
}

/** Touches the DOM only when a value really changed. */
export function setTiles(refs, values) {
  for (const k of Object.keys(refs)) {
    const v = String(values?.[k] ?? 0);
    if (refs[k].num.textContent !== v) refs[k].num.textContent = v;
  }
}
export function setLabel(refs, key, text) {
  if (refs[key].lab.textContent !== text) refs[key].lab.textContent = text;
}

const lineList = (lines) => (lines.length > 8 ? `${lines.slice(0, 8).join(', ')}…` : lines.join(', '));

export function itemBadge(it) {
  if (!it) return ['Ready', 'neutral'];
  if (it.verifyActive) return ['Verification', 'warn'];
  switch (it.status) {
    case 'loaded': return ['Loaded', 'ok'];
    case 'created': return [it.verified ? 'Created · verified' : 'Tab created', 'ok'];
    case 'nav_failed': return ['Nav. failed', 'bad'];
    case 'create_failed': return ['Failed', 'bad'];
    case 'opening': return ['Opening…', 'info'];
    default: return ['Queued', 'neutral'];
  }
}

export function row(badgeText, tone, label, meta) {
  const li = el('li');
  const body = el('div', 'body');
  body.append(el('span', 'label', label));            // the FULL text, wrapped by CSS, never cut
  if (meta) body.append(el('span', 'meta', meta));
  li.append(el('span', `badge ${tone}`, badgeText), body);
  return li;
}

/** Rows for the "Entries" panel. `run` must already belong to `analysis`; items align with `openList`. */
export function detailRows(analysis, run, filter, openList) {
  if (!analysis) return [];
  const rows = [];
  if (filter === 'unique' || filter === 'attention') {
    openList.forEach((e, i) => {
      const it = run?.items[i];
      if (filter === 'attention' && !(it && (it.status === 'create_failed' || it.status === 'nav_failed' || it.verifyActive || it.verifyFlagged))) return;
      const [text, tone] = itemBadge(it);
      const kind = `${e.type === 'url' ? 'URL' : 'Google search'} · line ${e.line}`;
      let meta = it?.error || (it?.verifyActive ? `${it.verifyReason} · ${kind}` : kind);
      if (it?.verified && !it.verifyActive) meta = `Verification completed · ${kind}`;
      rows.push(row(text, tone, e.label, meta));
    });
  } else if (filter === 'duplicates') {
    for (const e of analysis.entries) {
      if (e.count > 1) rows.push(row('Duplicate', 'dup', e.original, `${e.type} · ×${e.count} · lines ${lineList(e.lines)}`));
    }
  } else if (filter === 'invalid') {
    for (const g of analysis.invalid) rows.push(row('Invalid', 'inv', g.original, `${g.reason} · ×${g.count} · lines ${lineList(g.lines)}`));
  }
  return rows;
}

export function describeRun(analysis, run, allow) {
  const s = runStats(run);
  if (!run) {
    if (!analysis) return 'Paste URLs and keywords to begin.';
    const n = allow ? analysis.totals.validOccurrences : analysis.totals.uniqueValid;
    if (!n) return 'There are no valid entries to open.';
    const extra = allow ? ' (duplicates included)' : '';
    return `Ready: ${n} ${n === 1 ? 'tab' : 'tabs'} will open${extra}.`;
  }
  const failed = s.createFailed + s.navFailed;
  const tail = failed ? ` ${failed} failed.` : '';
  switch (run.status) {
    case 'running': return `Opening… ${s.processed} of ${s.total} handled.`;
    case 'paused': return `Paused. ${s.processed} of ${s.total} handled, ${s.remaining} remaining.`;
    case 'waiting_verification': return `Paused for verification. ${s.processed} of ${s.total} handled, ${s.remaining} remaining.`;
    case 'cancelled': return `Cancelled. ${s.created} created, ${s.remaining} not opened.${tail}`;
    case 'done': return `Finished. ${s.created} of ${s.total} tabs created.${tail}`;
    default: return '';
  }
}

export { isActive };
