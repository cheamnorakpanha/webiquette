import { describe, expect, test } from 'bun:test';
import { DEFAULT_SETTINGS } from '../src/config';
import { complete, parseCommand, suggestion } from '../src/state/commands';
import { initialState, reducer } from '../src/state/machine';

const parse = (line: string) => parseCommand(line, DEFAULT_SETTINGS);

describe('parseCommand', () => {
  test('a bare URL and /scrape both start a scrape', () => {
    expect(parse('  example.com  ')).toEqual({ kind: 'scrape', url: 'example.com' });
    expect(parse('/scrape https://example.com/docs')).toEqual({ kind: 'scrape', url: 'https://example.com/docs' });
    expect(parse('/crawl example.com')).toEqual({ kind: 'scrape', url: 'example.com' });
    expect(parse('/scrape')).toMatchObject({ kind: 'error' });
  });

  test('recognises simple commands, aliases and case', () => {
    expect(parse('')).toEqual({ kind: 'empty' });
    expect(parse('/help')).toEqual({ kind: 'help' });
    expect(parse('/HELP')).toEqual({ kind: 'help' });
    expect(parse('/settings')).toEqual({ kind: 'settings' });
    expect(parse('/about')).toEqual({ kind: 'about' });
    expect(parse('/clear')).toEqual({ kind: 'clear' });
    expect(parse('/quit')).toEqual({ kind: 'quit' });
    expect(parse('/exit')).toEqual({ kind: 'quit' });
  });

  test('/set changes one numeric setting within its range', () => {
    expect(parse('/set depth 5')).toEqual({ kind: 'set', patch: { maxDepth: 5 }, message: 'Depth set to 5' });
    expect(parse('/set pages 250')).toMatchObject({ patch: { maxPages: 250 } });
    expect(parse('/set workers 4')).toMatchObject({ patch: { concurrency: 4 } });
    expect(parse('/set depth 99')).toMatchObject({ kind: 'error' });
    expect(parse('/set depth two')).toMatchObject({ kind: 'error' });
    expect(parse('/set nonsense 1')).toMatchObject({ kind: 'error' });
    expect(parse('/set depth')).toMatchObject({ kind: 'error' });
  });

  test('/sitemap and /render are switches too', () => {
    expect(parse('/sitemap off')).toMatchObject({ kind: 'set', patch: { sitemaps: false } });
    expect(parse('/render')).toMatchObject({ kind: 'set', patch: { render: true } });
    expect(parse('/render maybe')).toMatchObject({ kind: 'error' });
  });

  test('/csv sets or toggles CSV export', () => {
    expect(parse('/csv on')).toMatchObject({ kind: 'set', patch: { csv: true } });
    expect(parse('/csv off')).toMatchObject({ kind: 'set', patch: { csv: false } });
    expect(parse('/csv')).toMatchObject({ kind: 'set', patch: { csv: !DEFAULT_SETTINGS.csv } });
    expect(parse('/csv maybe')).toMatchObject({ kind: 'error' });
  });

  test('unknown commands are reported, not treated as URLs', () => {
    const result = parse('/frobnicate');
    expect(result).toMatchObject({ kind: 'error' });
    expect(result.kind === 'error' && result.message).toContain('/frobnicate');
  });
});

describe('complete', () => {
  test('finishes a unique command name', () => {
    expect(complete('/he').line).toBe('/help');
    expect(complete('/scr').line).toBe('/scrape ');
    expect(complete('/q').line).toBe('/quit');
  });

  test('extends to the common prefix when several match', () => {
    expect(complete('/s')).toEqual({ line: '/s', options: ['/scrape', '/settings', '/set', '/sitemap'] });
    expect(complete('/se')).toEqual({ line: '/set', options: ['/settings', '/set'] });
    expect(complete('/c').options).toEqual(['/csv', '/clear']);
  });

  test('completes fixed arguments', () => {
    expect(complete('/set de')).toEqual({ line: '/set de', options: ['depth', 'delay'] });
    expect(complete('/set dep').line).toBe('/set depth ');
    expect(complete('/csv o').options).toEqual(['on', 'off']);
    expect(complete('/csv of').line).toBe('/csv off');
  });

  test('leaves URLs and unknown input alone', () => {
    expect(complete('example.com')).toEqual({ line: 'example.com', options: [] });
    expect(complete('/zzz')).toEqual({ line: '/zzz', options: [] });
    expect(complete('/set depth 3')).toEqual({ line: '/set depth 3', options: [] });
  });

  test('suggestion is the rest of the first match', () => {
    expect(suggestion('/he')).toBe('lp');
    expect(suggestion('/set de')).toBe('pth');
    expect(suggestion('/')).toBe('');
    expect(suggestion('example.com')).toBe('');
    expect(suggestion('/help')).toBe('');
  });
});

describe('UPDATE_SETTINGS', () => {
  test('patches settings on the input screen only', () => {
    const start = initialState(DEFAULT_SETTINGS);
    const patched = reducer(start, { type: 'UPDATE_SETTINGS', patch: { maxDepth: 7, csv: true } });
    expect(patched.settings).toMatchObject({ maxDepth: 7, csv: true, concurrency: DEFAULT_SETTINGS.concurrency });

    const summary = { ...start, screen: 'summary' as const };
    expect(reducer(summary, { type: 'UPDATE_SETTINGS', patch: { maxDepth: 1 } })).toBe(summary);
  });
});
