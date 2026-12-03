import { afterEach, describe, expect, test } from 'bun:test';
import stringWidth from 'string-width';
import { DEFAULT_SETTINGS, type AppConfig } from '../src/config';
import { App } from '../src/ui/App';
import { settingsChips } from '../src/ui/AppShell';
import { GETTING_STARTED, houseRules } from '../src/ui/Home';
import {
  PANELS_MAX_WIDTH,
  heroRows,
  infoPanelRows,
  pickWordmark,
  planFooter,
  planWelcome,
  tierFor,
  wrapRows,
  wrappedLines,
} from '../src/ui/layout';
import { TAGLINE, WORDMARKS, WORDMARK_SIZES, detectUnicode, type WordmarkSize } from '../src/ui/theme';
import { renderAt } from './harness';
import { fakeSite, html, links, waitFor } from './helpers';

/** The sizes the footer must stay pinned at. */
const SIZES = [
  [120, 30],
  [80, 24],
  [60, 20],
  [40, 15],
] as const;

/** The sizes the welcome hero must be centred at. */
const HERO_SIZES = [
  [160, 40],
  [120, 30],
  [80, 24],
  [60, 20],
] as const;

const config: AppConfig = { initialUrl: '', outputBaseDir: null, settings: { ...DEFAULT_SETTINGS, delayMs: 0 } };
const site = () =>
  fakeSite({
    '/robots.txt': { body: 'User-agent: *\nDisallow: /admin/', headers: { 'content-type': 'text/plain' } },
    '/': html(links('/blog/one', '/about', '/a/1', '/b/1', '/c/1', '/d/1', '/e/1', '/f/1', '/g/1', '/h/1'), 'Home'),
  });

const mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount();
});

const pause = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

async function mount(columns: number, rows: number) {
  const ui = renderAt(<App config={config} fetchImpl={site().fetch} />, columns, rows);
  mounted.push(ui);
  await pause(60);
  const type = async (keys: string) => {
    ui.stdin.write(keys);
    await pause();
  };
  // The last match: the command menu, drawn above the box, also has a pointer at the start of a line.
  const inputRow = () => ui.lines().findLastIndex((line) => line.startsWith('│ ❯'));
  return { ...ui, type, inputRow };
}

const widest = (lines: string[]) => Math.max(...lines.map((line) => stringWidth(line)));
const shows = (frame: string, size: WordmarkSize) => WORDMARKS[size].rows.every((row) => !row.trim() || frame.includes(row.trim()));
const chips = settingsChips(config.settings);
const footerHeight = (columns: number, rows: number) => planFooter(columns, rows, chips).height;
const rules = houseRules(config.settings);
const plan = (columns: number, rows: number, unicode = true) =>
  planWelcome({ columns, rows, unicode, footerHeight: footerHeight(columns, rows), steps: GETTING_STARTED, rules });

/** Blank columns to the left and right of the non-blank part of a line. */
function margins(line: string, columns: number): [left: number, right: number] {
  const left = line.length - line.trimStart().length;
  return [left, columns - stringWidth(line.trimEnd())];
}

describe('tiers', () => {
  test('width decides the tier', () => {
    expect([120, 100, 99, 60, 59, 40].map(tierFor)).toEqual(['wide', 'wide', 'medium', 'medium', 'narrow', 'narrow']);
  });
});

describe('logo constants', () => {
  test('every row of a variant is trimmed then padded to the recorded width', () => {
    for (const size of WORDMARK_SIZES) {
      const mark = WORDMARKS[size];
      expect(mark.rows).toHaveLength(mark.height);
      for (const row of mark.rows) expect(stringWidth(row)).toBe(mark.width);
      // Padding is only ever what is needed: the widest row has no trailing space.
      expect(mark.rows.some((row) => row === row.trimEnd())).toBe(true);
    }
  });

  test('variants run from largest to smallest', () => {
    const areas = WORDMARK_SIZES.map((size) => WORDMARKS[size].width * WORDMARKS[size].height);
    expect(areas).toEqual([...areas].sort((a, b) => b - a));
    expect(WORDMARKS.xl.height).toBeGreaterThanOrEqual(8);
    expect(WORDMARKS.xs.height).toBe(1);
  });
});

