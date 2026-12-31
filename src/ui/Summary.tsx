import { Box, Text, useInput } from 'ink';
import type { SavedOutput } from '../core/storage';
import type { CrawlResult } from '../core/types';
import { Badge, ChipRow, ErrorLine, Panel } from './components';
import { formatElapsed, shortUrl } from './format';
import { useContentRows } from './hooks';
import { symbol, theme } from './theme';

interface Props {
  host: string;
  result: CrawlResult;
  /** Null when saving failed. */
  output: SavedOutput | null;
  saveError: string | null;
  /** The crawl was stopped with Ctrl+C; the app exits on its own. */
  interrupted: boolean;
  onNew: () => void;
  onQuit: () => void;
}

const MAX_FAILURES = 4;
/** Rows the result card takes when laid out with its gaps. */
const CARD_ROWS = 11;

export function Summary({ host, result, output, saveError, interrupted, onNew, onQuit }: Props) {
  useInput(
    (input, key) => {
      if (key.ctrl || key.meta) return;
      if (input === 'n') onNew();
      else if (key.return || key.escape || input === 'q') onQuit();
    },
    { isActive: !interrupted },
  );

  const { stats } = result;
  const failures = result.pages.filter((page) => !page.ok);
  const stopped = interrupted || result.aborted;
  const empty = result.pages.length === 0;
  const content = useContentRows();
  // On short terminals the card closes its gaps, and the failure list gets whatever is left.
  const gap = content >= CARD_ROWS ? 1 : 0;
  // With very few rows, everything but the outcome and the path goes: the path is what the user needs.
  const tiny = content < CARD_ROWS - 2;
  const failureRows = Math.min(MAX_FAILURES, content - CARD_ROWS - 4);

  const headline = stopped
    ? { badge: 'STOPPED', tint: theme.warning, text: `Crawl of ${host} stopped early.`, note: ' Partial results were kept.' }
    : result.refused
      ? { badge: 'REFUSED', tint: theme.warning, text: `${result.refused}.`, note: '' }
    : empty
      ? { badge: 'EMPTY', tint: theme.warning, text: `Nothing was fetched from ${host}.`, note: '' }
      : { badge: 'DONE', tint: theme.success, text: `Crawl of ${host} finished.`, note: '' };

  return (
    <Box flexDirection="column">
      {/* The result card: outcome, totals, and where the files went. */}
      <Panel title="Result" focused>
        <Text wrap="truncate-end">
          <Badge text={headline.badge} tint={headline.tint} />
          <Text color={headline.tint} bold>
            {' '}
            {headline.text}
          </Text>
          <Text color={theme.muted}>{headline.note}</Text>
        </Text>

        {!tiny && (
        <Box marginTop={gap}>
          <ChipRow
            chips={[
              { label: 'done', value: stats.done, tint: theme.success },
              { label: 'failed', value: stats.failed, tint: stats.failed > 0 ? theme.danger : theme.muted },
              { label: 'blocked', value: stats.blocked, tint: theme.muted },
              { label: 'left in queue', value: stats.queued, tint: stats.queued > 0 ? theme.warning : theme.muted },
              { label: 'elapsed', value: formatElapsed(result.finishedAt - result.startedAt) },
            ]}
          />
        </Box>
        )}

        {result.limitReached && !tiny && (
          <Text color={theme.warning}>
            Page limit reached with {stats.queued} URLs still queued. Raise it with p/P or --max-pages.
          </Text>
        )}

        <Box marginTop={gap} flexDirection="column">
          {output ? (
            <>
              {!tiny && <Text color={theme.muted}>Saved to</Text>}
              {/* Never truncated: the full path is the point of this screen. */}
              <Text bold>{output.dir}</Text>
              <Text>
                <Text color={theme.success}>{symbol.check} </Text>results.json
                <Text color={theme.muted}> {output.pageCount} pages</Text>
                {output.csvPath ? (
                  <Text>
                    {'   '}
                    <Text color={theme.success}>{symbol.check} </Text>results.csv
                  </Text>
                ) : null}
              </Text>
            </>
          ) : (
            <ErrorLine message={`Results could not be saved: ${saveError ?? 'unknown error'}`} />
          )}
        </Box>
      </Panel>

      {failures.length > 0 && failureRows > 0 && (
        <Panel title={`Failed (${failures.length})`} tint={theme.danger}>
          {failures.slice(0, failureRows).map((page) => (
            <Text key={page.url} wrap="truncate-end">
              <Text color={theme.danger}>{symbol.cross} </Text>
              {shortUrl(page.url)}
              <Text color={theme.muted}>  {page.error}</Text>
            </Text>
          ))}
          {failures.length > failureRows && (
            <Text color={theme.muted}>
              {symbol.ellipsis} {failures.length - failureRows} more in the output file
            </Text>
          )}
        </Panel>
      )}
    </Box>
  );
}
