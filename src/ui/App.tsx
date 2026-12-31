import { useApp, useInput, useStdout } from 'ink';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { AppConfig, CrawlSettings } from '../config';
import { openCrawl, type Crawl } from '../core/crawl';
import { describeError, type FetchLike } from '../core/http';
import { disallowedPatterns, effectiveDelayMs, type RobotsPolicy } from '../core/robots';
import { findBrowser, NO_BROWSER } from '../core/render';
import { analyzeSite, seedsFor } from '../core/sections';
import type { SavedOutput } from '../core/storage';
import type { CrawlProgress as Progress, PageResult } from '../core/types';
import { parseInputUrl } from '../core/url';
import { parseCommand } from '../state/commands';
import { initialState, isBlocked, reducer, type Screen } from '../state/machine';
import { AppShell, Footer, IdleInput, settingsChips } from './AppShell';
import { CompactHeader } from './Brand';
import { UserLine, type Hint } from './components';
import { CrawlProgress } from './CrawlProgress';
import { formatDelay } from './format';
import { GETTING_STARTED, Transcript, WelcomeHero, aboutLines, action, helpLines, houseRules, settingsLines, userLine, type LogLine } from './Home';
import { useTerminalSize } from './hooks';
import { planFooter, planWelcome } from './layout';
import { unicode } from './theme';
import { MouseProvider } from './mouse';
import { PathSelector } from './PathSelector';
import { RobotsReport } from './RobotsReport';
import { Summary } from './Summary';
import { UrlInput } from './UrlInput';

interface Props {
  config: AppConfig;
  /** Injected in tests; defaults to the global fetch. */
  fetchImpl?: FetchLike;
  /** Reports the process exit code just before the app unmounts. */
  onExitCode?: (code: number) => void;
  /** Reports each finished save, so the caller can repeat it after the app closes. */
  onSaved?: (output: SavedOutput) => void;
}

const RECENT_COUNT = 5;
const REFRESH_MS = 150;
const EXIT_INTERRUPTED = 130;
const MAX_LOG_LINES = 300;

const STEP_LABEL: Partial<Record<Screen, string>> = {
  report: 'step 2 of 5 · robots.txt',
  select: 'step 3 of 5 · select paths',
  crawling: 'step 4 of 5 · crawl',
  saving: 'step 4 of 5 · save',
  summary: 'step 5 of 5 · results',
};

/** Transcript entry describing what robots.txt said. */
function robotsAction(host: string, policy: RobotsPolicy, allowed: number, delayMs: number): LogLine[] {
  const title = `Read robots.txt for ${host}`;
  if (policy.status === 'unavailable') {
    return action('error', title, [`Unavailable (HTTP ${policy.httpStatus ?? '?'}), so crawling must be assumed disallowed`]);
  }
  const found = policy.status === 'found' ? 'Found' : `Missing (HTTP ${policy.httpStatus ?? '?'}), so every path is allowed`;
  const disallowed = disallowedPatterns(policy).length;
  return action(allowed > 0 ? 'ok' : 'error', title, [
    `${found} · ${allowed} crawlable paths · ${disallowed} disallowed · requests ${formatDelay(delayMs)} apart`,
  ]);
}

/** The app, with mouse clicks switched on where the terminal supports them. */
export function App(props: Props) {
  const { stdout } = useStdout();
  const mouse = props.config.mouse ?? (stdout as { isTTY?: boolean }).isTTY === true;
  return (
    <MouseProvider enabled={mouse}>
      <Main {...props} />
    </MouseProvider>
  );
}

