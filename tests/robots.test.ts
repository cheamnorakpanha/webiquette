import { describe, expect, test } from 'bun:test';
import {
  RobotsFetchError,
  allowedPatterns,
  buildPolicy,
  disallowedPatterns,
  effectiveDelayMs,
  fetchRobots,
  isAllowed,
  matchesPattern,
  parseRobots,
  selectRules,
} from '../src/core/robots';
import { fakeSite } from './helpers';

const META = { robotsUrl: 'https://example.com/robots.txt', httpStatus: 200 };
const policyFor = (text: string, token = 'webiquette') => buildPolicy(text, token, META);

describe('parseRobots', () => {
  test('parses groups, rules, crawl-delay and sitemaps', () => {
    const parsed = parseRobots(`
      # comment line
      User-agent: *
      Disallow: /admin/   # trailing comment
      Allow: /admin/public/
      Crawl-delay: 2.5

      Sitemap: https://example.com/sitemap.xml
      Sitemap: https://example.com/news.xml

      User-agent: BadBot
      Disallow: /
    `);

    expect(parsed.groups).toHaveLength(2);
    expect(parsed.groups[0]).toEqual({
      agents: ['*'],
      rules: [
        { allow: false, pattern: '/admin/' },
        { allow: true, pattern: '/admin/public/' },
      ],
      crawlDelay: 2.5,
    });
    expect(parsed.groups[1]?.agents).toEqual(['badbot']);
    expect(parsed.sitemaps).toEqual(['https://example.com/sitemap.xml', 'https://example.com/news.xml']);
  });

  test('consecutive User-agent lines share one group', () => {
    const parsed = parseRobots('User-agent: a\nUser-agent: b\nDisallow: /x\nUser-agent: c\nDisallow: /y');
    expect(parsed.groups.map((g) => g.agents)).toEqual([['a', 'b'], ['c']]);
  });

  test('is case-insensitive on field names and tolerates CRLF and a BOM', () => {
    const parsed = parseRobots('﻿USER-AGENT: *\r\nDISALLOW: /x\r\ncrawl-DELAY: 3\r\n');
    expect(parsed.groups[0]).toEqual({ agents: ['*'], rules: [{ allow: false, pattern: '/x' }], crawlDelay: 3 });
  });

  test('an empty Disallow restricts nothing', () => {
    const parsed = parseRobots('User-agent: *\nDisallow:');
    expect(parsed.groups[0]?.rules).toEqual([]);
  });

  test('ignores rules before any User-agent, junk lines and bad crawl-delays', () => {
    const parsed = parseRobots('Disallow: /orphan\nthis is not a directive\nUser-agent: *\nCrawl-delay: soon\nFoo: bar');
    expect(parsed.groups).toEqual([{ agents: ['*'], rules: [], crawlDelay: null }]);
  });

  test('sitemap URLs keep their colons', () => {
    expect(parseRobots('Sitemap: https://example.com:8080/s.xml').sitemaps).toEqual([
      'https://example.com:8080/s.xml',
    ]);
  });
});

describe('selectRules', () => {
  const text = `
    User-agent: *
    Disallow: /private/
    Crawl-delay: 1

    User-agent: Webiquette
    Disallow: /only-for-us/
    Crawl-delay: 7
  `;

  test('a group naming our token replaces the * group', () => {
    const selected = selectRules(parseRobots(text), 'webiquette');
    expect(selected.matchedAgent).toBe('webiquette');
    expect(selected.rules).toEqual([{ allow: false, pattern: '/only-for-us/' }]);
    expect(selected.crawlDelay).toBe(7);
  });

  test('falls back to * for other crawlers', () => {
    const selected = selectRules(parseRobots(text), 'otherbot');
    expect(selected.matchedAgent).toBe('*');
    expect(selected.rules).toEqual([{ allow: false, pattern: '/private/' }]);
    expect(selected.crawlDelay).toBe(1);
  });

  test('merges several groups for the same agent', () => {
    const selected = selectRules(parseRobots('User-agent: *\nDisallow: /a\n\nUser-agent: *\nDisallow: /b'), 'x');
    expect(selected.rules.map((r) => r.pattern)).toEqual(['/a', '/b']);
  });

  test('no applicable group means no rules', () => {
    const selected = selectRules(parseRobots('User-agent: googlebot\nDisallow: /'), 'webiquette');
    expect(selected).toEqual({ matchedAgent: null, rules: [], crawlDelay: null });
  });
});

describe('matchesPattern', () => {
  test('plain patterns are prefix matches', () => {
    expect(matchesPattern('/fish', '/fish')).toBe(true);
    expect(matchesPattern('/fish', '/fish/salmon.html')).toBe(true);
    expect(matchesPattern('/fish', '/fishheads')).toBe(true);
    expect(matchesPattern('/fish', '/Fish')).toBe(false);
    expect(matchesPattern('/fish/', '/fish')).toBe(false);
  });

  test('* matches any run of characters', () => {
    expect(matchesPattern('/*.php', '/index.php')).toBe(true);
    expect(matchesPattern('/*.php', '/folder/page.php?x=1')).toBe(true);
    expect(matchesPattern('/*.php', '/index.html')).toBe(false);
    expect(matchesPattern('/a/*/c', '/a/b/c')).toBe(true);
  });

  test('$ anchors the end of the path', () => {
    expect(matchesPattern('/*.php$', '/index.php')).toBe(true);
    expect(matchesPattern('/*.php$', '/index.php?x=1')).toBe(false);
    expect(matchesPattern('/$', '/')).toBe(true);
    expect(matchesPattern('/$', '/a')).toBe(false);
  });

  test('regex metacharacters in patterns are literal', () => {
    expect(matchesPattern('/a.b', '/aXb')).toBe(false);
    expect(matchesPattern('/search?q=', '/search?q=x')).toBe(true);
    expect(matchesPattern('/a+b(c)', '/a+b(c)/d')).toBe(true);
  });

  test('percent-encoding differences do not matter', () => {
    expect(matchesPattern('/caf%C3%A9', '/café')).toBe(true);
    expect(matchesPattern('/café', '/caf%C3%A9/menu')).toBe(true);
  });
});

