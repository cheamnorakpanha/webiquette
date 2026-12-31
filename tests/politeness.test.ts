import { describe, expect, test } from 'bun:test';
import { parseMetaRobots, parseRobotsHeader } from '../src/core/directives';
import type { FetchLike } from '../src/core/http';
import { buildPolicy } from '../src/core/robots';
import { analyzeSite } from '../src/core/sections';
import { parseSitemap } from '../src/core/sitemap';
import { Spider, type SpiderOptions } from '../src/core/spider';
import { isSameSite, parseInputUrl } from '../src/core/url';
import { html, links } from './helpers';

type Reply = string | { status?: number; body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> };

/** Like fakeSite, but keyed by full URL so that origins can differ. */
function web(routes: Record<string, Reply>) {
  const requests: string[] = [];
  const fetch: FetchLike = async (url, init) => {
    init?.signal?.throwIfAborted();
    requests.push(url);
    const route = routes[url];
    if (route === undefined) return new Response('', { status: 404 });
    const reply = typeof route === 'string' ? { body: route } : route;
    return new Response(reply.body ?? null, {
      status: reply.status ?? 200,
      headers: { 'content-type': 'text/html', ...reply.headers },
    });
  };
  return { fetch, requests };
}

const moved = (location: string): Reply => ({ status: 301, headers: { location } });

function crawl(start: string, routes: Record<string, Reply>, robots = '', overrides: Partial<SpiderOptions> = {}) {
  const site = web(routes);
  const { origin, host } = new URL(start);
  const spider = new Spider({
    seeds: [start],
    scope: ['/'],
    siteHost: host,
    policy: buildPolicy(robots, 'webiquette', { robotsUrl: `${origin}/robots.txt`, httpStatus: 200 }),
    userAgent: 'test',
    concurrency: 3,
    maxDepth: 5,
    maxPages: 100,
    delayMs: 0,
    timeoutMs: 1000,
    maxRetries: 0,
    fetchImpl: site.fetch,
    ...overrides,
  });
  return { site, spider };
}

describe('redirects between spellings of one page', () => {
  test.each([
    ['to www', 'https://example.com/', 'https://www.example.com/'],
    ['to https', 'http://example.com/', 'https://example.com/'],
    ['to a trailing slash', 'https://example.com/docs', 'https://example.com/docs/'],
  ])('follows a redirect %s', async (_name, from, to) => {
    const { spider } = crawl(from, { [from]: moved(to), [to]: html(links('/next'), 'Real'), [new URL('/next', to).href]: html('n', 'Next') });
    const { pages } = await spider.run();
    expect(pages.map((page) => page.title)).toEqual(['', 'Real', 'Next']);
  });

  test('ends a redirect loop', async () => {
    const { site, spider } = crawl('https://example.com/a', {
      'https://example.com/a': moved('/a/'),
      'https://example.com/a/': moved('/a'),
    });
    await spider.run();
    expect(site.requests).toEqual(['https://example.com/a', 'https://example.com/a/']);
  });
});

describe('robots.txt per origin', () => {
  test('a link to another origin of the site is checked against that origin', async () => {
    const { site, spider } = crawl('https://example.com/', {
      'https://example.com/': html(links('https://www.example.com/secret', 'https://www.example.com/open')),
      'https://www.example.com/robots.txt': 'User-agent: *\nDisallow: /secret',
      'https://www.example.com/open': html('ok', 'Open'),
    });
    const { pages, stats } = await spider.run();
    expect(site.requests).not.toContain('https://www.example.com/secret');
    expect(site.requests.filter((url) => url.endsWith('/robots.txt'))).toHaveLength(1);
    expect(pages.map((page) => page.title)).toContain('Open');
    expect(stats.blocked).toBe(1);
  });

  test('another port is another site', () => {
    expect(isSameSite('http://localhost:8080/', 'localhost:3000')).toBe(false);
    expect(isSameSite('http://example.com/', 'example.com:8080')).toBe(false);
    expect(isSameSite('http://[::1]:3000/', '[::1]:3000')).toBe(true);
  });

  const analyze = (url: string, routes: Record<string, Reply>) => {
    const parsed = parseInputUrl(url);
    if (!parsed.ok) throw new Error(parsed.error);
    const site = web(routes);
    return { site, run: analyzeSite(parsed.target, { userAgent: 'test', timeoutMs: 1000, fetchImpl: site.fetch }) };
  };

  test('analysis reports the rules of the origin the site redirects to', async () => {
    const { run } = analyze('example.com/docs?a=1', {
      'https://example.com/docs?a=1': moved('https://www.example.com/docs?a=1'),
      'https://www.example.com/robots.txt': 'User-agent: *\nDisallow: /private\nCrawl-delay: 2',
      'https://www.example.com/docs?a=1': html(links('/blog/a', '/private/b')),
    });
    const { target, policy, candidates } = await run;
    expect(target).toMatchObject({ host: 'www.example.com', url: 'https://www.example.com/docs?a=1' });
    expect(policy.crawlDelay).toBe(2);
    expect(candidates.map((c) => c.pattern)).toEqual(['/docs', '/', '/blog']);
  });

  test('analysis does not request a redirect target that is disallowed or off-site', async () => {
    for (const to of ['https://example.com/private', 'https://other.test/']) {
      const { site, run } = analyze('example.com', {
        'https://example.com/robots.txt': 'User-agent: *\nDisallow: /private',
        'https://example.com/': moved(to),
      });
      await run;
      expect(site.requests).toEqual(['https://example.com/robots.txt', 'https://example.com/']);
    }
  });
});

