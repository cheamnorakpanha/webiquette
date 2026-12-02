# Webiquette

A terminal UI web scraper that reads a site's `robots.txt` before it crawls, shows you what is allowed, and only fetches what you select. Built with TypeScript, Bun, React and Ink.

## Requirements

- A recent [Bun](https://bun.sh) (developed and tested with 1.4.5)
- A real terminal (the app is interactive and needs a TTY)

## Setup

```sh
bun install
bun run start
```

You can also pass the URL and options up front:

```sh
bun run start https://example.com --depth 2 --max-pages 50 --csv
```

## How it works

1. **URL**: paste or type an address. The scheme is optional (`https` is assumed); the host is lowercased, the fragment and default port are dropped, and a root path is added.
2. **robots.txt**: the app fetches `/robots.txt` and shows two columns, allowed paths in green and disallowed paths in red (labelled "Coming soon"), plus `Crawl-delay` and `Sitemap` entries.
3. **Select**: tick the paths to crawl. Disallowed paths are listed but cannot be selected.
4. **Crawl**: live counts of queued, in-progress, done and failed pages, the URLs being fetched, and elapsed time.
5. **Results**: files are written to `~/Downloads/<domain>_<YYYY-MM-DD_HH-mm-ss>/` (on Windows, `C:\Users\<name>\Downloads\...`).

### Keys

| Screen | Keys |
| --- | --- |
| URL | `enter` analyze, `ctrl+u` clear, `esc` quit |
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
| `-o, --out <dir>` | `~/Downloads` | Base output directory |
| `--user-agent <ua>` | `Webiquette/<version> (...)` | User-Agent header; `WEBIQUETTE_UA` also works |

Set a User-Agent that includes a contact address or URL when you crawl sites you do not own, so the operator can reach you.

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
  ui/                one Ink component per screen
tests/               bun:test suites
```

The engine takes an injectable `fetch`, so the tests run against an in-memory site and never touch the network.

## Development

```sh
bun test            # unit and UI tests
bun run typecheck   # strict TypeScript
bun run dev         # restart on file changes
```
