import { useApp, useInput } from 'ink';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { PRODUCT_TOKEN, type AppConfig, type CrawlSettings } from '../config';
import { describeError, type FetchLike } from '../core/http';
import { disallowedPatterns, effectiveDelayMs, fetchRobots } from '../core/robots';
import { buildCandidates, discoverLinks, seedsFor } from '../core/sections';
import { Spider } from '../core/spider';
import { saveResults } from '../core/storage';
import type { CrawlProgress as Progress, PageResult } from '../core/types';
import { parseInputUrl } from '../core/url';
import { initialState, isBlocked, reducer } from '../state/machine';
import { Frame } from './components';
import { CrawlProgress } from './CrawlProgress';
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
}

const RECENT_COUNT = 5;
const REFRESH_MS = 150;
const EXIT_INTERRUPTED = 130;

export function App({ config, fetchImpl, onExitCode }: Props) {
  const { exit } = useApp();
  const [state, dispatch] = useReducer(reducer, config.settings, initialState);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [recent, setRecent] = useState<PageResult[]>([]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const spiderRef = useRef<Spider | null>(null);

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
      spiderRef.current?.stop();
      return;
    }
    spiderRef.current?.stop();
    quit(EXIT_INTERRUPTED);
  }, [quit]);

  useInput((input, key) => {
    if (key.ctrl && input === 'c') interrupt();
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
    const net = { userAgent, timeoutMs, fetchImpl, signal: controller.signal };

    void (async () => {
      try {
        const policy = await fetchRobots(target.origin, { ...net, productToken: PRODUCT_TOKEN });
        const links = policy.status === 'unavailable' ? [] : await discoverLinks(target, policy, net);
        if (controller.signal.aborted) return;
        dispatch({ type: 'ANALYSIS_DONE', policy, candidates: buildCandidates(target, policy, links) });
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

    const spider = new Spider({
      seeds: seedsFor(state.candidates, state.selected),
      scope: state.selected,
      siteHost: target.host,
      policy,
      userAgent: settings.userAgent,
      concurrency: settings.concurrency,
      maxDepth: settings.maxDepth,
      maxPages: settings.maxPages,
      delayMs: effectiveDelayMs(policy, settings.delayMs),
      timeoutMs: settings.timeoutMs,
      maxRetries: settings.maxRetries,
      fetchImpl,
      onProgress: (snapshot) => {
        latest = snapshot;
      },
      onPage: (page) => {
        tail = [...tail, page].slice(-RECENT_COUNT);
      },
    });
    spiderRef.current = spider;

    const refresh = () => {
      // A new object each tick also keeps the elapsed clock moving.
      if (latest) setProgress({ ...latest });
      setRecent(tail);
    };
    const timer = setInterval(refresh, REFRESH_MS);

    void spider.run().then((result) => {
      refresh();
      dispatch({ type: 'CRAWL_DONE', result });
    });

    return () => {
      clearInterval(timer);
      spider.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.screen]);

  // saving: write whatever the crawl produced, complete or partial.
  useEffect(() => {
    if (state.screen !== 'saving' || !state.result || !state.target || !state.policy) return;
    saveResults({
      host: state.target.host,
      startUrl: state.target.url,
      result: state.result,
      scope: state.selected,
      settings: { ...state.settings, effectiveDelayMs: effectiveDelayMs(state.policy, state.settings.delayMs) },
      policy: state.policy,
      csv: state.settings.csv,
      baseDir: config.outputBaseDir,
    }).then(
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

  const submitUrl = (value: string) => {
    const parsed = parseInputUrl(value);
    if (parsed.ok) dispatch({ type: 'SUBMIT_URL', target: parsed.target });
    else dispatch({ type: 'INPUT_INVALID', message: parsed.error });
  };

  const { screen, target, policy } = state;

  if (screen === 'input' || screen === 'analyzing' || !target || !policy) {
    const busy = screen === 'analyzing';
    return (
      <Frame screen={busy ? 'analyzing' : 'input'} hints="enter analyze · ctrl+u clear · esc quit">
        <UrlInput
          initialValue={config.initialUrl}
          error={state.error?.message ?? null}
          busy={busy}
          busyLabel={`Reading robots.txt from ${target?.host ?? 'the site'}…`}
          onSubmit={submitUrl}
          onQuit={() => quit()}
        />
      </Frame>
    );
  }

  const delayMs = effectiveDelayMs(policy, state.settings.delayMs);

  if (screen === 'report') {
    const blocked = isBlocked(state);
    return (
      <Frame screen={screen} hints={blocked ? 'b back · q quit' : 'enter choose paths · b back · q quit'}>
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
      </Frame>
    );
  }

  if (screen === 'select') {
    return (
      <Frame screen={screen} hints="↑↓ move · space toggle · a all · n none · enter start crawl · b back · q quit">
        <PathSelector
          candidates={state.candidates}
          disallowed={disallowedPatterns(policy)}
          settings={state.settings}
          delayMs={delayMs}
          error={state.error?.kind === 'selection' ? state.error.message : null}
          onStart={(selected: string[], settings: CrawlSettings) =>
            dispatch({ type: 'START_CRAWL', selected, settings })
          }
          onBack={() => dispatch({ type: 'BACK' })}
          onQuit={() => quit()}
        />
      </Frame>
    );
  }

  if (screen === 'crawling' || screen === 'saving' || !state.result) {
    return (
      <Frame
        screen={screen}
        hints={state.interrupted ? 'ctrl+c again to quit without saving' : 'ctrl+c stop and save partial results'}
      >
        <CrawlProgress
          host={target.host}
          progress={progress}
          recent={recent}
          stopping={state.interrupted}
          saving={screen === 'saving'}
        />
      </Frame>
    );
  }

  return (
    <Frame screen={screen} hints={state.interrupted ? 'exiting…' : 'n new crawl · q quit'}>
      <Summary
        host={target.host}
        result={state.result}
        output={state.output}
        saveError={state.error?.kind === 'storage' ? state.error.message : null}
        interrupted={state.interrupted}
        onNew={() => dispatch({ type: 'RESET' })}
        onQuit={() => quit()}
      />
    </Frame>
  );
}
