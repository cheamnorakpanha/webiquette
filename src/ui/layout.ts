import stringWidth from 'string-width';
import { WORDMARKS, WORDMARK_SIZES, type WordmarkSize } from './theme/logo';

/** Width tiers. Everything responsive keys off these. */
export type Tier = 'wide' | 'medium' | 'narrow';

export const WIDE_MIN = 100;
export const MEDIUM_MIN = 60;
/** The two welcome panels sit side by side from this width up. */
export const SIDE_BY_SIDE_MIN = 80;
/** Below this many rows a screen counts as short and hides optional detail. */
export const SHORT_ROWS = 24;
/** Below this many rows the key-hint line is dropped to save space. */
export const HINTS_MIN_ROWS = 20;
/** Columns kept free around the wordmark, in total. */
export const WORDMARK_MARGIN = 4;

export function tierFor(columns: number): Tier {
  if (columns >= WIDE_MIN) return 'wide';
  return columns >= MEDIUM_MIN ? 'medium' : 'narrow';
}

// ---------------------------------------------------------------- footer

/**
 * The home screen's key hints. The footer reserves exactly the rows these need, on every screen, so the
 * input box never shifts. Screens with more hints list the important ones first; the rest are clipped.
 */
export const HOME_HINTS = [
  ['?', 'shortcuts'],
  ['/', 'commands'],
  ['Ctrl+B', 'back'],
  ['Ctrl+C', 'quit'],
] as const;

/** Width of the ` · ` between chips and between hints. */
const SEPARATOR = 3;

/** Rows needed to lay items out left to right, wrapping whole items, as Flexbox wrap does. */
export function wrapRows(widths: number[], available: number): number {
  let rows = 1;
  let used = 0;
  widths.forEach((width, i) => {
    // Every item but the last carries its trailing separator with it.
    const item = width + (i < widths.length - 1 ? SEPARATOR : 0);
    if (used > 0 && used + item > available) {
      rows++;
      used = 0;
    }
    used += item;
  });
  return rows;
}

export interface FooterPlan {
  chipRows: number;
  /** 0 when the hint line is dropped. */
  hintRows: number;
  /** Input box, chips and hints together. */
  height: number;
}

/**
 * How tall the footer is at this terminal size. The answer depends only on the
 * size and the chip text, never on which screen is showing, so the input box
 * sits on the same rows everywhere.
 */
export function planFooter(columns: number, rows: number, chips: Array<{ label: string; value: string | number }>): FooterPlan {
  const inner = Math.max(1, columns - 2);
  const chipRows = wrapRows(
    chips.map((chip) => stringWidth(`${chip.label} ${chip.value}`)),
    inner,
  );
  const hintRows =
    rows < HINTS_MIN_ROWS
      ? 0
      : wrapRows(
          HOME_HINTS.map(([key, label]) => stringWidth(`${key} ${label}`)),
          inner,
        );
  return { chipRows, hintRows, height: 3 + chipRows + hintRows };
}

// ---------------------------------------------------------------- wordmark and welcome

/**
 * The largest wordmark that fits: its measured width plus the margin within
 * the terminal width, and its height within the rows on offer. Null when not
 * even the one-line version fits the height.
 */
export function pickWordmark(columns: number, availableRows: number, unicode: boolean): WordmarkSize | null {
  for (const size of WORDMARK_SIZES) {
    if (!unicode && size !== 'xs') continue;
    const mark = WORDMARKS[size];
    const width = Math.max(...mark.rows.map((row) => stringWidth(row)));
    if (width + WORDMARK_MARGIN <= columns && mark.height <= availableRows) return size;
  }
  return null;
}

// ---------------------------------------------------------------- welcome hero

/** Blank rows between the wordmark and the tagline. */
export const TAGLINE_GAP = 1;
/** Blank rows between the tagline and the panels. */
export const PANELS_GAP = 2;
/** Columns between the two panels when they sit side by side. */
export const PANEL_GAP = 2;
/** The panels together are never wider than this. */
export const PANELS_MAX_WIDTH = 100;
/** Columns the number or check mark takes in front of each item, including its space. */
export const MARKER_WIDTH = 2;
/** Under this many rows the panels are hidden. */
export const PANELS_MIN_ROWS = 24;
/** Under this many rows only the one-line wordmark is shown. */
export const WORDMARK_MIN_ROWS = 15;

