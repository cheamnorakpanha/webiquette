import { describe, expect, test } from 'bun:test';
import { extractPage } from '../src/core/extractor';

const PAGE = `<!doctype html>
<html>
  <head>
    <title>  Hello
      World </title>
    <meta name="Description" content=" A test page. ">
    <style>body { color: red }</style>
  </head>
  <body>
    <header><a href="/">Home</a></header>
    <nav><a href="/nav-link">Nav</a></nav>
    <main>
      <h1>Main <em>Title</em></h1>
      <p>First paragraph.</p><p>Second <a href="about?utm_source=x#team">paragraph</a>.</p>
      <h2>Section</h2>
      <ul><li>One</li><li>Two</li></ul>
      <script>var hidden = 1;</script>
      <a href="mailto:hi@example.com">Mail</a>
      <a href="https://other.test/page">External</a>
      <a href="/about">Duplicate</a>
    </main>
    <footer>Footer text</footer>
  </body>
</html>`;

describe('extractPage', () => {
  const page = extractPage(PAGE, 'https://example.com/docs/');

  test('reads the title and meta description', () => {
    expect(page.title).toBe('Hello World');
    expect(page.description).toBe('A test page.');
  });

  test('collects headings in document order', () => {
    expect(page.headings).toEqual([
      { level: 1, text: 'Main Title' },
      { level: 2, text: 'Section' },
    ]);
  });

  test('extracts main text without scripts, nav or footer, one block per line', () => {
    expect(page.text).toBe(
      ['Main Title', 'First paragraph.', 'Second paragraph.', 'Section', 'One', 'Two', 'Mail External Duplicate'].join('\n'),
    );
  });

  test('resolves, normalizes and dedupes links; drops non-http ones', () => {
    expect(page.links).toEqual([
      'https://example.com/',
      'https://example.com/nav-link',
      'https://example.com/docs/about',
      'https://other.test/page',
      'https://example.com/about',
    ]);
  });

  test('honors <base href>', () => {
    const result = extractPage('<base href="/root/"><a href="child">x</a>', 'https://example.com/a/b');
    expect(result.links).toEqual(['https://example.com/root/child']);
  });

  test('falls back to the body and to og: tags', () => {
    const result = extractPage(
      '<meta property="og:title" content="OG Title"><meta property="og:description" content="OG desc"><div>Just a div</div>',
      'https://example.com/',
    );
    expect(result).toMatchObject({ title: 'OG Title', description: 'OG desc', text: 'Just a div' });
  });

  test('copes with empty and malformed input', () => {
    expect(extractPage('', 'https://example.com/')).toEqual({ title: '', description: '', headings: [], text: '', links: [] });
    expect(extractPage('<p>Unclosed <b>tags', 'https://example.com/').text).toBe('Unclosed tags');
  });
});
