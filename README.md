# Webiquette

A terminal UI web scraper that reads a site's `robots.txt` before it crawls, shows you what is allowed, and only fetches what you select. Built with TypeScript, Bun, React and Ink.

![The Webiquette welcome screen: the wordmark, two info panels and the input box](docs/welcome.svg)

## Requirements

- A recent [Bun](https://bun.sh) (developed and tested with 1.4.5)
- A real terminal (the app is interactive and needs a TTY)

## Setup

```sh
bun install
bun link        # registers the `webiquette` command
webiquette
```

You can also pass the URL and options up front:

```sh
webiquette https://example.com --depth 2 --max-pages 50 --csv
```

`bun link` points the command at this folder, so code changes take effect immediately. It installs into Bun's global bin folder (`~/.bun/bin`), which must be on your `PATH` together with `bun` itself. Without linking, `bun run start` from the project folder does the same thing. To remove the command, run `bun unlink` here.

## How it works

1. **URL**: paste or type an address. The scheme is optional (`https` is assumed); the host is lowercased, the fragment and default port are dropped, and a root path is added.
2. **robots.txt**: the app fetches `/robots.txt` and shows two columns, allowed paths in green and disallowed paths in red (labelled "Coming soon"), plus `Crawl-delay` and `Sitemap` entries.
3. **Select**: tick the paths to crawl. Disallowed paths are listed but cannot be selected.
4. **Crawl**: live counts of queued, in-progress, done and failed pages, the URLs being fetched, and elapsed time.
5. **Results**: files are written to `~/Downloads/<domain>_<YYYY-MM-DD_HH-mm-ss>/` (on Windows, `C:\Users\<name>\Downloads\...`).

### The prompt

Webiquette runs full-screen, like `vim` or `htop`, and gives your terminal back as it was when you leave. The wordmark is at the top, the active screen in the middle, and the input box pinned to the bottom. Paste a URL to start, or type `/` to open the command menu: `↑`/`↓` pick a command, `Enter` runs it, `Tab` fills it in. Everything you type and everything that comes back stays in the transcript above the box. The command menu and the shortcuts (`?` on an empty line) open upward from the box, which never moves. The current crawl settings are shown as chips under the box, and a check or cross at the end of the box shows whether what you typed is a usable URL.

| Command | What it does |
| --- | --- |
| `<url>` or `/scrape <url>` | Read robots.txt, then choose what to crawl |
| `/settings` | Show the current crawl settings |
| `/set <name> <number>` | Change `depth`, `pages`, `workers`, `delay`, `timeout` or `retries` |
| `/csv [on\|off]` | Also export `results.csv` |
| `/help`, `/about`, `/clear`, `/quit` | Help, background, clear the screen, leave |

### Keys

| Screen | Keys |
| --- | --- |
| Prompt | `enter` run, `/` command menu, `tab` complete, `↑`/`↓` history, `?` shortcuts, `ctrl+u` clear, `ctrl+b` back, `ctrl+c` quit |
| Reading robots.txt | `ctrl+b` cancel |
| robots.txt | `enter` continue, `b` back, `q` quit |
| Select | `↑`/`↓` move, `space` toggle, `a` all, `n` none, `d`/`D` depth −/+, `p`/`P` max pages −/+, `c` CSV on/off, `enter` start, `b` back |
| Crawl | `ctrl+c` stop and save what was collected (press again to quit without saving) |
| Results | `n` new crawl, `q` quit |

### Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `-c, --concurrency <n>` | 3 | Parallel workers |
| `-d, --depth <n>` | 3 | Link hops from the starting pages |
| `-m, --max-pages <n>` | 100 | Maximum pages fetched per crawl |
| `--delay <ms>` | 500 | Minimum gap between requests; `Crawl-delay` wins when larger |
| `--timeout <ms>` | 15000 | Per-request timeout |
| `--retries <n>` | 3 | Retries on 429, 5xx and network errors |
| `--csv` | off | Also write `results.csv` |
| `--no-mouse` | off | Keyboard only: do not listen for mouse clicks |
| `-o, --out <dir>` | `~/Downloads` | Base output directory |
| `--user-agent <ua>` | `Webiquette/<version> (...)` | User-Agent header; `WEBIQUETTE_UA` also works |

Set a User-Agent that includes a contact address or URL when you crawl sites you do not own, so the operator can reach you.

### Mouse

The underlined hints at the bottom of each screen (back, quit, shortcuts, commands, choose paths, new crawl) can be clicked as well as typed. While Webiquette runs, the terminal sends clicks to the app, so selecting text with the mouse needs `Shift`+drag in most terminals. Run with `--no-mouse` to turn clicks off.

Because the screen is restored on exit, Webiquette prints where the results were saved after it closes.

### Terminal support

The layout fills the window and re-flows when you resize it:

- **Welcome screen**: the wordmark, tagline and two info panels form one block, centred both ways in the space above the input box.
- **Wordmark**: the largest of six pre-rendered sizes that fits (the two biggest are figlet's "Bloody", at normal and double size), with at least 4 columns of margin and room for the rest of the block.
- **Welcome panels**: side by side from 80 columns, stacked below that, and never wider than 100 columns together. They are hidden under 24 rows; under 15 rows only the one-line wordmark is shown.
- **Footer**: the input box is always full width; the chips wrap on narrow terminals, and the key-hint line is dropped under 20 rows.
- **Long lists**: paths, the transcript and the crawl log show a window sized to the space, with a marker for what is above or below.

Other fallbacks:

- `NO_COLOR` turns all colour off. The wordmark gradient needs a truecolor terminal; elsewhere it is drawn in one colour.
- Terminals that cannot draw Unicode (the legacy Windows console, the Linux virtual console) get ASCII symbols, borders and a text wordmark. Set `WEBIQUETTE_ASCII=1` to force that.

## What "allowed" means

- **Which rules apply**: the group for `User-agent: webiquette` if the site has one, otherwise the `*` group.
- **Matching**: the longest matching rule wins and `Allow` wins ties. `*` and `$` are supported.
- **No robots.txt (4xx)**: everything is treated as allowed, and the app says so.
- **robots.txt errors (429 or 5xx)**: everything is treated as disallowed, and the crawl is blocked.
- **Selectable paths**: the whole site (`/`), each explicit `Allow:` rule, the path of the URL you pasted, and the top-level sections linked from the start page.
- **Scope**: only links under a selected path are followed, and every URL, including redirect targets, is checked against the rules again right before it is fetched.

## Crawl behaviour

- Breadth-first frontier with a visited set. `http`/`https`, `www.` and a trailing slash do not create duplicates; tracking parameters such as `utm_*` are removed.
- Same site only. `www.example.com` and `example.com` count as one site; other subdomains do not.
- Requests to the host are spaced by the delay across all workers, so concurrency never exceeds the politeness budget.
- 429 and 5xx responses, timeouts and network errors are retried with exponential backoff; `Retry-After` is honored. Other 4xx responses are recorded as failed without a retry.
- Non-HTML responses are recorded with their content type and not parsed. Links to obvious assets (images, PDFs, archives) are not followed.
- Pages are fetched as plain HTML. JavaScript is not executed, so content rendered client-side is not captured.

## Output

`results.json` holds the crawl metadata (start URL, scope, settings, robots summary, counts, whether the crawl completed) and one entry per page:

```json
{
  "url": "https://example.com/blog/post",
  "status": 200,
  "ok": true,
  "depth": 1,
  "title": "A post",
  "description": "Meta description",
  "headings": [{ "level": 1, "text": "A post" }],
  "text": "Main text, one block per line",
  "links": ["https://example.com/blog/"]
}
```

`results.csv` (optional) has one row per page: URL, status, depth, title, description, first H1, heading count, word count, link count, content type, redirect target, note, error, timestamp and duration.

## Project layout

```
src/
  index.tsx          CLI entry
  config.ts          defaults and flag parsing
  core/              engine, no UI imports
    url.ts           input validation, URL normalization, dedupe keys
    robots.ts        robots.txt parser, matcher and fetcher
    sections.ts      builds the list of selectable paths
    extractor.ts     title, description, headings, main text, links
    spider.ts        frontier, worker pool, politeness, retries
    storage.ts       output folder, JSON and CSV writers
  state/machine.ts   reducer that drives screen transitions
  state/commands.ts  slash-command parser and Tab completion
  ui/                one Ink component per screen, plus shared components
    AppShell.tsx     the three-zone frame (header, content, pinned footer)
    theme/           colours, symbols, wordmark constants in six sizes, gradient
    layout.ts        breakpoints, footer height, wordmark and welcome planning
    hooks.ts         useTerminalSize, useBreakpoint, useContentRows
    mouse.tsx        click support
    terminal.ts      restores the terminal on crashes and signals
scripts/           render-logo.ts regenerates the wordmark constants with figlet; survey-fonts.ts lists candidates
                     screenshot.tsx redraws docs/welcome.svg from the real welcome screen
tests/               bun:test suites
```

The engine takes an injectable `fetch`, so the tests run against an in-memory site and never touch the network.

## Development

```sh
bun test            # unit and UI tests
bun run typecheck   # strict TypeScript
bun run dev         # restart on file changes
```
