import { Box, Text } from 'ink';
import type { ReactNode } from 'react';
import { VERSION, type CrawlSettings } from '../config';
import { COMMANDS, NUMERIC_SETTINGS } from '../state/commands';
import { Wordmark } from './Brand';
import { UserLine, Working } from './components';
import { formatDelay } from './format';
import { useContentRows } from './hooks';
import { MARKER_WIDTH, PANELS_GAP, PANEL_GAP, TAGLINE_GAP, type WelcomePlan } from './layout';
import { ANALYZING_VERBS, TAGLINE, borderStyle, symbol, theme } from './theme';

/**
 * One line of the transcript.
 * - `user`: something typed at the prompt
 * - `ok` / `info` / `warn` / `error`: an action, shown with a coloured bullet
 * - `result`: first line hanging under an action; `more`: its continuation
 */
export interface LogLine {
  tone: 'user' | 'ok' | 'info' | 'warn' | 'error' | 'result' | 'more' | 'blank';
  text: string;
}

type ActionTone = 'ok' | 'info' | 'warn' | 'error';

const BULLET: Record<ActionTone, string | undefined> = {
  ok: theme.success,
  info: theme.primary,
  warn: theme.warning,
  error: theme.danger,
};

export const userLine = (text: string): LogLine => ({ tone: 'user', text });

/** An action with the lines it produced, followed by a blank line. */
export function action(tone: ActionTone, title: string, details: string[] = []): LogLine[] {
  return [
    { tone, text: title },
    ...details.map((text, i): LogLine => ({ tone: i === 0 ? 'result' : 'more', text })),
    { tone: 'blank', text: '' },
  ];
}

export function helpLines(): LogLine[] {
  const width = Math.max(...COMMANDS.map((c) => c.usage.length)) + 3;
  return action('info', 'Commands', [
    ...COMMANDS.map((c) => `${c.usage.padEnd(width)}${c.description}`),
    '',
    'Paste a URL on its own to start. Press ? for keyboard shortcuts.',
  ]);
}

export function settingsLines(settings: CrawlSettings): LogLine[] {
  return action('info', 'Crawl settings', [
    ...Object.entries(NUMERIC_SETTINGS).map(
      ([name, setting]) => `${name.padEnd(10)}${String(settings[setting.field]).padEnd(8)}${setting.label}`,
    ),
    `${'csv'.padEnd(10)}${(settings.csv ? 'on' : 'off').padEnd(8)}Also export results.csv`,
    `${'sitemap'.padEnd(10)}${(settings.sitemaps ? 'on' : 'off').padEnd(8)}Also crawl pages listed in sitemaps`,
    `${'render'.padEnd(10)}${(settings.render ? 'on' : 'off').padEnd(8)}Run JavaScript on each page`,
    '',
    'Change one with /set <name> <number> or /csv, /sitemap, /render on|off.',
  ]);
}

export function aboutLines(): LogLine[] {
  return action('info', `Webiquette v${VERSION}`, [
    'A web scraper with manners. Before it fetches anything it reads the site\'s',
    'robots.txt, shows you what is allowed, and crawls only the paths you pick.',
    'It stays on one site, waits between requests, honors Crawl-delay, and backs',
    'off when the server asks. Results are saved to your Downloads folder.',
  ]);
}

// ---------------------------------------------------------------- welcome hero

export const GETTING_STARTED = ['Paste a URL and press Enter', 'Review what robots.txt allows', 'Pick the paths, then crawl'];

export function houseRules(settings: CrawlSettings): string[] {
  return [
    'robots.txt is read first, always',
    `One site, ${formatDelay(settings.delayMs)} between requests`,
    'Back off when the server asks',
  ];
}

interface InfoPanelProps {
  title: string;
  width: number;
  compact: boolean;
  items: Array<{ marker: ReactNode; text: string }>;
}

