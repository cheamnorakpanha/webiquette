import { extractPage } from './extractor';
import { discardBody, isHtmlContentType, readTextCapped, type FetchLike } from './http';
import { isAllowed, type RobotsPolicy } from './robots';
import { isSameSite, type Target } from './url';

/**
 * Something the user can choose to crawl: a robots-style path pattern plus the
 * URLs the spider starts from when it is selected.
 */
export interface PathCandidate {
  pattern: string;
  /**
   * - `input`: the path of the URL the user pasted
   * - `site`: the whole site (`/`)
   * - `robots`: an explicit `Allow:` line
   * - `discovered`: a top-level section linked from the start page
   */
  source: 'input' | 'site' | 'robots' | 'discovered';
  seeds: string[];
  /** Links from the start page that fall under this pattern. */
  linkCount: number;
}

const MAX_DISCOVERED = 25;
const MAX_SEEDS_PER_SECTION = 10;
const MAX_HOME_BYTES = 2 * 1024 * 1024;

export interface DiscoverOptions {
  userAgent: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
}

/**
 * Fetch the start page (only if robots allows it) and return its same-site,
 * robots-allowed links. Used to suggest sections; any failure yields [].
 */
export async function discoverLinks(
  target: Target,
  policy: RobotsPolicy,
  options: DiscoverOptions,
): Promise<string[]> {
  if (!isAllowed(policy, target.url)) return [];
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  try {
    const res = await fetchImpl(target.url, {
      headers: { 'User-Agent': options.userAgent, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
      redirect: 'follow',
      signal,
    });
    const finalUrl = res.url || target.url;
    const usable =
      res.ok &&
      isHtmlContentType(res.headers.get('content-type')) &&
      isSameSite(finalUrl, target.host) &&
      isAllowed(policy, finalUrl);
    if (!usable) {
      await discardBody(res);
      return [];
    }
    const html = await readTextCapped(res, MAX_HOME_BYTES);
    return extractPage(html, finalUrl).links.filter(
      (link) => isSameSite(link, target.host) && isAllowed(policy, link),
    );
  } catch {
    return [];
  }
}

/** The fixed part of a robots pattern, usable as a URL path to start from. */
function literalPrefix(pattern: string): string {
  const star = pattern.indexOf('*');
  const prefix = star === -1 ? pattern : pattern.slice(0, star);
  return prefix.endsWith('$') ? prefix.slice(0, -1) : prefix;
}

/** Build the list of selectable paths, most relevant first, deduped by pattern. */
export function buildCandidates(target: Target, policy: RobotsPolicy, links: string[]): PathCandidate[] {
  if (policy.status === 'unavailable') return [];

  const out = new Map<string, PathCandidate>();
  const add = (candidate: PathCandidate) => {
    if (!out.has(candidate.pattern)) out.set(candidate.pattern, candidate);
  };
  const under = (prefix: string) =>
    links.filter((link) => new URL(link).pathname.startsWith(prefix)).length;

  if (target.path !== '/' && isAllowed(policy, target.url)) {
    add({ pattern: target.path, source: 'input', seeds: [target.url], linkCount: under(target.path) });
  }

  const rootUrl = `${target.origin}/`;
  if (isAllowed(policy, rootUrl)) {
    add({ pattern: '/', source: 'site', seeds: [rootUrl], linkCount: links.length });
  }

  for (const rule of policy.rules) {
    if (!rule.allow) continue;
    const prefix = literalPrefix(rule.pattern);
    if (prefix.length <= 1) continue; // same as the whole site
    const seed = `${target.origin}${prefix}`;
    if (!isAllowed(policy, seed)) continue;
    add({ pattern: rule.pattern, source: 'robots', seeds: [seed], linkCount: under(prefix) });
  }

  const sections = new Map<string, string[]>();
  for (const link of links) {
    const first = new URL(link).pathname.split('/').find((segment) => segment.length > 0);
    if (!first || /[*$]/.test(first)) continue;
    const pattern = `/${first}`;
    const bucket = sections.get(pattern);
    if (bucket) bucket.push(link);
    else sections.set(pattern, [link]);
  }
  [...sections.entries()]
    .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_DISCOVERED)
    .forEach(([pattern, sectionLinks]) => {
      add({
        pattern,
        source: 'discovered',
        seeds: sectionLinks.slice(0, MAX_SEEDS_PER_SECTION),
        linkCount: sectionLinks.length,
      });
    });

  return [...out.values()];
}

/** What is ticked when the selector opens: the pasted path if there was one, else the first entry. */
export function defaultSelection(candidates: PathCandidate[]): string[] {
  const preferred = candidates.find((c) => c.source === 'input') ?? candidates[0];
  return preferred ? [preferred.pattern] : [];
}

/** Seed URLs for the chosen patterns, deduped, in candidate order. */
export function seedsFor(candidates: PathCandidate[], selected: string[]): string[] {
  const chosen = new Set(selected);
  const seeds = new Set<string>();
  for (const candidate of candidates) {
    if (chosen.has(candidate.pattern)) candidate.seeds.forEach((seed) => seeds.add(seed));
  }
  return [...seeds];
}
