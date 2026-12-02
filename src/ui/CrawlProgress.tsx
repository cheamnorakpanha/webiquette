import { Box, Text } from 'ink';
import type { CrawlProgress as Progress, PageResult } from '../core/types';
import { Spinner } from './components';
import { formatElapsed, shortUrl } from './format';

interface Props {
  host: string;
  progress: Progress | null;
  /** Most recent results, oldest first. */
  recent: PageResult[];
  /** Ctrl+C was pressed; workers are stopping. */
  stopping: boolean;
  /** The crawl has ended and results are being written. */
  saving: boolean;
}

const BAR_WIDTH = 32;

function Stat({ label, value, color }: { label: string; value: string | number; color?: string }) {
  return (
    <Box flexDirection="column" marginRight={3}>
      <Text dimColor>{label}</Text>
      <Text bold color={color}>
        {value}
      </Text>
    </Box>
  );
}

function ResultLine({ page }: { page: PageResult }) {
  const color = !page.ok ? 'red' : page.redirectedTo || page.note ? 'yellow' : 'green';
  const detail = page.error ?? (page.redirectedTo ? `→ ${shortUrl(page.redirectedTo)}` : page.note ?? page.title);
  return (
    <Text wrap="truncate-end">
      <Text color={color}>{String(page.status ?? 'ERR').padEnd(4)}</Text>
      {shortUrl(page.url)}
      {detail ? <Text dimColor>  {detail}</Text> : null}
    </Text>
  );
}

export function CrawlProgress({ host, progress, recent, stopping, saving }: Props) {
  if (!progress) return <Spinner label={`Starting crawl of ${host}…`} />;

  const fetched = progress.done + progress.failed;
  // The real total is unknown until the frontier drains; estimate it from what is known so far.
  const total = Math.max(1, Math.min(progress.maxPages, fetched + progress.inProgress + progress.queued));
  const filled = Math.round((Math.min(fetched, total) / total) * BAR_WIDTH);
  const status = saving ? 'Saving results…' : stopping ? 'Stopping workers and saving partial results…' : `Crawling ${host}…`;

  return (
    <Box flexDirection="column">
      <Spinner label={status} />

      <Box marginTop={1}>
        <Stat label="Queued" value={progress.queued} color="yellow" />
        <Stat label="In progress" value={progress.inProgress} color="cyan" />
        <Stat label="Done" value={progress.done} color="green" />
        <Stat label="Failed" value={progress.failed} color="red" />
        <Stat label="Blocked by robots" value={progress.blocked} />
        <Stat label="Elapsed" value={formatElapsed(Date.now() - progress.startedAt)} />
      </Box>

      <Box marginTop={1}>
        <Text color="green">{'█'.repeat(filled)}</Text>
        <Text dimColor>{'░'.repeat(BAR_WIDTH - filled)}</Text>
        <Text>
          {' '}
          {fetched}
          <Text dimColor>
            {' '}
            fetched · limit {progress.maxPages}
          </Text>
        </Text>
      </Box>

      <Box marginTop={1} flexDirection="column">
        <Text dimColor>Current</Text>
        {progress.current.length === 0 ? (
          <Text dimColor>  idle</Text>
        ) : (
          progress.current.map((url) => (
            <Text key={url} color="cyan" wrap="truncate-middle">
              {'  '}
              {url}
            </Text>
          ))
        )}
      </Box>

      {recent.length > 0 && (
        <Box marginTop={1} flexDirection="column">
          <Text dimColor>Recent</Text>
          {recent.map((page) => (
            <Box key={page.url} paddingLeft={2}>
              <ResultLine page={page} />
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
