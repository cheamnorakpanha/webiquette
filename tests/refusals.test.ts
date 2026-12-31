import { describe, expect, test } from 'bun:test';
import { isChallengePage } from '../src/core/blocks';
import { extractPage } from '../src/core/extractor';
import type { PageRenderer } from '../src/core/render';
import { readTextCapped } from '../src/core/http';
import { buildPolicy, isUnderPath } from '../src/core/robots';
import { Spider, type SpiderOptions } from '../src/core/spider';
import { fakeSite, html, links, type Route } from './helpers';

const ORIGIN = 'https://example.com';
function crawl(routes: Record<string, Route>, overrides: Partial<SpiderOptions> = {}) {
  const site = fakeSite(routes);
  const spider = new Spider({
    seeds: [`${ORIGIN}/`],
    scope: ['/'],
    siteHost: 'example.com',
    policy: buildPolicy('', 'webiquette', { robotsUrl: `${ORIGIN}/robots.txt`, httpStatus: 200 }),
    userAgent: 'test',
    concurrency: 1,
    maxDepth: 3,
    maxPages: 100,
    delayMs: 0,
    timeoutMs: 1000,
    maxRetries: 0,
    backoffBaseMs: 1,
    fetchImpl: site.fetch,
    ...overrides,
  });
  return { site, spider };
}

const numbered = Array.from({ length: 30 }, (_, i) => `/p${i}`);
const every = (route: Route) => ({ '/': html(links(...numbered)), ...Object.fromEntries(numbered.map((p) => [p, route])) });
const CAPTCHA = html('<div class="g-recaptcha"></div><p>Verify you are human to continue</p>', 'Example');

describe('block pages', () => {
  const challenge = (body: string, title: string) => {
    const page = html(body, title);
    return isChallengePage(page, extractPage(page, ORIGIN));
  };

  test('tells challenges from pages that only mention or contain a CAPTCHA', () => {
    expect(challenge('', 'Just a moment...')).toBe(true);
    expect(challenge('Reference #18', 'Access Denied')).toBe(true);
    expect(challenge('Please complete the security check', 'x')).toBe(true);
    expect(challenge('<form><input name="email"><div class="g-recaptcha"></div>Contact us</form>', 'Contact')).toBe(false);
    expect(challenge(`<p>Sites ask you to verify you are human.</p>${'<p>A long article.</p>'.repeat(100)}`, 'CAPTCHAs')).toBe(false);
    expect(challenge('Welcome', 'Home')).toBe(false);
  });

  test('records them as blocked, without content, and never runs their JavaScript', async () => {
    let rendered = 0;
    const renderer: PageRenderer = {
      render: async (_url, body) => {
        rendered++;
        return body;
      },
      close: async () => {},
    };
    const { spider } = crawl({ '/': CAPTCHA }, { renderer });
    const { pages } = await spider.run();
    expect(pages[0]).toMatchObject({ ok: false, blocked: true, title: '', text: '' });
    expect(rendered).toBe(0);
  });

  test('a challenge announced in a header is not retried', async () => {
    const { site, spider } = crawl({ '/': { status: 503, headers: { 'cf-mitigated': 'challenge' } } }, { maxRetries: 3 });
    expect((await spider.run()).pages[0]).toMatchObject({ blocked: true, status: 503 });
    expect(site.requests).toHaveLength(1);
  });
});

