#!/usr/bin/env bun
import { render } from 'ink';
import { HELP_TEXT, VERSION, parseCli } from './config';
import { App } from './ui/App';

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

// exitOnCtrlC is off so the app can stop the crawl and save before leaving.
const app = render(
  <App
    config={cli.config}
    onExitCode={(code) => {
      exitCode = code;
    }}
  />,
  { exitOnCtrlC: false },
);

await app.waitUntilExit();
// Pending timers or sockets from an aborted crawl must not keep the process alive.
process.exit(exitCode);
