import { Box, Text, useInput } from 'ink';
import { disallowedPatterns, type RobotsPolicy } from '../core/robots';
import type { PathCandidate } from '../core/sections';
import type { Target } from '../core/url';
import { DisallowedColumn, ErrorLine, useTerminalRows } from './components';
import { clamp, formatDelay } from './format';

interface Props {
  target: Target;
  policy: RobotsPolicy;
  candidates: PathCandidate[];
  /** Delay that will actually be used between requests. */
  delayMs: number;
  /** Set when the site cannot be crawled at all. */
  blockedMessage: string | null;
  onContinue: () => void;
  onBack: () => void;
  onQuit: () => void;
}

const SOURCE_LABEL: Record<PathCandidate['source'], string> = {
  input: 'your URL',
  site: 'entire site',
  robots: 'Allow rule',
  discovered: 'linked section',
};

const MAX_SITEMAPS = 3;

function StatusLine({ policy }: { policy: RobotsPolicy }) {
  if (policy.status === 'missing') {
    return (
      <Text color="yellow">
        ● No robots.txt (HTTP {policy.httpStatus ?? '?'}). The site sets no crawl rules, so every path is treated as
        allowed.
      </Text>
    );
  }
  if (policy.status === 'unavailable') {
    return <Text color="red">● robots.txt unavailable (HTTP {policy.httpStatus ?? '?'}).</Text>;
  }
  return (
    <Text>
      <Text color="green">● robots.txt found</Text>
      <Text dimColor>
        {' · '}
        {policy.matchedAgent
          ? `using the rules for User-agent: ${policy.matchedAgent}`
          : 'no rules apply to this crawler, so every path is allowed'}
      </Text>
    </Text>
  );
}

export function RobotsReport(props: Props) {
  const { target, policy, candidates, delayMs, blockedMessage } = props;
  const rows = clamp(useTerminalRows() - 17, 4, 14);
  const disallowed = disallowedPatterns(policy);

  useInput((input, key) => {
    if (key.ctrl || key.meta) return;
    if (key.return) props.onContinue();
    else if (key.escape || input === 'b') props.onBack();
    else if (input === 'q') props.onQuit();
  });

  const shown = candidates.slice(0, rows);

  return (
    <Box flexDirection="column">
      <Text>
        <Text dimColor>Site </Text>
        <Text bold>{target.host}</Text>
        <Text dimColor> · {policy.robotsUrl}</Text>
      </Text>
      <StatusLine policy={policy} />
      <Text>
        <Text dimColor>Crawl-delay </Text>
        {policy.crawlDelay !== null ? (
          <Text>
            {policy.crawlDelay}s <Text dimColor>(requests will be {formatDelay(delayMs)} apart)</Text>
          </Text>
        ) : (
          <Text>
            not set <Text dimColor>(default {formatDelay(delayMs)} between requests)</Text>
          </Text>
        )}
      </Text>
      <Box flexDirection="column">
        <Text>
          <Text dimColor>Sitemaps </Text>
          {policy.sitemaps.length === 0 ? 'none listed' : String(policy.sitemaps.length)}
        </Text>
        {policy.sitemaps.slice(0, MAX_SITEMAPS).map((sitemap) => (
          <Text key={sitemap} dimColor wrap="truncate-middle">
            {'  '}
            {sitemap}
          </Text>
        ))}
        {policy.sitemaps.length > MAX_SITEMAPS && (
          <Text dimColor>
            {'  '}… {policy.sitemaps.length - MAX_SITEMAPS} more
          </Text>
        )}
      </Box>

      <Box marginTop={1} gap={1}>
        <Box flexDirection="column" flexGrow={1} flexBasis={0} borderStyle="round" borderColor="green" paddingX={1}>
          <Text bold color="green">
            Allowed ({candidates.length})
          </Text>
          {candidates.length === 0 ? (
            <Text dimColor>No crawlable paths.</Text>
          ) : (
            shown.map((candidate) => (
              <Text key={candidate.pattern} wrap="truncate-end">
                <Text color="green">✔ {candidate.pattern}</Text>
                <Text dimColor> {SOURCE_LABEL[candidate.source]}</Text>
              </Text>
            ))
          )}
          {candidates.length > shown.length && <Text dimColor>… {candidates.length - shown.length} more</Text>}
        </Box>
        <DisallowedColumn patterns={disallowed} maxRows={rows} />
      </Box>

      {blockedMessage && (
        <Box marginTop={1}>
          <ErrorLine message={blockedMessage} />
        </Box>
      )}
    </Box>
  );
}
