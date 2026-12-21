// Browser-side harness used by tests/e2e-browser.mjs: real popup.js + real engine.js, mocked chrome.* API.
import { makeChrome } from '/tests/chrome-mock.mjs';
const m = makeChrome();
if (window.__seed) Object.assign(m.store, window.__seed);   // simulates reopening the popup on existing storage
const listeners = [];
m.chrome.storage.onChanged = { addListener: (f) => listeners.push(f) };
const rawSet = m.chrome.storage.local.set;
m.chrome.storage.local.set = async (o) => {
  const prev = {}; for (const k of Object.keys(o)) prev[k] = m.store[k];
  await rawSet(o);
  const ch = {}; for (const [k, v] of Object.entries(o)) ch[k] = { newValue: structuredClone(v), oldValue: prev[k] };
  listeners.forEach((f) => f(ch, 'local'));
};
window.__copied = null;
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied = t; } } });
let engine;
window.chrome = {
  ...m.chrome,
  runtime: { id: 'test', getURL: (p) => '/' + p, sendMessage: (msg) => engine.handle(msg) },
};
window.__m = m;
engine = await import('/src/engine.js');
await engine.ready;
await engine.resumeIfNeeded();
window.__engine = engine;
await import('/popup.js');
window.__ready = true;
