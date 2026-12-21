// Derives every processing metric from the run record, so numbers can never drift.

export function runStats(run) {
  const s = { total: 0, created: 0, loaded: 0, createFailed: 0, navFailed: 0, verification: 0, remaining: 0, processed: 0 };
  if (!run) return s;
  for (const it of run.items) {
    s.total++;
    if (it.tabId != null) s.created++;                       // Chrome created the tab
    if (it.status === 'loaded') s.loaded++;                  // page finished loading (reliably detected)
    if (it.status === 'create_failed') s.createFailed++;
    if (it.status === 'nav_failed') s.navFailed++;
    if (it.verifyFlagged) s.verification++;
    if (it.status === 'pending' || it.status === 'opening') s.remaining++;
  }
  s.processed = s.total - s.remaining;
  return s;
}

export const ACTIVE_STATES = ['running', 'paused', 'waiting_verification'];
export const isActive = (run) => Boolean(run) && ACTIVE_STATES.includes(run.status);
export const retryableCount = (run) =>
  run ? run.items.filter((i) => i.status === 'create_failed' && i.attempts < 2).length : 0;
