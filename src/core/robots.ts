import { describeError, discardBody, readTextCapped, type FetchLike } from './http';
import { robotsPath } from './url';

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export interface RobotsGroup {
  /** Lowercased `User-agent` values this group applies to. */
  agents: string[];
  rules: RobotsRule[];
  /** Seconds, or null when not set. */
  crawlDelay: number | null;
}

export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

/**
 * - `found`: robots.txt was fetched and parsed.
 * - `missing`: the server answered 4xx; everything is allowed.
 * - `unavailable`: the server answered 429/5xx; per RFC 9309 everything must
 *   be assumed disallowed.
 */
export type RobotsStatus = 'found' | 'missing' | 'unavailable';

export interface RobotsPolicy {
  status: RobotsStatus;
  httpStatus: number | null;
  robotsUrl: string;
  /** The `User-agent` group that applies to us (`*`, our token, or null when none matched). */
  matchedAgent: string | null;
  rules: RobotsRule[];
  /** Seconds. */
  crawlDelay: number | null;
  sitemaps: string[];
}

export class RobotsFetchError extends Error {
  override name = 'RobotsFetchError';
}

const MAX_ROBOTS_BYTES = 512 * 1024;

/** Parse robots.txt into user-agent groups. Tolerant of junk lines. */
export function parseRobots(text: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  // Consecutive User-agent lines share one group; a rule line closes the run.
  let inAgentRun = false;

  for (const rawLine of text.replace(/^﻿/, '').split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;

    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    switch (field) {
      case 'user-agent': {
        if (!current || !inAgentRun) {
          current = { agents: [], rules: [], crawlDelay: null };
          groups.push(current);
        }
        if (value) current.agents.push(value.toLowerCase());
        inAgentRun = true;
        break;
      }
      case 'allow':
      case 'disallow': {
        inAgentRun = false;
        // Rules before any User-agent line belong to nobody. An empty value
        // ("Disallow:") restricts nothing.
        if (!current || value === '') break;
        const pattern = value.startsWith('/') || value.startsWith('*') ? value : `/${value}`;
        current.rules.push({ allow: field === 'allow', pattern });
        break;
      }
      case 'crawl-delay': {
        inAgentRun = false;
        const seconds = Number(value);
        if (current && current.crawlDelay === null && Number.isFinite(seconds) && seconds >= 0) {
          current.crawlDelay = seconds;
        }
        break;
      }
      case 'sitemap': {
        if (value && !sitemaps.includes(value)) sitemaps.push(value);
        break;
      }
      default:
        break;
    }
  }

  return { groups, sitemaps };
}

function mergeGroups(groups: RobotsGroup[]): { rules: RobotsRule[]; crawlDelay: number | null } {
  const rules: RobotsRule[] = [];
  let crawlDelay: number | null = null;
  for (const group of groups) {
    rules.push(...group.rules);
    if (crawlDelay === null) crawlDelay = group.crawlDelay;
  }
  return { rules, crawlDelay };
}

/**
 * Pick the rules that apply to `productToken`. A group naming our token
 * replaces the `*` group entirely (RFC 9309 §2.2.1); otherwise `*` applies.
 */
export function selectRules(
  parsed: ParsedRobots,
  productToken: string,
): { matchedAgent: string | null; rules: RobotsRule[]; crawlDelay: number | null } {
  const token = productToken.toLowerCase();
  const specific = parsed.groups.filter((g) => g.agents.some((a) => a.split('/')[0] === token));
  if (specific.length > 0) return { matchedAgent: token, ...mergeGroups(specific) };

  const wildcard = parsed.groups.filter((g) => g.agents.includes('*'));
  if (wildcard.length > 0) return { matchedAgent: '*', ...mergeGroups(wildcard) };

  return { matchedAgent: null, rules: [], crawlDelay: null };
}

export function buildPolicy(
  text: string,
  productToken: string,
  meta: { robotsUrl: string; httpStatus: number | null },
): RobotsPolicy {
  const parsed = parseRobots(text);
  return { status: 'found', ...meta, ...selectRules(parsed, productToken), sitemaps: parsed.sitemaps };
}