/** One welcome panel: an accent title, then items with a hanging indent. */
function InfoPanel({ title, width, compact, items }: InfoPanelProps) {
  return (
    <Box
      flexDirection="column"
      width={width}
      flexShrink={0}
      borderStyle={borderStyle}
      borderColor={theme.border}
      paddingX={2}
      paddingY={compact ? 0 : 1}
    >
      <Box marginBottom={compact ? 0 : 1}>
        <Text bold color={theme.accent} wrap="truncate-end">
          {title}
        </Text>
      </Box>
      {items.map((item) => (
        // The marker has its own fixed column, so wrapped lines line up under the text.
        <Box key={item.text}>
          <Box width={MARKER_WIDTH} flexShrink={0}>
            {item.marker}
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="wrap">{item.text}</Text>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/**
 * The welcome screen: wordmark, tagline and the two info panels as one block
 * with fixed spacing between its parts. The shell centres the block both ways
 * in the space above the footer, so all free space lies around it, not inside it.
 */
export function WelcomeHero({ plan, settings }: { plan: WelcomePlan; settings: CrawlSettings }) {
  return (
    <Box flexDirection="column" alignItems="center" marginBottom={plan.lift}>
      <Wordmark size={plan.wordmark} />
      <Box marginTop={TAGLINE_GAP}>
        <Text color={theme.muted} dimColor wrap="truncate-end">
          {TAGLINE}
        </Text>
      </Box>
      {plan.panels !== 'none' && (
        // In a row, Flexbox stretches both panels to the taller one's height.
        <Box
          marginTop={PANELS_GAP}
          flexDirection={plan.panels === 'columns' ? 'row' : 'column'}
          alignItems="stretch"
          columnGap={PANEL_GAP}
        >
          <InfoPanel
            title="Getting started"
            width={plan.panelWidth}
            compact={plan.compact}
            items={GETTING_STARTED.map((text, i) => ({ text, marker: <Text color={theme.primary}>{i + 1}</Text> }))}
          />
          <InfoPanel
            title="House rules"
            width={plan.panelWidth}
            compact={plan.compact}
            items={houseRules(settings).map((text) => ({ text, marker: <Text color={theme.success}>{symbol.check}</Text> }))}
          />
        </Box>
      )}
    </Box>
  );
}

// ---------------------------------------------------------------- transcript

function Line({ entry }: { entry: LogLine }) {
  switch (entry.tone) {
    case 'user':
      return <UserLine text={entry.text} />;
    case 'blank':
      return <Text> </Text>;
    case 'result':
      return (
        <Text wrap="truncate-end">
          <Text color={theme.muted}>{`  ${symbol.result}  `}</Text>
          {entry.text}
        </Text>
      );
    case 'more':
      return <Text wrap="truncate-end">{`     ${entry.text}`}</Text>;
    default:
      return (
        <Text wrap="truncate-end">
          <Text color={BULLET[entry.tone]}>{symbol.dot} </Text>
          <Text bold>{entry.text}</Text>
        </Text>
      );
  }
}

interface TranscriptProps {
  log: LogLine[];
  /** When the robots.txt read started; null when idle. */
  workingSince: number | null;
}

/** Everything typed and everything that came back, newest at the bottom, cut to the rows available. */
export function Transcript({ log, workingSince }: TranscriptProps) {
  const rows = useContentRows();
  const space = Math.max(1, rows - (workingSince !== null ? 1 : 0));
  const hidden = Math.max(0, log.length - space);
  // When lines are cut off, the first visible row says how many, so one more line makes way for it.
  const visible = hidden > 0 ? log.slice(-(space - 1)) : log;

  return (
    <Box flexDirection="column">
      {hidden > 0 && (
        <Text color={theme.muted}>
          {symbol.up} {log.length - visible.length} earlier lines
        </Text>
      )}
      {visible.map((entry, i) => (
        <Line key={i} entry={entry} />
      ))}
      {workingSince !== null && <Working verbs={ANALYZING_VERBS} since={workingSince} hint="ctrl+b to cancel" />}
    </Box>
  );
}
