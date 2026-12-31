import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from 'ink-testing-library';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, type AppConfig } from '../src/config';
import type { FetchLike } from '../src/core/http';
import { App } from '../src/ui/App';
import { fakeSite, html, links, waitFor } from './helpers';

const ENTER = '\r';
const CTRL_C = '\u0003';

const temp = await mkdtemp(join(tmpdir(), 'webiquette-ui-'));
afterAll(() => rm(temp, { recursive: true, force: true }));
afterEach(cleanup);

let run = 0;
async function mount(fetchImpl: FetchLike) {
  const outputBaseDir = join(temp, `run-${++run}`);
  const config: AppConfig = {
    initialUrl: '',
    outputBaseDir,
    settings: { ...DEFAULT_SETTINGS, delayMs: 0, maxRetries: 0 },
  };
  const exitCodes: number[] = [];
  const ui = render(<App config={config} fetchImpl={fetchImpl} onExitCode={(code) => exitCodes.push(code)} />);
  const frame = () => ui.lastFrame() ?? '';
  const sees = async (text: string) => {
    await waitFor(() => frame().includes(text));
    // Let the new screen attach its key handlers before the next key press.
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  const press = async (keys: string) => {
    ui.stdin.write(keys);
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  // Ink subscribes to stdin in an effect; give it a tick before typing.
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { frame, sees, press, exitCodes, outputBaseDir };
}

const SITE = {
  '/robots.txt': {
    body: 'User-agent: *\nDisallow: /admin/\nCrawl-delay: 0\nSitemap: https://example.com/sitemap.xml',
    headers: { 'content-type': 'text/plain' },
  },
  '/': html(links('/blog/one', '/blog/two', '/admin/panel', '/about'), 'Home'),
  '/blog/one': html('<h1>One</h1>', 'One'),
  '/blog/two': html('<h1>Two</h1>', 'Two'),
  '/about': html('<h1>About</h1>', 'About'),
};

describe('App', () => {
  test('goes from URL to saved results', async () => {
    const site = fakeSite(SITE);
    const app = await mount(site.fetch);

    await app.press('example.com');
    expect(app.frame()).toContain('example.com');
    await app.press(ENTER);

    await app.sees('robots.txt found');
    expect(app.frame()).toContain('Allowed (3)');
    expect(app.frame()).toContain('Disallowed (1)');
    expect(app.frame()).toContain('COMING SOON');
    expect(app.frame()).toContain('/admin/');
    expect(app.frame()).toContain('https://example.com/sitemap.xml');

    await app.press(ENTER);
    await app.sees('Choose what to crawl');
    expect(app.frame()).toContain('● /');
    expect(app.frame()).toContain('○ /blog');

    // Select none, then only /blog, and turn CSV on.
    await app.press('n');
    expect(app.frame()).toContain('0 of 3 selected');
    await app.press(ENTER);
    expect(app.frame()).toContain('Select at least one path');
    await app.press('\u001B[B');
    await app.press(' ');
    expect(app.frame()).toContain('● /blog');
    await app.press('c');
    await app.press(ENTER);

    await app.sees('Saved to');
    expect(app.frame()).toContain('Crawl of example.com finished');
    expect(app.frame()).toContain('results.csv');

    const fetched = site.requests.map((url) => new URL(url).pathname);
    expect(fetched).not.toContain('/admin/panel');
    expect(fetched).not.toContain('/about');

    const [folder] = await readdir(app.outputBaseDir);
    expect(folder).toMatch(/^example\.com_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
    const json = JSON.parse(await readFile(join(app.outputBaseDir, folder ?? '', 'results.json'), 'utf8'));
    expect(json.pages.map((page: { title: string }) => page.title).sort()).toEqual(['One', 'Two']);
  });

  test('greets like a shell and runs slash commands', async () => {
    const app = await mount(fakeSite(SITE).fetch);

    expect(app.frame()).toContain('The scraper that asks first.');
    expect(app.frame()).toContain('Getting started');
    expect(app.frame()).toContain('House rules');
    expect(app.frame()).toContain('? shortcuts');
    expect(app.frame()).toContain('depth 3 · pages 100');

    // ? on an empty line lists the shortcuts; the next key hides them again.
    await app.press('?');
    expect(app.frame()).toContain('line start / end');

    // Typing / opens the command menu; arrows move, Enter runs the highlighted command.
    await app.press('/');
    expect(app.frame()).not.toContain('line start / end');
    expect(app.frame()).toContain('Show the current crawl settings');
    expect(app.frame()).toContain('1 of 10');
    await app.press('\u001B[B');
    expect(app.frame()).toContain('2 of 10');
    await app.press('\u0015');

    await app.press('/he');
    expect(app.frame()).not.toContain('Leave Webiquette');
    await app.press(ENTER);
    expect(app.frame()).toContain('● Commands');
    expect(app.frame()).toContain('⎿  /help');

    // Tab fills in a command that needs an argument instead of running it.
    await app.press('/scr');
    await app.press('\t');
    expect(app.frame()).toMatch(/❯ \/scrape\s/);
    expect(app.frame()).toContain('? shortcuts');
    await app.press('\u0015');

    await app.press('/set depth 1' + ENTER);
    expect(app.frame()).toContain('Depth set to 1');
    expect(app.frame()).toContain('depth 1 · pages 100');
    await app.press('/nope' + ENTER);
    expect(app.frame()).toContain('Unknown command /nope');

    // Up arrow recalls the previous command.
    await app.press('\u001B[A');
    expect(app.frame()).toMatch(/│ ❯ \/nope/);
    await app.press('\u0015');

    await app.press('/clear' + ENTER);
    expect(app.frame()).not.toContain('Unknown command');

    // The setting changed by /set reaches the selection screen.
    await app.press('/scrape example.com' + ENTER);
    await app.sees('robots.txt found');
    await app.press(ENTER);
    await app.sees('Choose what to crawl');
    expect(app.frame()).toContain('depth 1 ·');
    expect(app.frame()).toContain('d/D depth');
  });

  test('shows validation and network errors on the input screen', async () => {
    const offline: FetchLike = async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    };
    const app = await mount(offline);

    await app.press('not a url');
    await app.press(ENTER);
    expect(app.frame()).toContain('cannot contain spaces');

    await app.press('\u0015'); // ctrl+u clears the field
    await app.press('example.com');
    await app.press(ENTER);
    await app.sees('Could not reach example.com');
  });

  test('explains a missing robots.txt and a blocked site', async () => {
    const open = await mount(fakeSite({ '/': html('hi') }).fetch);
    await open.press('example.com' + ENTER);
    await open.sees('No robots.txt (HTTP 404)');
    expect(open.frame()).toContain('every path is treated as');

    const closed = await mount(fakeSite({ '/robots.txt': { body: 'User-agent: *\nDisallow: /' } }).fetch);
    await closed.press('example.com' + ENTER);
    await closed.sees('Nothing can be crawled');
    await closed.press(ENTER);
    expect(closed.frame()).not.toContain('Choose what to crawl');
  });

  test('Ctrl+C during a crawl stops workers and saves partial results', async () => {
    const site = fakeSite(SITE);
    const stalling: FetchLike = (url, init) => {
      if (!url.includes('/blog/')) return site.fetch(url, init);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    };
    const app = await mount(stalling);

    await app.press('example.com' + ENTER);
    await app.sees('robots.txt found');
    await app.press(ENTER);
    await app.sees('Choose what to crawl');
    await app.press(ENTER);
    await app.sees('/blog/one');
    await waitFor(() => /Done\s/.test(app.frame()) && app.frame().includes('about'));

    await app.press(CTRL_C);
    await app.sees('stopped early');
    await waitFor(() => app.exitCodes.length > 0);
    expect(app.exitCodes).toEqual([130]);

    const [folder] = await readdir(app.outputBaseDir);
    const json = JSON.parse(await readFile(join(app.outputBaseDir, folder ?? '', 'results.json'), 'utf8'));
    expect(json.aborted).toBe(true);
    expect(json.complete).toBe(false);
    expect(json.pages.map((page: { url: string }) => page.url)).toContain('https://example.com/');
  });
});
