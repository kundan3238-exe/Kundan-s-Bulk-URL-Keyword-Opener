// Service worker entry. Listeners must be registered synchronously at top level.
import * as engine from './src/engine.js';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || msg?.target !== 'engine') return false;
  engine.handle(msg)
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: e?.message || 'Unexpected error' }));
  return true;                                   // async response
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => engine.onTabUpdated(tabId, info, tab));
chrome.tabs.onRemoved.addListener((tabId) => engine.onTabRemoved(tabId));

chrome.notifications.onClicked.addListener((id) => {
  if (id === 'verification-needed') engine.handle({ type: 'FOCUS_VERIFY' });
});

chrome.runtime.onStartup.addListener(() => engine.resumeIfNeeded());
chrome.runtime.onInstalled.addListener(() => engine.resumeIfNeeded());
engine.resumeIfNeeded();                         // worker woke up mid-run
