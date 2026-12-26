// Classifies one entry as: keyword | url | invalid. Pure, no browser APIs.
import { BLOCKED_SCHEMES, TLDS } from './constants.js';

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):(\/\/)?/i;
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
const LABEL_RE = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i;

const invalid = (reason) => ({ kind: 'invalid', reason });

/** Returns null when the (already punycoded) hostname is acceptable, else a reason. */
export function validateHost(host) {
  if (!host) return 'Missing domain name';
  if (host.startsWith('[')) return /^\[[0-9a-f:.]+\]$/i.test(host) ? null : 'Invalid IPv6 address';
  if (host === 'localhost') return null;
  if (/^[\d.]+$/.test(host)) {
    if (!IPV4_RE.test(host)) return 'Invalid IP address';
    return host.split('.').every((n) => Number(n) <= 255) ? null : 'Invalid IP address';
  }
  if (host.length > 253) return 'Domain name is too long';
  const labels = host.split('.');
  if (labels.length < 2) return 'Domain has no top-level domain';
  for (const l of labels) if (!LABEL_RE.test(l)) return 'Domain contains an empty or invalid label';
  if (!/^([a-z]{2,}|xn--[a-z0-9-]+)$/i.test(labels[labels.length - 1])) return 'Invalid top-level domain';
  return null;
}

function parseHttp(candidate) {
  let u;
  try { u = new URL(candidate); } catch { return invalid('Malformed URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return invalid(`Unsupported protocol ${u.protocol}`);
  if (u.username || u.password) return invalid('URLs with embedded credentials are not supported');
  const problem = validateHost(u.hostname);
  return problem ? invalid(problem) : { kind: 'url', href: u.href };
}

export function classify(raw) {
  const s = raw.trim();
  if (!s) return { kind: 'empty' };
  const hasWs = /\s/.test(s);

  const m = s.match(SCHEME_RE);
  if (m) {
    const scheme = m[1].toLowerCase();
    const slashes = Boolean(m[2]);
    if (scheme === 'http' || scheme === 'https') {
      if (slashes) return hasWs ? invalid('URL contains spaces') : parseHttp(s);
      // "https:/x.com" is malformed, while "https: why it matters" is just a search phrase.
      return hasWs ? { kind: 'keyword' } : invalid('Malformed URL: expected "//" after the protocol');
    }
    if (BLOCKED_SCHEMES.has(scheme) && (!hasWs || slashes)) return invalid(`Unsupported scheme "${scheme}:"`);
    if (slashes) return invalid(`Unsupported scheme "${scheme}://"`);
  }

  if (hasWs) return { kind: 'keyword' };

  // Protocol-less candidates: www.…, localhost, IPv4 or domain.tld[/path]
  const hostPart = s.split(/[/?#]/, 1)[0];
  if (hostPart.includes('@')) return { kind: 'keyword' };          // e-mail address, not a URL
  const host = hostPart.replace(/:\d{0,5}$/, '').toLowerCase();
  const last = host.split('.').pop();
  const looksLikeHost =
    /^www\./.test(host) ||
    host === 'localhost' ||
    IPV4_RE.test(host) ||
    (host.includes('.') && (TLDS.has(last) || /^xn--/.test(last) || /[^\x00-\x7f]/.test(last)));
  return looksLikeHost ? parseHttp('https://' + s) : { kind: 'keyword' };
}
