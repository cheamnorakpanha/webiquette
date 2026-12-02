/**
 * Lists every figlet font with the size it gives "WEBIQUETTE", to help choose
 * the wordmark variants. Pass font names to print them in full.
 *
 *   bun run scripts/survey-fonts.ts              # table of sizes
 *   bun run scripts/survey-fonts.ts "DOS Rebel"  # preview
 */
import figlet from 'figlet';
import stringWidth from 'string-width';

export function render(text: string, font: string): string[] {
  const lines = figlet.textSync(text, { font: font as figlet.Fonts }).split('\n');
  while (lines.length > 0 && lines.at(-1)?.trim() === '') lines.pop();
  while (lines.length > 0 && lines[0]?.trim() === '') lines.shift();
  const width = Math.max(...lines.map((line) => stringWidth(line.trimEnd())));
  return lines.map((line) => line.trimEnd().padEnd(width));
}

if (import.meta.main) {
  const wanted = process.argv.slice(2);
  if (wanted.length > 0) {
    for (const font of wanted) {
      const rows = render('WEBIQUETTE', font);
      console.log(`\n== ${font}  ${stringWidth(rows[0] ?? '')} x ${rows.length}`);
      console.log(rows.join('\n'));
    }
  } else {
    for (const font of figlet.fontsSync()) {
      try {
        const rows = render('WEBIQUETTE', font);
        const blocky = /[█▓▒░▄▀]/.test(rows.join(''));
        console.log(`${String(rows.length).padStart(3)} x ${String(stringWidth(rows[0] ?? '')).padStart(4)}  ${blocky ? 'block' : '     '}  ${font}`);
      } catch {
        // Some fonts lack capitals; skip them.
      }
    }
  }
}