describe('pickWordmark', () => {
  test('takes the largest variant that leaves 4 columns of margin', () => {
    expect(pickWordmark(200, 20, true)).toBe('xxl');
    expect(pickWordmark(WORDMARKS.xl.width + 4, 20, true)).toBe('xl');
    // One column short of the big wordmark: the next one that fits this width is used.
    expect(pickWordmark(WORDMARKS.xl.width + 3, 20, true)).toBe('md');
    expect(pickWordmark(WORDMARKS.md.width + 3, 20, true)).toBe('sm');
    expect(pickWordmark(WORDMARKS.sm.width + 3, 20, true)).toBe('xs');
  });

  test('steps down one size at a time as the height tightens', () => {
    expect(pickWordmark(200, 20, true)).toBe('xxl');
    expect(pickWordmark(200, 19, true)).toBe('xl');
    expect(pickWordmark(200, 13, true)).toBe('xl');
    expect(pickWordmark(200, 7, true)).toBe('lg');
    expect(pickWordmark(200, 5, true)).toBe('md');
    expect(pickWordmark(200, 3, true)).toBe('sm');
    expect(pickWordmark(200, 1, true)).toBe('xs');
    expect(pickWordmark(200, 0, true)).toBeNull();
  });

  test('terminals without Unicode only get the text version', () => {
    expect(pickWordmark(200, 20, false)).toBe('xs');
  });
});

describe('planFooter', () => {
  test('wraps whole chips and keeps one height per terminal size', () => {
    // Two items and the separator between them need 5 + 3 + 5 columns.
    expect(wrapRows([5, 5, 5], 21)).toBe(1);
    expect(wrapRows([5, 5, 5], 13)).toBe(2);
    expect(wrapRows([5, 5, 5], 12)).toBe(3);
    expect(planFooter(120, 30, chips)).toEqual({ chipRows: 1, hintRows: 1, height: 5 });
    expect(planFooter(40, 24, chips)).toMatchObject({ chipRows: 2, hintRows: 2 });
  });

  test('drops the hint line under 20 rows', () => {
    expect(planFooter(120, 19, chips).hintRows).toBe(0);
    expect(planFooter(120, 20, chips).hintRows).toBe(1);
  });
});

describe('planWelcome', () => {
  test('counts wrapped lines the way the panels wrap them', () => {
    expect(wrappedLines('Paste a URL and press Enter', 27)).toBe(1);
    expect(wrappedLines('Review what robots.txt allows', 27)).toBe(2);
    // "three" does not fit on a 3-column line, so it is broken in two.
    expect(wrappedLines('one two three', 3)).toBe(4);
    expect(wrappedLines('one two', 3)).toBe(2);
    // Border 2 + padding 2 + title 1 + blank 1 + three one-line items.
    expect(infoPanelRows(GETTING_STARTED, 49, false)).toBe(9);
    expect(infoPanelRows(GETTING_STARTED, 49, true)).toBe(6);
  });

  test('picks the hero for each acceptance size', () => {
    expect(plan(160, 40)).toEqual({ wordmark: 'xxl', panels: 'columns', panelWidth: 49, compact: false, lift: 1 });
    expect(plan(120, 30)).toEqual({ wordmark: 'xl', panels: 'columns', panelWidth: 49, compact: false, lift: 1 });
    expect(plan(80, 24)).toMatchObject({ wordmark: 'md', panels: 'columns', panelWidth: 35, compact: true });
    expect(plan(60, 20)).toMatchObject({ wordmark: 'sm', panels: 'none' });
  });

  test('the panels together are never wider than 100 columns or the terminal less 8', () => {
    for (const columns of [80, 90, 108, 120, 160, 300]) {
      const chosen = plan(columns, 60);
      expect(chosen.panels).toBe('columns');
      const total = chosen.panelWidth * 2 + 2;
      expect(total).toBeLessThanOrEqual(Math.min(columns - 8, PANELS_MAX_WIDTH));
      expect(total).toBeGreaterThanOrEqual(Math.min(columns - 8, PANELS_MAX_WIDTH) - 1);
    }
  });

  test('under 80 columns the panels stack at one shared width', () => {
    expect(plan(79, 60)).toMatchObject({ panels: 'stacked', panelWidth: 71 });
    expect(plan(80, 60).panels).toBe('columns');
  });

  test('under 24 rows the panels go; under 15 only the one-line wordmark is left', () => {
    expect(plan(160, 24).panels).toBe('columns');
    expect(plan(160, 23)).toMatchObject({ panels: 'none', wordmark: 'xl' });
    expect(plan(160, 15)).toMatchObject({ panels: 'none', wordmark: 'lg' });
    expect(plan(160, 14)).toMatchObject({ panels: 'none', wordmark: 'xs' });
  });

  test('whatever is chosen fits above the footer, with its 4 columns of margin', () => {
    for (let columns = 30; columns <= 220; columns += 7) {
      for (let rows = 12; rows <= 60; rows += 3) {
        const chosen = plan(columns, rows);
        const zone = rows - 1 - footerHeight(columns, rows);
        expect(heroRows(chosen, GETTING_STARTED, rules) + chosen.lift).toBeLessThanOrEqual(zone);
        if (chosen.wordmark !== 'xs') expect(WORDMARKS[chosen.wordmark].width + 4).toBeLessThanOrEqual(columns);
      }
    }
  });
});

