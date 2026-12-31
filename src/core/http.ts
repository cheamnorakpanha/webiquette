import { normalizeUrl } from './url';

/** The subset of `fetch` the engine uses; lets tests inject a fake network. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function describeError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') return 'Request timed out';
    const code = (err as { code?: unknown }).code;
    const message = err.message || err.name;
    return typeof code === 'string' && !message.includes(code) ? `${message} (${code})` : message;
  }
  return String(err);
}

export function isHtmlContentType(contentType: string | null): boolean {
  // Servers that omit the header almost always serve HTML for page URLs.
  if (!contentType) return true;
  return /text\/html|application\/xhtml\+xml/i.test(contentType);
}

function charsetOf(contentType: string | null): string {
  const match = contentType?.match(/charset\s*=\s*"?([^\s;"]+)/i);
  return match?.[1] ?? 'utf-8';
}

/** Read a response body as text, stopping after `maxBytes`. */
export async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  let decoder: TextDecoder;
  try {
    // An unknown charset label throws; fall back to UTF-8 below.
    const label = charsetOf(res.headers.get('content-type')) as ConstructorParameters<typeof TextDecoder>[0];
    decoder = new TextDecoder(label);
  } catch {
    decoder = new TextDecoder();
  }

  return res.body ? readStreamCapped(res.body, maxBytes, decoder) : '';
}

export async function readStreamCapped(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  decoder: TextDecoder,
): Promise<string> {
  const reader = body.getReader();
  let out = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    out += decoder.decode(value, { stream: true });
    if (bytes >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return out + decoder.decode();
}

export interface CheckedFetchOptions {
  fetchImpl: FetchLike;
  headers: Record<string, string>;
  /** Per request. */
  timeoutMs: number;
  signal?: AbortSignal;
  /** Asked before every request, including each redirect target. */
  mayFetch: (url: string) => Promise<boolean>;
}

const MAX_REDIRECTS = 5;

/**
 * GET a URL, following redirects by hand so that no hop is requested before
 * `mayFetch` agrees. `res` is null when a hop was refused or there were too
 * many; `url` is then the address that was not fetched.
 */
export async function fetchChecked(
  startUrl: string,
  options: CheckedFetchOptions,
): Promise<{ res: Response | null; url: string }> {
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!(await options.mayFetch(url))) return { res: null, url };
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const res = await options.fetchImpl(url, {
      headers: options.headers,
      redirect: 'manual',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    const target = location ? normalizeUrl(location, url) : null;
    if (!target) return { res, url };
    await discardBody(res);
    url = target;
  }
  return { res: null, url };
}

/** Release a response we are not going to read. */
export async function discardBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // Already consumed or closed: nothing to release.
  }
}
