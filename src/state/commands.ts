import type { CrawlSettings } from '../config';

/** What the prompt understands. Anything that does not start with `/` is treated as a URL. */
export type Command =
  | { kind: 'empty' }
  | { kind: 'scrape'; url: string }
  | { kind: 'help' }
  | { kind: 'settings' }
  | { kind: 'set'; patch: Partial<CrawlSettings>; message: string }
  | { kind: 'about' }
  | { kind: 'clear' }
  | { kind: 'quit' }
  | { kind: 'error'; message: string };

export interface CommandInfo {
  name: string;
  usage: string;
  description: string;
  /** True when the command is useless without an argument. */
  needsArgs?: boolean;
  /** Values offered by Tab after the command name. */
  args?: string[];
}

interface NumericSetting {
  field: 'maxDepth' | 'maxPages' | 'concurrency' | 'delayMs' | 'timeoutMs' | 'maxRetries';
  label: string;
  min: number;
  max: number;
}

export const NUMERIC_SETTINGS: Record<string, NumericSetting> = {
  depth: { field: 'maxDepth', label: 'Depth', min: 0, max: 50 },
  pages: { field: 'maxPages', label: 'Max pages', min: 1, max: 100_000 },
  workers: { field: 'concurrency', label: 'Workers', min: 1, max: 16 },
  delay: { field: 'delayMs', label: 'Delay (ms)', min: 0, max: 600_000 },
  timeout: { field: 'timeoutMs', label: 'Timeout (ms)', min: 1_000, max: 600_000 },
  retries: { field: 'maxRetries', label: 'Retries', min: 0, max: 10 },
};

export const COMMANDS: CommandInfo[] = [
  { name: '/help', usage: '/help', description: 'Show this list' },
  { name: '/scrape', usage: '/scrape <url>', description: 'Read robots.txt, then choose what to crawl (or just paste a URL)', needsArgs: true },
  { name: '/settings', usage: '/settings', description: 'Show the current crawl settings' },
  { name: '/set', usage: '/set <name> <number>', description: `Change a setting: ${Object.keys(NUMERIC_SETTINGS).join(', ')}`, args: Object.keys(NUMERIC_SETTINGS), needsArgs: true },
  { name: '/csv', usage: '/csv [on|off]', description: 'Also export results.csv', args: ['on', 'off'] },
  { name: '/sitemap', usage: '/sitemap [on|off]', description: "Also crawl pages listed in the site's sitemaps", args: ['on', 'off'] },
  { name: '/render', usage: '/render [on|off]', description: 'Run JavaScript on each page (needs Chrome, Edge or Chromium)', args: ['on', 'off'] },
  { name: '/about', usage: '/about', description: 'What Webiquette is and how it behaves' },
  { name: '/clear', usage: '/clear', description: 'Clear the screen' },
  { name: '/quit', usage: '/quit', description: 'Leave Webiquette' },
];

const SWITCHES = {
  '/csv': { field: 'csv', label: 'CSV export' },
  '/sitemap': { field: 'sitemaps', label: 'Reading sitemaps' },
  '/render': { field: 'render', label: 'Running JavaScript' },
} as const;

const ALIASES: Record<string, string> = { '/exit': '/quit', '/q': '/quit', '/?': '/help', '/crawl': '/scrape', '/cls': '/clear' };

/** Turn one line from the prompt into a command. Never throws. */
export function parseCommand(line: string, settings: CrawlSettings): Command {
  const trimmed = line.trim();
  if (!trimmed) return { kind: 'empty' };
  if (!trimmed.startsWith('/')) return { kind: 'scrape', url: trimmed };

  const [rawName = '', ...args] = trimmed.split(/\s+/);
  const name = ALIASES[rawName.toLowerCase()] ?? rawName.toLowerCase();

  switch (name) {
    case '/help':
      return { kind: 'help' };
    case '/settings':
      return { kind: 'settings' };
    case '/about':
      return { kind: 'about' };
    case '/clear':
      return { kind: 'clear' };
    case '/quit':
      return { kind: 'quit' };

    case '/scrape': {
      const url = args.join(' ');
      return url ? { kind: 'scrape', url } : { kind: 'error', message: 'Usage: /scrape <url>' };
    }

    case '/csv':
    case '/sitemap':
    case '/render': {
      const { field, label } = SWITCHES[name];
      const value = args[0]?.toLowerCase();
      if (value !== undefined && value !== 'on' && value !== 'off') {
        return { kind: 'error', message: `Usage: ${name} [on|off]` };
      }
      const on = value === undefined ? !settings[field] : value === 'on';
      return { kind: 'set', patch: { [field]: on }, message: `${label} is ${on ? 'on' : 'off'}` };
    }

    case '/set': {
      const [key = '', rawValue] = args;
      const setting = NUMERIC_SETTINGS[key.toLowerCase()];
      if (!setting || rawValue === undefined) {
        return { kind: 'error', message: `Usage: /set <${Object.keys(NUMERIC_SETTINGS).join('|')}> <number>` };
      }
      const value = Number(rawValue);
      if (!Number.isInteger(value) || value < setting.min || value > setting.max) {
        return {
          kind: 'error',
          message: `${setting.label} must be a whole number from ${setting.min} to ${setting.max}`,
        };
      }
      return { kind: 'set', patch: { [setting.field]: value }, message: `${setting.label} set to ${value}` };
    }

    default:
      return { kind: 'error', message: `Unknown command ${rawName}. Type /help to see what is available.` };
  }
}

function commonPrefix(values: string[]): string {
  let prefix = values[0] ?? '';
  for (const value of values) {
    while (!value.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

export interface Completion {
  /** The line after pressing Tab (unchanged when nothing matches). */
  line: string;
  /** Every candidate for the word being typed. */
  options: string[];
}

/** Commands whose name starts with what has been typed; empty once an argument is being typed. */
export function matchingCommands(line: string): CommandInfo[] {
  if (!line.startsWith('/') || line.includes(' ')) return [];
  return COMMANDS.filter((command) => command.name.startsWith(line.toLowerCase()));
}

/** Tab completion for command names and their fixed arguments. */
export function complete(line: string): Completion {
  if (!line.startsWith('/')) return { line, options: [] };

  const space = line.indexOf(' ');
  if (space === -1) {
    const options = COMMANDS.map((c) => c.name).filter((name) => name.startsWith(line.toLowerCase()));
    if (options.length === 0) return { line, options };
    if (options.length === 1) {
      const only = COMMANDS.find((c) => c.name === options[0]);
      return { line: `${options[0]}${only?.usage.includes(' ') ? ' ' : ''}`, options };
    }
    return { line: commonPrefix(options), options };
  }

  const name = line.slice(0, space).toLowerCase();
  const rest = line.slice(space + 1);
  const command = COMMANDS.find((c) => c.name === name);
  // Only the first argument has a fixed set of values.
  if (!command?.args || rest.includes(' ')) return { line, options: [] };

  const options = command.args.filter((arg) => arg.startsWith(rest.toLowerCase()));
  if (options.length === 0) return { line, options };
  const filled = options.length === 1 ? `${options[0]}${name === '/set' ? ' ' : ''}` : commonPrefix(options);
  return { line: `${name} ${filled}`, options };
}

/** Dimmed text shown after the cursor: the rest of the first match. */
export function suggestion(line: string): string {
  if (!line.startsWith('/') || line.length < 2) return '';
  const { options } = complete(line);
  const first = options[0];
  if (!first) return '';
  const word = line.slice(line.lastIndexOf(' ') + 1).toLowerCase();
  return first.startsWith(word) ? first.slice(word.length) : '';
}
