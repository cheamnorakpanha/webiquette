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

  const reader = res.body?.getReader();
  if (!reader) return '';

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

/** Release a response we are not going to read. */
export async function discardBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // Already consumed or closed: nothing to release.
  }
}