export function openPolicy(
  status: Exclude<RobotsStatus, 'found'>,
  meta: { robotsUrl: string; httpStatus: number | null },
): RobotsPolicy {
  return { status, ...meta, matchedAgent: null, rules: [], crawlDelay: null, sitemaps: [] };
}

/** Make percent-encoding comparable: `/a%2fb`, `/caf%C3%A9` and `/café` style variants line up. */
function canonicalize(path: string): string {
  try {
    return encodeURI(decodeURI(path));
  } catch {
    return path;
  }
}

const patternCache = new Map<string, RegExp>();

function compilePattern(pattern: string): RegExp {
  let regex = patternCache.get(pattern);
  if (!regex) {
    const anchored = pattern.endsWith('$');
    const body = canonicalize(anchored ? pattern.slice(0, -1) : pattern)
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    regex = new RegExp(`^${body}${anchored ? '$' : ''}`);
    patternCache.set(pattern, regex);
  }
  return regex;
}

/** robots.txt path matching: prefix match, `*` = any run of characters, trailing `$` = end of path. */
export function matchesPattern(pattern: string, path: string): boolean {
  return compilePattern(pattern).test(canonicalize(path));
}

/**
 * Is a path inside a chosen one? Unlike a robots rule, `/docs` means the docs
 * section, `/docs/intro` and `/docs?page=2` but not `/docs-old`. Patterns with
 * `*` or `$`, or that end in punctuation such as `/blog-`, match as in robots.txt.
 */
export function isUnderPath(pattern: string, path: string): boolean {
  if (/[*$]/.test(pattern) || !/[\p{L}\p{N}]$/u.test(pattern)) return matchesPattern(pattern, path);
  if (!matchesPattern(pattern, path)) return false;
  const next = canonicalize(path)[canonicalize(pattern).length];
  return next === undefined || next === '/' || next === '?';
}

/**
 * May we fetch this URL (or path)? The longest matching rule wins and Allow
 * wins ties; no matching rule means allowed.
 */
export function isAllowed(policy: RobotsPolicy, urlOrPath: string): boolean {
  if (policy.status === 'unavailable') return false;
  const path = robotsPath(urlOrPath);
  if (path === '/robots.txt') return true;

  let best: RobotsRule | null = null;
  for (const rule of policy.rules) {
    if (!matchesPattern(rule.pattern, path)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

export function disallowedPatterns(policy: RobotsPolicy): string[] {
  return unique(policy.rules.filter((r) => !r.allow).map((r) => r.pattern));
}

export function allowedPatterns(policy: RobotsPolicy): string[] {
  return unique(policy.rules.filter((r) => r.allow).map((r) => r.pattern));
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Gap to keep between requests: the site's Crawl-delay when it is stricter than ours. */
export function effectiveDelayMs(policy: RobotsPolicy, defaultDelayMs: number): number {
  return Math.max(defaultDelayMs, Math.round((policy.crawlDelay ?? 0) * 1000));
}

export interface FetchRobotsOptions {
  userAgent: string;
  productToken: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
}

/**
 * Fetch and interpret `/robots.txt` for an origin.
 * Throws RobotsFetchError when the host cannot be reached at all.
 */
export async function fetchRobots(origin: string, options: FetchRobotsOptions): Promise<RobotsPolicy> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const robotsUrl = new URL('/robots.txt', origin).toString();
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let res: Response;
  let body = '';
  try {
    res = await fetchImpl(robotsUrl, {
      headers: { 'User-Agent': options.userAgent, Accept: 'text/plain,*/*;q=0.5' },
      redirect: 'follow',
      signal,
    });
    if (res.ok) body = await readTextCapped(res, MAX_ROBOTS_BYTES);
    else await discardBody(res);
  } catch (err) {
    const reason = timeout.aborted ? `timed out after ${options.timeoutMs} ms` : describeError(err);
    throw new RobotsFetchError(`Could not reach ${new URL(origin).host}: ${reason}`);
  }

  const meta = { robotsUrl, httpStatus: res.status };
  if (res.ok) return buildPolicy(body, options.productToken, meta);
  if (res.status === 429 || res.status >= 500) return openPolicy('unavailable', meta);
  return openPolicy('missing', meta);
}