describe('the pinned footer', () => {
  for (const [columns, rows] of SIZES) {
    test(`${columns}x${rows}: the frame fills the terminal and the footer sits on the bottom rows`, async () => {
      const ui = await mount(columns, rows);
      const lines = ui.lines();

      // One row short of the terminal, so Ink never has to clear the whole screen.
      expect(lines).toHaveLength(rows - 1);
      expect(widest(lines)).toBeLessThanOrEqual(columns);

      const footer = planFooter(columns, rows, chips);
      expect(ui.inputRow()).toBe(rows - 1 - footer.height + 1);
      expect(lines.at(-1 - (footer.hintRows > 0 ? footer.hintRows : 0))).toContain('csv');
      expect(ui.frame()).toContain(TAGLINE);
    });

    test(`${columns}x${rows}: the input box does not move between screens or when overlays open`, async () => {
      const ui = await mount(columns, rows);
      const home = ui.inputRow();
      const stays = () => {
        expect(ui.inputRow()).toBe(home);
        expect(ui.lines()).toHaveLength(rows - 1);
        expect(widest(ui.lines())).toBeLessThanOrEqual(columns);
      };

      await ui.type('/');
      expect(ui.frame()).toContain('Commands');
      stays();
      await ui.type('\u0015');
      await ui.type('?');
      expect(ui.frame()).toContain('Shortcuts');
      stays();
      await ui.type('\u0002');

      await ui.type('/help\r');
      stays();

      await ui.type('example.com\r');
      await waitFor(() => ui.frame().includes('OK'));
      await pause();
      stays();

      await ui.type('\r');
      await waitFor(() => ui.frame().includes('Choose what to crawl'));
      stays();

      await ui.type('\r');
      await waitFor(() => ui.frame().includes('Crawl of example.com finished') || ui.frame().includes('DONE'));
      stays();
    });
  }
});