describe('giving up when refused', () => {
  test.each([
    ['CAPTCHAs', CAPTCHA, 5],
    ['429s', { status: 429 }, 5],
    ['403s', { status: 403 }, 10],
  ] as [string, Route, number][])('stops after a run of %s', async (_name, route, limit) => {
    const { site, spider } = crawl(every(route));
    const result = await spider.run();
    expect(site.requests).toHaveLength(1 + limit);
    expect(result).toMatchObject({ aborted: false });
    expect(result.refused).toContain('The site kept');
    expect(result.stats.queued).toBe(30 - limit);
  });

  test('scattered 403s and plain 404s do not stop it', async () => {
    const mixed = Object.fromEntries(numbered.map((p, i) => [p, i % 5 === 0 ? html('fine') : { status: 403 }]));
    const some = await crawl({ '/': html(links(...numbered)), ...mixed }).spider.run();
    expect(some.refused).toBeUndefined();
    expect(some.pages).toHaveLength(31);
    expect((await crawl(every({ status: 404 })).spider.run()).refused).toBeUndefined();
  });

  test('stops at once, with the page still queued, when asked for a long pause', async () => {
    const { site, spider } = crawl(every({ status: 503, headers: { 'retry-after': '3600' } }), { maxRetries: 3 });
    const result = await spider.run();
    expect(site.requests).toHaveLength(2);
    expect(result.refused).toContain('60 minutes');
    expect(result.stats.queued).toBe(30);
  });

  test('waits out a short pause, even when it has no retries left', async () => {
    const times: number[] = [];
    const { spider } = crawl({
      '/': html(links('/busy', '/next')),
      '/busy': () => {
        times.push(Date.now());
        return new Response('', { status: 503, headers: { 'retry-after': '1' } });
      },
      '/next': () => {
        times.push(Date.now());
        return new Response('');
      },
    });
    expect((await spider.run()).refused).toBeUndefined();
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(990);
  });
});

describe('encodings', () => {
  const read = (bytes: Uint8Array<ArrayBuffer>, type = 'text/html') =>
    readTextCapped(new Response(bytes, { headers: { 'content-type': type } }), 1e6);
  const latin = (text: string) => new Uint8Array(Buffer.from(text, 'latin1'));

  test('uses the <meta> charset when the header has none', async () => {
    expect(await read(latin('<meta charset="windows-1252"><p>Café'))).toContain('Café');
    expect(await read(latin('<META http-equiv=Content-Type content="text/html; charset=iso-8859-1"><p>Café'))).toContain('Café');
  });

  test('prefers a byte order mark, then the header, and defaults to UTF-8', async () => {
    const utf8 = new Uint8Array(Buffer.from('<meta charset="windows-1252">Café'));
    expect(await read(utf8, 'text/html; charset=utf-8')).toContain('Café');
    expect(await read(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toContain('Café');
    expect(await read(new Uint8Array(Buffer.from('<meta charset="nonsense">Café')))).toContain('Café');
    expect(await read(new Uint8Array(Buffer.from(`Café${'é'.repeat(9000)}`)))).toBe(`Café${'é'.repeat(9000)}`);
  });
});

test('hostile pages fail quickly instead of freezing the app', () => {
  const started = performance.now();
  expect(() => extractPage('<div>'.repeat(200_000), ORIGIN)).toThrow('nested too deeply');
  expect(extractPage('<a href=/x>y</a>'.repeat(50_000), ORIGIN).links).toHaveLength(1);
  expect(performance.now() - started).toBeLessThan(5000);
});

test('keeps one copy of a page with several addresses', async () => {
  const item = (text: string) => `<link rel="canonical" href="/item"><title>Item</title><p>${text}</p>`;
  const { spider } = crawl({
    '/': html(links('/item?ref=1', '/item?ref=2', '/item?ref=3')),
    '/item?ref=1': item('same'),
    '/item?ref=2': item('same'),
    // The same canonical address on different content is a mistake by the site, so nothing is dropped.
    '/item?ref=3': item('different'),
  });
  const { pages } = await spider.run();
  expect(pages.slice(1).map((page) => page.text)).toEqual(['same', '', 'different']);
  expect(pages[2]).toMatchObject({ canonical: `${ORIGIN}/item`, note: `Same content as ${ORIGIN}/item?ref=1` });
});

test('a chosen path covers its section, not its neighbours', () => {
  for (const path of ['/docs', '/docs/', '/docs/a', '/docs?p=2']) expect(isUnderPath('/docs', path)).toBe(true);
  for (const path of ['/docs-old', '/docsearch', '/']) expect(isUnderPath('/docs', path)).toBe(false);
  expect(isUnderPath('/', '/anything')).toBe(true);
  expect(isUnderPath('/docs/', '/docs/a')).toBe(true);
  expect(isUnderPath('/docs*', '/docs-old')).toBe(true);
  expect(isUnderPath('/café', '/caf%C3%A9/menu')).toBe(true);
});
