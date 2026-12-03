import { extractPage } from './extractor';
import { describeError, discardBody, isHtmlContentType, readTextCapped, type FetchLike } from './http';
import { isAllowed, matchesPattern, type RobotsPolicy } from './robots';
import type { CrawlProgress, CrawlResult, ExtractedPage, PageResult } from './types';
import { hasSkippableExtension, isSameSite, normalizeUrl, robotsPath, urlKey } from './url';

export interface SpiderOptions {
  /** URLs the crawl starts from (depth 0). Must be on `siteHost`. */
  seeds: string[];
  /** robots-style path patterns; a discovered link is followed only if it matches one. */
  scope: string[];
  /** Host of the site being crawled; links to other hosts are never followed. */
  siteHost: string;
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
  onPage?: (page: PageResult) => void;
}

interface FrontierItem {
  url: string;
  depth: number;
  /** Seeds (and their redirects) are exempt from the scope check. */
  seed: boolean;
}

type Attempt =
  | { kind: 'page'; page: PageResult }
  | { kind: 'retry'; status: number | null; error: string; retryAfterMs: number }
  | { kind: 'aborted' };

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_BACKOFF_MS = 30_000;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_FRONTIER = 50_000;

const EMPTY: ExtractedPage = { title: '', description: '', headings: [], text: '', links: [] };

function retryAfterMs(res: Response): number {
  const header = res.headers.get('retry-after');
  if (!header) return 0;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS) : 0;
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
  private readonly seen = new Set<string>();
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
      queued: this.frontier.length,
      inProgress: this.inFlight.size,
      done: this.done,
      failed: this.failed,
      blocked: this.blocked,
      current: [...this.inFlight],
      maxPages: this.opts.maxPages,
      startedAt: this.startedAt,
    };
  }

  private get stopped(): boolean {
    return this.abort.signal.aborted;
  }

  private async crawl(): Promise<CrawlResult> {
    this.startedAt = Date.now();
    for (const seed of this.opts.seeds) this.enqueue(seed, 0, true);
    this.emit();

    const workers = Array.from({ length: Math.max(1, this.opts.concurrency) }, () => this.worker());
    await Promise.all(workers);

    return {
      pages: this.pages,
      stats: this.snapshot(),
      aborted: this.stopped,
      limitReached: this.started >= this.opts.maxPages && this.frontier.length > 0,
      startedAt: this.startedAt,
      finishedAt: Date.now(),
    };
  }

  private async worker(): Promise<void> {
    while (!this.stopped) {
      if (this.started >= this.opts.maxPages) break;

      const item = this.frontier.shift();
      if (!item) {
        // Nothing queued: finished unless another worker may still add links.
        if (this.inFlight.size === 0) break;
        await this.waitForWork();
        continue;
      }

      // Re-check robots immediately before fetching, whatever enqueued the URL.
      if (!isAllowed(this.opts.policy, item.url)) {
        this.blocked++;
        this.emit();
        continue;
      }

      this.started++;
      this.inFlight.add(item.url);
      this.emit();

      let page: PageResult | null;
      try {
        page = await this.process(item);
      } catch (err) {
        page = this.stopped ? null : this.failure(item, null, describeError(err), 1, Date.now());
      }

      this.inFlight.delete(item.url);
      if (page) {
        this.pages.push(page);
        if (page.ok) this.done++;
        else this.failed++;
        this.opts.onPage?.(page);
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
  private async process(item: FrontierItem): Promise<PageResult | null> {
    const t0 = Date.now();
    const base = this.opts.backoffBaseMs ?? 1000;

    for (let attempt = 1; ; attempt++) {
      if (!(await this.takeSlot())) return null;

      const result = await this.attempt(item, attempt, t0);
      if (result.kind === 'aborted') return null;
      if (result.kind === 'page') return result.page;

      if (attempt > this.opts.maxRetries) {
        const tries = attempt === 1 ? '1 attempt' : `${attempt} attempts`;
        return this.failure(item, result.status, `${result.error} (gave up after ${tries})`, attempt, t0);
      }

      const backoff = Math.min(base * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      const wait = Math.max(backoff + Math.random() * backoff * 0.25, result.retryAfterMs);
      // A server asking us to back off applies to every worker, not just this one.
      if (result.retryAfterMs > 0) this.nextSlot = Math.max(this.nextSlot, Date.now() + result.retryAfterMs);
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

    if (status === 429 || status >= 500) {
      return { kind: 'retry', status, error: `HTTP ${status}`, retryAfterMs: retryAfterMs(res) };
    }

    if (status >= 300 && status < 400) {
      const location = res.headers.get('location');
      const target = location ? normalizeUrl(location, item.url) : null;
      if (!target) {
        return { kind: 'page', page: { ...EMPTY, ...common, ok: false, error: `HTTP ${status} without a usable Location` } };
      }
      this.enqueue(target, item.depth, item.seed);
      return { kind: 'page', page: { ...EMPTY, ...common, ok: true, redirectedTo: target, note: 'Redirect' } };
    }

    if (status < 200 || status >= 400) {
      return { kind: 'page', page: { ...EMPTY, ...common, ok: false, error: `HTTP ${status}` } };
    }

    if (!isHtml) {
      const note = `Not HTML (${contentType ?? 'unknown type'}); body skipped`;
      return { kind: 'page', page: { ...EMPTY, ...common, ok: true, note } };
    }

    let extracted: ExtractedPage;
    try {
      extracted = extractPage(html, item.url);
    } catch (err) {
      return { kind: 'page', page: { ...EMPTY, ...common, ok: false, error: `Could not parse HTML: ${describeError(err)}` } };
    }

    if (item.depth < this.opts.maxDepth) {
      for (const link of extracted.links) this.enqueue(link, item.depth + 1, false);
    }
    return { kind: 'page', page: { ...extracted, ...common, ok: true } };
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
    return this.opts.scope.some((pattern) => matchesPattern(pattern, path));
  }

  private enqueue(rawUrl: string, depth: number, seed: boolean): void {
    const url = normalizeUrl(rawUrl);
    if (!url || !isSameSite(url, this.opts.siteHost)) return;

    const key = urlKey(url);
    if (this.seen.has(key)) return;
    if (!seed && (hasSkippableExtension(url) || !this.inScope(url))) return;
    if (this.frontier.length >= MAX_FRONTIER) return;

    this.seen.add(key);
    if (!isAllowed(this.opts.policy, url)) {
      this.blocked++;
      return;
    }
    this.frontier.push({ url, depth, seed });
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
      this.nextSlot = Date.now() + this.opts.delayMs;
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
