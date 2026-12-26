// Shared constants. Pure data, no browser APIs, so every module can import it.

export const MAX_ENTRIES = 10000;          // hard cap on analysed entries (warned, never silent)
export const CONFIRM_ABOVE = 50;           // ask before opening more tabs than this
export const GOOGLE_SEARCH = 'https://www.google.com/search';

export const APP_NAME = "Kundan's Bulk URL/Keyword Opener";

export const SETTINGS_VERSION = 4;      // bump to reset saved pacing values to the defaults below

export const DEFAULT_SETTINGS = {
  v: SETTINGS_VERSION,
  delayMs: 100,          // minimum gap between tabs
  checkWaitMs: 300,      // max wait for a new page to load so a CAPTCHA can be spotted before the next tab
  batchSize: 20,         // tabs per batch (1 = fully sequential)
  batchPauseMs: 600,     // short pause between batches
  allowDuplicates: false,
};

export const VERIFY_TITLE = 'CAPTCHA / Verification Detected';
export const VERIFY_MESSAGE =
  'Automation has been paused. Please switch to the verification tab and complete the CAPTCHA manually. ' +
  'Processing resumes automatically as soon as it is solved.';
export const AUTO_RESUME_DELAY_MS = 1500;   // the page must stay clear of the check this long before resuming

// Schemes that must never reach chrome.tabs.create.
export const BLOCKED_SCHEMES = new Set([
  'javascript', 'file', 'data', 'chrome', 'chrome-extension', 'chrome-search', 'chrome-untrusted',
  'about', 'blob', 'vbscript', 'view-source', 'edge', 'brave', 'opera', 'ftp', 'mailto', 'tel',
  'sms', 'intent', 'ws', 'wss', 'moz-extension', 'filesystem', 'devtools',
]);

// Top-level domains accepted for protocol-less input such as "github.com/x".
// Curated on purpose so that "node.js", "notes.md" or "main.py" stay keywords.
export const TLDS = new Set((
  'com net org edu gov mil int info biz name pro mobi asia travel jobs museum coop aero ' +
  'app dev io ai co me tv xyz online site tech store blog news cloud page wiki gg ly to fm ch ' +
  'live shop link club top vip space art design agency digital network software systems today ' +
  'world zone life media email team tools website works academy studio finance bank insurance ' +
  'health care clinic dental doctor hospital medical pharmacy school university education law ' +
  'legal money fund capital group company business services solutions center city global ' +
  'in uk de fr jp cn ru br au ca us nl se no es it eu za nz kr sg hk tw mx ar cl id my ph th vn ' +
  'tr gr pt ie be at dk fi cz hu ro ua il sa ae ng ke eg pk bd lk np ir iq pl is lt lv ee sk si ' +
  'hr bg rs by kz ge am az uz qa kw om bh jo lb ma tn dz gh tz ug et'
).split(' '));
