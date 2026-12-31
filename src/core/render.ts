import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, HTTPRequest, Page } from 'puppeteer-core';
import { PRODUCT_TOKEN } from '../config';
import { fetchChecked, type FetchLike } from './http';
import { RobotsCache } from './origins';
import { isAllowed, type RobotsPolicy } from './robots';

export interface PageRenderer {
  /** Run a page's JavaScript on HTML that was already fetched, and return the resulting HTML. */
  render(url: string, html: string, signal: AbortSignal): Promise<string>;
  close(): Promise<void>;
}

export interface RendererOptions {
  browserPath: string;
  userAgent: string;
  timeoutMs: number;
  /** Rules of the main origin, already read. */
  policy: RobotsPolicy;
  fetchImpl?: FetchLike;
}

interface StoredResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** How long a page may keep loading data before it is read as it is. */
const MAX_SETTLE_MS = 10_000;
const IDLE_MS = 500;
const MAX_RESOURCE_BYTES = 10 * 1024 * 1024;
const MAX_CACHE_BYTES = 100 * 1024 * 1024;
/** Not passed on: fetch has already decoded the body, and nothing may set cookies. */
const DROPPED_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie']);

/** An installed Chrome, Edge or Chromium. `WEBIQUETTE_BROWSER` names one explicitly. */
export function findBrowser(env: Record<string, string | undefined> = process.env): string | null {
  if (env.WEBIQUETTE_BROWSER) return existsSync(env.WEBIQUETTE_BROWSER) ? env.WEBIQUETTE_BROWSER : null;

  if (process.platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((r): r is string => !!r);
    const apps = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe'];
    return apps.flatMap((app) => roots.map((root) => join(root, app))).find((path) => existsSync(path)) ?? null;
  }
  if (process.platform === 'darwin') {
    const apps = ['Google Chrome', 'Microsoft Edge', 'Chromium'];
    return apps.map((app) => `/Applications/${app}.app/Contents/MacOS/${app}`).find((path) => existsSync(path)) ?? null;
  }
  for (const name of ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    const path = Bun.which(name);
    if (path) return path;
  }
  return null;
}

export const NO_BROWSER =
  'Running JavaScript needs Chrome, Edge or Chromium. Install one, or set WEBIQUETTE_BROWSER to its path.';

function isPrivateHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.startsWith('[') ||
    /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(hostname)
  );
}

/**
 * Renders pages in a headless browser that has no network of its own: every
 * request a page makes comes to us, is checked against robots.txt, and is
 * fetched with our User-Agent. Images, media, fonts and styles are not fetched,
 * nothing but GET is sent, and scripts are fetched once per crawl.
 */
export class BrowserRenderer implements PageRenderer {
  private readonly fetchImpl: FetchLike;
  private readonly robots: RobotsCache;
  private readonly closing = new AbortController();
  private browser: Promise<Browser> | null = null;
  private starting: Promise<Browser> | null = null;
  private readonly cache = new Map<string, Promise<StoredResponse | null>>();
  private cachedBytes = 0;

  constructor(private readonly options: RendererOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.robots = new RobotsCache({
      userAgent: options.userAgent,
      productToken: PRODUCT_TOKEN,
      timeoutMs: options.timeoutMs,
      fetchImpl: this.fetchImpl,
      signal: this.closing.signal,
    });
    this.robots.add(new URL(options.policy.robotsUrl).origin, options.policy);
  }

