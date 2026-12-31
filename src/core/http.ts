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

/** How much of a page is searched for its `<meta charset>`. The standard asks for it in the first 1024 bytes. */
const SNIFF_BYTES = 4096;

function decoderFor(label: string | undefined): TextDecoder | null {
  if (!label) return null;
  try {
    return new TextDecoder(label as ConstructorParameters<typeof TextDecoder>[0]);
  } catch {
    return null; // an unknown label
  }
}

/** Pick the encoding like a browser: byte order mark, then the header, then the page's own `<meta>`, then UTF-8. */
function chooseDecoder(contentType: string | null, head: Uint8Array): TextDecoder {
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return new TextDecoder();
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le');
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be');

  const fromHeader = decoderFor(contentType?.match(/charset\s*=\s*"?([^\s;"]+)/i)?.[1]);
  if (fromHeader) return fromHeader;

  const start = new TextDecoder('latin1').decode(head.subarray(0, SNIFF_BYTES)).replace(/<!--[\s\S]*?-->/g, '');
  const fromMeta = decoderFor(start.match(/<meta\s[^>]*?charset\s*=\s*["']?\s*([\w:.-]+)/i)?.[1]);
  // A page whose <meta> could be read as ASCII is not UTF-16, whatever it says.
  return fromMeta && !fromMeta.encoding.startsWith('utf-16') ? fromMeta : new TextDecoder();
}

/** Read a response body as text, stopping after `maxBytes`. */
export async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  const contentType = res.headers.get('content-type');
  return res.body ? readStreamCapped(res.body, maxBytes, (head) => chooseDecoder(contentType, head)) : '';
}

/** `decoderOf` sees the first few kilobytes, so it can look for an encoding in them. */
export async function readStreamCapped(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  decoderOf: (head: Uint8Array) => TextDecoder,
): Promise<string> {
  const reader = body.getReader();
  let head = new Uint8Array(0);
  let decoder: TextDecoder | null = null;
  let out = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (decoder) out += decoder.decode(value, { stream: true });
    else {
      const joined = new Uint8Array(head.byteLength + value.byteLength);
      joined.set(head);
      joined.set(value, head.byteLength);
      head = joined;
      if (head.byteLength >= SNIFF_BYTES) {
        decoder = decoderOf(head);
        out = decoder.decode(head, { stream: true });
      }
    }
    if (bytes >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  if (!decoder) return decoderOf(head).decode(head);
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
