import { Box, Text, useBoxMetrics, type DOMElement } from 'ink';
import { useRef, type ReactNode } from 'react';
import type { CrawlSettings } from '../config';
import { ChipRow, KeyHints, type Hint } from './components';
import { formatDelay } from './format';
import { ContentRowsContext, useTerminalSize } from './hooks';
import { planFooter } from './layout';
import { borderStyle, symbol, theme } from './theme';

/**
 * The frame every screen is drawn in. It fills the terminal and has three zones:
 *
 *   header   fixed    a compact brand line (the welcome screen has none: its wordmark is in the content)
 *   content  flexible whatever screen is active; absorbs every size change
 *   footer   fixed    input box, settings chips, key hints
 *
 * The footer never shrinks or moves, so the input box sits on the same rows on
 * every screen. The content zone clips what does not fit and tells its
 * children, through `useContentRows()`, how many rows they have.
 */
interface AppShellProps {
  /** Left out on the welcome screen, where the wordmark is part of the centred content. */
  header?: ReactNode;
  footer: ReactNode;
  /** Centre the content as one block, both ways, in the space above the footer. */
  centered?: boolean;
  children: ReactNode;
}

export function AppShell({ header, footer, centered, children }: AppShellProps) {
  const { columns, rows } = useTerminalSize();
  const content = useRef<DOMElement>(null);
  const metrics = useBoxMetrics(content);
  // Until the first layout pass has measured the zone, assume a typical header and footer.
  const contentRows = metrics.hasMeasured ? metrics.height : Math.max(1, rows - 1 - 3 - 5);

  return (
    // One row short of the terminal: a frame as tall as the screen makes Ink clear and repaint everything.
    <Box flexDirection="column" width={columns} height={Math.max(1, rows - 1)}>
      {header && (
        <Box flexDirection="column" flexShrink={0}>
          {header}
        </Box>
      )}

      <Box
        ref={content}
        flexDirection="column"
        flexGrow={1}
        flexShrink={1}
        flexBasis={0}
        minHeight={0}
        overflow="hidden"
        justifyContent={centered ? 'center' : 'flex-start'}
        alignItems={centered ? 'center' : 'stretch'}
      >
        {/* Children keep their natural height and are clipped, rather than being squashed to fit. */}
        <Box flexDirection="column" flexShrink={0}>
          <ContentRowsContext.Provider value={contentRows}>{children}</ContentRowsContext.Provider>
        </Box>
      </Box>

      <Box flexDirection="column" flexShrink={0}>
        {footer}
      </Box>
    </Box>
  );
}

/** The crawl settings as footer chips. */
export function settingsChips(settings: CrawlSettings) {
  return [
    { label: 'depth', value: settings.maxDepth },
    { label: 'pages', value: settings.maxPages },
    { label: 'workers', value: settings.concurrency },
    { label: 'delay', value: formatDelay(settings.delayMs) },
    { label: 'csv', value: settings.csv ? 'on' : 'off', tint: settings.csv ? theme.success : theme.muted },
    ...(settings.render ? [{ label: 'js', value: 'on', tint: theme.success }] : []),
  ];
}

interface FooterProps {
  /** What goes inside the input box. */
  input: ReactNode;
  /** True when the input has the keyboard; its border then carries the accent colour. */
  focused: boolean;
  /** Drawn directly above the input box. It takes its rows from the content zone, so the box stays put. */
  overlay?: ReactNode;
  settings: CrawlSettings;
  hints: Hint[];
}

/**
 * Input box, settings chips, key hints. The chip and hint areas have a fixed
 * height for the current terminal size, whatever they contain, so nothing
 * above them moves when the screen changes.
 */
export function Footer({ input, focused, overlay, settings, hints }: FooterProps) {
  const { columns, rows } = useTerminalSize();
  const chips = settingsChips(settings);
  const plan = planFooter(columns, rows, chips);

  return (
    <>
      {overlay}
      <Box borderStyle={borderStyle} borderColor={focused ? theme.accent : theme.border} paddingX={1} height={3}>
        {input}
      </Box>
      <Box height={plan.chipRows} overflow="hidden" paddingX={1}>
        <ChipRow chips={chips} />
      </Box>
      {plan.hintRows > 0 && (
        <Box height={plan.hintRows} overflow="hidden" paddingX={1}>
          <KeyHints hints={hints} />
        </Box>
      )}
    </>
  );
}

/** The input box on screens that take single keys: shows what is going on instead of a cursor. */
export function IdleInput({ text }: { text: string }) {
  return (
    <Text wrap="truncate-end">
      <Text color={theme.muted}>{`${symbol.pointer} `}</Text>
      <Text color={theme.muted}>{text}</Text>
    </Text>
  );
}
