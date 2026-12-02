import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { openPolicy } from '../src/core/robots';
import { csvCell, downloadsDir, outputFolderName, saveResults, toCsv } from '../src/core/storage';
import type { CrawlResult, PageResult } from '../src/core/types';

const page = (overrides: Partial<PageResult> = {}): PageResult => ({
  url: 'https://example.com/',
  status: 200,
  ok: true,
  depth: 0,
  contentType: 'text/html',
  title: 'Home',
  description: 'Welcome, "friend"',
  headings: [{ level: 1, text: 'Hello' }],
  text: 'one two three',
  links: ['https://example.com/a'],
  fetchedAt: '2026-12-02T10:00:00.000Z',
  durationMs: 12,
  attempts: 1,
  ...overrides,
});

const result = (pages: PageResult[]): CrawlResult => ({
  pages,
  stats: { queued: 0, inProgress: 0, done: pages.length, failed: 0, blocked: 2, current: [], maxPages: 100, startedAt: 1000 },
  aborted: false,
  limitReached: false,
  startedAt: 1000,
  finishedAt: 4000,
});

const policy = openPolicy('missing', { robotsUrl: 'https://example.com/robots.txt', httpStatus: 404 });
const temp = await mkdtemp(join(tmpdir(), 'webiquette-test-'));
afterAll(() => rm(temp, { recursive: true, force: true }));

describe('paths', () => {
  test('downloadsDir is <home>/Downloads', () => {
    expect(dirname(downloadsDir())).toBe(homedir());
    expect(basename(downloadsDir())).toBe('Downloads');
  });

  test('folder name is domain + local timestamp, filesystem-safe', () => {
    const date = new Date(2026, 11, 2, 9, 5, 7);
    expect(outputFolderName('Example.com', date)).toBe('example.com_2026-12-02_09-05-07');
    expect(outputFolderName('localhost:3000', date)).toBe('localhost-3000_2026-12-02_09-05-07');
    expect(outputFolderName('../..', date)).toBe('site_2026-12-02_09-05-07');
  });
});

describe('csv', () => {
  test('quotes commas, quotes and newlines', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(42)).toBe('42');
  });

  test('neutralises spreadsheet formulas in scraped text', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell(-1)).toBe('-1');
  });

  test('writes a header and one row per page', () => {
    const lines = toCsv([page(), page({ url: 'https://example.com/x', ok: false, status: null, error: 'boom' })])
      .replace('﻿', '')
      .trim()
      .split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toStartWith('url,status,ok,depth,title,description,h1');
    expect(lines[1]).toBe(
      'https://example.com/,200,yes,0,Home,"Welcome, ""friend""",Hello,1,3,1,text/html,,,,2026-12-02T10:00:00.000Z,12',
    );
    expect(lines[2]).toContain('https://example.com/x,,no,');
  });
});

describe('saveResults', () => {
  const request = {
    host: 'example.com',
    startUrl: 'https://example.com/',
    result: result([page()]),
    scope: ['/'],
    settings: { concurrency: 3 },
    policy,
    baseDir: temp,
    now: new Date(2026, 11, 2, 9, 5, 7),
  };

  test('writes JSON into <base>/<domain>_<timestamp>', async () => {
    const saved = await saveResults({ ...request, csv: false });

    expect(saved.dir).toBe(join(temp, 'example.com_2026-12-02_09-05-07'));
    expect(saved.csvPath).toBeNull();

    const json = JSON.parse(await readFile(saved.jsonPath, 'utf8'));
    expect(json).toMatchObject({
      tool: 'webiquette',
      host: 'example.com',
      complete: true,
      durationMs: 3000,
      scope: ['/'],
      robots: { status: 'missing', httpStatus: 404 },
      stats: { pages: 1, done: 1, blockedByRobots: 2 },
    });
    expect(json.pages[0].title).toBe('Home');
  });

  test('writes CSV on request and never overwrites an earlier run', async () => {
    const saved = await saveResults({ ...request, csv: true });

    expect(saved.dir).toBe(join(temp, 'example.com_2026-12-02_09-05-07-2'));
    expect(saved.csvPath).toBe(join(saved.dir, 'results.csv'));
    expect(await readFile(saved.csvPath ?? '', 'utf8')).toContain('https://example.com/,200,yes');
  });

  test('marks interrupted crawls as incomplete', async () => {
    const saved = await saveResults({ ...request, csv: false, result: { ...result([]), aborted: true } });
    const json = JSON.parse(await readFile(saved.jsonPath, 'utf8'));
    expect(json).toMatchObject({ complete: false, aborted: true, pages: [] });
  });
});
