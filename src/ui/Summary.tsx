import { Box, Text, useInput } from 'ink';
import type { SavedOutput } from '../core/storage';
import type { CrawlResult } from '../core/types';
import { ErrorLine } from './components';
import { formatElapsed, shortUrl } from './format';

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

const MAX_FAILURES = 5;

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
  const nothingFetched = result.pages.length === 0;

  return (
    <Box flexDirection="column">
      {interrupted || result.aborted ? (
        <Text color="yellow" bold>
          ■ Crawl of {host} stopped early. Partial results were kept.
        </Text>
      ) : nothingFetched ? (
        <Text color="yellow" bold>
          ■ Nothing was fetched from {host}.
        </Text>
      ) : (
        <Text color="green" bold>
          ✔ Crawl of {host} finished.
        </Text>
      )}

      <Box marginTop={1} flexDirection="column">
        <Text>
          <Text color="green">{stats.done} done</Text>
          <Text dimColor> · </Text>
          <Text color={stats.failed > 0 ? 'red' : undefined}>{stats.failed} failed</Text>
          <Text dimColor> · </Text>
          {stats.blocked} blocked by robots.txt
          <Text dimColor> · </Text>
          {formatElapsed(result.finishedAt - result.startedAt)} elapsed
        </Text>
        {result.limitReached && (
          <Text color="yellow">
            Page limit reached with {stats.queued} URLs still queued. Raise it with p/P or --max-pages.
          </Text>
        )}
        {result.aborted && stats.queued > 0 && <Text dimColor>{stats.queued} URLs were left in the queue.</Text>}
      </Box>

      {failures.length > 0 && (
        <Box marginTop={1} flexDirection="column">
          <Text dimColor>Failed</Text>
          {failures.slice(0, MAX_FAILURES).map((page) => (
            <Text key={page.url} wrap="truncate-end">
              {'  '}
              <Text color="red">{shortUrl(page.url)}</Text>
              <Text dimColor>  {page.error}</Text>
            </Text>
          ))}
          {failures.length > MAX_FAILURES && (
            <Text dimColor>
              {'  '}… {failures.length - MAX_FAILURES} more in the output file
            </Text>
          )}
        </Box>
      )}

      <Box marginTop={1} flexDirection="column">
        {output ? (
          <>
            <Text>
              <Text dimColor>Saved to </Text>
              <Text bold>{output.dir}</Text>
            </Text>
            <Text>
              {'  '}results.json <Text dimColor>({output.pageCount} pages)</Text>
            </Text>
            {output.csvPath && <Text>{'  '}results.csv</Text>}
          </>
        ) : (
          <ErrorLine message={`Results could not be saved: ${saveError ?? 'unknown error'}`} />
        )}
      </Box>
    </Box>
  );
}
