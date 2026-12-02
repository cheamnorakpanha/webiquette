import { Box, measureElement, useStdin, useStdout, type DOMElement } from 'ink';
import { createContext, useContext, useEffect, useRef, type ReactNode, type RefObject } from 'react';

/**
 * Mouse clicks for Ink.
 *
 * The terminal is asked to report button presses (SGR mode 1006). Each press
 * arrives on stdin as `ESC [ < button ; column ; row M`; Ink ignores those
 * sequences as keys, so they are read here and matched against the on-screen
 * rectangle of every mounted <Clickable>.
 *
 * Rectangles are measured in Ink's layout coordinates, which equal screen
 * coordinates only while the app is drawn from the top-left corner. That is
 * why the app runs in the alternate screen whenever the mouse is on.
 */

const ENABLE_MOUSE = '\u001B[?1000h\u001B[?1006h';
export const DISABLE_MOUSE = '\u001B[?1006l\u001B[?1000l';

// Matches with or without the leading ESC, so it works on raw and on pre-parsed chunks.
const MOUSE_EVENT = /\[<(\d+);(\d+);(\d+)([Mm])/g;

interface Target {
  ref: RefObject<DOMElement | null>;
  onClick: RefObject<() => void>;
}

const MouseContext = createContext<Set<Target> | null>(null);

/** Left-button presses in a chunk of terminal input, as 0-based screen cells. */
export function parseClicks(chunk: string): Array<{ x: number; y: number }> {
  const clicks: Array<{ x: number; y: number }> = [];
  for (const match of chunk.matchAll(MOUSE_EVENT)) {
    const button = Number(match[1]);
    // Bits 0-1: which button (0 = left). Bit 5: motion. Bit 6: wheel. `M` = press, `m` = release.
    const isLeftPress = match[4] === 'M' && (button & 0b11) === 0 && (button & 0b1100000) === 0;
    if (isLeftPress) clicks.push({ x: Number(match[2]) - 1, y: Number(match[3]) - 1 });
  }
  return clicks;
}

interface ProviderProps {
  /** Listen for clicks. */
  enabled: boolean;
  children: ReactNode;
}

export function MouseProvider({ enabled, children }: ProviderProps) {
  const { stdin } = useStdin();
  const { stdout } = useStdout();
  const targets = useRef(new Set<Target>()).current;

  useEffect(() => {
    if (!enabled) return;
    // Only a real terminal understands the mode switch; elsewhere it would just be noise in the output.
    const isTerminal = (stdout as { isTTY?: boolean }).isTTY === true;
    if (isTerminal) stdout.write(ENABLE_MOUSE);

    const onData = (chunk: Buffer | string) => {
      for (const { x, y } of parseClicks(String(chunk))) {
        for (const target of targets) {
          const element = target.ref.current;
          if (!element) continue;
          const box = measureElement(element);
          if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) {
            target.onClick.current();
            break;
          }
        }
      }
    };
    stdin.on('data', onData);

    return () => {
      stdin.off('data', onData);
      if (isTerminal) stdout.write(DISABLE_MOUSE);
    };
  }, [enabled, stdin, stdout, targets]);

  return <MouseContext.Provider value={enabled ? targets : null}>{children}</MouseContext.Provider>;
}

/** True when clicks are being listened for, so components can show that something is clickable. */
export function useMouseEnabled(): boolean {
  return useContext(MouseContext) !== null;
}

/** A region that runs `onClick` when it is clicked. Renders as a plain box when the mouse is off. */
export function Clickable({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  const targets = useContext(MouseContext);
  const ref = useRef<DOMElement>(null);
  const handler = useRef(onClick);
  handler.current = onClick;

  useEffect(() => {
    if (!targets) return;
    const target: Target = { ref, onClick: handler };
    targets.add(target);
    return () => {
      targets.delete(target);
    };
  }, [targets]);

  return (
    <Box ref={ref} flexShrink={0}>
      {children}
    </Box>
  );
}