describe('isAllowed', () => {
  test('everything is allowed without rules', () => {
    expect(isAllowed(policyFor(''), '/anything')).toBe(true);
  });

  test('applies Disallow to full URLs and bare paths', () => {
    const policy = policyFor('User-agent: *\nDisallow: /admin');
    expect(isAllowed(policy, 'https://example.com/admin/users')).toBe(false);
    expect(isAllowed(policy, '/admin')).toBe(false);
    expect(isAllowed(policy, 'https://example.com/about')).toBe(true);
  });

  test('the longest matching rule wins', () => {
    const policy = policyFor('User-agent: *\nDisallow: /shop/\nAllow: /shop/public/\nDisallow: /shop/public/drafts/');
    expect(isAllowed(policy, '/shop/cart')).toBe(false);
    expect(isAllowed(policy, '/shop/public/item')).toBe(true);
    expect(isAllowed(policy, '/shop/public/drafts/1')).toBe(false);
  });

  test('Allow wins a tie', () => {
    const policy = policyFor('User-agent: *\nDisallow: /page\nAllow: /page');
    expect(isAllowed(policy, '/page')).toBe(true);
  });

  test('Disallow: / blocks everything except explicit Allows', () => {
    const policy = policyFor('User-agent: *\nDisallow: /\nAllow: /public/');
    expect(isAllowed(policy, '/')).toBe(false);
    expect(isAllowed(policy, '/secret')).toBe(false);
    expect(isAllowed(policy, '/public/page')).toBe(true);
  });

  test('matches against the query string too', () => {
    const policy = policyFor('User-agent: *\nDisallow: /*?sort=');
    expect(isAllowed(policy, 'https://example.com/list?sort=asc')).toBe(false);
    expect(isAllowed(policy, 'https://example.com/list')).toBe(true);
  });

  test('robots.txt itself is always fetchable', () => {
    expect(isAllowed(policyFor('User-agent: *\nDisallow: /'), '/robots.txt')).toBe(true);
  });

  test('lists allowed and disallowed patterns without duplicates', () => {
    const policy = policyFor('User-agent: *\nDisallow: /a\nDisallow: /a\nAllow: /a/b\nDisallow: /c');
    expect(disallowedPatterns(policy)).toEqual(['/a', '/c']);
    expect(allowedPatterns(policy)).toEqual(['/a/b']);
  });
});

describe('effectiveDelayMs', () => {
  test('uses Crawl-delay only when it is stricter than the default', () => {
    expect(effectiveDelayMs(policyFor('User-agent: *\nCrawl-delay: 5'), 500)).toBe(5000);
    expect(effectiveDelayMs(policyFor('User-agent: *\nCrawl-delay: 0.1'), 500)).toBe(500);
    expect(effectiveDelayMs(policyFor(''), 500)).toBe(500);
  });
});

describe('fetchRobots', () => {
  const options = { userAgent: 'Webiquette/test', productToken: 'webiquette', timeoutMs: 1000 };

  test('parses a 200 response and sends our User-Agent', async () => {
    const site = fakeSite({
      '/robots.txt': { body: 'User-agent: *\nDisallow: /x\nSitemap: https://example.com/s.xml', headers: { 'content-type': 'text/plain' } },
    });
    const policy = await fetchRobots('https://example.com', { ...options, fetchImpl: site.fetch });

    expect(site.requests).toEqual(['https://example.com/robots.txt']);
    expect(site.userAgents).toEqual(['Webiquette/test']);
    expect(policy.status).toBe('found');
    expect(policy.matchedAgent).toBe('*');
    expect(policy.sitemaps).toEqual(['https://example.com/s.xml']);
    expect(isAllowed(policy, '/x/y')).toBe(false);
  });

  test('a 404 means no rules: everything is allowed', async () => {
    const policy = await fetchRobots('https://example.com', { ...options, fetchImpl: fakeSite({}).fetch });
    expect(policy.status).toBe('missing');
    expect(policy.httpStatus).toBe(404);
    expect(isAllowed(policy, '/anything')).toBe(true);
  });

  test('a 5xx means unavailable: everything is disallowed', async () => {
    const site = fakeSite({ '/robots.txt': { status: 503 } });
    const policy = await fetchRobots('https://example.com', { ...options, fetchImpl: site.fetch });
    expect(policy.status).toBe('unavailable');
    expect(isAllowed(policy, '/')).toBe(false);
  });

  test('a network failure throws RobotsFetchError', async () => {
    const failing = async () => {
      throw new Error('getaddrinfo ENOTFOUND example.com');
    };
    const attempt = fetchRobots('https://example.com', { ...options, fetchImpl: failing });
    expect(attempt).rejects.toBeInstanceOf(RobotsFetchError);
    expect(attempt).rejects.toThrow('Could not reach example.com');
  });
});
