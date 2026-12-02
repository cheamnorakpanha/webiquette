import { describe, expect, test } from 'bun:test';
import {
  hasSkippableExtension,
  isSameSite,
  normalizeUrl,
  parseInputUrl,
  robotsPath,
  urlKey,
} from '../src/core/url';

function target(input: string) {
  const result = parseInputUrl(input);
  if (!result.ok) throw new Error(`expected "${input}" to be valid: ${result.error}`);
  return result.target;
}

function error(input: string): string {
  const result = parseInputUrl(input);
  if (result.ok) throw new Error(`expected "${input}" to be invalid`);
  return result.error;
}

describe('parseInputUrl', () => {
  test('adds https when the scheme is missing', () => {
    expect(target('example.com')).toEqual({
      url: 'https://example.com/',
      origin: 'https://example.com',
      host: 'example.com',
      path: '/',
    });
  });

  test('keeps an explicit http scheme', () => {
    expect(target('http://example.com').url).toBe('http://example.com/');
  });

  test('trims whitespace and lowercases scheme and host', () => {
    expect(target('  HTTPS://Example.COM/Docs  ').url).toBe('https://example.com/Docs');
  });

  test('adds the root slash but leaves other paths alone', () => {
    expect(target('https://example.com').path).toBe('/');
    expect(target('https://example.com/docs').path).toBe('/docs');
    expect(target('https://example.com/docs/').path).toBe('/docs/');
  });

  test('drops the fragment and default port, keeps a custom port', () => {
    expect(target('https://example.com:443/a#top').url).toBe('https://example.com/a');
    expect(target('example.com:8080/a')).toMatchObject({ host: 'example.com:8080', url: 'https://example.com:8080/a' });
  });

  test('accepts localhost and IP addresses', () => {
    expect(target('http://localhost:3000').host).toBe('localhost:3000');
    expect(target('http://127.0.0.1:8080/x').host).toBe('127.0.0.1:8080');
  });

  test('strips a trailing dot from the host', () => {
    expect(target('https://example.com./').host).toBe('example.com');
  });

  test('rejects empty input, spaces and unsupported schemes', () => {
    expect(error('   ')).toContain('Enter a URL');
    expect(error('exa mple.com')).toContain('spaces');
    expect(error('ftp://example.com')).toContain('http');
    expect(error('mailto:someone@example.com')).toBeTruthy();
  });

  test('rejects incomplete hosts and embedded credentials', () => {
    expect(error('example')).toContain('host name');
    expect(error('https://')).toBeTruthy();
    expect(error('https://user:pass@example.com')).toContain('credentials');
  });
});

describe('normalizeUrl', () => {
  test('resolves relative links against the base', () => {
    expect(normalizeUrl('../b?x=1', 'https://example.com/a/c/')).toBe('https://example.com/a/b?x=1');
    expect(normalizeUrl('/root', 'https://example.com/a/')).toBe('https://example.com/root');
    expect(normalizeUrl('//cdn.example.com/x', 'https://example.com/')).toBe('https://cdn.example.com/x');
  });

  test('drops fragments, credentials and default ports', () => {
    expect(normalizeUrl('https://u:p@Example.com:443/a#frag')).toBe('https://example.com/a');
    expect(normalizeUrl('http://example.com:80')).toBe('http://example.com/');
  });

  test('collapses duplicate slashes in the path', () => {
    expect(normalizeUrl('https://example.com//a///b')).toBe('https://example.com/a/b');
  });

  test('removes tracking parameters and sorts the rest', () => {
    expect(normalizeUrl('https://example.com/a?utm_source=x&b=2&a=1&fbclid=abc')).toBe(
      'https://example.com/a?a=1&b=2',
    );
    expect(normalizeUrl('https://example.com/a?utm_campaign=x')).toBe('https://example.com/a');
    expect(normalizeUrl('https://example.com/a?')).toBe('https://example.com/a');
  });

  test('leaves an already-canonical query untouched', () => {
    expect(normalizeUrl('https://example.com/s?q=a%20b')).toBe('https://example.com/s?q=a%20b');
  });

  test('returns null for non-http links and garbage', () => {
    expect(normalizeUrl('mailto:a@example.com', 'https://example.com/')).toBeNull();
    expect(normalizeUrl('javascript:void(0)', 'https://example.com/')).toBeNull();
    expect(normalizeUrl('tel:+123', 'https://example.com/')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
  });
});

describe('urlKey', () => {
  test('ignores scheme, www and a trailing slash', () => {
    const key = urlKey('https://example.com/a');
    expect(urlKey('http://www.example.com/a/')).toBe(key);
    expect(urlKey('https://example.com/a/')).toBe(key);
  });

  test('keeps the root, the query and the port distinct', () => {
    expect(urlKey('https://example.com/')).toBe('example.com/');
    expect(urlKey('https://example.com/a?p=1')).not.toBe(urlKey('https://example.com/a?p=2'));
    expect(urlKey('https://example.com:8080/a')).not.toBe(urlKey('https://example.com/a'));
  });
});

describe('isSameSite', () => {
  test('treats www and the bare domain as one site', () => {
    expect(isSameSite('https://www.example.com/a', 'example.com')).toBe(true);
    expect(isSameSite('http://example.com/a', 'www.example.com')).toBe(true);
    expect(isSameSite('http://localhost:3000/a', 'localhost:3000')).toBe(true);
  });

  test('rejects other hosts, including subdomains and lookalikes', () => {
    expect(isSameSite('https://blog.example.com/', 'example.com')).toBe(false);
    expect(isSameSite('https://example.com.evil.test/', 'example.com')).toBe(false);
    expect(isSameSite('https://notexample.com/', 'example.com')).toBe(false);
  });
});

describe('helpers', () => {
  test('robotsPath returns path plus query', () => {
    expect(robotsPath('https://example.com/a/b?x=1#f')).toBe('/a/b?x=1');
    expect(robotsPath('/already/a/path')).toBe('/already/a/path');
  });

  test('hasSkippableExtension spots assets but not pages', () => {
    expect(hasSkippableExtension('https://example.com/file.PDF')).toBe(true);
    expect(hasSkippableExtension('https://example.com/img/a.png?v=2')).toBe(true);
    expect(hasSkippableExtension('https://example.com/page.html')).toBe(false);
    expect(hasSkippableExtension('https://example.com/v1.2/docs')).toBe(false);
  });
});
