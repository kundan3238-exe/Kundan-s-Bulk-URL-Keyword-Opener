// Recognises well-known CAPTCHA / bot-check pages from a tab's URL and title only.
// It never touches page content, never solves anything, and needs no host permissions.

const URL_PATTERNS = [
  [/(^|\.)google\.[a-z.]+\/sorry\//i, 'Google "unusual traffic" check'],
  [/recaptcha/i, 'reCAPTCHA'],
  [/hcaptcha\.com/i, 'hCaptcha'],
  [/challenges\.cloudflare\.com|\/cdn-cgi\/(challenge|l\/chk_)|__cf_chl_/i, 'Cloudflare check'],
  [/captcha/i, 'CAPTCHA page'],
  [/perimeterx|px-captcha|datadome|geo\.captcha-delivery\.com/i, 'Bot-protection check'],
  [/\/(bot-?check|human-?verification|are-you-human)\b/i, 'Human verification'],
];

const TITLE_PATTERNS = [
  [/^just a moment/i, 'Cloudflare check'],
  [/attention required/i, 'Cloudflare check'],
  [/checking your browser|security check|ddos protection by/i, 'Browser check'],
  [/are you (a )?(human|robot)|verify (that )?you('| a)?re (a )?human|verify you are human|human verification|robot check/i, 'Human verification'],
  [/unusual traffic/i, 'Unusual traffic check'],
  [/captcha/i, 'CAPTCHA page'],
];

/** Returns a short reason string when the tab looks like a verification page, else null. */
export function detectVerification(url = '', title = '') {
  for (const [re, why] of URL_PATTERNS) if (re.test(url)) return why;
  for (const [re, why] of TITLE_PATTERNS) if (re.test(title)) return why;
  return null;
}
