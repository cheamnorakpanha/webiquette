import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FrontierItem } from './spider';
import type { PageResult } from './types';

export const JOURNAL_FILE = 'crawl.jsonl';
const FORMAT = 1;

/** What is needed to start the same crawl again. */
export interface JournalHeader {
  startUrl: string;
  scope: string[];
  seeds: string[];
  settings: Record<string, unknown>;
}

export interface JournalContents extends JournalHeader {
  pages: PageResult[];
  queued: FrontierItem[];
}

/**
 * Every finished page is appended to `crawl.jsonl` right away, together with
 * the links it queued, so a crash or power cut loses nothing that was fetched
 * and the crawl can be resumed. Removed once a crawl is complete.
 */
export class Journal {
  private readonly path: string;
  /** Set when writing failed (e.g. a full disk). The crawl goes on; the final save reports problems. */
  error: unknown = null;

  private constructor(readonly dir: string) {
    this.path = join(dir, JOURNAL_FILE);
  }

  static create(dir: string, header: JournalHeader): Journal {
    const journal = new Journal(dir);
    writeFileSync(journal.path, `${JSON.stringify({ webiquette: FORMAT, ...header })}\n`, 'utf8');
    return journal;
  }

  static reopen(dir: string): Journal {
    const journal = new Journal(dir);
    // The last line may have been cut off mid-write; start on a fresh one.
    appendFileSync(journal.path, '\n', 'utf8');
    return journal;
  }

  add(page: PageResult, queued: FrontierItem[]): void {
    if (this.error) return;
    try {
      appendFileSync(this.path, `${JSON.stringify({ page, queued })}\n`, 'utf8');
    } catch (err) {
      this.error = err;
    }
  }

  remove(): void {
    rmSync(this.path, { force: true });
  }
}

/** Failures worth another try after a restart: no answer at all, a busy server, or a site that was refusing us. */
function isTemporary(page: PageResult): boolean {
  return !page.ok && (page.blocked || page.status === null || page.status === 403 || page.status === 429 || page.status >= 500);
}

/** Read the journal of an unfinished crawl. Throws with a readable message when there is none. */
export function readJournal(dir: string): JournalContents {
  let text: string;
  try {
    text = readFileSync(join(dir, JOURNAL_FILE), 'utf8');
  } catch {
    throw new Error(`Nothing to resume in ${dir} (no ${JOURNAL_FILE}; it is removed when a crawl completes)`);
  }

  const [first = '', ...lines] = text.split('\n');
  const header = parseLine(first) as (JournalHeader & { webiquette?: number }) | null;
  if (
    header?.webiquette !== FORMAT ||
    typeof header.startUrl !== 'string' ||
    !Array.isArray(header.scope) ||
    !Array.isArray(header.seeds)
  ) {
    throw new Error(`${join(dir, JOURNAL_FILE)} is not a crawl journal this version can read`);
  }

  // By URL, so a page that was retried after an earlier resume counts once.
  const pages = new Map<string, PageResult>();
  const queued: FrontierItem[] = [];
  for (const line of lines) {
    const entry = parseLine(line) as { page?: PageResult; queued?: FrontierItem[] } | null;
    if (!entry?.page) continue;
    pages.set(entry.page.url, entry.page);
    queued.push(...(entry.queued ?? []));
  }
  const { startUrl, scope, seeds, settings } = header;
  return {
    startUrl,
    scope,
    seeds,
    settings: settings ?? {},
    pages: [...pages.values()].filter((page) => !isTemporary(page)),
    queued,
  };
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null; // blank, or cut off by a crash
  }
}