/** How many lines `text` takes when word-wrapped to `width` columns. */
export function wrappedLines(text: string, width: number): number {
  let lines = 1;
  let used = 0;
  for (const word of text.split(' ')) {
    const size = stringWidth(word);
    if (used > 0 && used + 1 + size > width) {
      lines++;
      used = size;
    } else {
      used += (used > 0 ? 1 : 0) + size;
    }
    // A single word longer than the line is broken across lines.
    if (used > width) {
      lines += Math.ceil(used / Math.max(1, width)) - 1;
      used %= Math.max(1, width);
    }
  }
  return lines;
}

/** Rows one info panel takes at a given width, with or without its inner padding. */
export function infoPanelRows(items: string[], width: number, compact: boolean): number {
  const textWidth = Math.max(1, width - 2 - 4 - MARKER_WIDTH); // border, paddingX of 2, marker
  const body = items.reduce((sum, item) => sum + wrappedLines(item, textWidth), 0);
  // Border, title and items; the roomy version adds a row of padding above and below and a blank row under the title.
  return 2 + 1 + body + (compact ? 0 : 3);
}

export interface WelcomePlan {
  wordmark: WordmarkSize;
  /** Side by side, stacked, or hidden. */
  panels: 'columns' | 'stacked' | 'none';
  /** Width of each panel. */
  panelWidth: number;
  /** True when the panels give up their inner padding so a readable wordmark still fits. */
  compact: boolean;
  /** Rows kept free under the hero so it sits slightly above the true middle. */
  lift: number;
}

interface WelcomeInput {
  columns: number;
  rows: number;
  /** False on terminals that cannot draw the block-letter wordmarks. */
  unicode: boolean;
  /** Rows the footer takes at this size. */
  footerHeight: number;
  /** The text of each panel's items, needed to know how tall the panels are once wrapped. */
  steps: string[];
  rules: string[];
}

/** Rows the hero block takes, not counting the lift under it. */
export function heroRows(plan: WelcomePlan, steps: string[], rules: string[]): number {
  const brand = WORDMARKS[plan.wordmark].height + TAGLINE_GAP + 1;
  if (plan.panels === 'none') return brand;
  const left = infoPanelRows(steps, plan.panelWidth, plan.compact);
  const right = infoPanelRows(rules, plan.panelWidth, plan.compact);
  return brand + PANELS_GAP + (plan.panels === 'columns' ? Math.max(left, right) : left + right);
}

/**
 * Decide what the welcome hero shows. The hero is one block (wordmark,
 * tagline, panels) with fixed spacing inside it; this picks the largest
 * wordmark with which the whole block still fits above the footer.
 *
 * When the full-size panels would leave room only for the one-line wordmark,
 * they first give up their padding, and only then are dropped.
 */
export function planWelcome({ columns, rows, unicode, footerHeight, steps, rules }: WelcomeInput): WelcomePlan {
  const zone = rows - 1 - footerHeight;
  const maxWidth = Math.max(MARKER_WIDTH + 8, Math.min(columns - 8, PANELS_MAX_WIDTH));
  const sideBySide = columns >= SIDE_BY_SIDE_MIN;
  const panelWidth = sideBySide ? Math.floor((maxWidth - PANEL_GAP) / 2) : maxWidth;
  const bare: WelcomePlan = { wordmark: 'xs', panels: 'none', panelWidth, compact: false, lift: 0 };

  if (rows < WORDMARK_MIN_ROWS) return bare;

  const layout = sideBySide ? 'columns' : 'stacked';
  const options: Array<Pick<WelcomePlan, 'panels' | 'compact'>> =
    rows < PANELS_MIN_ROWS
      ? [{ panels: 'none', compact: false }]
      : [
          { panels: layout, compact: false },
          { panels: layout, compact: true },
          { panels: 'none', compact: false },
        ];
  // The best the width allows, whatever the height: no point holding out for more than this.
  const widest = pickWordmark(columns, Number.POSITIVE_INFINITY, unicode) ?? 'xs';

  for (const option of options) {
    for (const lift of [1, 0]) {
      const plan: WelcomePlan = { ...bare, ...option, lift };
      const rest = heroRows({ ...plan, wordmark: 'xs' }, steps, rules) - WORDMARKS.xs.height;
      const wordmark = pickWordmark(columns, zone - rest - lift, unicode);
      if (!wordmark) continue;
      const readable = wordmark !== 'xs' || widest === 'xs' || option.panels === 'none';
      if (readable) return { ...plan, wordmark };
    }
  }
  return bare;
}
