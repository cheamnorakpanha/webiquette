import { Box, Text } from 'ink';
import type { CrawlProgress as Progress, PageResult } from '../core/types';
import { ChipRow, Panel, Tile, Working } from './components';
import { clamp, formatElapsed, shortUrl } from './format';
import { useBreakpoint, useContentRows, useElapsed, useSpinnerFrame } from './hooks';
import { CRAWLING_VERBS, symbol, theme } from './theme';

interface Props {
  host: string;
  progress: Progress | null;
  /** Most recent results, oldest first. */
  recent: PageResult[];
  /** Number of workers, so the "now fetching" list keeps a steady height. */
  workers: number;
  /** Most rows the recent list may take. */
  recentRows: number;
  /** Ctrl+C was pressed; workers are stopping. */
  stopping: boolean;
  /** The crawl has ended and results are being written. */
  saving: boolean;
}

function statusTint(page: PageResult): string | undefined {
  if (!page.ok) return theme.danger;
  return page.redirectedTo || page.note ? theme.warning : theme.success;
}

function ResultLine({ page }: { page: PageResult }) {
  const detail =
    page.error ?? (page.redirectedTo ? `${symbol.arrow} ${shortUrl(page.redirectedTo)}` : (page.note ?? page.title));
  return (
    <Text wrap="truncate-end">
      <Text color={statusTint(page)} bold>
        {String(page.status ?? 'ERR').padEnd(4)}
      </Text>
      {shortUrl(page.url)}
      {detail ? <Text color={theme.muted}>  {detail}</Text> : null}
    </Text>
  );
}

/** URLs being fetched right now, each truncated to the panel. Owns the spinner tick. */
function Workers({ current, slots }: { current: string[]; slots: number }) {
  const frame = useSpinnerFrame();
  const lines = Array.from({ length: Math.max(slots, current.length) }, (_, i) => current[i]);
  return (
    <>
      {lines.map((url, i) =>
        url ? (
          <Text key={i} wrap="truncate-middle">
            <Text color={theme.primary}>{frame} </Text>
            {shortUrl(url)}
          </Text>
        ) : (
          <Text key={i} color={theme.muted}>
            {symbol.ring} idle
          </Text>
        ),
      )}
    </>
  );
}

/** Elapsed time and throughput. Ticks once a second on its own. */
function Clock({ since, fetched }: { since: number; fetched: number }) {
  const elapsed = useElapsed(since);
  const rate = elapsed > 0 ? fetched / (elapsed / 1000) : 0;
  return (
    <Text>
      <Text bold>{formatElapsed(elapsed)}</Text>
      <Text color={theme.muted}>{` ${symbol.bullet} `}</Text>
      <Text bold>{rate.toFixed(1)}</Text>
      <Text color={theme.muted}> pages/s</Text>
    </Text>
  );
}

export function CrawlProgress({ host, progress, recent, workers, recentRows, stopping, saving }: Props) {
  const { columns, tier } = useBreakpoint();
  const content = useContentRows();
  if (!progress) {
    return <Working verbs={CRAWLING_VERBS} label={`Starting crawl of ${host}${symbol.ellipsis}`} since={Date.now()} hint="ctrl+c to stop" />;
  }

  const fetched = progress.done + progress.failed;
  // The real total is unknown until the frontier drains; estimate it from what is known so far.
  const total = Math.max(1, Math.min(progress.maxPages, fetched + progress.inProgress + progress.queued));
  const ratio = Math.min(fetched, total) / total;
  const caption = ` ${Math.round(ratio * 100)}% ${symbol.bullet} ${fetched} of ${total}`;
  const barWidth = clamp(columns - caption.length - 1, 6, 80);
  const filled = Math.round(ratio * barWidth);

  const label = saving
    ? `Saving results${symbol.ellipsis}`
    : stopping
      ? `Stopping workers, saving what we have${symbol.ellipsis}`
      : undefined;
  const narrow = tier === 'narrow';
  const sideBySide = tier === 'wide';
  // Rows left for the two lists once the status line, counters, bar and a gap are drawn.
  const listSpace = content - (narrow ? 5 : 7);
  // A panel costs 3 rows (border and title) on top of its lines.
  const slots = clamp(listSpace - 3, 0, workers);
  const recentSpace = sideBySide ? listSpace - 3 : listSpace - 3 - slots - 3;
  const shownRecent = clamp(recentSpace, 0, recentRows);
  const counters = [
    { label: 'Queued', value: progress.queued, tint: theme.warning },
    { label: 'Active', value: progress.inProgress, tint: theme.primary },
    { label: 'Done', value: progress.done, tint: theme.success },
    { label: 'Failed', value: progress.failed, tint: progress.failed > 0 ? theme.danger : theme.muted },
    { label: 'Blocked', value: progress.blocked, tint: theme.muted },
  ];

  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between" flexWrap="wrap" columnGap={2}>
        <Working
          verbs={CRAWLING_VERBS}
          label={label}
          since={progress.startedAt}
          hint={stopping ? 'ctrl+c again to quit without saving' : 'ctrl+c to stop and save'}
          tint={stopping ? theme.warning : theme.primary}
        />
        <Clock since={progress.startedAt} fetched={fetched} />
      </Box>

      {narrow ? (
        <Box>
          <ChipRow chips={counters.map((c) => ({ ...c, label: c.label.toLowerCase() }))} />
        </Box>
      ) : (
        <Box columnGap={1}>
          {counters.map((counter) => (
            <Tile key={counter.label} {...counter} />
          ))}
        </Box>
      )}

      <Text wrap="truncate-end">
        <Text color={stopping ? theme.warning : theme.success}>{symbol.barFull.repeat(filled)}</Text>
        <Text color={theme.border}>{symbol.barEmpty.repeat(barWidth - filled)}</Text>
        <Text bold>{caption}</Text>
      </Text>

      {slots === 0 ? (
        // Too short for panels: one line with what is being fetched right now.
        <Text color={theme.muted} wrap="truncate-middle">
          {progress.current[0] ? `${symbol.arrow} ${shortUrl(progress.current[0])}` : `${symbol.ring} idle`}
        </Text>
      ) : (
      <Box marginTop={1} columnGap={1} flexDirection={sideBySide ? 'row' : 'column'}>
        <Panel title="Now fetching" tint={theme.primary} share={sideBySide}>
          <Workers current={progress.current.slice(0, slots)} slots={slots} />
        </Panel>
        {/* On small, stacked layouts the history gives way to what is happening now. */}
        {shownRecent > 0 && (
        <Panel title="Recent" tint={theme.muted} share={sideBySide}>
          {recent.length === 0 ? (
            <Text color={theme.muted}>Nothing fetched yet.</Text>
          ) : (
            recent.slice(-shownRecent).map((page) => <ResultLine key={page.url} page={page} />)
          )}
        </Panel>
        )}
      </Box>
      )}
    </Box>
  );
}
