import { afterAll, describe, expect, test } from 'bun:test';
import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCli, type AppConfig } from '../src/config';
import type { FetchLike } from '../src/core/http';
import { runHeadless } from '../src/headless';
import { fakeSite, html, links, type Route } from './helpers';

const temp = await mkdtemp(join(tmpdir(), 'webiquette-headless-'));
afterAll(() => rm(temp, { recursive: true, force: true }));

function config(...args: string[]): AppConfig {
  const cli = parseCli([...args, '--delay', '0', '--retries', '0'], {});
  if (cli.kind !== 'run') throw new Error(JSON.stringify(cli));
  return cli.config;
}

async function run(args: string[], fetchImpl: FetchLike, signal?: AbortSignal) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runHeadless(config(...args), { out: (l) => out.push(l), err: (l) => err.push(l), fetchImpl, signal });
  const dir = out[0] ?? '';
  const results = async () => JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'));
  return { code, out, err: err.join('\n'), dir, results };
}

let folder = 0;
const start = (...args: string[]) => ['example.com', '--headless', '--out', join(temp, `${++folder}`), ...args];

const SITE = {
  '/robots.txt': 'User-agent: *\nDisallow: /admin',
  '/': html(links('/blog/one', '/blog/two', '/about', '/admin'), 'Home'),
  '/blog/one': html('1', 'One'),
  '/blog/two': html('2', 'Two'),
  '/about': html('a', 'About'),
};
const titles = (json: { pages: { title: string }[] }) => json.pages.map((page) => page.title).sort();

describe('headless', () => {
  test('crawls, prints only the folder on stdout and leaves no journal', async () => {
    const result = await run(start('--csv'), fakeSite(SITE).fetch);
    expect(result.code).toBe(0);
    expect(result.out).toHaveLength(1);
    expect((await readdir(result.dir)).sort()).toEqual(['results.csv', 'results.json']);
    expect(titles(await result.results())).toEqual(['About', 'Home', 'One', 'Two']);
  });

  test('--path limits the crawl and refuses disallowed paths', async () => {
    const result = await run(start('--path', '/blog'), fakeSite(SITE).fetch);
    expect(titles(await result.results())).toEqual(['One', 'Two']);

    const refused = await run(start('--path', '/admin'), fakeSite(SITE).fetch);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('robots.txt disallows /admin');
  });

  test('fails when the site is blocked, unreachable or empty', async () => {
    expect((await run(start(), fakeSite({ '/robots.txt': 'User-agent: *\nDisallow: /' }).fetch)).code).toBe(1);
    expect((await run(start(), fakeSite({ '/robots.txt': { status: 503 } }).fetch)).err).toContain('HTTP 503');
    expect((await run(start(), fakeSite({}).fetch)).code).toBe(1);
    expect((await run(start(), async () => Promise.reject(new Error('offline')))).err).toContain('offline');
  });

  test('checks its options', () => {
    const error = (...args: string[]) => {
      const cli = parseCli(args, {});
      return cli.kind === 'error' ? cli.message : cli.kind;
    };
    expect(error('--headless')).toContain('needs a URL');
    expect(error('example.com', '--path', '/a')).toContain('--headless');
    expect(error('example.com', '--resume', 'x')).toContain('--resume');
    expect(error('--resume', 'x', '--depth', '1')).toContain('--depth');
  });
});

describe('resume', () => {
  test('continues after the page limit, without fetching anything twice', async () => {
    const first = await run(start('--max-pages', '2', '--concurrency', '1'), fakeSite(SITE).fetch);
    expect(await first.results()).toMatchObject({ complete: false, limitReached: true });
    expect(first.err).toContain('--resume');

    const site = fakeSite(SITE);
    const second = await run(['--resume', first.dir, '--max-pages', '50'], site.fetch);
    expect(second.code).toBe(0);
    expect(second.dir).toBe(first.dir);
    expect(await second.results()).toMatchObject({ complete: true });
    expect(titles(await second.results())).toEqual(['About', 'Home', 'One', 'Two']);
    // The analysis looks at the start page again; the crawl does not.
    expect(site.requests.map((url) => new URL(url).pathname)).toEqual(['/robots.txt', '/', '/blog/two', '/about']);
    expect(await readdir(first.dir)).toEqual(['results.json']);
  });

  test('recovers from a crash that cut the journal short, and retries temporary failures', async () => {
    const broken = fakeSite({ ...SITE, '/blog/two': { status: 503 } });
    const first = await run(start('--max-pages', '3', '--concurrency', '1'), broken.fetch);
    // What a crash leaves behind: no results.json, and half a line at the end.
    await rm(join(first.dir, 'results.json'));
    await appendFile(join(first.dir, 'crawl.jsonl'), '{"page":{"url":"https://exam');

    const second = await run(['--resume', first.dir, '--max-pages', '50'], fakeSite(SITE).fetch);
    expect(second.code).toBe(0);
    expect(titles(await second.results())).toEqual(['About', 'Home', 'One', 'Two']);
  });

  test('an interrupted crawl saves, exits with 130 and can be resumed', async () => {
    const stop = new AbortController();
    const site = fakeSite(SITE);
    const first = await run(
      start('--concurrency', '1'),
      (url, init) => {
        if (url.endsWith('/blog/two')) stop.abort();
        return site.fetch(url, init);
      },
      stop.signal,
    );
    expect(first.code).toBe(130);
    expect(titles(await first.results())).toEqual(['Home', 'One']);

    const second = await run(['--resume', first.dir], fakeSite(SITE).fetch);
    expect(titles(await second.results())).toEqual(['About', 'Home', 'One', 'Two']);
  });

  test('exits with 3 when the site refuses, and picks those pages up later', async () => {
    const many = Array.from({ length: 12 }, (_, i) => `/m${i}`);
    const routes = (route: Route) => ({ '/': html(links(...many), 'Home'), ...Object.fromEntries(many.map((p) => [p, route])) });
    const first = await run(start('--concurrency', '1'), fakeSite(routes({ status: 403 })).fetch);
    expect(first.code).toBe(3);
    expect(first.err).toContain('403');
    expect(await first.results()).toMatchObject({ complete: false, aborted: false });

    const second = await run(['--resume', first.dir], fakeSite(routes(html('ok', 'M'))).fetch);
    expect(second.code).toBe(0);
    expect(titles(await second.results())).toEqual(['Home', ...many.map(() => 'M')]);
  });

  test('says so when there is nothing to resume', async () => {
    expect((await run(['--resume', temp], fakeSite(SITE).fetch)).err).toContain('Nothing to resume');
    await writeFile(join(temp, 'crawl.jsonl'), 'junk\n');
    expect((await run(['--resume', temp], fakeSite(SITE).fetch)).err).toContain('not a crawl journal');
  });
});