  async render(url: string, html: string, signal: AbortSignal): Promise<string> {
    const browser = await this.launch();
    signal.throwIfAborted();
    const page = await browser.newPage();
    const settleMs = Math.min(this.options.timeoutMs, MAX_SETTLE_MS);

    let onAbort = () => {};
    let hardStop: ReturnType<typeof setTimeout> | undefined;
    // A script stuck in a loop blocks every command to the page, so nothing below may be waited on alone.
    const stopped = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      hardStop = setTimeout(() => reject(new Error('the page did not respond')), settleMs * 2 + 2000);
    });
    try {
      return await Promise.race([this.load(page, url, html, settleMs), stopped]);
    } finally {
      clearTimeout(hardStop);
      signal.removeEventListener('abort', onAbort);
      void page.close().catch(() => {});
    }
  }

  async close(): Promise<void> {
    this.closing.abort();
    const browser = await this.browser?.catch(() => null);
    this.browser = null;
    await browser?.close().catch(() => {});
  }

  private async launch(): Promise<Browser> {
    this.closing.signal.throwIfAborted();
    const current = await this.browser?.catch(() => null);
    if (current?.connected) return current;
    // Several workers can get here together; the first one starts the browser.
    this.browser = this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    return this.browser;
  }

  private async start(): Promise<Browser> {
    const { default: puppeteer } = await import('puppeteer-core');
    return puppeteer.launch({
      executablePath: this.options.browserPath,
      headless: true,
      // The app handles Ctrl+C itself, so it can save before leaving.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      // Whatever is not intercepted (web sockets, pop-ups, the browser's own traffic) goes to a dead proxy.
      args: ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--no-first-run', '--mute-audio'],
    });
  }

  private async load(page: Page, url: string, html: string, settleMs: number): Promise<string> {
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
    page.on('popup', (popup) => void popup?.close().catch(() => {}));
    await page.setUserAgent({ userAgent: this.options.userAgent });
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);

    let documentServed = false;
    page.on('request', (request) => {
      const isDocument = request.isNavigationRequest() && request.frame() === page.mainFrame();
      if (isDocument && !documentServed) {
        documentServed = true;
        void request.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html }).catch(() => {});
        return;
      }
      void this.answer(request, url).catch(() => request.abort().catch(() => {}));
    });

    const deadline = Date.now() + settleMs;
    // A page that never finishes loading is still read: what is there by the deadline counts.
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: settleMs }).catch((err: unknown) => {
      if (!documentServed || !(err instanceof Error && err.name === 'TimeoutError')) throw err;
    });
    await page
      .waitForNetworkIdle({ idleTime: IDLE_MS, timeout: Math.max(IDLE_MS, deadline - Date.now()) })
      .catch(() => {});
    return page.content();
  }

  /** Decide on one request made by a page. */
  private async answer(request: HTTPRequest, pageUrl: string): Promise<void> {
    const type = request.resourceType();
    const url = request.url();
    // Pages wait for their styles, so those get an empty answer instead of an error.
    if (type === 'stylesheet') return request.respond({ status: 200, contentType: 'text/css', body: '' });

    const wanted = type === 'script' || type === 'xhr' || type === 'fetch';
    if (!wanted || request.method() !== 'GET' || !/^https?:/.test(url)) return request.abort();
    // A public page has no business reading from this computer or its network.
    const { hostname } = new URL(url);
    if (isPrivateHost(hostname) && hostname !== new URL(pageUrl).hostname) return request.abort();

    const stored = type === 'script' ? await this.script(url, request.headers()) : await this.fetch(url, request.headers());
    return stored ? request.respond(stored) : request.abort();
  }

  /** Scripts are shared by most pages of a site, so each is fetched once. */
  private script(url: string, headers: Record<string, string>): Promise<StoredResponse | null> {
    const cached = this.cache.get(url);
    if (cached) return cached;
    const pending = this.fetch(url, headers).then(
      (stored) => {
        this.cachedBytes += stored?.body.byteLength ?? 0;
        if (this.cachedBytes > MAX_CACHE_BYTES) {
          this.cache.clear();
          this.cachedBytes = 0;
        }
        return stored;
      },
      (err: unknown) => {
        this.cache.delete(url);
        throw err;
      },
    );
    this.cache.set(url, pending);
    return pending;
  }

  /** Fetch for a page. Null when robots.txt says no, or the file is too large. */
  private async fetch(url: string, pageHeaders: Record<string, string>): Promise<StoredResponse | null> {
    const { res } = await fetchChecked(url, {
      fetchImpl: this.fetchImpl,
      headers: { ...pageHeaders, 'user-agent': this.options.userAgent },
      timeoutMs: this.options.timeoutMs,
      signal: this.closing.signal,
      mayFetch: async (next) => {
        if (isPrivateHost(new URL(next).hostname) && new URL(next).hostname !== new URL(url).hostname) return false;
        return isAllowed(await this.robots.get(next), next);
      },
    });
    if (!res) return null;

    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
      if (size > MAX_RESOURCE_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((value, name) => {
      if (!DROPPED_HEADERS.has(name)) headers[name] = value;
    });
    return { status: res.status, headers, body: Buffer.concat(chunks) };
  }
}

/** The browser to use, or an error that says how to get one. */
export function requireBrowser(): string {
  const path = findBrowser();
  if (!path) throw new Error(NO_BROWSER);
  return path;
}
