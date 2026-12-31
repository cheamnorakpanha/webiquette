import { isChallengePage, isChallengeResponse } from './blocks';
import { PRODUCT_TOKEN } from '../config';
import { readPage, type Extraction } from './extractor';
import { describeError, discardBody, isHtmlContentType, readTextCapped, type FetchLike } from './http';
import { RobotsCache } from './origins';
import type { PageRenderer } from './render';
import { effectiveDelayMs, isAllowed, isUnderPath, type RobotsPolicy } from './robots';
import { readSitemaps } from './sitemap';
import type { CrawlProgress, CrawlResult, ExtractedPage, PageResult } from './types';
import { hasSkippableExtension, isSameSite, normalizeUrl, robotsPath, urlKey } from './url';

export interface SpiderOptions {
  /** URLs the crawl starts from (depth 0). Must be on `siteHost`. */
  seeds: string[];
  /** robots-style path patterns; a discovered link is followed only if it matches one. */
  scope: string[];
  /** Host of the site being crawled; links to other hosts are never followed. */
  siteHost: string;
  /** Rules of the main origin. Other origins of the site (`www.`, http) are read when first needed. */
  policy: RobotsPolicy;
  userAgent: string;
  concurrency: number;
  maxDepth: number;
  maxPages: number;
  /** Minimum gap between request starts (already includes Crawl-delay). */
  delayMs: number;
  timeoutMs: number;
  maxRetries: number;
  /** First retry waits this long, then doubles. */
  backoffBaseMs?: number;
  fetchImpl?: FetchLike;
  onProgress?: (progress: CrawlProgress) => void;
  /** Also queue the pages listed in the site's sitemaps, after the linked ones. */
  sitemaps?: boolean;
  /** Runs each page's JavaScript before it is read. */
  renderer?: PageRenderer;
  /** Wait one delay before the first request, because the site was contacted just now. */
  delayFirst?: boolean;
  /** Pages and queue of an earlier, unfinished crawl to carry on with. */
  resume?: { pages: PageResult[]; queued: FrontierItem[] };
  /** Each finished page, with the URLs it added to the queue. */
  onPage?: (page: PageResult, queued: FrontierItem[]) => void;
}

export interface FrontierItem {
  url: string;
  depth: number;
  /** Seeds (and their redirects) are exempt from the scope check. */
  seed: boolean;
}

/** How plainly a site says no. A CAPTCHA or 429 is aimed at us; a 403 may just be a private page. */
type Refusal = 'challenge' | 'rate-limit' | 'forbidden';
const REFUSAL_WEIGHT: Record<Refusal, number> = { challenge: 2, 'rate-limit': 2, forbidden: 1 };
/** Give up after this much refusal in a row: 5 challenges or rate limits, or 10 plain 403s. */
const MAX_REFUSAL = 10;

type Attempt =
  | { kind: 'page'; page: PageResult; queued?: FrontierItem[]; refusal?: Refusal }
  | { kind: 'retry'; status: number | null; error: string; retryAfterMs: number }
  | { kind: 'aborted' };

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_BACKOFF_MS = 30_000;
/** A site that asks for a longer pause than this is left alone, to be resumed later. */
const MAX_RETRY_AFTER_MS = 5 * 60_000;
const MAX_FRONTIER = 50_000;

const EMPTY: ExtractedPage = { title: '', description: '', headings: [], text: '', links: [] };

function retryAfterMs(res: Response): number {
  const header = res.headers.get('retry-after');
  if (!header) return 0;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(ms, 0) : 0;
}

/**
 * Breadth-first, same-site crawler.
 *
 * A FIFO frontier feeds a fixed pool of workers. Every request waits for a
 * shared time slot (politeness), is checked against robots.txt right before it
 * is sent, and is retried with exponential backoff on 429/5xx/network errors.
 * `stop()` aborts in-flight requests; `run()` then resolves with what was
 * collected so far.
 */
