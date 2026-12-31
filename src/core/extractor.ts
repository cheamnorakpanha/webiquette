import { PRODUCT_TOKEN } from '../config';
import { parseMetaRobots, parseRobotsHeader } from './directives';
import { attribute, childrenOf, elementsIn, isElement, isText, parseHtml, textOf, type HtmlElement, type HtmlNode } from './html';
import type { ExtractedPage, Heading } from './types';
import { normalizeUrl } from './url';

const MAX_TEXT_CHARS = 100_000;
const MAX_HEADINGS = 200;

const NOISE = new Set(['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed']);
const CHROME = new Set(['nav', 'aside', 'footer']);
const CHROME_ROLES = new Set(['navigation', 'banner', 'contentinfo']);

const BLOCK_TAGS = new Set([
  'address', 'article', 'blockquote', 'br', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset',
  'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol',
  'p', 'pre', 'section', 'summary', 'table', 'tr', 'ul',
]);
const CELL_TAGS = new Set(['td', 'th']);

function squash(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function attributeOf(element: HtmlElement | undefined, name: string): string | undefined {
  return element && attribute(element, name);
}

function hasRel(element: HtmlElement, value: string): boolean {
  return (attribute(element, 'rel') ?? '').toLowerCase().split(/\s+/).includes(value);
}

const isNoise = (element: HtmlElement) => NOISE.has(element.tagName);
const isChrome = (element: HtmlElement) =>
  CHROME.has(element.tagName) || CHROME_ROLES.has(attribute(element, 'role') ?? '');

/** The main text with a line break at every block boundary, leaving out scripts, navigation and the like. */
function collectText(root: HtmlElement): string {
  const out: string[] = [];
  // Strings are separators to emit after an element's children. No recursion, so depth does not matter.
  const stack: Array<HtmlNode | string> = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node === 'string') out.push(node);
    // Line breaks in the source are just whitespace; only block tags start a new line.
    else if (isText(node)) out.push(node.value.replace(/\s+/g, ' '));
    else if (isElement(node) && !isNoise(node) && (node === root || !isChrome(node))) {
      const separator = BLOCK_TAGS.has(node.tagName) ? '\n' : CELL_TAGS.has(node.tagName) ? ' ' : '';
      if (separator) {
        out.push(separator);
        stack.push(separator);
      }
      // A page's own header is chrome only when it sits directly in the body.
      const children = childrenOf(node);
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i] as HtmlNode;
        if (root.tagName === 'body' && node === root && isElement(child) && child.tagName === 'header') continue;
        stack.push(child);
      }
    }
  }
  return out.join('');
}

function tidyText(raw: string): string {
  const lines = raw
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v ]+/g, ' ').trim())
    .filter((line) => line.length > 0);
  const text = lines.join('\n');
  return text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text;
}

export interface Extraction {
  page: ExtractedPage;
  /** Links the page lets crawlers follow: none under `nofollow`, and never `rel="nofollow"` ones. */
  follow: string[];
  /** The page asked for its content not to be kept. */
  noindex: boolean;
  /** The address the page names as its main one, when it names one. */
  canonical: string | null;
}

/** The structured fields of one HTML document. */
export function extractPage(html: string, pageUrl: string): ExtractedPage {
  return readPage(html, pageUrl).page;
}

/** Pull the structured fields and crawler directives out of one HTML document. Malformed markup is fine; a page built to exhaust the parser throws. */
export function readPage(html: string, pageUrl: string, robotsHeader?: string | null): Extraction {
  const document = parseHtml(html);
  const all = elementsIn(document);
  const byTag = (name: string) => all.filter((element) => element.tagName === name);
  const metas = byTag('meta');
  const metaContent = (key: 'name' | 'property', value: string) =>
    squash(
      attributeOf(
        metas.find((element) => {
          const found = attribute(element, key);
          return key === 'name' ? found?.toLowerCase() === value : found === value;
        }),
        'content',
      ),
    );

  const titles = byTag('title');
  const inHead = titles.find((element) => element.parentNode?.nodeName === 'head');
  const title = squash(textOf(inHead)) || squash(textOf(titles[0])) || metaContent('property', 'og:title');
  const description = metaContent('name', 'description') || metaContent('property', 'og:description');

  // Links resolve against <base href> when the page declares one.
  const baseHref = byTag('base').map((element) => attribute(element, 'href')).find((href) => href !== undefined);
  const base = normalizeUrl(baseHref ?? '', pageUrl) ?? pageUrl;
  const links = new Set<string>();
  const follow = new Set<string>();
  for (const element of byTag('a')) {
    const href = attribute(element, 'href')?.trim();
    if (!href || href.startsWith('#')) continue;
    const url = normalizeUrl(href, base);
    if (!url) continue;
    links.add(url);
    if (!hasRel(element, 'nofollow')) follow.add(url);
  }

  const canonicalHref = attributeOf(byTag('link').find((element) => hasRel(element, 'canonical')), 'href')?.trim();
  const canonical = canonicalHref ? normalizeUrl(canonicalHref, base) : null;

  const headings: Heading[] = [];
  for (const element of all) {
    if (headings.length >= MAX_HEADINGS) break;
    if (!/^h[1-6]$/.test(element.tagName)) continue;
    const text = squash(textOf(element));
    if (text) headings.push({ level: Number(element.tagName.slice(1)), text });
  }

  const meta = parseMetaRobots(
    metas
      .filter((element) => ['robots', PRODUCT_TOKEN].includes(attribute(element, 'name')?.toLowerCase() ?? ''))
      .map((element) => attribute(element, 'content') ?? ''),
  );
  const header = parseRobotsHeader(robotsHeader, PRODUCT_TOKEN);

  // Main text: prefer the page's own content landmark, else the body minus site chrome.
  const visible = elementsIn(document, isNoise);
  const articles = visible.filter((element) => element.tagName === 'article');
  const root =
    visible.find((element) => element.tagName === 'main' || attribute(element, 'role') === 'main') ??
    (articles.length === 1 ? articles[0] : visible.find((element) => element.tagName === 'body'));

  return {
    page: { title, description, headings, text: tidyText(root ? collectText(root) : ''), links: [...links] },
    follow: meta.nofollow || header.nofollow ? [] : [...follow],
    noindex: meta.noindex || header.noindex,
    canonical,
  };
}
