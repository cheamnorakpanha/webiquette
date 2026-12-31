import type { CrawlSettings } from '../config';
import type { FetchLike } from './http';
import { Journal, type JournalContents } from './journal';
import { BrowserRenderer, requireBrowser } from './render';
import { effectiveDelayMs, type RobotsPolicy } from './robots';
import { Spider } from './spider';
import { createOutputDir, saveResults, type SavedOutput } from './storage';
import type { CrawlProgress, CrawlResult, PageResult } from './types';
import type { Target } from './url';

export interface CrawlRequest {
  target: Target;
  policy: RobotsPolicy;
  scope: string[];
  seeds: string[];
  settings: CrawlSettings;
  outputBaseDir: string | null;
  fetchImpl?: FetchLike;
  delayFirst?: boolean;
  /** Carry on with an unfinished crawl, in its own folder. */
  resume?: { dir: string; contents: JournalContents };
  onProgress?: (progress: CrawlProgress) => void;
  onPage?: (page: PageResult) => void;
}

export interface Crawl {
  run(): Promise<CrawlResult>;
  stop(): void;
  save(result: CrawlResult): Promise<SavedOutput>;
}

/**
 * One crawl from first request to saved files, shared by the UI and headless
 * mode. Creates the output folder up front, so a folder that cannot be written
 * is reported before anything is fetched.
 */
export async function openCrawl(request: CrawlRequest): Promise<Crawl> {
  const { target, policy, scope, seeds, settings, resume, fetchImpl } = request;
  const { userAgent, timeoutMs } = settings;
  const renderer = settings.render
    ? new BrowserRenderer({ browserPath: requireBrowser(), userAgent, timeoutMs, policy, fetchImpl })
    : undefined;

  const journal = resume
    ? Journal.reopen(resume.dir)
    : Journal.create(await createOutputDir(target.host, request.outputBaseDir), {
        startUrl: target.url,
        scope,
        seeds,
        settings: { ...settings },
      });

  const delayMs = effectiveDelayMs(policy, settings.delayMs);
  const spider = new Spider({
    seeds,
    scope,
    siteHost: target.host,
    policy,
    userAgent,
    concurrency: settings.concurrency,
    maxDepth: settings.maxDepth,
    maxPages: settings.maxPages,
    delayMs,
    timeoutMs,
    maxRetries: settings.maxRetries,
    sitemaps: settings.sitemaps,
    renderer,
    fetchImpl,
    delayFirst: request.delayFirst,
    resume: resume?.contents,
    onProgress: request.onProgress,
    onPage: (page, queued) => {
      journal.add(page, queued);
      request.onPage?.(page);
    },
  });

  return {
    run: async () => {
      try {
        return await spider.run();
      } finally {
        await renderer?.close();
      }
    },
    stop: () => spider.stop(),
    save: async (result) => {
      const saved = await saveResults({
        host: target.host,
        startUrl: target.url,
        result,
        scope,
        settings: { ...settings, effectiveDelayMs: delayMs },
        policy,
        csv: settings.csv,
        dir: journal.dir,
      });
      const finished = !result.aborted && !result.limitReached && !result.refused;
      if (finished) journal.remove();
      return { ...saved, resumable: !finished && journal.error === null, limitReached: result.limitReached };
    },
  };
}
