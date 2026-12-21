# Kundan's Bulk URL/Keyword Opener (Chrome, Manifest V3)

Paste a mixed list of URLs and keywords. Entries open in their own tabs: URLs directly, keywords as Google
searches. Duplicates and invalid URLs are detected and reported.

## Install
1. `chrome://extensions` → enable **Developer mode**
2. **Load unpacked** → select this folder

## Use
Paste → **Open Unique Entries** (live detection runs as you type; **Analyze** forces it).
* **Allow Duplicates** (default OFF): OFF opens each unique entry once; ON opens every valid occurrence in input order. Duplicates are recorded in the report either way.
* **Pause / Resume / Cancel** at any time. **Retry failed** retries tab-creation failures once.
* **CAPTCHA / verification pages** pause opening immediately. Solve it yourself in that tab, then press **Resume Processing**. The queue continues from the first unprocessed entry; nothing is reopened or skipped.
* **Copy Report** → tab-separated (`entry<TAB>count<TAB>type`), paste straight into Google Sheets/Excel. **Download CSV** → comma-separated.
* **Clear All** resets input, report and progress. ⤢ opens the same UI in a full tab.

## Permissions (no host permissions)
`tabs` (create tabs; read tab URL/title to detect load failures and verification pages) · `storage` (keep progress
when the popup closes) · `tabGroups` (optional grouping) · `notifications` (CAPTCHA alert).
No network requests, analytics or remote code.

## Layout
`src/` parser · validate · normalize · dedupe (analysis + open list) · report (CSV/TSV) · verification · stats ·
engine (tab manager + navigation monitor) · ui (rendering). `background.js` service worker, `popup.*` controller.

## Tests
```
node tests/run.mjs                                   # logic + engine against a mocked Chrome API
npm i --no-save puppeteer-core @sparticuz/chromium
node tests/e2e-browser.mjs                           # real popup + engine in headless Chromium (layout, flows, screenshots)
```
