import { Box, Text, useWindowSize } from 'ink';
import { useEffect, useState, type ReactNode } from 'react';
import type { Screen } from '../state/machine';

const STEPS: Array<{ label: string; screens: Screen[] }> = [
  { label: 'URL', screens: ['input', 'analyzing'] },
  { label: 'robots.txt', screens: ['report'] },
  { label: 'Select', screens: ['select'] },
  { label: 'Crawl', screens: ['crawling', 'saving'] },
  { label: 'Results', screens: ['summary'] },
];

/** Shared page chrome: title, step trail, body, key hints. */
export function Frame({ screen, hints, children }: { screen: Screen; hints: string; children: ReactNode }) {
  const active = STEPS.findIndex((step) => step.screens.includes(screen));
  return (
    <Box flexDirection="column" paddingX={1}>
      <Box>
        <Text bold color="cyan">
          Webiquette
        </Text>
        <Text dimColor> · the polite web scraper</Text>
      </Box>
      <Box>
        {STEPS.map((step, i) => (
          <Text key={step.label} bold={i === active} color={i === active ? 'cyan' : undefined} dimColor={i !== active}>
            {i > 0 ? '  ›  ' : ''}
            {i + 1} {step.label}
          </Text>
        ))}
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {children}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>{hints}</Text>
      </Box>
    </Box>
  );
}

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function Spinner({ label }: { label: string }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame((n) => (n + 1) % SPINNER_FRAMES.length), 80);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text>
      <Text color="cyan">{SPINNER_FRAMES[frame]}</Text> {label}
    </Text>
  );
}

export function ErrorLine({ message }: { message: string }) {
  return (
    <Text color="red">
      <Text bold>✖ </Text>
      {message}
    </Text>
  );
}

/** Rows available in the terminal, with a sane fallback when it is not a TTY. */
export function useTerminalRows(): number {
  return useWindowSize().rows || 24;
}

/** Read-only list of disallowed patterns. Shown on the report and the selector. */
export function DisallowedColumn({ patterns, maxRows }: { patterns: string[]; maxRows: number }) {
  const shown = patterns.slice(0, maxRows);
  return (
    <Box flexDirection="column" flexGrow={1} flexBasis={0} borderStyle="round" borderColor="red" paddingX={1}>
      <Text>
        <Text bold color="red">
          Disallowed ({patterns.length})
        </Text>
        <Text color="yellow"> · Coming soon</Text>
      </Text>
      {patterns.length === 0 ? (
        <Text dimColor>Nothing is disallowed.</Text>
      ) : (
        shown.map((pattern) => (
          <Text key={pattern} color="red" wrap="truncate-end">
            ✖ {pattern}
          </Text>
        ))
      )}
      {patterns.length > shown.length && <Text dimColor>… {patterns.length - shown.length} more</Text>}
    </Box>
  );
}
