export interface Target {
  /** Normalized start URL, e.g. `https://example.com/docs/`. */
  url: string;
  /** Scheme + host (+ port), e.g. `https://example.com`. */
  origin: string;
  /** Host with port if non-default, e.g. `example.com` or `localhost:3000`. */
  host: string;
  /** Path of the start URL, always starting with `/`. */
  path: string;
}

export type UrlValidation = { ok: true; target: Target } | { ok: false; error: string };

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;
const DOMAIN_RE = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}$/i;
const TRACKING_PARAM_RE = /^(utm_[a-z0-9_]+|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;

const SKIPPED_EXTENSIONS = new Set([
  '7z', 'avi', 'bmp', 'bz2', 'css', 'csv', 'doc', 'docx', 'dmg', 'eot', 'epub', 'exe', 'flac',
  'gif', 'gz', 'ico', 'iso', 'jar', 'jpeg', 'jpg', 'js', 'json', 'm4a', 'm4v', 'mjs', 'mkv',
  'mov', 'mp3', 'mp4', 'mpeg', 'msi', 'ogg', 'otf', 'pdf', 'png', 'ppt', 'pptx', 'rar', 'rss',
  'svg', 'tar', 'tgz', 'tif', 'tiff', 'ttf', 'wav', 'webm', 'webp', 'woff', 'woff2', 'xls',
  'xlsx', 'xml', 'zip',
]);

function isValidHostname(hostname: string): boolean {
  if (hostname === 'localhost') return true;
  if (hostname.startsWith('[')) return true; // IPv6 literal, already validated by URL
  if (IPV4_RE.test(hostname)) return true;
  return DOMAIN_RE.test(hostname);
}

/**
 * Validate and normalize what the user typed or pasted: adds a scheme when
 * missing, lowercases the host, drops the fragment and default port, and
 * guarantees a path (so `example.com` becomes `https://example.com/`).
 */
export function parseInputUrl(raw: string): UrlValidation {
  const input = raw.trim();
  if (!input) return { ok: false, error: 'Enter a URL, for example https://example.com' };
  if (/\s/.test(input)) return { ok: false, error: 'A URL cannot contain spaces' };

  const candidate = SCHEME_RE.test(input) ? input : `https://${input.replace(/^\/+/, '')}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: `"${input}" is not a valid URL` };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: `Only http and https are supported (got ${url.protocol.replace(':', '')})` };
  }
  if (url.username || url.password) {
    return { ok: false, error: 'URLs with embedded credentials are not supported' };
  }
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
  if (!isValidHostname(url.hostname)) {
    return { ok: false, error: `"${url.hostname}" does not look like a complete host name` };
  }

  url.hash = '';
  const normalized = normalizeUrl(url.toString());
  if (!normalized) return { ok: false, error: `"${input}" is not a valid URL` };
  const final = new URL(normalized);

  return {
    ok: true,
    target: { url: normalized, origin: final.origin, host: final.host, path: final.pathname },
  };
}

/**
 * Canonical, fetchable form of a URL (resolved against `base` when given).
 * Returns null for anything that is not http(s).
 *
 * - lowercases scheme and host, drops default ports and the fragment
 * - collapses duplicate slashes in the path, ensures a root path
 * - drops tracking parameters and sorts the rest so order does not matter
 */
export function normalizeUrl(href: string, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(href.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  url.hash = '';
  url.username = '';
  url.password = '';
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
  if (url.pathname.includes('//')) url.pathname = url.pathname.replace(/\/{2,}/g, '/');

  if (url.search) {
    const all = [...url.searchParams.entries()];
    const kept = all.filter(([key]) => !TRACKING_PARAM_RE.test(key));
    const sorted = [...kept].sort((a, b) => (a[0] === b[0] ? cmp(a[1], b[1]) : cmp(a[0], b[0])));
    const changed = kept.length !== all.length || sorted.some((pair, i) => pair !== kept[i]);
    // Only rewrite the query when needed, so untouched URLs keep their exact encoding.
    if (changed) url.search = new URLSearchParams(sorted).toString();
  } else if (url.href.includes('?')) {
    url.search = ''; // a bare trailing "?"
  }

  return url.toString();
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Host without port and without a leading `www.`. */
export function siteKey(hostOrUrl: string): string {
  let hostname = hostOrUrl;
  if (hostOrUrl.includes('://')) {
    try {
      hostname = new URL(hostOrUrl).hostname;
    } catch {
      return '';
    }
  } else {
    hostname = hostOrUrl.replace(/:\d+$/, '');
  }
  return hostname.toLowerCase().replace(/^www\./, '');
}

/**
 * Same registrable host, treating `www.example.com` and `example.com` as one
 * site. An explicit port must match: another port is another server.
 */
export function isSameSite(url: string, host: string): boolean {
  const a = siteKey(url);
  if (a === '' || a !== siteKey(host)) return false;
  return new URL(url).port === (host.match(/:(\d+)$/)?.[1] ?? '');
}

/**
 * Dedupe key for the visited set. Ignores scheme, `www.` and a trailing slash,
 * so `http://www.a.com/x/` and `https://a.com/x` count as the same page.
 */
export function urlKey(normalizedUrl: string): string {
  const url = new URL(normalizedUrl);
  const host = url.host.replace(/^www\./, '');
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/';
  return `${host}${path || '/'}${url.search}`;
}

/** The part of a URL that robots.txt rules are matched against. */
export function robotsPath(urlOrPath: string): string {
  if (urlOrPath.startsWith('/')) return urlOrPath;
  try {
    const url = new URL(urlOrPath);
    return url.pathname + url.search;
  } catch {
    return '/';
  }
}

/** True for URLs that obviously point at assets or downloads, not pages. */
export function hasSkippableExtension(url: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return false;
  }
  const match = pathname.match(/\.([a-z0-9]{1,5})$/i);
  return match?.[1] !== undefined && SKIPPED_EXTENSIONS.has(match[1].toLowerCase());
}
