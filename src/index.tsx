#!/usr/bin/env bun
import { render } from 'ink';
import { HELP_TEXT, VERSION, parseCli } from './config';
import type { SavedOutput } from './core/storage';
import { App } from './ui/App';
import { guardTerminal } from './ui/terminal';

const cli = parseCli(process.argv.slice(2));

if (cli.kind === 'help') {
  console.log(HELP_TEXT);
  process.exit(0);
}
if (cli.kind === 'version') {
  console.log(VERSION);
  process.exit(0);
}
if (cli.kind === 'error') {
  console.error(`webiquette: ${cli.message}\n\nRun with --help to see the options.`);
  process.exit(2);
}
if (!process.stdin.isTTY) {
  console.error('webiquette: this is an interactive app and needs a terminal (stdin is not a TTY).');
  process.exit(1);
}

let exitCode = 0;
const saved: SavedOutput[] = [];
const mouse = cli.config.mouse !== false && process.stdout.isTTY === true;

// Put the terminal back on a crash or a signal, not only on a clean exit.
const terminal = guardTerminal(process.stdout, { mouse });

const app = render(
  <App
    config={cli.config}
    onExitCode={(code) => {
      exitCode = code;
    }}
    onSaved={(output) => saved.push(output)}
  />,
  {
    // Off so the app can stop the crawl and save before leaving.
    exitOnCtrlC: false,
    // Full-screen: the app owns the alternate screen and the user's scrollback is left alone.
    alternateScreen: true,
  },
);

await app.waitUntilExit();
terminal.restored();

// The alternate screen is gone once the app closes, so repeat where the results went.
for (const output of saved) {
  console.log(`webiquette: ${output.pageCount} pages saved to ${output.dir}`);
}

// Pending timers or sockets from an aborted crawl must not keep the process alive.
process.exit(exitCode);