export class Spider {
  private readonly opts: SpiderOptions;
  private readonly fetchImpl: FetchLike;
  private readonly frontier: FrontierItem[] = [];
  /** URLs known only from a sitemap; used when no linked page is waiting. */
  private readonly listed: FrontierItem[] = [];
  private readonly seen = new Set<string>();
  /** Exact URLs already queued or fetched, to end redirect loops between spellings of one page. */
  private readonly exact = new Set<string>();
  private readonly robots: RobotsCache;
  private delayMs: number;
  private readingSitemaps = false;
  /** Weight of the refusals since the last page that worked. */
  private refusals = 0;
  private refused: string | undefined;
  /** Canonical address and text of each saved page, to keep one copy of pages with many addresses. */
  private readonly contents = new Map<string, string>();
  private readonly inFlight = new Set<string>();
  private readonly pages: PageResult[] = [];
  private readonly abort = new AbortController();
  private waiters: Array<() => void> = [];
  private started = 0;
  private done = 0;
  private failed = 0;
  private blocked = 0;
  private nextSlot = 0;
  private slotQueue: Promise<void> = Promise.resolve();
  private startedAt = 0;
  private running: Promise<CrawlResult> | null = null;

  constructor(options: SpiderOptions) {
    this.opts = options;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.delayMs = options.delayMs;
    this.robots = new RobotsCache({
      userAgent: options.userAgent,
      productToken: PRODUCT_TOKEN,
      timeoutMs: options.timeoutMs,
      fetchImpl: this.fetchImpl,
      signal: this.abort.signal,
    });
    this.robots.add(new URL(options.policy.robotsUrl).origin, options.policy);
  }

  /** Stop as soon as possible. Safe to call more than once. */
  stop(): void {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    this.wake();
  }

  run(): Promise<CrawlResult> {
    this.running ??= this.crawl();
    return this.running;
  }

  snapshot(): CrawlProgress {
    return {
      queued: this.queued,
      inProgress: this.inFlight.size,
      done: this.done,
      failed: this.failed,
      blocked: this.blocked,
      current: [...this.inFlight],
      maxPages: this.opts.maxPages,
      startedAt: this.startedAt,
    };
  }

  /** End the crawl because the site does not want it. */
  private giveUp(reason: string): void {
    if (this.stopped) return;
    this.refused = reason;
    this.stop();
  }

  private countRefusal(page: PageResult, refusal: Refusal | undefined): void {
    if (refusal) {
      this.refusals += REFUSAL_WEIGHT[refusal];
      if (this.refusals < MAX_REFUSAL) return;
      const how = { challenge: 'showing a CAPTCHA or block page', 'rate-limit': 'answering "too many requests" (429)', forbidden: 'answering "forbidden" (403)' };
      this.giveUp(`The site kept ${how[refusal]}, so the crawl was stopped`);
    } else if (page.ok && !page.redirectedTo) this.refusals = 0;
  }

  /** The address an identical copy was saved under, for pages that name the same canonical address. */
  private copyOf(page: PageResult): string | undefined {
    if (!page.canonical || !page.text) return undefined;
    const key = `${urlKey(page.canonical)} ${Bun.hash(`${page.title}\n${page.text}`)}`;
    const first = this.contents.get(key);
    if (first === undefined) this.contents.set(key, page.url);
    return first;
  }

  private get queued(): number {
    return this.frontier.length + this.listed.length;
  }

  private get stopped(): boolean {
    return this.abort.signal.aborted;
  }

  private async crawl(): Promise<CrawlResult> {
    this.startedAt = Date.now();
    if (this.opts.delayFirst) this.nextSlot = Date.now() + this.delayMs;
    if (this.opts.resume) this.restore(this.opts.resume);
    for (const seed of this.opts.seeds) this.enqueue(seed, 0, true);
    this.emit();

    const sitemapsDone = new AbortController();
    const sitemaps = this.queueSitemaps(sitemapsDone.signal);

    const workers = Array.from({ length: Math.max(1, this.opts.concurrency) }, () => this.worker());
    await Promise.all(workers);
    sitemapsDone.abort();
    await sitemaps;

    return {
      pages: this.pages,
      stats: this.snapshot(),
      aborted: this.stopped && this.refused === undefined,
      ...(this.refused === undefined ? {} : { refused: this.refused }),
      limitReached: this.started >= this.opts.maxPages && this.queued > 0,
      startedAt: this.startedAt,
      finishedAt: Date.now(),
    };
  }

