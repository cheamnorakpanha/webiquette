import { unicode } from './symbols';

/** https://no-color.org: any non-empty NO_COLOR turns colour off. */
export const colorEnabled = !process.env.NO_COLOR;

/** A colour, or undefined so Ink emits no colour codes at all under NO_COLOR. */
type Color = string | undefined;
const tone = (hex: string): Color => (colorEnabled ? hex : undefined);

/**
 * Semantic colours. Components ask for a role, never a hex value, so the whole
 * app can be re-skinned here. On 16-colour terminals Ink maps each hex to the
 * nearest ANSI colour.
 */
export const theme = {
  /** Brand teal: the prompt, values, the thing in progress. */
  primary: tone('#5eead4'),
  /** Violet: focus, headings, the element that has the keyboard. */
  accent: tone('#a78bfa'),
  /** Allowed paths and things that went well. */
  success: tone('#86efac'),
  /** Disallowed paths and failures. */
  danger: tone('#f87171'),
  warning: tone('#fbbf24'),
  /** Secondary text: labels, hints, placeholders. */
  muted: tone('#94a3b8'),
  /** Resting borders. */
  border: tone('#64748b'),
  /** Text drawn on a coloured background. */
  onColor: tone('#0f172a'),
  /** Background behind text the user typed. */
  surface: tone('#1e293b'),
} as const;

/** Wordmark gradient, left to right: silk white, soft teal, violet. */
export const BRAND_GRADIENT = ['#f8fafc', '#5eead4', '#a78bfa'];

/** Rounded corners where the terminal can draw them. */
export const borderStyle = unicode ? 'round' : 'classic';

/** What the spinner says while robots.txt is being read. */
export const ANALYZING_VERBS = ['Knocking politely', 'Reading the house rules', 'Checking the guest list', 'Minding our manners'];

/** What the spinner says during a crawl. */
export const CRAWLING_VERBS = ['Spinning the web', 'Waiting our turn', 'Treading lightly', 'Following the threads', 'Saying please'];
