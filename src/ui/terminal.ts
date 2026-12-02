import { DISABLE_MOUSE } from './mouse';

/**
 * Terminal state the app changes while it runs, and how to put it back.
 *
 * Ink switches to the alternate screen (`ESC[?1049h`) when it starts and back
 * when it unmounts, so the user's scrollback is untouched. That covers a
 * normal exit. This module covers the abnormal ones: an uncaught error or a
 * signal must not leave the user on a blank alternate screen with no cursor
 * and a terminal that still reports mouse clicks.
 */
const LEAVE_ALTERNATE_SCREEN = '\u001B[?1049l';
const SHOW_CURSOR = '\u001B[?25h';

interface Guard {
  /** Call once Ink has unmounted and restored the screen itself. */
  restored: () => void;
}

export function guardTerminal(stdout: NodeJS.WriteStream, options: { mouse: boolean }): Guard {
  let pending = true;

  const restore = () => {
    if (!pending) return;
    pending = false;
    // Leaving the alternate screen twice would move the cursor back over later output, hence the flag.
    stdout.write(`${options.mouse ? DISABLE_MOUSE : ''}${LEAVE_ALTERNATE_SCREEN}${SHOW_CURSOR}`);
  };

  const crash = (error: unknown) => {
    restore();
    console.error(error instanceof Error ? (error.stack ?? error.message) : error);
    process.exit(1);
  };

  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  process.on('SIGHUP', () => {
    restore();
    process.exit(129);
  });
  // Last line of defence: runs however the process ends.
  process.on('exit', restore);

  return {
    restored: () => {
      if (pending && options.mouse) stdout.write(DISABLE_MOUSE);
      pending = false;
    },
  };
}
