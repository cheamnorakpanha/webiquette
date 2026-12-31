import type { CrawlSettings } from '../config';
import type { RobotsPolicy } from '../core/robots';
import type { PathCandidate } from '../core/sections';
import type { SavedOutput } from '../core/storage';
import type { CrawlResult } from '../core/types';
import type { Target } from '../core/url';

/**
 * Screens, in order:
 *
 *   input ──SUBMIT_URL──▶ analyzing ──ANALYSIS_DONE──▶ report ──CONTINUE──▶ select
 *     ▲                       │                          │                    │
 *     └──ANALYSIS_FAILED──────┘◀────────BACK─────────────┘◀──────BACK─────────┤
 *                                                                        START_CRAWL
 *   summary ◀──SAVED / SAVE_FAILED── saving ◀──CRAWL_DONE── crawling ◀────────┘
 *     └──RESET──▶ input
 */
export type Screen = 'input' | 'analyzing' | 'report' | 'select' | 'crawling' | 'saving' | 'summary';

export interface AppError {
  kind: 'invalid-url' | 'network' | 'blocked' | 'selection' | 'storage';
  message: string;
}

export interface AppState {
  screen: Screen;
  error: AppError | null;
  target: Target | null;
  policy: RobotsPolicy | null;
  candidates: PathCandidate[];
  /** Patterns chosen on the selection screen. */
  selected: string[];
  settings: CrawlSettings;
  result: CrawlResult | null;
  output: SavedOutput | null;
  /** The user pressed Ctrl+C during the crawl; save what we have, then exit. */
  interrupted: boolean;
}

export type Action =
  | { type: 'INPUT_INVALID'; message: string }
  | { type: 'SUBMIT_URL'; target: Target }
  | { type: 'UPDATE_SETTINGS'; patch: Partial<CrawlSettings> }
  | { type: 'ANALYSIS_DONE'; target?: Target; policy: RobotsPolicy; candidates: PathCandidate[] }
  | { type: 'ANALYSIS_FAILED'; message: string }
  | { type: 'CANCEL_ANALYSIS' }
  | { type: 'CONTINUE' }
  | { type: 'BACK' }
  | { type: 'START_CRAWL'; selected: string[]; settings: CrawlSettings }
  | { type: 'INTERRUPT' }
  | { type: 'CRAWL_DONE'; result: CrawlResult }
  | { type: 'CRAWL_FAILED'; message: string }
  | { type: 'SAVED'; output: SavedOutput }
  | { type: 'SAVE_FAILED'; message: string }
  | { type: 'RESET' };

export function initialState(settings: CrawlSettings): AppState {
  return {
    screen: 'input',
    error: null,
    target: null,
    policy: null,
    candidates: [],
    selected: [],
    settings,
    result: null,
    output: null,
    interrupted: false,
  };
}

function blockedError(policy: RobotsPolicy, candidates: PathCandidate[]): AppError | null {
  if (policy.status === 'unavailable') {
    return {
      kind: 'blocked',
      message:
        `robots.txt answered HTTP ${policy.httpStatus ?? '?'}. When a site cannot serve its rules, ` +
        'a polite crawler must assume everything is disallowed. Try again later.',
    };
  }
  if (candidates.length === 0) {
    return { kind: 'blocked', message: 'robots.txt disallows this site for our crawler. Nothing can be crawled.' };
  }
  return null;
}

/** True when the analysed site cannot be crawled at all. */
export function isBlocked(state: AppState): boolean {
  return state.error?.kind === 'blocked';
}

/** Pure transition function. Actions that make no sense on the current screen are ignored. */
export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'INPUT_INVALID':
      if (state.screen !== 'input') return state;
      return { ...state, error: { kind: 'invalid-url', message: action.message } };

    case 'UPDATE_SETTINGS':
      if (state.screen !== 'input') return state;
      return { ...state, settings: { ...state.settings, ...action.patch } };

    case 'SUBMIT_URL':
      if (state.screen !== 'input') return state;
      return { ...state, screen: 'analyzing', target: action.target, policy: null, candidates: [], error: null };

    case 'ANALYSIS_DONE':
      if (state.screen !== 'analyzing') return state;
      return {
        ...state,
        screen: 'report',
        // The site may have redirected us to another origin of its own, e.g. `www.`.
        target: action.target ?? state.target,
        policy: action.policy,
        candidates: action.candidates,
        error: blockedError(action.policy, action.candidates),
      };

    case 'ANALYSIS_FAILED':
      if (state.screen !== 'analyzing') return state;
      return { ...state, screen: 'input', error: { kind: 'network', message: action.message } };

    case 'CANCEL_ANALYSIS':
      if (state.screen !== 'analyzing') return state;
      return { ...state, screen: 'input', target: null, error: null };

    case 'CONTINUE':
      if (state.screen !== 'report' || isBlocked(state)) return state;
      return { ...state, screen: 'select', error: null };

    case 'BACK':
      if (state.screen === 'report') return { ...state, screen: 'input', error: null };
      if (state.screen === 'select') return { ...state, screen: 'report', error: null };
      return state;

    case 'START_CRAWL':
      if (state.screen !== 'select') return state;
      if (action.selected.length === 0) {
        return { ...state, error: { kind: 'selection', message: 'Select at least one path to crawl.' } };
      }
      return {
        ...state,
        screen: 'crawling',
        selected: action.selected,
        settings: action.settings,
        result: null,
        output: null,
        interrupted: false,
        error: null,
      };

    case 'INTERRUPT':
      if (state.screen !== 'crawling' && state.screen !== 'saving') return state;
      return { ...state, interrupted: true };

    case 'CRAWL_DONE':
      if (state.screen !== 'crawling') return state;
      return { ...state, screen: 'saving', result: action.result };

    case 'CRAWL_FAILED':
      // Nothing was fetched: the output folder could not be created, for example.
      if (state.screen !== 'crawling') return state;
      return { ...state, screen: 'input', error: { kind: 'storage', message: action.message } };

    case 'SAVED':
      if (state.screen !== 'saving') return state;
      return { ...state, screen: 'summary', output: action.output };

    case 'SAVE_FAILED':
      if (state.screen !== 'saving') return state;
      return { ...state, screen: 'summary', error: { kind: 'storage', message: action.message } };

    case 'RESET':
      if (state.screen !== 'summary') return state;
      return initialState(state.settings);
  }
}
