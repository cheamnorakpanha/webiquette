import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { ExtractedPage, Heading } from './types';
import { normalizeUrl } from './url';

const MAX_TEXT_CHARS = 100_000;
const MAX_HEADINGS = 200;

const NOISE = 'script, style, noscript, template, svg, canvas, iframe, object, embed';
const CHROME = 'nav, aside, footer, [role="navigation"], [role="banner"], [role="contentinfo"]';

const BLOCK_TAGS = new Set([
  'address', 'article', 'blockquote', 'br', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset',
  'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol',
  'p', 'pre', 'section', 'summary', 'table', 'tr', 'ul',
]);
const CELL_TAGS = new Set(['td', 'th']);

function squash(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Collect text with line breaks at block boundaries (cheerio's .text() glues blocks together). */
function collectText(node: AnyNode, out: string[]): void {
  if (node.type === 'text') {
    // Line breaks in the source are just whitespace; only block tags start a new line.
    out.push(node.data.replace(/\s+/g, ' '));
    return;
  }
  if (node.type !== 'tag') return;

  const separator = BLOCK_TAGS.has(node.name) ? '\n' : CELL_TAGS.has(node.name) ? ' ' : '';
  if (separator) out.push(separator);
  for (const child of node.children) collectText(child, out);
  if (separator) out.push(separator);
}

function tidyText(raw: string): string {
  const lines = raw
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v ]+/g, ' ').trim())
    .filter((line) => line.length > 0);
  const text = lines.join('\n');
  return text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text;
}

/** Pull the structured fields out of one HTML document. Never throws on malformed markup. */
export function extractPage(html: string, pageUrl: string): ExtractedPage {
  const $ = cheerio.load(html);

  const title =
    squash($('head > title').first().text()) ||
    squash($('title').first().text()) ||
    squash($('meta[property="og:title"]').attr('content'));

  const description =
    squash($('meta[name="description" i]').attr('content')) ||
    squash($('meta[property="og:description"]').attr('content'));

  // Links resolve against <base href> when the page declares one.
  const base = normalizeUrl($('base[href]').first().attr('href') ?? '', pageUrl) ?? pageUrl;
  const links = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || href.startsWith('#')) return;
    const url = normalizeUrl(href, base);
    if (url) links.add(url);
  });

  const headings: Heading[] = [];
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    if (headings.length >= MAX_HEADINGS) return false;
    const text = squash($(el).text());
    if (text) headings.push({ level: Number(el.tagName.slice(1)), text });
    return undefined;
  });

  // Main text: prefer the page's own content landmark, else the body minus site chrome.
  $(NOISE).remove();
  let root = $('main, [role="main"]').first();
  if (root.length === 0) {
    const articles = $('article');
    root = articles.length === 1 ? articles.first() : $('body').first();
    if (root.is('body')) root.children('header').remove();
  }
  root.find(CHROME).remove();

  const parts: string[] = [];
  const rootNode = root.get(0);
  if (rootNode) collectText(rootNode, parts);

  return { title, description, headings, text: tidyText(parts.join('')), links: [...links] };
}