  /** Pick up where an earlier crawl stopped: its pages count, and what it queued but never fetched is queued again. */
  private restore({ pages, queued }: { pages: PageResult[]; queued: FrontierItem[] }): void {
    for (const page of pages) {
      this.pages.push(page);
      this.exact.add(page.url);
      this.seen.add(urlKey(page.url));
      this.copyOf(page);
      if (page.ok) this.done++;
      else this.failed++;
    }
    this.started = pages.length;
    for (const item of queued) {
      if (this.exact.has(item.url)) continue;
      this.exact.add(item.url);
      this.seen.add(urlKey(item.url));
      this.frontier.push(item);
    }
  }

  private async queueSitemaps(done: AbortSignal): Promise<void> {
    // A sitemap page counts as one hop from the start, so depth 0 still means the seeds only.
    const files = this.opts.policy.sitemaps.filter((url) => URL.canParse(url));
    if (!this.opts.sitemaps || this.opts.maxDepth < 1 || files.length === 0) return;
    this.readingSitemaps = true;
    const signal = AbortSignal.any([this.abort.signal, done]);
    try {
      await readSitemaps(
        files,
        {
          userAgent: this.opts.userAgent,
          timeoutMs: this.opts.timeoutMs,
          fetchImpl: this.fetchImpl,
          signal,
          mayFetch: async (url) =>
            isSameSite(url, this.opts.siteHost) &&
            isAllowed(await this.policyFor(url), url) &&
            !signal.aborted &&
            (await this.takeSlot()) &&
            !signal.aborted,
        },
        (urls) => {
          for (const url of urls) this.enqueue(url, 1, false, this.listed);
          this.emit();
          this.wake();
        },
      );
    } finally {
      this.readingSitemaps = false;
      this.wake();
    }
  }

  /** The rules for this URL's own origin, reading its robots.txt in turn when it is new. */
  private async policyFor(url: string): Promise<RobotsPolicy> {
    const known = this.robots.known(url);
    if (known) return known;
    await this.takeSlot();
    const policy = await this.robots.get(url);
    this.delayMs = Math.max(this.delayMs, effectiveDelayMs(policy, 0));
    return policy;
  }

  private async worker(): Promise<void> {
    while (!this.stopped) {
      if (this.started >= this.opts.maxPages) break;

      const item = this.frontier.shift() ?? this.listed.shift();
      if (!item) {
        // Nothing queued: finished unless another worker or a sitemap may still add links.
        if (this.inFlight.size === 0 && !this.readingSitemaps) break;
        await this.waitForWork();
        continue;
      }

      // Claimed before the check: it may have to wait for another origin's robots.txt.
      this.started++;
      this.inFlight.add(item.url);
      this.emit();

      // Re-check robots immediately before fetching, whatever enqueued the URL.
      const policy = await this.policyFor(item.url);
      if (!this.stopped && !isAllowed(policy, item.url)) {
        this.started--;
        this.inFlight.delete(item.url);
        this.blocked++;
        this.emit();
        this.wake();
        continue;
      }

      let page: PageResult | null;
      let queued: FrontierItem[] = [];
      let refusal: Refusal | undefined;
      try {
        const outcome = await this.process(item);
        page = outcome?.page ?? null;
        queued = outcome?.queued ?? [];
        refusal = outcome?.refusal;
      } catch (err) {
        page = this.stopped ? null : this.failure(item, null, describeError(err), 1, Date.now());
      }

      this.inFlight.delete(item.url);
      if (page) {
        this.pages.push(page);
        if (page.ok) this.done++;
        else this.failed++;
        this.opts.onPage?.(page, queued);
        this.countRefusal(page, refusal);
      } else {
        // Interrupted mid-request: it was never fetched, so it goes back in the queue.
        this.started--;
        this.frontier.unshift(item);
      }
      this.emit();
      this.wake();
    }
    this.wake();
  }

