/** What a page asks of crawlers through `<meta name="robots">` or `X-Robots-Tag`. */
export interface PageDirectives {
  noindex: boolean;
  nofollow: boolean;
}

/** Directives that carry a value after a colon, so the word before it is not a crawler name. */
const VALUED = new Set(['unavailable_after', 'max-snippet', 'max-image-preview', 'max-video-preview']);

function apply(directives: PageDirectives, word: string): void {
  if (word === 'noindex' || word === 'none') directives.noindex = true;
  if (word === 'nofollow' || word === 'none') directives.nofollow = true;
}

/** Parse the content of a robots meta tag. */
export function parseMetaRobots(contents: string[]): PageDirectives {
  const directives: PageDirectives = { noindex: false, nofollow: false };
  for (const content of contents) {
    for (const word of content.toLowerCase().split(/[\s,]+/)) apply(directives, word);
  }
  return directives;
}

/**
 * Parse an `X-Robots-Tag` header. `name: directive` limits it, and the ones
 * after it, to that crawler; only ours and the general ones count.
 */
export function parseRobotsHeader(header: string | null | undefined, productToken: string): PageDirectives {
  const directives: PageDirectives = { noindex: false, nofollow: false };
  let applies = true;
  for (const part of (header ?? '').toLowerCase().split(',')) {
    let word = part.trim();
    const named = word.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/);
    if (named) {
      const name = named[1] ?? '';
      if (VALUED.has(name)) continue;
      applies = name === productToken || name === '*';
      word = (named[2] ?? '').trim();
    }
    if (applies) apply(directives, word);
  }
  return directives;
}
