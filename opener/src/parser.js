// Turns pasted text into raw entries with line numbers. No classification here.

const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
const URL_START = /^(https?:\/\/|www\.)/i;

export function parseInput(text) {
  const entries = [];
  const lines = String(text).replace(INVISIBLE, '').split(/\r\n|\r|\n/);
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t) return;                                   // ignore empty lines
    for (const part of splitLine(t)) entries.push({ original: part, line: i + 1 });
  });
  return entries;
}

// One line is one entry, except "https://a.com https://b.com" (or comma separated),
// where every token is clearly a URL. Keywords containing commas stay whole.
function splitLine(t) {
  if (!/[\s,;]/.test(t)) return [t];
  const tokens = t.split(/[\s,;]+/).filter(Boolean);
  return tokens.length > 1 && tokens.every((x) => URL_START.test(x)) ? tokens : [t];
}
