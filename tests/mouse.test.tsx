import { afterEach, describe, expect, test } from 'bun:test';
import { DEFAULT_SETTINGS, parseCli, type AppConfig } from '../src/config';
import { App } from '../src/ui/App';
import { parseClicks } from '../src/ui/mouse';
import { renderAt } from './harness';
import { fakeSite, html, links, waitFor } from './helpers';

const CTRL_B = '\u0002';
const pause = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

const mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount();
});

async function mount(mouse: boolean | undefined = true) {
  const config: AppConfig = { initialUrl: '', outputBaseDir: null, mouse, settings: { ...DEFAULT_SETTINGS, delayMs: 0 } };
  const site = fakeSite({
    '/robots.txt': { body: 'User-agent: *\nDisallow: /admin/', headers: { 'content-type': 'text/plain' } },
    '/': html(links('/blog/one', '/about'), 'Home'),
  });
  const exitCodes: number[] = [];
  const ui = renderAt(<App config={config} fetchImpl={site.fetch} onExitCode={(code) => exitCodes.push(code)} />, 100, 30);
  mounted.push(ui);
  await pause();

  /** Click the first on-screen occurrence of `text`, as the terminal would report it. */
  const click = async (text: string) => {
    const lines = ui.lines();
    const row = lines.findIndex((line) => line.includes(text));
    if (row === -1) throw new Error(`"${text}" is not on screen`);
    const column = [...(lines[row] ?? '').slice(0, (lines[row] ?? '').indexOf(text))].length;
    ui.stdin.write(`\u001B[<0;${column + 1};${row + 1}M`);
    ui.stdin.write(`\u001B[<0;${column + 1};${row + 1}m`);
    await pause();
  };
  const type = async (keys: string) => {
    ui.stdin.write(keys);
    await pause();
  };
  return { ui, click, type, exitCodes, frame: () => ui.frame() };
}

describe('parseClicks', () => {
  test('reads left-button presses as 0-based cells', () => {
    expect(parseClicks('\u001B[<0;12;5M')).toEqual([{ x: 11, y: 4 }]);
    expect(parseClicks('\u001B[<0;1;1M\u001B[<0;1;1m\u001B[<0;80;24M')).toEqual([
      { x: 0, y: 0 },
      { x: 79, y: 23 },
    ]);
  });

  test('ignores releases, other buttons, drags, the wheel and ordinary input', () => {
    expect(parseClicks('\u001B[<0;3;3m')).toEqual([]);
    expect(parseClicks('\u001B[<2;3;3M')).toEqual([]);
    expect(parseClicks('\u001B[<32;3;3M')).toEqual([]);
    expect(parseClicks('\u001B[<64;3;3M')).toEqual([]);
    expect(parseClicks('example.com\r\u001B[A')).toEqual([]);
  });
});

describe('back', () => {
  test('the hint names Ctrl+B, not Esc', async () => {
    const app = await mount();
    expect(app.frame()).toContain('Ctrl+B back');
    expect(app.frame()).not.toContain('Esc back');
  });

  test('Ctrl+B clears a typed line first, then returns to the welcome screen', async () => {
    const app = await mount();
    await app.type('/settings\r');
    expect(app.frame()).toContain('Crawl settings');
    expect(app.frame()).not.toContain('Getting started');

    await app.type('half-typed');
    await app.type(CTRL_B);
    expect(app.frame()).not.toContain('half-typed');
    expect(app.frame()).toContain('Crawl settings');

    await app.type(CTRL_B);
    expect(app.frame()).toContain('Getting started');
    expect(app.frame()).not.toContain('Crawl settings');
  });

  test('Ctrl+B cancels a robots.txt read in progress', async () => {
    const config: AppConfig = { initialUrl: '', outputBaseDir: null, settings: DEFAULT_SETTINGS };
    const never = () => new Promise<Response>(() => {});
    const ui = renderAt(<App config={config} fetchImpl={never} />, 100, 30);
    mounted.push(ui);
    await pause();

    ui.stdin.write('example.com\r');
    await waitFor(() => ui.frame().includes('ctrl+b to cancel'));
    ui.stdin.write(CTRL_B);
    await waitFor(() => ui.frame().includes('Cancelled'));
  });
});

describe('clicking the hints', () => {
  test('clicking "back" returns to the welcome screen', async () => {
    const app = await mount();
    await app.type('/settings\r');
    expect(app.frame()).toContain('Crawl settings');

    await app.click('back');
    expect(app.frame()).toContain('Getting started');
    expect(app.frame()).not.toContain('Crawl settings');
  });

  test('clicking "quit" exits', async () => {
    const app = await mount();
    await app.click('quit');
    expect(app.exitCodes).toEqual([0]);
  });

  test('clicking "shortcuts" and "commands" does what the keys do', async () => {
    const app = await mount();
    await app.click('shortcuts');
    expect(app.frame()).toContain('line start / end');
    await app.type(CTRL_B);

    // "commands" also appears in the input placeholder, so aim at the hint itself.
    await app.click('/ commands');
    expect(app.frame()).toContain('Show the current crawl settings');
  });

  test('works on the later screens too', async () => {
    const app = await mount();
    await app.type('example.com\r');
    await waitFor(() => app.frame().includes('Allowed ('));
    await pause();

    // The words also appear in the input box, so aim at the hint: key and label together.
    await app.click('enter choose paths');
    await waitFor(() => app.frame().includes('Choose what to crawl'));
    await pause();

    await app.click('back');
    await waitFor(() => app.frame().includes('Allowed ('));
    await pause();
    await app.click('back');
    await waitFor(() => app.frame().includes('Ctrl+B back'));
  });

  test('a click somewhere else does nothing, and nothing is typed', async () => {
    const app = await mount();
    const before = app.frame();
    await app.click('The scraper that asks first.');
    expect(app.frame()).toBe(before);
    expect(app.exitCodes).toEqual([]);
  });

  test('with the mouse off, clicks are ignored', async () => {
    const app = await mount(false);
    await app.click('quit');
    expect(app.exitCodes).toEqual([]);
  });

  test('--no-mouse is passed through the config', () => {
    const cli = parseCli(['--no-mouse'], {});
    expect(cli.kind === 'run' && cli.config.mouse).toBe(false);
  });
});
