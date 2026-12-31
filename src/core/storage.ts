import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { RobotsPolicy } from './robots';
import type { CrawlResult, PageResult } from './types';

export interface SaveRequest {
  host: string;
  startUrl: string;
  result: CrawlResult;
  /** Selected path patterns. */
  scope: string[];
  /** Crawl settings recorded in the output for reproducibility. */
  settings: Record<string, unknown>;
  policy: RobotsPolicy;
  csv: boolean;
  /** Defaults to the user's Downloads folder. */
  baseDir?: string | null;
  /** Write into this existing folder instead of creating one under `baseDir`. */
  dir?: string;
  now?: Date;
}

export interface SavedOutput {
  dir: string;
  jsonPath: string;
  csvPath: string | null;
  pageCount: number;
  /** The crawl did not finish, and its journal was kept so it can be resumed. */
  resumable?: boolean;
  limitReached?: boolean;
}

/** `<home>/Downloads`, e.g. `C:\Users\<name>\Downloads` on Windows. */
export function downloadsDir(): string {
  return join(homedir(), 'Downloads');
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `example.com_2026-12-02_14-30-05` (local time; safe on every filesystem). */
export function outputFolderName(host: string, date: Date): string {
  const safeHost = host.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'site';
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `${safeHost}_${day}_${time}`;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Quote a CSV cell; neutralise values a spreadsheet would run as a formula. */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_COLUMNS = [
  'url', 'status', 'ok', 'depth', 'title', 'description', 'h1', 'headings', 'words', 'links',
  'content_type', 'redirected_to', 'note', 'error', 'fetched_at', 'duration_ms',
] as const;

export function toCsv(pages: PageResult[]): string {
  const rows = pages.map((page) =>
    [
      page.url,
      page.status,
      page.ok ? 'yes' : 'no',
      page.depth,
      page.title,
      page.description,
      page.headings.find((h) => h.level === 1)?.text ?? '',
      page.headings.length,
      page.text ? page.text.split(/\s+/).length : 0,
      page.links.length,
      page.contentType,
      page.redirectedTo,
      page.note,
      page.error,
      page.fetchedAt,
      page.durationMs,
    ]
      .map(csvCell)
      .join(','),
  );
  // BOM so Excel opens the file as UTF-8.
  return `\uFEFF${[CSV_COLUMNS.join(','), ...rows].join('\r\n')}\r\n`;
}

/** Create a fresh `<domain>_<timestamp>` folder. */
export async function createOutputDir(host: string, baseDir?: string | null, now = new Date()): Promise<string> {
  const base = baseDir ?? downloadsDir();
  const name = outputFolderName(host, now);
  let dir = join(base, name);
  for (let n = 2; await exists(dir); n++) dir = join(base, `${name}-${n}`);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Replace a file in one step, so an interrupted write never leaves half of it. */
async function writeWhole(path: string, text: string): Promise<void> {
  await writeFile(`${path}.tmp`, text, 'utf8');
  await rename(`${path}.tmp`, path);
}

/** Write results.json (and optionally results.csv), into a fresh folder unless `dir` is given. */
export async function saveResults(request: SaveRequest): Promise<SavedOutput> {
  const { result, policy } = request;
  const dir = request.dir ?? (await createOutputDir(request.host, request.baseDir, request.now));

  const document = {
    tool: 'webiquette',
    startUrl: request.startUrl,
    host: request.host,
    startedAt: new Date(result.startedAt).toISOString(),
    finishedAt: new Date(result.finishedAt).toISOString(),
    durationMs: result.finishedAt - result.startedAt,
    complete: !result.aborted && !result.limitReached && !result.refused,
    aborted: result.aborted,
    limitReached: result.limitReached,
    refused: result.refused ?? null,
    scope: request.scope,
    settings: request.settings,
    robots: {
      url: policy.robotsUrl,
      status: policy.status,
      httpStatus: policy.httpStatus,
      userAgentGroup: policy.matchedAgent,
      crawlDelaySeconds: policy.crawlDelay,
      sitemaps: policy.sitemaps,
    },
    stats: {
      pages: result.pages.length,
      done: result.stats.done,
      failed: result.stats.failed,
      blockedByRobots: result.stats.blocked,
      leftInQueue: result.stats.queued,
    },
    pages: result.pages,
  };

  const jsonPath = join(dir, 'results.json');
  await writeWhole(jsonPath, `${JSON.stringify(document, null, 2)}\n`);

  let csvPath: string | null = null;
  if (request.csv) {
    csvPath = join(dir, 'results.csv');
    await writeWhole(csvPath, toCsv(result.pages));
  }

  return { dir, jsonPath, csvPath, pageCount: result.pages.length };
}
