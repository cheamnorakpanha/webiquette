import { useStdout } from 'ink';
import { createContext, useContext, useEffect, useState } from 'react';
import { SHORT_ROWS, tierFor, type Tier } from './layout';
import { symbol } from './theme';

export interface TerminalSize {
  columns: number;
  rows: number;
}

interface Sized {
  columns?: number;
  rows?: number;
}

/** The terminal's size in cells. Re-renders the calling component on every resize. */
export function useTerminalSize(): TerminalSize {
  const { stdout } = useStdout();
  const read = (): TerminalSize => {
    const { columns, rows } = stdout as Sized;
    return { columns: columns || 80, rows: rows || 24 };
  };
  const [size, setSize] = useState(read);

  useEffect(() => {
    const onResize = () => setSize(read());
    stdout.on('resize', onResize);
    // Catch a resize that happened between the first render and this effect.
    onResize();
    return () => {
      stdout.off('resize', onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stdout]);

  return size;
}

export interface Breakpoint extends TerminalSize {
  tier: Tier;
  /** Fewer than 24 rows: optional parts are hidden. */
  short: boolean;
}

/** The terminal size plus the layout tier it falls in. */
export function useBreakpoint(): Breakpoint {
  const size = useTerminalSize();
  return { ...size, tier: tierFor(size.columns), short: size.rows < SHORT_ROWS };
}

/** Rows the content zone currently has. Provided by <AppShell>. */
export const ContentRowsContext = createContext(12);

/** How many rows a screen may fill before it would be clipped. */
export function useContentRows(): number {
  return useContext(ContentRowsContext);
}

/** A spinner frame that advances on its own; only the calling component re-renders. */
export function useSpinnerFrame(): string {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame((n) => (n + 1) % symbol.spinner.length), 100);
    return () => clearInterval(timer);
  }, []);
  return symbol.spinner[frame] ?? '';
}

/** Milliseconds since `since`, refreshed about once a second. */
export function useElapsed(since: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, now - since);
}
