import { parseArgs } from 'node:util';

export const VERSION = '0.1.0';

/** Product token matched against `User-agent:` lines in robots.txt. */
export const PRODUCT_TOKEN = 'webiquette';

export const DEFAULT_USER_AGENT = `Webiquette/${VERSION} (polite terminal crawler; honors robots.txt)`;

export interface CrawlSettings {
  /** Parallel workers. */
  concurrency: number;
  /** Link hops from a seed URL (0 = seeds only). */
  maxDepth: number;
  /** Maximum number of fetches in one crawl. */
  maxPages: number;
  /** Minimum gap between two requests to the host; Crawl-delay wins when larger. */
  delayMs: number;
  /** Per-request timeout (headers + body). */
  timeoutMs: number;
  /** Retries after the first attempt on 429 / 5xx / network errors. */
  maxRetries: number;
  /** Also write results.csv next to results.json. */
  csv: boolean;
  userAgent: string;
}

export interface AppConfig {
  settings: CrawlSettings;
  /** Pre-filled into the URL input. */
  initialUrl: string;
  /** Overrides `~/Downloads` when set. */
  outputBaseDir: string | null;
  /** False when the user passed `--no-mouse`. Left undefined, the UI turns clicks on in a real terminal. */
  mouse?: boolean;
}

export const DEFAULT_SETTINGS: CrawlSettings = {
  concurrency: 3,
  maxDepth: 3,
  maxPages: 100,
  delayMs: 500,
  timeoutMs: 15_000,
  maxRetries: 3,
  csv: false,
  userAgent: DEFAULT_USER_AGENT,
};

export const HELP_TEXT = `Webiquette ${VERSION} — a polite terminal web scraper

Usage
  webiquette [url] [options]

Options
  -c, --concurrency <n>   Parallel workers (default ${DEFAULT_SETTINGS.concurrency})
  -d, --depth <n>         Max link depth from the seeds (default ${DEFAULT_SETTINGS.maxDepth})
  -m, --max-pages <n>     Max pages to fetch (default ${DEFAULT_SETTINGS.maxPages})
      --delay <ms>        Min delay between requests (default ${DEFAULT_SETTINGS.delayMs}; Crawl-delay wins if larger)
      --timeout <ms>      Per-request timeout (default ${DEFAULT_SETTINGS.timeoutMs})
      --retries <n>       Retries on 429/5xx/network errors (default ${DEFAULT_SETTINGS.maxRetries})
      --csv               Also export results.csv
      --no-mouse          Keyboard only: do not listen for mouse clicks
  -o, --out <dir>         Output base directory (default ~/Downloads)
      --user-agent <ua>   Override the User-Agent header (or set WEBIQUETTE_UA)
  -h, --help              Show this help
  -v, --version           Show the version
`;

export type CliResult =
  | { kind: 'run'; config: AppConfig }
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'error'; message: string };

function parseIntOption(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} must be an integer between ${min} and ${max} (got "${raw}")`);
  }
  return value;
}

export function parseCli(argv: string[], env: Record<string, string | undefined> = process.env): CliResult {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        concurrency: { type: 'string', short: 'c' },
        depth: { type: 'string', short: 'd' },
        'max-pages': { type: 'string', short: 'm' },
        delay: { type: 'string' },
        timeout: { type: 'string' },
        retries: { type: 'string' },
        csv: { type: 'boolean' },
        'no-mouse': { type: 'boolean' },
        out: { type: 'string', short: 'o' },
        'user-agent': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });

    if (values.help) return { kind: 'help' };
    if (values.version) return { kind: 'version' };
    if (positionals.length > 1) {
      throw new Error(`Expected at most one URL, got ${positionals.length}`);
    }

    const d = DEFAULT_SETTINGS;
    const userAgent = (values['user-agent'] ?? env.WEBIQUETTE_UA ?? d.userAgent).trim();
    if (!userAgent) throw new Error('--user-agent must not be empty');

    return {
      kind: 'run',
      config: {
        initialUrl: positionals[0] ?? '',
        outputBaseDir: values.out ?? null,
        mouse: values['no-mouse'] ? false : undefined,
        settings: {
          concurrency: parseIntOption('concurrency', values.concurrency, d.concurrency, 1, 16),
          maxDepth: parseIntOption('depth', values.depth, d.maxDepth, 0, 50),
          maxPages: parseIntOption('max-pages', values['max-pages'], d.maxPages, 1, 100_000),
          delayMs: parseIntOption('delay', values.delay, d.delayMs, 0, 600_000),
          timeoutMs: parseIntOption('timeout', values.timeout, d.timeoutMs, 1_000, 600_000),
          maxRetries: parseIntOption('retries', values.retries, d.maxRetries, 0, 10),
          csv: values.csv ?? d.csv,
          userAgent,
        },
      },
    };
  } catch (err) {
    return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
  }
}
