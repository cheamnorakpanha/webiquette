/**
 * Draws the welcome screen as an SVG for the README. The app is rendered into
 * a fake terminal exactly as the tests do, and the frame it writes is turned
 * into shapes and text, so the picture always matches the code.
 *
 *   bun run scripts/screenshot.tsx [columns] [rows] [output.svg]
 */
import { writeFileSync } from 'node:fs';

// The theme decides on colour and Unicode when it is first imported, so set the scene first.
delete process.env.NO_COLOR;
delete process.env.WEBIQUETTE_ASCII;
process.env.WT_SESSION = 'screenshot';
process.env.COLORTERM = 'truecolor';
process.env.FORCE_COLOR = '3';

const columns = Number(process.argv[2] ?? 160);
const rows = Number(process.argv[3] ?? 42);
const output = process.argv[4] ?? 'docs/welcome.svg';

const BACKGROUND = '#1a1b26';
const FOREGROUND = '#cbd5e1';
const CELL_W = 9;
const CELL_H = 19;
const FONT_SIZE = 15;
const PAD = 18;

interface Style {
  fg: string | null;
  bg: string | null;
  bold: boolean;
  dim: boolean;
  underline: boolean;
  inverse: boolean;
}
interface Cell extends Style {
  char: string;
}

const PLAIN: Style = { fg: null, bg: null, bold: false, dim: false, underline: false, inverse: false };
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;

/** Apply one SGR sequence (the numbers between `ESC[` and `m`) to a style. */
function applySgr(style: Style, codes: number[]): Style {
  const next = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i] ?? 0;
    if (code === 0) Object.assign(next, PLAIN);
    else if (code === 1) next.bold = true;
    else if (code === 2) next.dim = true;
    else if (code === 22) next.bold = next.dim = false;
    else if (code === 4) next.underline = true;
    else if (code === 24) next.underline = false;
    else if (code === 7) next.inverse = true;
    else if (code === 27) next.inverse = false;
    else if (code === 39) next.fg = null;
    else if (code === 49) next.bg = null;
    else if ((code === 38 || code === 48) && codes[i + 1] === 2) {
      const colour = hex(codes[i + 2] ?? 0, codes[i + 3] ?? 0, codes[i + 4] ?? 0);
      if (code === 38) next.fg = colour;
      else next.bg = colour;
      i += 4;
    }
  }
  return next;
}

