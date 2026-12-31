import { Parser } from 'htmlparser2';
import { discardBody, fetchChecked, readStreamCapped, type FetchLike } from './http';
import { normalizeUrl } from './url';

const MAX_SITEMAP_FILES = 50;
const MAX_SITEMAP_BYTES = 50 * 1024 * 1024; // the limit in the sitemap protocol

export interface ParsedSitemap {
  /** Page URLs from a `<urlset>`. */
  pages: string[];
  /** Further sitemaps from a `<sitemapindex>`. */
  sitemaps: string[];
}

/** Parse a sitemap, a sitemap index, or the plain-text form (one URL per line). */
export function parseSitemap(text: string, baseUrl: string): ParsedSitemap {
  const urls = (values: string[]) => [
    ...new Set(values.map((value) => normalizeUrl(value, baseUrl)).filter((url): url is string => url !== null)),
  ];
  const body = text.replace(/^\uFEFF/, '').trimStart();
  if (!body.startsWith('<')) {
    return { pages: urls(body.split(/\r?\n/).filter((line) => /^https?:\/\//i.test(line.trim()))), sitemaps: [] };
  }
  const pages: string[] = [];
  const sitemaps: string[] = [];
  const path: string[] = [];
  let loc = '';
  const parser = new Parser(
    {
      onopentagname: (name) => {
        path.push(name);
        loc = '';
      },
      ontext: (part) => {
        loc += part;
      },
      onclosetag: () => {
        const where = path.slice(-3).join('>');
        if (loc.trim() && where === 'urlset>url>loc') pages.push(loc.trim());
        if (loc.trim() && where === 'sitemapindex>sitemap>loc') sitemaps.push(loc.trim());
        path.pop();
        loc = '';
      },
    },
    { xmlMode: true },
  );
  parser.end(body);
  return { pages: urls(pages), sitemaps: urls(sitemaps) };
}

export interface SitemapOptions {
  userAgent: string;
  timeoutMs: number;
  fetchImpl: FetchLike;
  signal: AbortSignal;
  /** Called before every request, redirects included: checks the rules and waits for a turn. */
  mayFetch: (url: string) => Promise<boolean>;
}

/** Fetch sitemaps, following indexes, and hand over the page URLs file by file. Broken files are skipped. */
export async function readSitemaps(
  sitemaps: string[],
  options: SitemapOptions,
  onPages: (urls: string[]) => void,
): Promise<void> {
  const queue = [...sitemaps];
  const seen = new Set(queue);

  for (let files = 0; files < MAX_SITEMAP_FILES && !options.signal.aborted; files++) {
    const next = queue.shift();
    if (next === undefined) return;
    try {
      const { res, url } = await fetchChecked(next, {
        fetchImpl: options.fetchImpl,
        headers: { 'User-Agent': options.userAgent, Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5' },
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        mayFetch: options.mayFetch,
      });
      if (!res) continue;
      if (!res.ok || !res.body) {
        await discardBody(res);
        continue;
      }
      const parsed = parseSitemap(await readSitemapBody(res.body), url);
      onPages(parsed.pages);
      for (const child of parsed.sitemaps) {
        if (seen.has(child)) continue;
        seen.add(child);
        queue.push(child);
      }
    } catch {
      // A sitemap is a hint, so a broken one never fails the crawl.
    }
  }
}

/** `.xml.gz` files are compressed themselves, unlike a gzip Content-Encoding which fetch already undoes. */
async function readSitemapBody(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= MAX_SITEMAP_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const plain = new Blob([bytes]).stream();
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  // Capped again after unpacking, so a small file cannot expand without limit.
  return readStreamCapped(
    gzipped ? plain.pipeThrough(new DecompressionStream('gzip')) : plain,
    MAX_SITEMAP_BYTES,
    () => new TextDecoder(),
  );
}
