import { PRODUCT_TOKEN } from '../config';
import { readPage } from './extractor';
import { discardBody, fetchChecked, isHtmlContentType, readTextCapped, type FetchLike } from './http';
import { RobotsCache } from './origins';
import { fetchRobots, isAllowed, isUnderPath, type RobotsPolicy } from './robots';
import { isSameSite, robotsPath, type Target } from './url';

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

export interface AnalyzeOptions {
  userAgent: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
}

export interface SiteAnalysis {
  /** Moved to the origin the site really lives on when the start page redirects, e.g. to `www.`. */
  target: Target;
  policy: RobotsPolicy;
  candidates: PathCandidate[];
}

/**
 * Read robots.txt, then look at the start page for sections to offer.
 * Throws RobotsFetchError when the host cannot be reached at all.
 */
export async function analyzeSite(start: Target, options: AnalyzeOptions): Promise<SiteAnalysis> {
  const net = { ...options, productToken: PRODUCT_TOKEN };
  const robots = new RobotsCache(net);
  const policy = await fetchRobots(start.origin, net);
  robots.add(start.origin, policy);
  if (policy.status === 'unavailable') return { target: start, policy, candidates: [] };

  const { url, links } = await discoverLinks(start, robots, options);
  const { origin, host } = new URL(url);
  if (origin === start.origin) return { target: start, policy, candidates: buildCandidates(start, policy, links) };

  // The rules that matter, and that are shown, are those of the origin we end up on.
  const target = { ...start, url: `${origin}${start.url.slice(start.origin.length)}`, origin, host };
  const moved = await robots.get(target.url);
  return { target, policy: moved, candidates: buildCandidates(target, moved, links) };
}

/**
 * Fetch the start page if robots allows it. Returns where it ended up on this
 * site, and its same-site links; any failure yields no links.
 */
async function discoverLinks(
  target: Target,
  robots: RobotsCache,
  options: AnalyzeOptions,
): Promise<{ url: string; links: string[] }> {
  let last = target.url;
  try {
    const { res, url } = await fetchChecked(target.url, {
      fetchImpl: options.fetchImpl ?? fetch,
      headers: { 'User-Agent': options.userAgent, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      mayFetch: async (next) => {
        if (!isSameSite(next, target.host)) return false;
        last = next;
        return isAllowed(await robots.get(next), next);
      },
    });
    if (!res) return { url: last, links: [] };
    if (!res.ok || !isHtmlContentType(res.headers.get('content-type'))) {
      await discardBody(res);
      return { url: last, links: [] };
    }
    const html = await readTextCapped(res, MAX_HOME_BYTES);
    const { follow } = readPage(html, url, res.headers.get('x-robots-tag'));
    const links = follow.filter((link) => {
      if (!isSameSite(link, target.host)) return false;
      // Links to an origin whose rules are still unread are checked by the crawl itself.
      const policy = robots.known(link);
      return !policy || isAllowed(policy, link);
    });
    return { url: last, links };
  } catch {
    return { url: last, links: [] };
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
  const under = (path: string) => links.filter((link) => isUnderPath(path, robotsPath(link))).length;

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
    add({ pattern: rule.pattern, source: 'robots', seeds: [seed], linkCount: under(rule.pattern) });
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

/**
 * Selection made without the UI. Each path is either one of the candidates or
 * any other allowed path, which is then crawled from its literal prefix.
 */
export function selectPaths(
  target: Target,
  policy: RobotsPolicy,
  candidates: PathCandidate[],
  paths: string[],
): { scope: string[]; seeds: string[] } {
  if (paths.length === 0) {
    const scope = defaultSelection(candidates);
    return { scope, seeds: seedsFor(candidates, scope) };
  }
  const seeds = new Set<string>();
  for (const path of paths) {
    if (!path.startsWith('/')) throw new Error(`--path must start with "/" (got "${path}")`);
    const known = candidates.some((c) => c.pattern === path);
    const from = known ? seedsFor(candidates, [path]) : [`${target.origin}${literalPrefix(path)}`];
    for (const seed of from) {
      if (!isAllowed(policy, seed)) throw new Error(`robots.txt disallows ${path}`);
      seeds.add(seed);
    }
  }
  return { scope: [...new Set(paths)], seeds: [...seeds] };
}
