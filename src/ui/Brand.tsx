import { Box, Text } from 'ink';
import type { ReactNode } from 'react';
import { SPIDER_GLYPH, TAGLINE, WORDMARKS, gradientEnabled, paintLine, paintRows, theme, type WordmarkSize } from './theme';

// Painted once per size. The gradient is applied to the whole block at a time,
// so each column gets one colour and the bands run straight down the rows.
const PAINTED = Object.fromEntries(
  Object.entries(WORDMARKS).map(([size, mark]) => [size, paintRows(mark.rows)]),
) as Record<WordmarkSize, string[]>;

// Without truecolor the wordmark is drawn in the flat brand colour instead.
const FLAT = gradientEnabled ? undefined : theme.primary;

/**
 * The wordmark as one block. Every row of a variant is the same width, so the
 * block centres as a unit and the letters stay aligned. Rows are never wrapped;
 * the caller picks a size that fits.
 */
export function Wordmark({ size }: { size: WordmarkSize }) {
  return (
    <Box flexDirection="column" flexShrink={0}>
      {PAINTED[size].map((row, i) => (
        <Text key={i} bold color={FLAT} wrap="truncate-end">
          {row}
        </Text>
      ))}
    </Box>
  );
}

const SMALL = paintLine(WORDMARKS.xs.rows[0] ?? '');

interface CompactHeaderProps {
  /** Shown at the right of the first line, e.g. the current step. */
  aside?: string;
  /** Second line. Defaults to the tagline. */
  children?: ReactNode;
}

/** The header once work is under way: one line of brand, one line of context, one blank. */
export function CompactHeader({ aside, children }: CompactHeaderProps) {
  return (
    <Box flexDirection="column" height={3}>
      <Box justifyContent="space-between">
        <Box flexShrink={0}>
          <Text wrap="truncate-end">
            <Text color={theme.primary}>{SPIDER_GLYPH} </Text>
            <Text bold color={FLAT}>
              {SMALL}
            </Text>
          </Text>
        </Box>
        {aside && (
          <Box flexShrink={1} marginLeft={2}>
            <Text color={theme.muted} wrap="truncate-end">
              {aside}
            </Text>
          </Box>
        )}
      </Box>
      {children ?? (
        <Text color={theme.muted} dimColor wrap="truncate-end">
          {TAGLINE}
        </Text>
      )}
    </Box>
  );
}
