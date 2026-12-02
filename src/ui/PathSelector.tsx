import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import type { CrawlSettings } from '../config';
import { defaultSelection, type PathCandidate } from '../core/sections';
import { DisallowedColumn, ErrorLine, useTerminalRows } from './components';
import { clamp, formatDelay, windowAround } from './format';

interface Props {
  candidates: PathCandidate[];
  disallowed: string[];
  settings: CrawlSettings;
  /** Delay between requests after Crawl-delay is applied. */
  delayMs: number;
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
      return `your URL · ${links}`;
    case 'robots':
      return `Allow rule · ${links}`;
    case 'discovered':
      return links;
  }
}

export function PathSelector({ candidates, disallowed, settings, delayMs, error, onStart, onBack, onQuit }: Props) {
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(defaultSelection(candidates)));
  const [draft, setDraft] = useState<CrawlSettings>(settings);
  const rows = clamp(useTerminalRows() - 15, 4, 16);

  // Disallowed paths live in their own read-only column, so the cursor can only ever land on allowed ones.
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
      <Text>Choose what to crawl. Only links under the selected paths are followed.</Text>

      <Box marginTop={1} gap={1}>
        <Box flexDirection="column" flexGrow={1} flexBasis={0} borderStyle="round" borderColor="green" paddingX={1}>
          <Text>
            <Text bold color="green">
              Allowed
            </Text>
            <Text dimColor>
              {' '}
              · {selected.size} of {candidates.length} selected
            </Text>
          </Text>
          {start > 0 && <Text dimColor>  ↑ {start} more</Text>}
          {candidates.slice(start, end).map((candidate, i) => {
            const active = start + i === cursor;
            const checked = selected.has(candidate.pattern);
            return (
              <Text key={candidate.pattern} wrap="truncate-end">
                <Text color="cyan">{active ? '› ' : '  '}</Text>
                <Text color={checked ? 'green' : undefined} bold={active}>
                  {checked ? '[x]' : '[ ]'} {candidate.pattern}
                </Text>
                <Text dimColor> {describe(candidate)}</Text>
              </Text>
            );
          })}
          {end < candidates.length && <Text dimColor>  ↓ {candidates.length - end} more</Text>}
        </Box>
        <DisallowedColumn patterns={disallowed} maxRows={rows} />
      </Box>

      <Box marginTop={1} flexDirection="column">
        <Text>
          <Text dimColor>Depth </Text>
          <Text bold>{draft.maxDepth}</Text>
          <Text dimColor> (d/D) · Max pages </Text>
          <Text bold>{draft.maxPages}</Text>
          <Text dimColor> (p/P) · CSV export </Text>
          <Text bold color={draft.csv ? 'green' : undefined}>
            {draft.csv ? 'on' : 'off'}
          </Text>
          <Text dimColor> (c)</Text>
        </Text>
        <Text dimColor>
          {draft.concurrency} workers · {formatDelay(delayMs)} between requests · JSON is always saved
        </Text>
      </Box>

      {error && (
        <Box marginTop={1}>
          <ErrorLine message={error} />
        </Box>
      )}
    </Box>
  );
}
