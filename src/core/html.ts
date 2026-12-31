import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';

export type HtmlNode = Tree.ChildNode;
export type HtmlElement = Tree.Element;

/** Far beyond any real page; browsers themselves stop nesting at 512. */
const MAX_DEPTH = 2000;
const MAX_ELEMENTS = 1_000_000;
const MAX_PARSE_MS = 5000;

/**
 * Parse HTML the way browsers do. Broken markup is fine, but a page built to
 * be expensive throws instead of freezing the app: parsing cannot be
 * interrupted from outside, so the limits are checked as elements are opened.
 */
export function parseHtml(html: string): Tree.Document {
  const deadline = performance.now() + MAX_PARSE_MS;
  let depth = 0;
  let elements = 0;
  return parse(html, {
    treeAdapter: {
      ...defaultTreeAdapter,
      onItemPush: () => {
        if (++depth > MAX_DEPTH) throw new Error('elements are nested too deeply');
        if (++elements > MAX_ELEMENTS) throw new Error('too many elements');
        if (elements % 256 === 0 && performance.now() > deadline) throw new Error('took too long');
      },
      onItemPop: () => {
        depth--;
      },
    },
  });
}

export function isElement(node: Tree.Node): node is HtmlElement {
  return 'tagName' in node;
}

export function isText(node: Tree.Node): node is Tree.TextNode {
  return node.nodeName === '#text';
}

export function attribute(element: HtmlElement, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

/** Child nodes, including what a `<template>` holds. */
export function childrenOf(node: Tree.Node): HtmlNode[] {
  if ('content' in node) return node.content.childNodes;
  return 'childNodes' in node ? node.childNodes : [];
}

/** Every element below `root` in document order; `skip` leaves out an element with everything in it. */
export function elementsIn(root: Tree.Node, skip?: (element: HtmlElement) => boolean): HtmlElement[] {
  const found: HtmlElement[] = [];
  const stack = [...childrenOf(root)].reverse();
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (!isElement(node) || skip?.(node)) continue;
    found.push(node);
    const children = childrenOf(node);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i] as HtmlNode);
  }
  return found;
}

/** All text in an element, except scripts and styles, up to `maxChars`. */
export function textOf(root: HtmlElement | undefined, maxChars = 10_000): string {
  if (!root) return '';
  let text = '';
  const stack = [...childrenOf(root)].reverse();
  for (let node = stack.pop(); node && text.length < maxChars; node = stack.pop()) {
    if (isText(node)) text += node.value;
    else if (isElement(node) && node.tagName !== 'script' && node.tagName !== 'style') {
      const children = childrenOf(node);
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i] as HtmlNode);
    }
  }
  return text;
}
