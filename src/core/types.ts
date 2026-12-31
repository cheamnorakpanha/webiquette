export interface Heading {
  level: number;
  text: string;
}

export interface ExtractedPage {
  title: string;
  description: string;
  headings: Heading[];
  text: string;
  links: string[];
}

export interface PageResult extends ExtractedPage {
  url: string;
  /** HTTP status, or null when no response was received. */
  status: number | null;
  /** False when the page counts as failed (HTTP error, network error, timeout). */
  ok: boolean;
  depth: number;
  contentType: string | null;
  fetchedAt: string;
  durationMs: number;
  attempts: number;
  redirectedTo?: string;
  /** The address the page names as its main one. */
  canonical?: string;
  /** The site answered with a CAPTCHA or "access denied" page instead of the content. */
  blocked?: true;
  /** Informational, e.g. why the body was not extracted. */
  note?: string;
  error?: string;
}

export interface CrawlProgress {
  queued: number;
  inProgress: number;
  done: number;
  failed: number;
  /** URLs dropped because robots.txt disallows them. */
  blocked: number;
  /** URLs being fetched right now. */
  current: string[];
  maxPages: number;
  startedAt: number;
}

export interface CrawlResult {
  pages: PageResult[];
  stats: CrawlProgress;
  /** True when the crawl was stopped before it finished on its own. */
  aborted: boolean;
  /** True when maxPages was hit with URLs still queued. */
  limitReached: boolean;
  /** Why the crawl gave up, when the site kept refusing it. */
  refused?: string;
  startedAt: number;
  finishedAt: number;
}
