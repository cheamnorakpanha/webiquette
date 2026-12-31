import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserRenderer, findBrowser, type PageRenderer } from '../src/core/render';
import { buildPolicy } from '../src/core/robots';
import { Spider } from '../src/core/spider';
import { fakeSite, html } from './helpers';

const policy = buildPolicy('User-agent: *\nDisallow: /private', 'webiquette', {
  robotsUrl: 'https://example.com/robots.txt',
  httpStatus: 200,
});
const options = {
  seeds: ['https://example.com/'],
  scope: ['/'],
  siteHost: 'example.com',
  policy,
  userAgent: 'Webiquette/test',
  concurrency: 2,
  maxDepth: 3,
  maxPages: 20,
  delayMs: 0,
  timeoutMs: 5000,
  maxRetries: 0,
};

test('a page whose JavaScript fails falls back to its plain HTML', async () => {
  const renderer: PageRenderer = {
    render: () => Promise.reject(new Error('boom')),
    close: () => Promise.resolve(),
  };
  const site = fakeSite({ '/': html('plain', 'Plain') });
  const { pages } = await new Spider({ ...options, renderer, fetchImpl: site.fetch }).run();
  expect(pages[0]).toMatchObject({ ok: true, title: 'Plain' });
  expect(pages[0]?.note).toContain('boom');
});

const browserPath = findBrowser();

describe.skipIf(!browserPath)('in a real browser', () => {
  const APP = `
    const data = await fetch('/api/items').then((r) => r.json());
    await fetch('/private/data').catch(() => {});
    await fetch('/api/items', { method: 'POST' }).catch(() => {});
    await fetch('http://127.0.0.1:1/').catch(() => {});
    document.title = 'Rendered as ' + navigator.userAgent;
    document.body.innerHTML = '<main><h1>' + data.name + '</h1><a href="/two">two</a></main><img src="/pic.png">';
  `;
  const shell = '<!doctype html><link rel="stylesheet" href="/app.css"><script type="module" src="/app.js"></script><body>Loading';
  const site = fakeSite({
    '/': shell,
    '/two': shell,
    '/app.js': { body: APP, headers: { 'content-type': 'text/javascript' } },
    '/api/items': { body: '{"name":"From the API"}', headers: { 'content-type': 'application/json' } },
    '/loop': '<title>Loop</title><script>for(;;);</script>',
  });
  const renderer = new BrowserRenderer({
    browserPath: browserPath ?? '',
    userAgent: options.userAgent,
    timeoutMs: options.timeoutMs,
    policy,
    fetchImpl: site.fetch,
  });
  afterAll(() => renderer.close());

  test('captures client-side content while keeping to the rules', async () => {
    const { pages } = await new Spider({ ...options, renderer, fetchImpl: site.fetch }).run();
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({ title: 'Rendered as Webiquette/test', headings: [{ level: 1, text: 'From the API' }] });

    const fetched = site.requests.map((url) => new URL(url).pathname);
    expect([...new Set(fetched)].sort()).toEqual(['/', '/api/items', '/app.js', '/two']);
    // The script is shared by both pages; only GET requests got through.
    expect(fetched.filter((path) => path === '/app.js')).toHaveLength(1);
    expect(fetched.filter((path) => path === '/api/items')).toHaveLength(2);
    expect(new Set(site.userAgents)).toEqual(new Set(['Webiquette/test']));
  }, 40_000);

  test('gives up on a page stuck in a loop', async () => {
    const quick = new BrowserRenderer({ browserPath: browserPath ?? '', userAgent: 'x', timeoutMs: 1000, policy, fetchImpl: site.fetch });
    try {
      await expect(
        quick.render('https://example.com/loop', '<script>for(;;);</script>', new AbortController().signal),
      ).rejects.toThrow('did not respond');
    } finally {
      await quick.close();
    }
  }, 40_000);
});