describe('welcome hero', () => {
  /** First and last rows of the hero, found from the frame alone. */
  function heroBounds(lines: string[], inputRow: number) {
    const zone = lines.slice(0, inputRow - 1);
    const first = zone.findIndex((line) => line.trim() !== '');
    const last = zone.findLastIndex((line) => line.trim() !== '');
    return { first, last, above: first, below: zone.length - 1 - last };
  }

  for (const [columns, rows] of HERO_SIZES) {
    test(`${columns}x${rows}: the hero is centred both ways`, async () => {
      const ui = await mount(columns, rows);
      const lines = ui.lines();
      const chosen = plan(columns, rows);
      expect(shows(ui.frame(), chosen.wordmark)).toBe(true);

      // Vertically: equal free space above and below, within 1 row.
      const { first, last, above, below } = heroBounds(lines, ui.inputRow());
      expect(last - first + 1).toBe(heroRows(chosen, GETTING_STARTED, rules));
      expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
      // Never below the middle: the spare row, if any, goes underneath.
      expect(below).toBeGreaterThanOrEqual(above);

      // Horizontally: the wordmark block and the panels have equal margins, within 1 column.
      const widestMarkRow = WORDMARKS[chosen.wordmark].rows.find((row) => row === row.trimEnd()) ?? '';
      const centred = [widestMarkRow.trimStart(), TAGLINE, ...(chosen.panels === 'columns' ? ['╮  ╭'] : [])];
      for (const text of centred) {
        const line = lines.find((candidate) => candidate.includes(text)) ?? '';
        const [left, right] = margins(line, columns);
        // The widest row may start with a space inside the art, so allow for the block's own indent.
        const indent = text === widestMarkRow.trimStart() ? widestMarkRow.length - widestMarkRow.trimStart().length : 0;
        // The tagline is centred inside the hero, which is itself centred: two roundings, so allow 2.
        expect(Math.abs(left - indent - right)).toBeLessThanOrEqual(text === TAGLINE ? 2 : 1);
      }
    });
  }

  test('the parts sit at fixed distances: 1 blank row, then 2', async () => {
    const lines = (await mount(160, 40)).lines();
    const lastMarkRow = lines.findLastIndex((line) => /[█▓▒░▄▀]/.test(line));
    const tagline = lines.findIndex((line) => line.includes(TAGLINE));
    const panelTop = lines.findIndex((line) => line.includes('╭') && line.includes('╮  ╭'));
    expect(tagline - lastMarkRow).toBe(2);
    expect(panelTop - tagline).toBe(3);
  });

  test('the panels are side by side, equal, 2 columns apart and at most 100 wide', async () => {
    const lines = (await mount(160, 40)).lines();
    const top = lines.find((line) => line.includes('╮  ╭'))?.trim() ?? '';
    const [left = '', right = ''] = top.split('  ');
    expect(stringWidth(top)).toBeLessThanOrEqual(100);
    expect(stringWidth(left)).toBe(stringWidth(right));
    expect(top).not.toContain('╮ ╭');

    // Equal height: both boxes open and close on the same rows.
    const topRow = lines.findIndex((line) => line.includes('╮  ╭'));
    const bottomRow = lines.findIndex((line) => line.includes('╯  ╰'));
    expect(bottomRow - topRow + 1).toBe(9);
    // Padding, an accent title, a blank row, then the items.
    expect(lines[topRow + 1]).not.toMatch(/[A-Za-z]/);
    expect(lines[topRow + 2]).toMatch(/Getting started.*House rules/);
    expect(lines[topRow + 3]).not.toMatch(/[A-Za-z]/);
    expect(lines[topRow + 4]).toMatch(/1 Paste a URL and press Enter.*✔ robots\.txt is read first, always/);
  });

  test('wrapped item lines hang under the text, not under the number or check mark', async () => {
    const lines = (await mount(80, 24)).lines();
    const first = lines.find((line) => line.includes('2 Review what robots.txt')) ?? '';
    const second = lines[lines.indexOf(first) + 1] ?? '';
    expect(second).toContain('allows');
    expect(second.indexOf('allows')).toBe(first.indexOf('Review'));
  });

  test('under 80 columns the panels stack, centred, at the same width', async () => {
    const lines = (await mount(70, 40)).lines();
    const tops = lines.filter((line) => line.trim().startsWith('╭') && line.trim().endsWith('╮')).slice(0, 2);
    expect(tops).toHaveLength(2);
    expect(stringWidth(tops[0]?.trim() ?? '')).toBe(stringWidth(tops[1]?.trim() ?? ''));
    const [left, right] = margins(tops[0] ?? '', 70);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
    expect(lines.join('\n')).toContain('House rules');
  });

  test('under 24 rows only the wordmark and tagline are shown; under 15 the one-line wordmark', async () => {
    const short = await mount(120, 20);
    expect(short.frame()).not.toContain('Getting started');
    expect(shows(short.frame(), plan(120, 20).wordmark)).toBe(true);
    expect(plan(120, 20).wordmark).not.toBe('xs');

    const tiny = await mount(120, 14);
    expect(tiny.frame()).toContain(WORDMARKS.xs.rows[0] ?? '');
    expect(tiny.frame()).toContain(TAGLINE);
  });

  test('there is no header above the hero on the welcome screen, but other screens keep one', async () => {
    const ui = await mount(120, 40);
    expect(ui.lines()[0]?.trim()).toBe('');
    await ui.type('/help\r');
    expect(ui.lines()[0]).toContain(WORDMARKS.xs.rows[0] ?? '');
  });

  test('resizing re-picks the wordmark, re-centres the hero and keeps the footer pinned', async () => {
    const ui = await mount(160, 40);
    expect(shows(ui.frame(), 'xxl')).toBe(true);

    for (const [columns, rows] of [[60, 20], [120, 30], [160, 40]] as const) {
      ui.resize(columns, rows);
      await waitFor(() => ui.lines().length === rows - 1 && shows(ui.frame(), plan(columns, rows).wordmark));
      const lines = ui.lines();
      expect(widest(lines)).toBeLessThanOrEqual(columns);
      expect(ui.inputRow()).toBe(rows - 1 - planFooter(columns, rows, chips).height + 1);
      const { above, below } = heroBounds(lines, ui.inputRow());
      expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
    }
  });
});

