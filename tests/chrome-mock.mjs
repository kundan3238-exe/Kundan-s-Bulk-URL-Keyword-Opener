// Minimal in-memory Chrome API for exercising the engine in Node.
export function makeChrome({ failWhen = () => false, onCreate = null } = {}) {
  const store = {};
  const tabs = new Map();
  const windows = new Set([1, 42, 77]);
  let nextId = 100;
  const calls = { created: [], notifications: [], groups: [] };
  const listeners = [];
  const chrome = {
    runtime: { id: 'test' },
    storage: {
      local: {
        async get(k) {
          if (!k) return structuredClone(store);
          const out = {};
          for (const key of [].concat(k)) if (key in store) out[key] = structuredClone(store[key]);
          return out;
        },
        async set(o) { for (const [k, v] of Object.entries(o)) store[k] = structuredClone(v); },
        async remove(k) { for (const key of [].concat(k)) delete store[key]; },
        async clear() { for (const k of Object.keys(store)) delete store[k]; },
      },
    },
    tabs: {
      async create({ url, windowId }) {
        if (onCreate) onCreate(url, store);
        if (failWhen(url)) throw new Error('Tabs cannot be created right now.');
        if (windowId != null && !windows.has(windowId)) throw new Error(`No window with id: ${windowId}.`);
        const t = { id: nextId++, url: '', pendingUrl: url, title: '', status: 'loading', windowId: windowId ?? 1 };
        tabs.set(t.id, t); calls.created.push(url);
        return structuredClone(t);
      },
      async get(id) { if (!tabs.has(id)) throw new Error('No tab with id'); return structuredClone(tabs.get(id)); },
      async query() { return [...tabs.values()].map((t) => structuredClone(t)); },
      async update(id, p) { Object.assign(tabs.get(id), p); return structuredClone(tabs.get(id)); },
      async group({ tabIds }) { calls.groups.push(tabIds); return 7; },
    },
    tabGroups: { async update() {} },
    windows: { async update() {}, async getCurrent() { return { id: 42 }; } },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    notifications: { create(id, o) { calls.notifications.push({ id, ...o }); } },
  };
  // Test helpers: simulate what Chrome reports for a tab
  const helpers = {
    store, tabs, calls,
    closeWindow(id) { windows.delete(id); },
    tabFor(url) { return [...tabs.values()].find((t) => t.pendingUrl === url); },
    async navigate(engine, id, patch) {
      const t = tabs.get(id); Object.assign(t, patch);
      await engine.onTabUpdated(id, { status: t.status, title: t.title, url: t.url }, structuredClone(t));
    },
    async close(engine, id) { tabs.delete(id); await engine.onTabRemoved(id); },
  };
  return { chrome, ...helpers };
}