describe('page directives', () => {
  test('parses meta contents and headers', () => {
    expect(parseMetaRobots(['NOINDEX, follow'])).toEqual({ noindex: true, nofollow: false });
    expect(parseMetaRobots(['none'])).toEqual({ noindex: true, nofollow: true });
    const header = (value: string | null) => parseRobotsHeader(value, 'webiquette');
    expect(header(null)).toEqual({ noindex: false, nofollow: false });
    expect(header('noindex, nofollow')).toEqual({ noindex: true, nofollow: true });
    expect(header('googlebot: noindex, nofollow')).toEqual({ noindex: false, nofollow: false });
    expect(header('googlebot: noindex, webiquette: nofollow')).toEqual({ noindex: false, nofollow: true });
    expect(header('max-snippet: 20, noindex')).toEqual({ noindex: true, nofollow: false });
  });

  test('noindex drops the content but follows links; nofollow does the opposite', async () => {
    const { site, spider } = crawl('https://example.com/', {
      'https://example.com/': `<meta name="robots" content="noindex"><title>Hidden</title>${links('/a')}<a rel="nofollow" href="/ad">x</a>`,
      'https://example.com/a': { body: html(links('/b'), 'A'), headers: { 'x-robots-tag': 'nofollow' } },
    });
    const { pages } = await spider.run();
    expect(site.requests).toEqual(['https://example.com/', 'https://example.com/a']);
    expect(pages[0]).toMatchObject({ ok: true, title: '', text: '', links: [] });
    expect(pages[0]?.note).toContain('noindex');
    expect(pages[1]).toMatchObject({ title: 'A', links: ['https://example.com/b'] });
  });
});

describe('sitemaps', () => {
  const sitemap = (...urls: string[]) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;
  const ROBOTS = 'User-agent: *\nDisallow: /private\nSitemap: https://example.com/index.xml';
  const ROUTES: Record<string, Reply> = {
    'https://example.com/': html('no links', 'Home'),
    'https://example.com/index.xml': '<sitemapindex><sitemap><loc>https://example.com/s.xml.gz</loc></sitemap><sitemap><loc>https://example.com/index.xml</loc></sitemap></sitemapindex>',
    'https://example.com/s.xml.gz': {
      body: Bun.gzipSync(sitemap('https://example.com/orphan?a=1&amp;b=2', 'https://example.com/private/x', 'https://other.test/')),
    },
    'https://example.com/orphan?a=1&b=2': html('found', 'Orphan'),
  };

  test('finds unlinked pages through an index and a gzipped file, within the rules', async () => {
    const { site, spider } = crawl('https://example.com/', ROUTES, ROBOTS, { sitemaps: true });
    const { pages } = await spider.run();
    expect(pages.map((page) => page.title).sort()).toEqual(['Home', 'Orphan']);
    expect(site.requests).toHaveLength(4);
  });

  test('is not read at depth 0 or when switched off', async () => {
    for (const overrides of [{ sitemaps: true, maxDepth: 0 }, { sitemaps: false }]) {
      const { site, spider } = crawl('https://example.com/', ROUTES, ROBOTS, overrides);
      await spider.run();
      expect(site.requests).toEqual(['https://example.com/']);
    }
  });

  test('parses the plain-text form and tolerates junk', () => {
    expect(parseSitemap('https://example.com/a\r\nnonsense\nhttps://example.com/b', 'https://example.com/').pages).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
    expect(parseSitemap('<html><p>404', 'https://example.com/')).toEqual({ pages: [], sitemaps: [] });
  });
});