  /** Fetch one URL with retries. Returns null when the crawl was stopped meanwhile. */
  private async process(item: FrontierItem): Promise<{ page: PageResult; queued?: FrontierItem[]; refusal?: Refusal } | null> {
    const t0 = Date.now();
    const base = this.opts.backoffBaseMs ?? 1000;

    for (let attempt = 1; ; attempt++) {
      if (!(await this.takeSlot())) return null;

      const result = await this.attempt(item, attempt, t0);
      if (result.kind === 'aborted') return null;
      if (result.kind === 'page') return result;

      if (result.retryAfterMs > MAX_RETRY_AFTER_MS) {
        this.giveUp(`The site asked for a pause of ${Math.ceil(result.retryAfterMs / 60_000)} minutes, so the crawl was stopped`);
        return null;
      }
      // A server asking us to back off applies to every worker, not just this one.
      if (result.retryAfterMs > 0) this.nextSlot = Math.max(this.nextSlot, Date.now() + result.retryAfterMs);

      if (attempt > this.opts.maxRetries) {
        const tries = attempt === 1 ? '1 attempt' : `${attempt} attempts`;
        return {
          page: this.failure(item, result.status, `${result.error} (gave up after ${tries})`, attempt, t0),
          refusal: result.status === 429 ? 'rate-limit' : undefined,
        };
      }

      const backoff = Math.min(base * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      const wait = Math.max(backoff + Math.random() * backoff * 0.25, result.retryAfterMs);
      if (!(await this.sleep(wait))) return null;
    }
  }

  private async attempt(item: FrontierItem, attempt: number, t0: number): Promise<Attempt> {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs);
    const signal = AbortSignal.any([this.abort.signal, timeout]);

    let res: Response;
    let html = '';
    let isHtml = false;
    try {
      res = await this.fetchImpl(item.url, {
        headers: {
          'User-Agent': this.opts.userAgent,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
        // Redirects are followed by hand so every hop is scope- and robots-checked.
        redirect: 'manual',
        signal,
      });
      isHtml = res.status >= 200 && res.status < 300 && isHtmlContentType(res.headers.get('content-type'));
      if (isHtml) html = await readTextCapped(res, MAX_BODY_BYTES);
      else await discardBody(res);
    } catch (err) {
      if (this.stopped) return { kind: 'aborted' };
      const error = timeout.aborted ? `Timed out after ${this.opts.timeoutMs} ms` : describeError(err);
      return { kind: 'retry', status: null, error, retryAfterMs: 0 };
    }

    const status = res.status;
    const contentType = res.headers.get('content-type');
    const common = {
      url: item.url,
      status,
      depth: item.depth,
      contentType,
      fetchedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      attempts: attempt,
    };

    const challenge = (): Attempt => ({
      kind: 'page',
      page: { ...EMPTY, ...common, ok: false, blocked: true, error: 'Blocked: the site showed a CAPTCHA or block page' },
      refusal: 'challenge',
    });
    if (isChallengeResponse(res.headers)) return challenge();

    if (status === 429 || status >= 500) {
      return { kind: 'retry', status, error: `HTTP ${status}`, retryAfterMs: retryAfterMs(res) };
    }

    if (status >= 300 && status < 400) {
      const location = res.headers.get('location');
      const target = location ? normalizeUrl(location, item.url) : null;
      if (!target) {
        return { kind: 'page', page: { ...EMPTY, ...common, ok: false, error: `HTTP ${status} without a usable Location` } };
      }
      const next = this.enqueueRedirect(target, item);
      return {
        kind: 'page',
        page: { ...EMPTY, ...common, ok: true, redirectedTo: target, note: 'Redirect' },
        queued: next ? [next] : [],
      };
    }

    if (status < 200 || status >= 400) {
      return { kind: 'page', page: { ...EMPTY, ...common, ok: false, error: `HTTP ${status}` }, refusal: status === 403 ? 'forbidden' : undefined };
    }

    if (!isHtml) {
      const note = `Not HTML (${contentType ?? 'unknown type'}); body skipped`;
      return { kind: 'page', page: { ...EMPTY, ...common, ok: true, note } };
    }

    const robotsTag = res.headers.get('x-robots-tag');
    let extracted: Extraction;
    let note: string | undefined;
    try {
      extracted = readPage(html, item.url, robotsTag);
      // Checked before any JavaScript runs: a challenge is a refusal, not something to get past.
      if (isChallengePage(html, extracted.page)) return challenge();
      if (this.opts.renderer && !extracted.noindex) {
        try {
          const rendered = await this.opts.renderer.render(item.url, html, this.abort.signal);
          extracted = readPage(rendered, item.url, robotsTag);
          if (isChallengePage(rendered, extracted.page)) return challenge();
        } catch (err) {
          if (this.stopped) return { kind: 'aborted' };
          note = `JavaScript could not be run (${describeError(err)}); used the plain HTML`;
        }
      }
    } catch (err) {
      return { kind: 'page', page: { ...EMPTY, ...common, ok: false, error: `Could not parse HTML: ${describeError(err)}` } };
    }

    const queued: FrontierItem[] = [];
    if (item.depth < this.opts.maxDepth) {
      for (const link of extracted.follow) {
        const added = this.enqueue(link, item.depth + 1, false);
        if (added) queued.push(added);
      }
    }
    if (extracted.noindex) {
      return { kind: 'page', page: { ...EMPTY, ...common, ok: true, note: 'noindex: the page asks not to be kept' }, queued };
    }
    const page: PageResult = {
      ...extracted.page,
      ...common,
      ok: true,
      ...(extracted.canonical ? { canonical: extracted.canonical } : {}),
      ...(note ? { note } : {}),
    };
    const original = this.copyOf(page);
    if (original === undefined) return { kind: 'page', page, queued };
    const copy = { ...EMPTY, ...common, ok: true, canonical: page.canonical, note: `Same content as ${original}` };
    return { kind: 'page', page: copy, queued };
  }

  private failure(item: FrontierItem, status: number | null, error: string, attempts: number, t0: number): PageResult {
    return {
      ...EMPTY,
      url: item.url,
      status,
      ok: false,
      depth: item.depth,
      contentType: null,
      fetchedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      attempts,
      error,
    };
  }

  private inScope(url: string): boolean {
    const path = robotsPath(url);
    return this.opts.scope.some((pattern) => isUnderPath(pattern, path));
  }

  /**
   * Queue where a redirect points. `/docs` and `/docs/`, http and https, and
   * `www.` and not count as one page, so a redirect between them has to get
   * past the visited set: the first spelling had no content.
   */
  private enqueueRedirect(target: string, from: FrontierItem): FrontierItem | null {
    if (urlKey(target) !== urlKey(from.url)) return this.enqueue(target, from.depth, from.seed);
    if (this.exact.has(target) || !isSameSite(target, this.opts.siteHost)) return null;
    this.exact.add(target);
    const item = { url: target, depth: from.depth, seed: from.seed };
    // The same page, so it keeps its place in line. Its origin's rules are checked before it is fetched.
    this.frontier.unshift(item);
    return item;
  }

  /** Queue a URL unless it is off-site, out of scope, already seen or disallowed. Returns what was queued. */
  private enqueue(rawUrl: string, depth: number, seed: boolean, queue = this.frontier): FrontierItem | null {
    const url = normalizeUrl(rawUrl);
    if (!url || !isSameSite(url, this.opts.siteHost)) return null;

    const key = urlKey(url);
    if (this.seen.has(key)) return null;
    if (!seed && (hasSkippableExtension(url) || !this.inScope(url))) return null;
    if (queue.length >= MAX_FRONTIER) return null;

    this.seen.add(key);
    this.exact.add(url);
    // An origin whose robots.txt is still unread is checked right before the fetch.
    const policy = this.robots.known(url);
    if (policy && !isAllowed(policy, url)) {
      this.blocked++;
      return null;
    }
    const item = { url, depth, seed };
    queue.push(item);
    return item;
  }

  /** Wait for this request's turn. Slots are `delayMs` apart across all workers. */
  private takeSlot(): Promise<boolean> {
    // Workers queue up here one at a time. The next slot is measured from when the previous
    // request really started, not from when it was scheduled: otherwise a request that starts
    // late (a busy event loop, a slow timer) would be followed too closely by the next one.
    const turn = this.slotQueue.then(async () => {
      // Timers may also fire a few milliseconds early, so wait until the time has truly come.
      for (let remaining = this.nextSlot - Date.now(); remaining > 0; remaining = this.nextSlot - Date.now()) {
        if (!(await this.sleep(remaining))) return false;
      }
      if (this.stopped) return false;
      this.nextSlot = Date.now() + this.delayMs;
      return true;
    });
    this.slotQueue = turn.then(() => undefined);
    return turn;
  }

  /** Resolves true after `ms`, or false as soon as the crawl is stopped. */
  private sleep(ms: number): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false);
    if (ms <= 0) return Promise.resolve(true);
    const signal = this.abort.signal;
    return new Promise((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve(true);
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private waitForWork(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolve of waiters) resolve();
  }

  private emit(): void {
    this.opts.onProgress?.(this.snapshot());
  }
}
