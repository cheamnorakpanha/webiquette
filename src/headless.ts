import type { AppConfig, CrawlSettings } from './config';
import { openCrawl, type Crawl } from './core/crawl';
import { describeError, type FetchLike } from './core/http';
import { readJournal, type JournalContents } from './core/journal';
import { analyzeSite, selectPaths } from './core/sections';
import type { CrawlProgress } from './core/types';
import { parseInputUrl } from './core/url';

export interface HeadlessIo {
  /** Results: the output folder, and nothing else. */
  out: (line: string) => void;
  /** Progress and problems. */
  err: (line: string) => void;
  fetchImpl?: FetchLike;
  /** Aborted to stop early and save what was collected. */
  signal?: AbortSignal;
}

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_REFUSED = 3;
const EXIT_INTERRUPTED = 130;

/**
 * Crawl without the UI, for scripts and scheduled jobs. Resolves to the exit
 * code: 0 when pages were saved, 1 when the site could not be crawled or
 * nothing could be read, 3 when the site refused and the crawl gave up, 130 when interrupted.
 */
export async function runHeadless(config: AppConfig, io: HeadlessIo): Promise<number> {
  try {
    return await crawlOnce(config, io);
  } catch (err) {
    if (io.signal?.aborted) return EXIT_INTERRUPTED;
    io.err(`webiquette: ${describeError(err)}`);
    return EXIT_FAILED;
  }
}

async function crawlOnce(config: AppConfig, io: HeadlessIo): Promise<number> {
  const { fetchImpl, signal } = io;
  let settings: CrawlSettings = config.settings;
  let resumed: JournalContents | undefined;
  if (config.resumeDir) {
    resumed = readJournal(config.resumeDir);
    settings = { ...settings, ...(resumed.settings as Partial<CrawlSettings>), ...config.overrides };
  }

  const parsed = parseInputUrl(resumed?.startUrl ?? config.initialUrl);
  if (!parsed.ok) throw new Error(parsed.error);

  io.err(`Reading robots.txt for ${parsed.target.host}`);
  const { userAgent, timeoutMs } = settings;
  const { target, policy, candidates } = await analyzeSite(parsed.target, { userAgent, timeoutMs, fetchImpl, signal });
  signal?.throwIfAborted();
  if (policy.status === 'unavailable') {
    const status = policy.httpStatus === null ? 'could not be read' : `answered HTTP ${policy.httpStatus}`;
    throw new Error(`robots.txt ${status}, so everything must be assumed disallowed. Try again later.`);
  }
  if (!resumed && candidates.length === 0 && !config.paths?.length) {
    throw new Error('robots.txt disallows this site for our crawler');
  }

  const { scope, seeds } = resumed ?? selectPaths(target, policy, candidates, config.paths ?? []);
  io.err(
    resumed
      ? `Resuming ${target.host}: ${resumed.pages.length} pages already saved`
      : `Crawling ${target.host}: ${scope.join(', ')}`,
  );

  let latest: CrawlProgress | null = null;
  const crawl: Crawl = await openCrawl({
    target,
    policy,
    scope,
    seeds,
    settings,
    outputBaseDir: config.outputBaseDir,
    fetchImpl,
    delayFirst: true,
    resume: resumed && config.resumeDir ? { dir: config.resumeDir, contents: resumed } : undefined,
    onProgress: (progress) => {
      latest = progress;
    },
    onPage: (page) => {
      const count = `${(latest?.done ?? 0) + (latest?.failed ?? 0) + 1}`;
      io.err(`[${count}] ${page.status ?? 'ERR'} ${page.url}${page.error ? ` (${page.error})` : ''}`);
    },
  });

  const onAbort = () => {
    io.err('Stopping and saving. Interrupt again to quit now.');
    crawl.stop();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const result = await crawl.run();
  signal?.removeEventListener('abort', onAbort);

  const saved = await crawl.save(result);
  const { done, failed, blocked } = result.stats;
  io.err(`${done} pages done, ${failed} failed, ${blocked} blocked by robots.txt`);
  if (result.limitReached) io.err(`Page limit reached with ${result.stats.queued} URLs still queued.`);
  if (result.refused) io.err(`${result.refused}. Try again much later, or ask the site's owner.`);
  if (saved.resumable) io.err(resumeHint(saved.dir, result.limitReached));
  io.out(saved.dir);

  if (result.aborted) return EXIT_INTERRUPTED;
  if (result.refused) return EXIT_REFUSED;
  return done > 0 ? EXIT_OK : EXIT_FAILED;
}

/** How to carry on with an unfinished crawl. */
export function resumeHint(dir: string, limitReached: boolean): string {
  return `To continue: webiquette --resume "${dir}"${limitReached ? ' --max-pages <a higher number>' : ''}`;
}
