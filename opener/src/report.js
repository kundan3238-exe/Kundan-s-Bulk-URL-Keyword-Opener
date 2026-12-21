// Headerless duplicate/invalid CSV: original, count, "duplicate keyword|duplicate url|invalid url"

export function buildReportRows(analysis) {
  const rows = [];
  for (const e of analysis.entries) {
    if (e.count > 1) rows.push({ line: e.lines[0], rank: 0, cells: [e.original, e.count, `duplicate ${e.type}`] });
  }
  for (const g of analysis.invalid) {
    rows.push({ line: g.lines[0], rank: 1, cells: [g.original, g.count, 'invalid url'] });
  }
  rows.sort((a, b) => a.line - b.line || a.rank - b.rank);   // order of first appearance in the input
  return rows.map((r) => r.cells);
}

export function csvEscape(value) {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows) {
  return rows.map((r) => r.map(csvEscape).join(',')).join('\n');   // no header, no trailing summary
}

export const buildReportCsv = (analysis) => toCsv(buildReportRows(analysis));

// Tab-separated variant for pasting straight into Google Sheets / Excel.
// A field is only wrapped in quotes when it contains a tab, quote or line break; spreadsheets
// remove the quotes again on paste, so the original text lands in the cell unchanged.
export function tsvEscape(value) {
  const s = String(value);
  return /[\t"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toTsv(rows) {
  return rows.map((r) => r.map(tsvEscape).join('\t')).join('\n');
}
export const buildReportTsv = (analysis) => toTsv(buildReportRows(analysis));
