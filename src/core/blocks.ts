import type { ExtractedPage } from './types';

/** A page with more text than this is content, whatever words it uses. */
const MAX_CHALLENGE_TEXT = 1500;

const TITLES =
  /^\s*(just a moment|attention required|access (to this page has been )?denied|pardon our interruption|robot check|human verification|security check|are you (a robot|human)|verify(ing)? (that )?you are (a )?human|ddos-guard|you have been blocked|request blocked)/i;
const PHRASES =
  /verify(ing)? (that )?you are (a )?human|confirm (that )?you are (a )?human|(are you|you are not) a robot|complete the (security check|captcha)|unusual traffic from your|checking your browser before/i;
/** Only in the challenge pages themselves, not in the scripts these services add to ordinary pages. */
const MARKUP = /_cf_chl_opt|gokuProps|id=["']px-captcha|captcha-delivery\.com\/captcha|<iframe[^>]+_Incapsula_Resource/i;

/** Cloudflare says so in a header when it answers with a challenge instead of the page. */
export function isChallengeResponse(headers: Headers): boolean {
  return headers.get('cf-mitigated')?.toLowerCase() === 'challenge';
}

/**
 * True when a page that arrived normally is really a CAPTCHA or "access
 * denied" page. A CAPTCHA widget alone does not count: contact and login forms
 * have those too.
 */
export function isChallengePage(html: string, page: ExtractedPage): boolean {
  if (page.text.length > MAX_CHALLENGE_TEXT) return false;
  return TITLES.test(page.title) || PHRASES.test(page.text) || MARKUP.test(html);
}
