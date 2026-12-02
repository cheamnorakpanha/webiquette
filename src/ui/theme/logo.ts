/**
 * Brand artwork as constants. Every wordmark size was pre-rendered with figlet
 * (`bun run scripts/render-logo.ts`) and pasted here; nothing is generated
 * when the app runs.
 */

export type WordmarkSize = 'xxl' | 'xl' | 'lg' | 'md' | 'sm' | 'xs';

export interface Wordmark {
  /** Columns the widest row occupies. */
  width: number;
  /** Number of rows. */
  height: number;
  /** Every row has trailing whitespace trimmed and is then padded to exactly `width` columns. */
  rows: readonly string[];
}

/** The wordmark from largest to smallest. `xs` is plain text and fits anywhere. */
export const WORDMARKS: Record<WordmarkSize, Wordmark> = {
  // figlet "Big Mono 12"
  xxl: {
    width: 99,
    height: 14,
    rows: [
      "██      ██ ████████  ██████▒    ██████    ░████░   ██    ██  ████████  ████████  ████████  ████████",
      "██░    ░██ ████████  ███████▓   ██████    ██████   ██    ██  ████████  ████████  ████████  ████████",
      "██▒    ▒██ ██        ██   ▒██     ██     ▒██  ██▒  ██    ██  ██           ██        ██     ██      ",
      "▓█▒ ██ ▒█▓ ██        ██    ██     ██     ██▒  ▒██  ██    ██  ██           ██        ██     ██      ",
      "▒█▓░██ ██▒ ██        ██   ▒██     ██     ██    ██  ██    ██  ██           ██        ██     ██      ",
      "▒██░██░██▒ ███████   ███████░     ██     ██    ██  ██    ██  ███████      ██        ██     ███████ ",
      "░██▒██▒██░ ███████   ███████░     ██     ██    ██  ██    ██  ███████      ██        ██     ███████ ",
      " ██▓▓▓▓██░ ██        ██   ▒██     ██     ██    ██  ██    ██  ██           ██        ██     ██      ",
      " ███▒▒███  ██        ██    ██     ██     ██▒  ▒██  ██    ██  ██           ██        ██     ██      ",
      " ███░░███  ██        ██   ▒██     ██     ▒██  ██▓  ██▓  ▓██  ██           ██        ██     ██      ",
      " ███  ███  ████████  ████████   ██████    ██████░  ▒██████▒  ████████     ██        ██     ████████",
      " ▓██  ███  ████████  ██████▓    ██████    ░█████    ▒████▒   ████████     ██        ██     ████████",
      "                                             ░██▒                                                  ",
      "                                              ░█                                                   ",
    ],
  },
  // figlet "Mono 12"
  xl: {
    width: 99,
    height: 8,
    rows: [
      "▄▄      ▄▄ ▄▄▄▄▄▄▄▄  ▄▄▄▄▄▄     ▄▄▄▄▄▄     ▄▄▄▄    ▄▄    ▄▄  ▄▄▄▄▄▄▄▄  ▄▄▄▄▄▄▄▄  ▄▄▄▄▄▄▄▄  ▄▄▄▄▄▄▄▄",
      "██      ██ ██▀▀▀▀▀▀  ██▀▀▀▀██   ▀▀██▀▀    ██▀▀██   ██    ██  ██▀▀▀▀▀▀  ▀▀▀██▀▀▀  ▀▀▀██▀▀▀  ██▀▀▀▀▀▀",
      "▀█▄ ██ ▄█▀ ██        ██    ██     ██     ██    ██  ██    ██  ██           ██        ██     ██      ",
      " ██ ██ ██  ███████   ███████      ██     ██    ██  ██    ██  ███████      ██        ██     ███████ ",
      " ███▀▀███  ██        ██    ██     ██     ██    ██  ██    ██  ██           ██        ██     ██      ",
      " ███  ███  ██▄▄▄▄▄▄  ██▄▄▄▄██   ▄▄██▄▄    ██▄▄██▀  ▀██▄▄██▀  ██▄▄▄▄▄▄     ██        ██     ██▄▄▄▄▄▄",
      " ▀▀▀  ▀▀▀  ▀▀▀▀▀▀▀▀  ▀▀▀▀▀▀▀    ▀▀▀▀▀▀     ▀▀▀██     ▀▀▀▀    ▀▀▀▀▀▀▀▀     ▀▀        ▀▀     ▀▀▀▀▀▀▀▀",
      "                                               ▀                                                   ",
    ],
  },
  // figlet "ANSI Shadow"
  lg: {
    width: 81,
    height: 6,
    rows: [
      "██╗    ██╗███████╗██████╗ ██╗ ██████╗ ██╗   ██╗███████╗████████╗████████╗███████╗",
      "██║    ██║██╔════╝██╔══██╗██║██╔═══██╗██║   ██║██╔════╝╚══██╔══╝╚══██╔══╝██╔════╝",
      "██║ █╗ ██║█████╗  ██████╔╝██║██║   ██║██║   ██║█████╗     ██║      ██║   █████╗  ",
      "██║███╗██║██╔══╝  ██╔══██╗██║██║▄▄ ██║██║   ██║██╔══╝     ██║      ██║   ██╔══╝  ",
      "╚███╔███╔╝███████╗██████╔╝██║╚██████╔╝╚██████╔╝███████╗   ██║      ██║   ███████╗",
      " ╚══╝╚══╝ ╚══════╝╚═════╝ ╚═╝ ╚══▀▀═╝  ╚═════╝ ╚══════╝   ╚═╝      ╚═╝   ╚══════╝",
    ],
  },
  // figlet "ANSI Compact"
  md: {
    width: 69,
    height: 4,
    rows: [
      "██     ██ ██████ █████▄ ██ ▄█████▄ ██  ██ ██████ ██████ ██████ ██████",
      "██ ▄█▄ ██ ██▄▄   ██▄▄██ ██ ██ ▄ ██ ██  ██ ██▄▄     ██     ██   ██▄▄  ",
      " ▀██▀██▀  ██▄▄▄▄ ██▄▄█▀ ██ ▀█████▀ ▀████▀ ██▄▄▄▄   ██     ██   ██▄▄▄▄",
      "                                ▀▀                                   ",
    ],
  },
  // figlet "Calvin S"
  sm: {
    width: 29,
    height: 3,
    rows: [
      "╦ ╦╔═╗╔╗ ╦╔═╗ ╦ ╦╔═╗╔╦╗╔╦╗╔═╗",
      "║║║║╣ ╠╩╗║║═╬╗║ ║║╣  ║  ║ ║╣ ",
      "╚╩╝╚═╝╚═╝╩╚═╝╚╚═╝╚═╝ ╩  ╩ ╚═╝",
    ],
  },
  // Plain text, for narrow or ASCII-only terminals.
  xs: {
    width: 19,
    height: 1,
    rows: ['W E B I Q U E T T E'],
  },
};

/** Sizes in the order they are tried: biggest first. */
export const WORDMARK_SIZES: readonly WordmarkSize[] = ['xxl', 'xl', 'lg', 'md', 'sm', 'xs'];

/** Small spider that sits beside the wordmark in the compact header. */
export const SPIDER_GLYPH = '/\\oo/\\';

export const TAGLINE = 'The scraper that asks first.';