function Main({ config, fetchImpl, onExitCode, onSaved }: Props) {
  const { exit } = useApp();
  const [state, dispatch] = useReducer(reducer, config.settings, initialState);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [recent, setRecent] = useState<PageResult[]>([]);
  // Shell scrollback and command history live here so they survive screen changes.
  const [log, setLog] = useState<LogLine[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [analysisStarted, setAnalysisStarted] = useState(0);
  // Settings as they are being adjusted on the selection screen, mirrored into the footer chips.
  const [draft, setDraft] = useState<CrawlSettings | null>(null);
  const { columns, rows } = useTerminalSize();

  const stateRef = useRef(state);
  stateRef.current = state;
  const crawlRef = useRef<Crawl | null>(null);

  const print = useCallback((lines: LogLine[]) => {
    setLog((current) => [...current, ...lines].slice(-MAX_LOG_LINES));
  }, []);

  const quit = useCallback(
    (code = 0) => {
      onExitCode?.(code);
      exit();
    },
    [exit, onExitCode],
  );

  // Ctrl+C: during a crawl, stop the workers and let the normal
  // crawl → save → summary path flush what was collected. A second press,
  // or a press on any other screen, exits immediately.
  const interrupt = useCallback(() => {
    const current = stateRef.current;
    const busy = current.screen === 'crawling' || current.screen === 'saving';
    if (busy && !current.interrupted) {
      dispatch({ type: 'INTERRUPT' });
      crawlRef.current?.stop();
      return;
    }
    crawlRef.current?.stop();
    quit(EXIT_INTERRUPTED);
  }, [quit]);

  useInput((input, key) => {
    if (key.ctrl && input === 'c') interrupt();
    else if ((key.escape || (key.ctrl && input === 'b')) && stateRef.current.screen === 'analyzing') {
      dispatch({ type: 'CANCEL_ANALYSIS' });
      print(action('warn', 'Cancelled', ['Nothing was fetched.']));
    }
  });

  // Raw mode delivers Ctrl+C as input; these cover signals sent from outside.
  useEffect(() => {
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    return () => {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    };
  }, [interrupt]);

  // analyzing: fetch robots.txt, then look at the start page for sections.
  useEffect(() => {
    if (state.screen !== 'analyzing' || !state.target) return;
    const target = state.target;
    const { userAgent, timeoutMs } = state.settings;
    const controller = new AbortController();
    setAnalysisStarted(Date.now());
    const net = { userAgent, timeoutMs, fetchImpl, signal: controller.signal };

    void (async () => {
      try {
        const { target: final, policy, candidates } = await analyzeSite(target, net);
        if (controller.signal.aborted) return;
        print(robotsAction(final.host, policy, candidates.length, effectiveDelayMs(policy, state.settings.delayMs)));
        dispatch({ type: 'ANALYSIS_DONE', target: final, policy, candidates });
      } catch (err) {
        if (!controller.signal.aborted) dispatch({ type: 'ANALYSIS_FAILED', message: describeError(err) });
      }
    })();

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.screen, state.target]);

  // crawling: run the spider; the UI samples its progress on a timer.
  useEffect(() => {
    if (state.screen !== 'crawling' || !state.target || !state.policy) return;
    const { target, policy, settings } = state;

    let latest: Progress | null = null;
    let tail: PageResult[] = [];
    setProgress(null);
    setRecent([]);

    crawlRef.current = null;
    let cancelled = false;
    const opening = openCrawl({
      target,
      policy,
      scope: state.selected,
      seeds: seedsFor(state.candidates, state.selected),
      settings,
      outputBaseDir: config.outputBaseDir,
      fetchImpl,
      onProgress: (snapshot) => {
        latest = snapshot;
      },
      onPage: (page) => {
        tail = [...tail, page].slice(-RECENT_COUNT);
      },
    });

    // Only touch React state when something changed, so an idle tick re-renders nothing.
    // The clock and the spinners tick inside their own small components.
    let shown: Progress | null = null;
    let shownTail = tail;
    const refresh = () => {
      if (latest && latest !== shown) {
        shown = latest;
        setProgress(latest);
      }
      if (tail !== shownTail) {
        shownTail = tail;
        setRecent(tail);
      }
    };
    const timer = setInterval(refresh, REFRESH_MS);

    void (async () => {
      try {
        const crawl = await opening;
        crawlRef.current = crawl;
        // Stopped while the output folder was being created.
        if (cancelled || stateRef.current.interrupted) crawl.stop();
        const result = await crawl.run();
        refresh();
        dispatch({ type: 'CRAWL_DONE', result });
      } catch (err) {
        dispatch({ type: 'CRAWL_FAILED', message: describeError(err) });
      }
    })();

    return () => {
      clearInterval(timer);
      cancelled = true;
      crawlRef.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.screen]);

  // saving: write whatever the crawl produced, complete or partial.
  useEffect(() => {
    if (state.screen !== 'saving' || !state.result || !crawlRef.current) return;
    crawlRef.current.save(state.result).then(
      (output) => dispatch({ type: 'SAVED', output }),
      (err: unknown) => dispatch({ type: 'SAVE_FAILED', message: describeError(err) }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.screen]);

  // After an interrupted crawl, show the summary and leave.
  useEffect(() => {
    if (state.screen !== 'summary' || !state.interrupted) return;
    const timer = setTimeout(() => quit(EXIT_INTERRUPTED), 100);
    return () => clearTimeout(timer);
  }, [state.screen, state.interrupted, quit]);

  // Problems with the URL or the network belong in the transcript, like any command output.
  useEffect(() => {
    if (state.screen !== 'input' || !state.error) return;
    const titles: Partial<Record<typeof state.error.kind, string>> = {
      network: 'Could not read the site',
      storage: 'The crawl could not start',
    };
    const title = titles[state.error.kind] ?? 'That is not a usable URL';
    print(action('error', title, [state.error.message]));
  }, [state.screen, state.error, print]);

  // So does the outcome of each crawl.
  useEffect(() => {
    if (!state.output || !state.target || !state.result) return;
    const { refused } = state.result;
    const stopped = state.result.aborted || refused !== undefined;
    onSaved?.(state.output);
    print(
      action(stopped ? 'warn' : 'ok', `${stopped ? 'Stopped' : 'Finished'} crawling ${state.target.host}`, [
        ...(refused ? [`${refused}.`] : []),
        `${state.output.pageCount} pages saved to ${state.output.dir}`,
      ]),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.output]);

  /** Run one line from the prompt: a slash command, or a URL to scrape. */
  const runCommand = (line: string) => {
    const text = line.trim();
    const command = parseCommand(text, state.settings);
    if (command.kind === 'empty') return;

    setHistory((current) => (current.at(-1) === text ? current : [...current, text]));
    const echo = userLine(text);

    switch (command.kind) {
      case 'scrape': {
        print([echo]);
        const parsed = parseInputUrl(command.url);
        if (parsed.ok) dispatch({ type: 'SUBMIT_URL', target: parsed.target });
        else dispatch({ type: 'INPUT_INVALID', message: parsed.error });
        return;
      }
      case 'help':
        return print([echo, ...helpLines()]);
      case 'settings':
        return print([echo, ...settingsLines(state.settings)]);
      case 'about':
        return print([echo, ...aboutLines()]);
      case 'set':
        if (command.patch.render && !findBrowser()) return print([echo, ...action('error', NO_BROWSER)]);
        dispatch({ type: 'UPDATE_SETTINGS', patch: command.patch });
        return print([echo, ...action('ok', command.message)]);
      case 'clear':
        return setLog([]);
      case 'quit':
        return quit();
      case 'error':
        return print([echo, ...action('error', command.message)]);
    }
  };

  const { screen, target, policy } = state;

  if (screen === 'input' || screen === 'analyzing' || !target || !policy) {
    const busy = screen === 'analyzing';
    const footerHeight = planFooter(columns, rows, settingsChips(state.settings)).height;
    const welcome =
      log.length === 0 && !busy
        ? planWelcome({
            columns,
            rows,
            unicode,
            footerHeight,
            steps: GETTING_STARTED,
            rules: houseRules(state.settings),
          })
        : null;
    // The welcome screen has no header; elsewhere the compact header takes 3 rows.
    const headerHeight = welcome ? 0 : 3;
    const footer = (
      <UrlInput
        overlayRows={rows - 1 - footerHeight - headerHeight}
        initialValue={history.length === 0 ? config.initialUrl : ''}
        history={history}
        busy={busy}
        settings={state.settings}
        onSubmit={runCommand}
        onBack={() => setLog([])}
        onQuit={() => quit()}
      />
    );

    // Nothing typed yet: the welcome page, with the biggest wordmark that fits.
    if (welcome) {
      return (
        <AppShell footer={footer} centered>
          <WelcomeHero plan={welcome} settings={state.settings} />
        </AppShell>
      );
    }

    return (
      <AppShell header={<CompactHeader />} footer={footer}>
        <Transcript log={log} workingSince={busy ? analysisStarted || Date.now() : null} />
      </AppShell>
    );
  }

  const delayMs = effectiveDelayMs(policy, state.settings.delayMs);
  const back: Hint = ['b', 'back', () => dispatch({ type: 'BACK' })];
  const leave: Hint = ['q', 'quit', () => quit()];
  const header = (
    <CompactHeader aside={STEP_LABEL[screen]}>
      <UserLine text={`/scrape ${target.url}`} />
    </CompactHeader>
  );
  // On these screens single keys act directly, so the input box only says what is going on.
  const footer = (status: string, hints: Hint[], settings: CrawlSettings = state.settings) => (
    <Footer focused={false} input={<IdleInput text={status} />} settings={settings} hints={hints} />
  );

  if (screen === 'report') {
    const blocked = isBlocked(state);
    return (
      <AppShell
        header={header}
        footer={
          blocked
            ? footer('This site cannot be crawled. Press b to go back.', [back, leave])
            : footer('Reviewing robots.txt. Press enter to choose paths.', [
                ['enter', 'choose paths', () => dispatch({ type: 'CONTINUE' })],
                back,
                leave,
              ])
        }
      >
        <RobotsReport
          target={target}
          policy={policy}
          candidates={state.candidates}
          delayMs={delayMs}
          blockedMessage={blocked ? (state.error?.message ?? null) : null}
          onContinue={() => dispatch({ type: 'CONTINUE' })}
          onBack={() => dispatch({ type: 'BACK' })}
          onQuit={() => quit()}
        />
      </AppShell>
    );
  }

  if (screen === 'select') {
    return (
      <AppShell
        header={header}
        footer={footer(
          'Choosing paths. Press enter to start the crawl.',
          // Most important first: on a narrow terminal the hints that do not fit are clipped.
          [['enter', 'start crawl'], back, leave, ['↑↓', 'move'], ['space', 'toggle'], ['a', 'all'], ['n', 'none']],
          // The chips follow the settings as they are adjusted here, before they are committed.
          draft ?? state.settings,
        )}
      >
        <PathSelector
          candidates={state.candidates}
          disallowed={disallowedPatterns(policy)}
          settings={state.settings}
          error={state.error?.kind === 'selection' ? state.error.message : null}
          onDraft={setDraft}
          onStart={(selected: string[], settings: CrawlSettings) =>
            dispatch({ type: 'START_CRAWL', selected, settings })
          }
          onBack={() => dispatch({ type: 'BACK' })}
          onQuit={() => quit()}
        />
      </AppShell>
    );
  }

  if (screen === 'crawling' || screen === 'saving' || !state.result) {
    const status = state.interrupted
      ? 'Stopping. Press Ctrl+C again to quit now.'
      : `Crawling ${target.host}. The prompt returns when it finishes.`;
    return (
      <AppShell header={header} footer={footer(status, [['Ctrl+C', 'stop and save', interrupt]])}>
        <CrawlProgress
          host={target.host}
          progress={progress}
          recent={recent}
          workers={state.settings.concurrency}
          recentRows={RECENT_COUNT}
          stopping={state.interrupted}
          saving={screen === 'saving'}
        />
      </AppShell>
    );
  }

  return (
    <AppShell
      header={header}
      footer={
        state.interrupted
          ? footer('Exiting.', [])
          : footer('Crawl finished. Press n for a new crawl.', [['n', 'new crawl', () => dispatch({ type: 'RESET' })], leave])
      }
    >
      <Summary
        host={target.host}
        result={state.result}
        output={state.output}
        saveError={state.error?.kind === 'storage' ? state.error.message : null}
        interrupted={state.interrupted}
        onNew={() => dispatch({ type: 'RESET' })}
        onQuit={() => quit()}
      />
    </AppShell>
  );
}
