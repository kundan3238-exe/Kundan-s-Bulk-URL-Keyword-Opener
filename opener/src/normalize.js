// Normalisation used ONLY for duplicate comparison. The original text is always preserved.

export function normalizeKeyword(text) {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

// The URL parser already lowercases the host, converts IDNs to punycode, drops default
// ports and resolves dot-segments. We additionally drop the fragment, and keep path
// (including trailing slashes below the root) and query exactly as written, so that
// genuinely different URLs are never merged.
export function normalizeUrl(href) {
  const u = new URL(href);
  return `${u.protocol}//${u.host}${u.pathname}${u.search}`;
}
