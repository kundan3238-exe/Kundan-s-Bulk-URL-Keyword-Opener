// Builds the full analysis: unique valid entries, duplicate groups, invalid groups, totals.
import { MAX_ENTRIES } from './constants.js';
import { parseInput } from './parser.js';
import { classify } from './validate.js';
import { normalizeKeyword, normalizeUrl } from './normalize.js';

// Cheap fingerprint so a saved analysis can be matched to the saved draft text.
export function hashText(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
}

export function analyze(text) {
  let raw = parseInput(text);
  const ignored = Math.max(0, raw.length - MAX_ENTRIES);
  if (ignored) raw = raw.slice(0, MAX_ENTRIES);

  const valid = new Map();     // key -> entry (insertion order = first occurrence order)
  const sequence = [];         // every VALID occurrence in input order (used by "Allow Duplicates")
  const bad = new Map();       // key -> invalid group

  for (const { original, line } of raw) {
    const c = classify(original);
    if (c.kind === 'invalid') {
      const key = normalizeKeyword(original);
      const g = bad.get(key);
      if (g) { g.count++; g.lines.push(line); }
      else bad.set(key, { original, normalized: key, reason: c.reason, count: 1, lines: [line] });
      continue;
    }
    const type = c.kind;                                  // 'url' | 'keyword'
    const normalized = type === 'url' ? normalizeUrl(c.href) : normalizeKeyword(original);
    const key = `${type}:${normalized}`;
    const href = type === 'url' ? c.href : null;
    const e = valid.get(key);
    if (e) {
      e.count++; e.lines.push(line);
      const occ = { i: e.id, line };                      // keep this occurrence's own text only if it differs
      if (original !== e.original) occ.original = original;
      if (href !== e.url) occ.url = href;
      sequence.push(occ);
    } else {
      const id = valid.size;
      valid.set(key, { id, type, original, normalized, count: 1, lines: [line], url: href });
      sequence.push({ i: id, line });
    }
  }

  const entries = [...valid.values()];
  const invalid = [...bad.values()];
  const sum = (arr, f) => arr.reduce((n, x) => n + f(x), 0);
  const urls = entries.filter((e) => e.type === 'url');
  const kws = entries.filter((e) => e.type === 'keyword');

  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: Date.now(),
    textHash: hashText(text),
    ignored,
    entries,
    sequence,
    invalid,
    totals: {
      input: raw.length,
      uniqueUrls: urls.length,
      uniqueKeywords: kws.length,
      uniqueValid: entries.length,
      validOccurrences: sequence.length,                   // what "Allow Duplicates" would open
      duplicateUrls: sum(urls, (e) => e.count - 1),         // extra copies skipped
      duplicateKeywords: sum(kws, (e) => e.count - 1),
      invalid: sum(invalid, (g) => g.count),
      duplicateGroups: entries.filter((e) => e.count > 1).length,
      invalidGroups: invalid.length,
    },
  };
}

/**
 * The ordered list of tabs to open.
 *  allowDuplicates = false → first occurrence of every unique entry
 *  allowDuplicates = true  → every valid occurrence, in original input order
 */
export function buildOpenList(analysis, allowDuplicates) {
  const { entries, sequence } = analysis;
  if (!allowDuplicates) {
    return entries.map((e) => ({ type: e.type, label: e.original, url: e.url, line: e.lines[0], entryId: e.id }));
  }
  return sequence.map((o) => {
    const e = entries[o.i];
    return {
      type: e.type, label: o.original ?? e.original, url: o.url !== undefined ? o.url : e.url,
      line: o.line, entryId: e.id,
    };
  });
}
