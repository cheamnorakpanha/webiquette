import { describe, expect, test } from 'bun:test';
import { DEFAULT_SETTINGS } from '../src/config';
import { buildPolicy, openPolicy } from '../src/core/robots';
import { buildCandidates, defaultSelection, seedsFor } from '../src/core/sections';
import type { CrawlResult } from '../src/core/types';
import { parseInputUrl, type Target } from '../src/core/url';
import { initialState, isBlocked, reducer, type Action, type AppState } from '../src/state/machine';

const META = { robotsUrl: 'https://example.com/robots.txt', httpStatus: 200 };

function targetOf(url: string): Target {
  const parsed = parseInputUrl(url);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.target;
}

const target = targetOf('example.com');
const policy = buildPolicy('User-agent: *\nDisallow: /admin\nAllow: /admin/help', 'webiquette', META);
const candidates = buildCandidates(target, policy, [
  'https://example.com/blog/a',
  'https://example.com/blog/b',
  'https://example.com/about',
]);

const crawlResult: CrawlResult = {
  pages: [],
  stats: { queued: 0, inProgress: 0, done: 0, failed: 0, blocked: 0, current: [], maxPages: 100, startedAt: 0 },
  aborted: false,
  limitReached: false,
  startedAt: 0,
  finishedAt: 1,
};

const run = (actions: Action[], from: AppState = initialState(DEFAULT_SETTINGS)) => actions.reduce(reducer, from);

const toSelect: Action[] = [
  { type: 'SUBMIT_URL', target },
  { type: 'ANALYSIS_DONE', policy, candidates },
  { type: 'CONTINUE' },
];

