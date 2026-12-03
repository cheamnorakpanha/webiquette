/**
 * Whether the terminal can be trusted to draw box-drawing and symbol glyphs.
 * Modern terminals can; the legacy Windows console and the Linux virtual
 * console cannot, so they get ASCII instead.
 */
export function detectUnicode(env: Record<string, string | undefined>, platform: string): boolean {
  if (env.WEBIQUETTE_ASCII) return false;
  if (platform !== 'win32') return env.TERM !== 'linux';
  return Boolean(
    env.WT_SESSION || // Windows Terminal
      env.TERMINUS_SUBLIME ||
      env.ConEmuTask === '{cmd::Cmder}' ||
      env.TERM_PROGRAM === 'Terminus-Sublime' ||
      env.TERM_PROGRAM === 'vscode' ||
      env.TERM === 'xterm-256color' ||
      env.TERM === 'alacritty' ||
      env.TERMINAL_EMULATOR === 'JetBrains-JediTerm',
  );
}

export const unicode = detectUnicode(process.env, process.platform);

const UNICODE = {
  check: '✔',
  cross: '✖',
  arrow: '→',
  dot: '●',
  ring: '○',
  bullet: '·',
  pointer: '❯',
  /** Hangs a result under the action that produced it. */
  result: '⎿',
  lock: '⊘',
  barFull: '█',
  barEmpty: '░',
  up: '↑',
  down: '↓',
  ellipsis: '…',
  spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
};

const ASCII: typeof UNICODE = {
  check: '+',
  cross: 'x',
  arrow: '->',
  dot: '*',
  ring: 'o',
  bullet: '-',
  pointer: '>',
  result: '`-',
  lock: 'x',
  barFull: '#',
  barEmpty: '-',
  up: '^',
  down: 'v',
  ellipsis: '...',
  spinner: ['-', '\\', '|', '/'],
};

/** Symbols for this terminal: Unicode where supported, ASCII otherwise. */
export const symbol = unicode ? UNICODE : ASCII;
