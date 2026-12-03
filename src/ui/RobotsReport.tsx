import { Box, Text, useInput } from 'ink';
import { disallowedPatterns, type RobotsPolicy } from '../core/robots';
import type { PathCandidate } from '../core/sections';
import type { Target } from '../core/url';
import { Badge, DisallowedPanel, ErrorLine, Fact, Panel } from './components';
import { clamp, formatDelay } from './format';
import { useBreakpoint, useContentRows } from './hooks';
import { symbol, theme } from './theme';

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

const MAX_SITEMAPS = 2;

function Status({ policy }: { policy: RobotsPolicy }) {
  if (policy.status === 'missing') {
    return (
      <Box flexDirection="column">
        <Text wrap="truncate-end">
          <Badge text="NO RULES" tint={theme.warning} />
          <Text color={theme.warning}> No robots.txt (HTTP {policy.httpStatus ?? '?'})</Text>
        </Text>
        <Text color={theme.muted}>The site sets no crawl rules, so every path is treated as allowed.</Text>
      </Box>
    );
  }
  if (policy.status === 'unavailable') {
    return (
      <Text wrap="truncate-end">
        <Badge text="BLOCKED" tint={theme.danger} />
        <Text color={theme.danger}> robots.txt unavailable (HTTP {policy.httpStatus ?? '?'})</Text>
      </Text>
    );
  }
  return (
    <Text wrap="truncate-end">
      <Badge text="OK" tint={theme.success} />
      <Text color={theme.success}> robots.txt found</Text>
      <Text color={theme.muted}>
        {` ${symbol.bullet} `}
        {policy.matchedAgent
          ? `using the rules for User-agent: ${policy.matchedAgent}`
          : 'no rules apply to this crawler, so every path is allowed'}
      </Text>
    </Text>
  );
}

export function RobotsReport(props: Props) {
  const { target, policy, candidates, delayMs, blockedMessage } = props;
  const { tier } = useBreakpoint();
  const content = useContentRows();
  const stacked = tier === 'narrow';
  // On a short terminal the facts give way so the paths, which matter more, stay visible.
  const showFacts = content >= 12;
  // The status line, the facts and their gaps come first; each panel then needs 4 rows for its border,
  // title and "more" line. Stacked panels share what is left.
  const fixed = showFacts ? 6 : 2;
  const rows = clamp(stacked ? Math.floor((content - fixed - 8) / 2) : content - fixed - 4, 1, 12);
  const disallowed = disallowedPatterns(policy);

  useInput((input, key) => {
    if (key.ctrl || key.meta) return;
    if (key.return) props.onContinue();
    else if (key.escape || input === 'b') props.onBack();
    else if (input === 'q') props.onQuit();
  });

  const shown = candidates.slice(0, rows);
  const extraSitemaps = policy.sitemaps.length - MAX_SITEMAPS;

  return (
    <Box flexDirection="column">
      <Status policy={policy} />

      {showFacts && (
      <Box flexDirection="column" marginTop={1}>
        <Fact label="Site">
          <Text bold>{target.host}</Text>
          <Text color={theme.muted}> {policy.robotsUrl}</Text>
        </Fact>
        <Fact label="Crawl-delay">
          {policy.crawlDelay !== null ? `${policy.crawlDelay}s` : 'not set'}
          <Text color={theme.muted}>
            {' '}
            {symbol.arrow} requests will be {formatDelay(delayMs)} apart
          </Text>
        </Fact>
        <Fact label="Sitemaps">
          {policy.sitemaps.length === 0 ? (
            <Text color={theme.muted}>none listed</Text>
          ) : (
            <Text>
              {policy.sitemaps.length}
              <Text color={theme.muted}>
                {' '}
                {policy.sitemaps.slice(0, MAX_SITEMAPS).join(', ')}
                {extraSitemaps > 0 ? ` and ${extraSitemaps} more` : ''}
              </Text>
            </Text>
          )}
        </Fact>
      </Box>
      )}

      <Box marginTop={1} columnGap={1} flexDirection={stacked ? 'column' : 'row'}>
        <Panel title={`Allowed (${candidates.length})`} tint={theme.success} share={!stacked}>
          {candidates.length === 0 ? (
            <Text color={theme.muted}>No crawlable paths.</Text>
          ) : (
            shown.map((candidate) => (
              <Text key={candidate.pattern} wrap="truncate-end">
                <Text color={theme.success}>
                  {symbol.check} {candidate.pattern}
                </Text>
                <Text color={theme.muted}> {SOURCE_LABEL[candidate.source]}</Text>
              </Text>
            ))
          )}
          {candidates.length > shown.length && (
            <Text color={theme.muted}>
              {symbol.ellipsis} {candidates.length - shown.length} more
            </Text>
          )}
        </Panel>
        <DisallowedPanel patterns={disallowed} maxRows={rows} share={!stacked} />
      </Box>

      {blockedMessage && (
        <Box marginTop={1}>
          <ErrorLine message={blockedMessage} />
        </Box>
      )}
    </Box>
  );
}
