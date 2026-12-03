import { describe, expect, test } from 'bun:test';
import { buildPolicy, openPolicy } from '../src/core/robots';
import { Spider, type SpiderOptions } from '../src/core/spider';
import type { CrawlProgress } from '../src/core/types';
import { fakeSite, html, links, waitFor, type Route } from './helpers';

const ORIGIN = 'https://example.com';
const META = { robotsUrl: `${ORIGIN}/robots.txt`, httpStatus: 200 };
const OPEN = openPolicy('missing', { ...META, httpStatus: 404 });

function crawl(routes: Record<string, Route>, overrides: Partial<SpiderOptions> = {}) {
  const site = fakeSite(routes);
  const spider = new Spider({
    seeds: [`${ORIGIN}/`],
    scope: ['/'],
    siteHost: 'example.com',
    policy: OPEN,
    userAgent: 'Webiquette/test',
    concurrency: 3,
    maxDepth: 5,
    maxPages: 100,
    delayMs: 0,
    timeoutMs: 1000,
    maxRetries: 2,
    backoffBaseMs: 1,
    fetchImpl: site.fetch,
    ...overrides,
  });
  return { site, spider };
}

const paths = (urls: string[]) => urls.map((url) => new URL(url).pathname + new URL(url).search);

describe('Spider', () => {
  test('crawls breadth-first, visits each page once and extracts fields', async () => {
    const { site, spider } = crawl({
      '/': html(links('/a', '/b', '/a#again', 'http://www.example.com/a/'), 'Home'),
      '/a': html(`<h1>A</h1><p>Alpha</p>${links('/c', '/')}`, 'Page A'),
      '/b': html(links('/c'), 'Page B'),
      '/c': html('<p>Leaf</p>', 'Page C'),
    }, { concurrency: 1 });

    const result = await spider.run();

    expect(paths(site.requests)).toEqual(['/', '/a', '/b', '/c']);
    expect(result.aborted).toBe(false);
    expect(result.stats).toMatchObject({ done: 4, failed: 0, queued: 0, inProgress: 0 });

    const a = result.pages.find((page) => page.url === `${ORIGIN}/a`);
    expect(a).toMatchObject({ status: 200, ok: true, depth: 1, title: 'Page A', text: 'A\nAlpha\n/c /' });
    expect(a?.headings).toEqual([{ level: 1, text: 'A' }]);
    expect(a?.links).toEqual([`${ORIGIN}/c`, `${ORIGIN}/`]);
    expect(site.userAgents.every((ua) => ua === 'Webiquette/test')).toBe(true);
  });

  test('stays on the same site', async () => {
    const { site, spider } = crawl({
      '/': html(links('https://other.test/x', 'https://sub.example.com/y', '/local')),
      '/local': html('ok'),
    });
    await spider.run();
    expect(paths(site.requests).sort()).toEqual(['/', '/local']);
    expect(site.requests.every((url) => url.startsWith(ORIGIN))).toBe(true);
  });

  test('never fetches URLs that robots.txt disallows, including seeds', async () => {
    const policy = buildPolicy('User-agent: *\nDisallow: /private\nDisallow: /*.secret$', 'webiquette', META);
    const { site, spider } = crawl(
      {
        '/': html(links('/private/a', '/public', '/x.secret')),
        '/public': html(links('/private/b')),
      },
      { policy, seeds: [`${ORIGIN}/`, `${ORIGIN}/private/seed`] },
    );
    const result = await spider.run();

    expect(paths(site.requests).sort()).toEqual(['/', '/public']);
    expect(result.stats.blocked).toBe(4);
  });

  test('only follows links inside the selected scope', async () => {
    const { site, spider } = crawl(
      {
        '/blog/': html(links('/blog/post-1', '/shop/item', '/about')),
        '/blog/post-1': html(links('/blog/post-2', '/shop/other')),
        '/blog/post-2': html('end'),
      },
      { seeds: [`${ORIGIN}/blog/`], scope: ['/blog'] },
    );
    await spider.run();
    expect(paths(site.requests).sort()).toEqual(['/blog/', '/blog/post-1', '/blog/post-2']);
  });

  test('honors maxDepth', async () => {
    const { site, spider } = crawl(
      { '/': html(links('/1')), '/1': html(links('/2')), '/2': html(links('/3')), '/3': html('deep') },
      { maxDepth: 2 },
    );
    const result = await spider.run();
    expect(paths(site.requests)).toEqual(['/', '/1', '/2']);
    expect(result.pages.map((page) => page.depth)).toEqual([0, 1, 2]);
  });

  test('honors maxPages and reports what is left', async () => {
    const { site, spider } = crawl(
      { '/': html(links('/1', '/2', '/3', '/4', '/5')) },
      { maxPages: 3, concurrency: 2 },
    );
    const result = await spider.run();
    expect(site.requests).toHaveLength(3);
    expect(result.limitReached).toBe(true);
    expect(result.stats.queued).toBe(3);
  });

  test('retries 5xx with backoff and then succeeds', async () => {
    const { site, spider } = crawl({
      '/': (hit) =>
        hit < 3
          ? new Response('busy', { status: 503 })
          : new Response(html('finally', 'Recovered'), { headers: { 'content-type': 'text/html' } }),
    });
    const result = await spider.run();
    expect(site.requests).toHaveLength(3);
    expect(result.pages[0]).toMatchObject({ status: 200, ok: true, attempts: 3, title: 'Recovered' });
  });

  test('retries 429 and network errors, then gives up as failed', async () => {
    const { site, spider } = crawl({
      '/': html(links('/limited', '/down')),
      '/limited': { status: 429, headers: { 'retry-after': '0' } },
      '/down': () => {
        throw new Error('socket hang up');
      },
    });
    const result = await spider.run();

    expect(site.requests.filter((url) => url.endsWith('/limited'))).toHaveLength(3);
    expect(site.requests.filter((url) => url.endsWith('/down'))).toHaveLength(3);
    expect(result.stats).toMatchObject({ done: 1, failed: 2 });

    const limited = result.pages.find((page) => page.url.endsWith('/limited'));
    expect(limited).toMatchObject({ ok: false, status: 429, attempts: 3 });
    expect(limited?.error).toContain('HTTP 429');
    const down = result.pages.find((page) => page.url.endsWith('/down'));
    expect(down).toMatchObject({ ok: false, status: null });
    expect(down?.error).toContain('socket hang up');
  });

  test('does not retry ordinary 4xx responses', async () => {
    const { site, spider } = crawl({ '/': html(links('/gone')) });
    const result = await spider.run();
    expect(site.requests.filter((url) => url.endsWith('/gone'))).toHaveLength(1);
    expect(result.pages.find((page) => page.url.endsWith('/gone'))).toMatchObject({ ok: false, status: 404, error: 'HTTP 404' });
  });

  test('times out slow responses', async () => {
    const neverAnswers: SpiderOptions['fetchImpl'] = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const { spider } = crawl({}, { timeoutMs: 30, maxRetries: 0, fetchImpl: neverAnswers });
    const result = await spider.run();
    expect(result.pages[0]).toMatchObject({ ok: false, status: null });
    expect(result.pages[0]?.error).toContain('Timed out after 30 ms');
  });

  test('records non-HTML responses without parsing them', async () => {
    const { spider } = crawl({
      '/': html(links('/data')),
      '/data': { body: '{"a":"<a href=\\"/hidden\\">x</a>"}', headers: { 'content-type': 'application/json' } },
    });
    const result = await spider.run();
    const data = result.pages.find((page) => page.url.endsWith('/data'));
    expect(data).toMatchObject({ ok: true, status: 200, text: '', links: [], contentType: 'application/json' });
    expect(data?.note).toContain('Not HTML');
    expect(result.pages).toHaveLength(2);
  });

  test('follows redirects by hand so each hop is checked', async () => {
    const policy = buildPolicy('User-agent: *\nDisallow: /blocked', 'webiquette', META);
    const { site, spider } = crawl(
      {
        '/': html(links('/old', '/sneaky', '/offsite')),
        '/old': { status: 301, headers: { location: '/new' } },
        '/new': html('moved here', 'New'),
        '/sneaky': { status: 302, headers: { location: '/blocked/page' } },
        '/offsite': { status: 302, headers: { location: 'https://other.test/' } },
      },
      { policy },
    );
    const result = await spider.run();

    expect(paths(site.requests).sort()).toEqual(['/', '/new', '/offsite', '/old', '/sneaky']);
    expect(result.pages.find((page) => page.url.endsWith('/old'))).toMatchObject({
      status: 301,
      redirectedTo: `${ORIGIN}/new`,
    });
    expect(result.pages.find((page) => page.url.endsWith('/new'))?.title).toBe('New');
  });

  test('spaces requests at least delayMs apart across workers', async () => {
    const times: number[] = [];
    const site = fakeSite({ '/': html(links('/1', '/2', '/3')), '/1': html('1'), '/2': html('2'), '/3': html('3') });
    const timed: typeof site.fetch = (url, init) => {
      times.push(Date.now());
      return site.fetch(url, init);
    };
    const { spider } = crawl({}, { delayMs: 40, fetchImpl: timed });
    await spider.run();

    expect(times).toHaveLength(4);
    for (let i = 1; i < times.length; i++) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(35);
    }
  });

  test('stop() aborts in-flight requests and returns partial results', async () => {
    const progress: CrawlProgress[] = [];
    const site = fakeSite({ '/': html(links('/slow-1', '/slow-2', '/slow-3')) });
    const hanging: typeof site.fetch = (url, init) => {
      if (!url.includes('slow')) return site.fetch(url, init);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    };
    const { spider } = crawl({}, { fetchImpl: hanging, concurrency: 2, onProgress: (p) => progress.push(p) });

    const running = spider.run();
    await waitFor(() => progress.at(-1)?.inProgress === 2 && progress.at(-1)?.done === 1);
    spider.stop();
    const result = await running;

    expect(result.aborted).toBe(true);
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0]?.url).toBe(`${ORIGIN}/`);
    // Interrupted URLs are not failures; they go back to the queue.
    expect(result.stats).toMatchObject({ done: 1, failed: 0, inProgress: 0, queued: 3 });
  });

  test('reports progress and pages through callbacks', async () => {
    const seen: string[] = [];
    const snapshots: CrawlProgress[] = [];
    const { spider } = crawl(
      { '/': html(links('/a')), '/a': html('a') },
      { onPage: (page) => seen.push(page.url), onProgress: (p) => snapshots.push(p) },
    );
    await spider.run();

    expect(seen).toEqual([`${ORIGIN}/`, `${ORIGIN}/a`]);
    expect(snapshots.some((p) => p.inProgress === 1 && p.current.length === 1)).toBe(true);
    expect(snapshots.at(-1)).toMatchObject({ done: 2, queued: 0, inProgress: 0 });
  });
});