describe('reducer', () => {
  test('walks the happy path from input to summary and back', () => {
    let state = run(toSelect);
    expect(state.screen).toBe('select');

    state = reducer(state, { type: 'START_CRAWL', selected: ['/'], settings: { ...DEFAULT_SETTINGS, csv: true } });
    expect(state).toMatchObject({ screen: 'crawling', selected: ['/'], interrupted: false });
    expect(state.settings.csv).toBe(true);

    state = reducer(state, { type: 'CRAWL_DONE', result: crawlResult });
    expect(state.screen).toBe('saving');

    state = reducer(state, { type: 'SAVED', output: { dir: 'd', jsonPath: 'j', csvPath: null, pageCount: 0 } });
    expect(state).toMatchObject({ screen: 'summary', error: null });

    state = reducer(state, { type: 'RESET' });
    expect(state).toMatchObject({ screen: 'input', target: null, result: null });
    expect(state.settings.csv).toBe(true);
  });

  test('an invalid URL stays on the input screen with an error', () => {
    const state = run([{ type: 'INPUT_INVALID', message: 'nope' }]);
    expect(state).toMatchObject({ screen: 'input', error: { kind: 'invalid-url', message: 'nope' } });
  });

  test('a network failure returns to the input screen with an error', () => {
    const state = run([{ type: 'SUBMIT_URL', target }, { type: 'ANALYSIS_FAILED', message: 'Could not reach example.com' }]);
    expect(state).toMatchObject({ screen: 'input', error: { kind: 'network' } });
    expect(reducer(state, { type: 'SUBMIT_URL', target }).error).toBeNull();
  });

  test('an unavailable robots.txt blocks the crawl', () => {
    const unavailable = openPolicy('unavailable', { ...META, httpStatus: 503 });
    const state = run([
      { type: 'SUBMIT_URL', target },
      { type: 'ANALYSIS_DONE', policy: unavailable, candidates: buildCandidates(target, unavailable, []) },
    ]);
    expect(state.screen).toBe('report');
    expect(isBlocked(state)).toBe(true);
    expect(state.error?.message).toContain('HTTP 503');
    expect(reducer(state, { type: 'CONTINUE' }).screen).toBe('report');
    expect(reducer(state, { type: 'BACK' })).toMatchObject({ screen: 'input', error: null });
  });

  test('a site that disallows everything is blocked', () => {
    const closed = buildPolicy('User-agent: *\nDisallow: /', 'webiquette', META);
    const state = run([
      { type: 'SUBMIT_URL', target },
      { type: 'ANALYSIS_DONE', policy: closed, candidates: buildCandidates(target, closed, []) },
    ]);
    expect(isBlocked(state)).toBe(true);
  });

  test('starting with nothing selected is refused', () => {
    const state = reducer(run(toSelect), { type: 'START_CRAWL', selected: [], settings: DEFAULT_SETTINGS });
    expect(state).toMatchObject({ screen: 'select', error: { kind: 'selection' } });
  });

  test('BACK steps select → report → input', () => {
    const state = run([...toSelect, { type: 'BACK' }]);
    expect(state.screen).toBe('report');
    expect(reducer(state, { type: 'BACK' }).screen).toBe('input');
  });

  test('INTERRUPT is remembered through saving to the summary', () => {
    const state = run([
      ...toSelect,
      { type: 'START_CRAWL', selected: ['/'], settings: DEFAULT_SETTINGS },
      { type: 'INTERRUPT' },
      { type: 'CRAWL_DONE', result: { ...crawlResult, aborted: true } },
      { type: 'SAVED', output: { dir: 'd', jsonPath: 'j', csvPath: null, pageCount: 0 } },
    ]);
    expect(state).toMatchObject({ screen: 'summary', interrupted: true });
  });

  test('a failed save still reaches the summary, with an error', () => {
    const state = run([
      ...toSelect,
      { type: 'START_CRAWL', selected: ['/'], settings: DEFAULT_SETTINGS },
      { type: 'CRAWL_DONE', result: crawlResult },
      { type: 'SAVE_FAILED', message: 'EACCES' },
    ]);
    expect(state).toMatchObject({ screen: 'summary', output: null, error: { kind: 'storage', message: 'EACCES' } });
  });

  test('ignores actions that do not belong to the current screen', () => {
    const start = initialState(DEFAULT_SETTINGS);
    const stray: Action[] = [
      { type: 'CONTINUE' },
      { type: 'BACK' },
      { type: 'ANALYSIS_DONE', policy, candidates },
      { type: 'START_CRAWL', selected: ['/'], settings: DEFAULT_SETTINGS },
      { type: 'CRAWL_DONE', result: crawlResult },
      { type: 'INTERRUPT' },
      { type: 'RESET' },
    ];
    for (const action of stray) expect(reducer(start, action)).toBe(start);
  });
});

describe('buildCandidates', () => {
  test('offers the whole site, Allow rules and linked sections', () => {
    expect(candidates.map((c) => [c.pattern, c.source, c.linkCount])).toEqual([
      ['/', 'site', 3],
      ['/admin/help', 'robots', 0],
      ['/blog', 'discovered', 2],
      ['/about', 'discovered', 1],
    ]);
    expect(defaultSelection(candidates)).toEqual(['/']);
  });

  test('puts a pasted deep path first and selects it by default', () => {
    const deep = buildCandidates(targetOf('example.com/docs/'), policy, []);
    expect(deep.map((c) => c.pattern)).toEqual(['/docs/', '/', '/admin/help']);
    expect(defaultSelection(deep)).toEqual(['/docs/']);
  });

  test('never offers a path robots.txt disallows', () => {
    const closed = buildPolicy('User-agent: *\nDisallow: /\nAllow: /public/', 'webiquette', META);
    const offered = buildCandidates(targetOf('example.com/secret'), closed, []);
    expect(offered.map((c) => c.pattern)).toEqual(['/public/']);
  });

  test('seedsFor returns the seeds of the chosen patterns only', () => {
    expect(seedsFor(candidates, ['/blog', '/admin/help'])).toEqual([
      'https://example.com/admin/help',
      'https://example.com/blog/a',
      'https://example.com/blog/b',
    ]);
  });
});
