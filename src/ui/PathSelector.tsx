import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import type { CrawlSettings } from '../config';
import { defaultSelection, type PathCandidate } from '../core/sections';
import { DisallowedPanel, ErrorLine, KeyHints, Panel } from './components';
import { clamp, windowAround } from './format';
import { useBreakpoint, useContentRows } from './hooks';
import { symbol, theme } from './theme';

interface Props {
  candidates: PathCandidate[];
  disallowed: string[];
  settings: CrawlSettings;
  /** Called with the settings as they are adjusted, so the footer chips can follow. */
  onDraft?: (settings: CrawlSettings | null) => void;
  /** Error from the state machine, e.g. nothing selected. */
  error: string | null;
  onStart: (selected: string[], settings: CrawlSettings) => void;
  onBack: () => void;
  onQuit: () => void;
}

const PAGE_STEPS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

function stepPages(current: number, direction: 1 | -1): number {
  if (direction === 1) return PAGE_STEPS.find((step) => step > current) ?? current;
  return [...PAGE_STEPS].reverse().find((step) => step < current) ?? current;
}

function describe(candidate: PathCandidate): string {
  const links = candidate.linkCount === 1 ? '1 link' : `${candidate.linkCount} links`;
  switch (candidate.source) {
    case 'site':
      return 'entire site';
    case 'input':
      return `your URL ${symbol.bullet} ${links}`;
    case 'robots':
      return `Allow rule ${symbol.bullet} ${links}`;
    case 'discovered':
      return links;
  }
}

export function PathSelector({ candidates, disallowed, settings, error, onDraft, onStart, onBack, onQuit }: Props) {
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(defaultSelection(candidates)));
  const [draft, setDraft] = useState<CrawlSettings>(settings);
  const { tier } = useBreakpoint();
  const content = useContentRows();
  const stacked = tier === 'narrow';
  // The heading, the legend and their gaps take 4 rows (2 more with an error); a panel needs 3 for its
  // border and title plus 2 for the scroll indicators. Stacked panels share what is left.
  const fixed = 4 + (error ? 2 : 0);
  const rows = clamp(stacked ? Math.floor((content - fixed - 10) / 2) : content - fixed - 5, 1, 14);

  useEffect(() => {
    onDraft?.(draft);
    return () => onDraft?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  // Disallowed paths live in their own locked panel, so the cursor can only ever land on allowed ones.
  useInput((input, key) => {
    if (key.ctrl || key.meta) return;

    if (key.upArrow || input === 'k') setCursor((c) => (c - 1 + candidates.length) % candidates.length);
    else if (key.downArrow || input === 'j') setCursor((c) => (c + 1) % candidates.length);
    else if (input === ' ') {
      const pattern = candidates[cursor]?.pattern;
      if (pattern === undefined) return;
      setSelected((current) => {
        const next = new Set(current);
        if (!next.delete(pattern)) next.add(pattern);
        return next;
      });
    } else if (input === 'a') setSelected(new Set(candidates.map((c) => c.pattern)));
    else if (input === 'n') setSelected(new Set());
    else if (input === 'c') setDraft((s) => ({ ...s, csv: !s.csv }));
    else if (input === 'd') setDraft((s) => ({ ...s, maxDepth: Math.max(0, s.maxDepth - 1) }));
    else if (input === 'D') setDraft((s) => ({ ...s, maxDepth: Math.min(50, s.maxDepth + 1) }));
    else if (input === 'p') setDraft((s) => ({ ...s, maxPages: stepPages(s.maxPages, -1) }));
    else if (input === 'P') setDraft((s) => ({ ...s, maxPages: stepPages(s.maxPages, 1) }));
    else if (key.return) {
      onStart(
        candidates.filter((c) => selected.has(c.pattern)).map((c) => c.pattern),
        draft,
      );
    } else if (key.escape || input === 'b') onBack();
    else if (input === 'q') onQuit();
  });

  const { start, end } = windowAround(candidates.length, cursor, rows);

  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold>Choose what to crawl.</Text>
        <Text color={theme.muted}> Only links under the selected paths are followed.</Text>
      </Text>

      <Box marginTop={1} columnGap={1} flexDirection={stacked ? 'column' : 'row'}>
        <Panel
          title="Allowed"
          tint={theme.success}
          focused
          share={!stacked}
          meta={<Text color={theme.muted}>{`${symbol.bullet} ${selected.size} of ${candidates.length} selected`}</Text>}
        >
          {start > 0 && (
            <Text color={theme.muted}>
              {'  '}
              {symbol.up} {start} more
            </Text>
          )}
          {candidates.slice(start, end).map((candidate, i) => {
            const active = start + i === cursor;
            const checked = selected.has(candidate.pattern);
            return (
              <Text key={candidate.pattern} wrap="truncate-end">
                <Text color={theme.accent} bold>
                  {active ? `${symbol.pointer} ` : '  '}
                </Text>
                <Text color={checked ? theme.success : theme.muted}>{checked ? symbol.dot : symbol.ring} </Text>
                <Text bold={active} color={checked ? theme.success : undefined}>
                  {candidate.pattern}
                </Text>
                <Text color={theme.muted}> {describe(candidate)}</Text>
              </Text>
            );
          })}
          {end < candidates.length && (
            <Text color={theme.muted}>
              {'  '}
              {symbol.down} {candidates.length - end} more
            </Text>
          )}
        </Panel>
        <DisallowedPanel patterns={disallowed} maxRows={rows} share={!stacked} />
      </Box>

      {/* The values these keys change are shown in the chips under the input box. */}
      <Box paddingX={1} marginTop={1}>
        <KeyHints hints={[['d/D', 'depth'], ['p/P', 'max pages'], ['c', 'CSV export']]} />
      </Box>

      {error && (
        <Box marginTop={1}>
          <ErrorLine message={error} />
        </Box>
      )}
    </Box>
  );
}