describe('long content is windowed, not pushed off screen', () => {
  test('the path list scrolls inside its panel with an indicator', async () => {
    const ui = await mount(100, 24);
    await ui.type('example.com\r');
    await waitFor(() => ui.frame().includes('Allowed (11)'));
    await pause();
    expect(ui.frame()).toMatch(/… \d+ more/);

    await ui.type('\r');
    await waitFor(() => ui.frame().includes('1 of 11 selected'));
    expect(ui.frame()).toMatch(/↓ \d+ more/);
    expect(ui.lines()).toHaveLength(23);

    // Moving the cursor far down scrolls the window; the top indicator appears.
    for (let i = 0; i < 8; i++) await ui.type('\u001B[B');
    expect(ui.frame()).toMatch(/↑ \d+ more/);
    expect(ui.lines()).toHaveLength(23);
  });

  test('a long transcript shows its newest lines and says how many are above', async () => {
    const ui = await mount(100, 24);
    await ui.type('/help\r');
    await ui.type('/settings\r');
    expect(ui.frame()).toMatch(/↑ \d+ earlier lines/);
    expect(ui.frame()).toContain('Change one with /set');
    expect(ui.lines()).toHaveLength(23);
  });
});

describe('input validity indicator', () => {
  test('shows a check for a usable URL and a cross otherwise', async () => {
    const ui = await mount(80, 24);
    const inputLine = () => ui.lines()[ui.inputRow()] ?? '';

    expect(inputLine()).not.toMatch(/[✔✖]/);
    await ui.type('exa');
    expect(inputLine()).toContain('✖');
    await ui.type('mple.com');
    expect(inputLine()).toContain('✔');
  });
});

describe('fallbacks', () => {
  test('Unicode is assumed on modern terminals and refused on legacy ones', () => {
    expect(detectUnicode({ TERM: 'xterm-256color' }, 'linux')).toBe(true);
    expect(detectUnicode({ TERM: 'linux' }, 'linux')).toBe(false);
    expect(detectUnicode({ WT_SESSION: 'abc' }, 'win32')).toBe(true);
    expect(detectUnicode({ TERM_PROGRAM: 'vscode' }, 'win32')).toBe(true);
    expect(detectUnicode({}, 'win32')).toBe(false);
    expect(detectUnicode({ WT_SESSION: 'abc', WEBIQUETTE_ASCII: '1' }, 'win32')).toBe(false);
  });
});