function parseFrame(frame: string): Cell[][] {
  return frame.split('\n').map((line) => {
    const cells: Cell[] = [];
    let style = PLAIN;
    const pattern = /\u001b\[([0-9;]*)m|\u001b\[[0-9;?]*[A-Za-z]|([\s\S])/gu;
    for (const match of line.matchAll(pattern)) {
      if (match[1] !== undefined) style = applySgr(style, match[1].split(';').map(Number));
      else if (match[2] !== undefined) cells.push({ ...style, char: match[2] });
    }
    return cells;
  });
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Block and shade characters are drawn as rectangles so they tile without gaps in any font. */
const BLOCKS: Record<string, { top: number; height: number; opacity: number }> = {
  '█': { top: 0, height: 1, opacity: 1 },
  '▓': { top: 0, height: 1, opacity: 0.75 },
  '▒': { top: 0, height: 1, opacity: 0.5 },
  '░': { top: 0, height: 1, opacity: 0.25 },
  '▄': { top: 0.5, height: 0.5, opacity: 1 },
  '▀': { top: 0, height: 0.5, opacity: 1 },
};

/** Border characters as lines from the cell centre: [left, right, up, down]. */
const LINES: Record<string, [boolean, boolean, boolean, boolean]> = {
  '─': [true, true, false, false],
  '│': [false, false, true, true],
  '╭': [false, true, false, true],
  '╮': [true, false, false, true],
  '╰': [false, true, true, false],
  '╯': [true, false, true, false],
};

function draw(grid: Cell[][]): string {
  const width = columns * CELL_W + PAD * 2;
  const height = rows * CELL_H + PAD * 2;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="The Webiquette welcome screen">`,
    `<rect width="${width}" height="${height}" rx="10" fill="${BACKGROUND}"/>`,
    `<g font-family="'Cascadia Mono','Cascadia Code',Consolas,'DejaVu Sans Mono',Menlo,monospace" font-size="${FONT_SIZE}">`,
  ];

  grid.forEach((line, row) => {
    const y = PAD + row * CELL_H;
    let word: { x: number; text: string; cell: Cell } | null = null;
    const flush = () => {
      if (!word) return;
      const { cell } = word;
      const fill = cell.inverse ? (cell.bg ?? BACKGROUND) : (cell.fg ?? FOREGROUND);
      const attrs = [
        `x="${word.x}"`,
        `y="${y + CELL_H * 0.72}"`,
        `fill="${fill}"`,
        `textLength="${[...word.text].length * CELL_W}"`,
        'lengthAdjust="spacingAndGlyphs"',
        cell.bold ? 'font-weight="bold"' : '',
        cell.dim ? 'opacity="0.6"' : '',
        cell.underline ? 'text-decoration="underline"' : '',
      ].filter(Boolean);
      out.push(`<text ${attrs.join(' ')}>${escape(word.text)}</text>`);
      word = null;
    };

    line.forEach((cell, column) => {
      const x = PAD + column * CELL_W;
      const fg = cell.inverse ? (cell.bg ?? BACKGROUND) : (cell.fg ?? FOREGROUND);
      const bg = cell.inverse ? (cell.fg ?? FOREGROUND) : cell.bg;
      if (bg) out.push(`<rect x="${x}" y="${y}" width="${CELL_W}" height="${CELL_H}" fill="${bg}"/>`);

      const block = BLOCKS[cell.char];
      const lines = LINES[cell.char];
      if (cell.char === ' ' || block || lines) flush();
      if (block) {
        out.push(
          `<rect x="${x}" y="${y + block.top * CELL_H}" width="${CELL_W}" height="${block.height * CELL_H}" shape-rendering="crispEdges" fill="${fg}"${block.opacity < 1 ? ` opacity="${block.opacity}"` : ''}/>`,
        );
      } else if (lines) {
        const cx = x + CELL_W / 2;
        const cy = y + CELL_H / 2;
        const [left, right, up, down] = lines;
        const parts = [
          left ? `M${x} ${cy}H${cx}` : '',
          right ? `M${cx} ${cy}H${x + CELL_W}` : '',
          up ? `M${cx} ${y}V${cy}` : '',
          down ? `M${cx} ${cy}V${y + CELL_H}` : '',
        ].join('');
        out.push(`<path d="${parts}" stroke="${fg}" stroke-width="1" stroke-linecap="round" fill="none"/>`);
      } else if (cell.char !== ' ') {
        const same =
          word &&
          word.cell.fg === cell.fg &&
          word.cell.bg === cell.bg &&
          word.cell.bold === cell.bold &&
          word.cell.dim === cell.dim &&
          word.cell.underline === cell.underline &&
          word.cell.inverse === cell.inverse;
        if (!same) flush();
        if (word) word.text += cell.char;
        else word = { x, text: cell.char, cell };
      }
    });
    flush();
  });

  out.push('</g>', '</svg>');
  return out.join('\n');
}

const { DEFAULT_SETTINGS } = await import('../src/config');
const { App } = await import('../src/ui/App');
const { renderAt } = await import('../tests/harness');

const ui = renderAt(
  <App config={{ initialUrl: '', outputBaseDir: null, settings: DEFAULT_SETTINGS }} fetchImpl={() => Promise.reject(new Error('offline'))} />,
  columns,
  rows,
);
await new Promise((resolve) => setTimeout(resolve, 150));
const svg = draw(parseFrame(ui.frame()));
ui.unmount();
writeFileSync(output, `${svg}\n`);
console.log(`${output}: ${columns}x${rows}`);
process.exit(0);
