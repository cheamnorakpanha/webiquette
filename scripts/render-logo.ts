/**
 * Pre-renders the Webiquette wordmark in every size with figlet and prints
 * the result as TypeScript. The output is pasted into
 * `src/ui/theme/logo.ts`; nothing here runs when the app starts.
 *
 *   bun run scripts/render-logo.ts
 */
import stringWidth from 'string-width';
import { render } from './survey-fonts';

/** Size, figlet font, and how many times every character is repeated across and down. */
const VARIANTS = [
  ['xxl', 'Bloody', 2],
  ['xl', 'Bloody', 1],
  ['lg', 'ANSI Shadow', 1],
  ['md', 'ANSI Compact', 1],
  ['sm', 'Calvin S', 1],
] as const;

/** Bloody exists in one size only, so the biggest wordmark is that font with every cell doubled. */
function enlarge(rows: readonly string[], scale: number): string[] {
  return rows.flatMap((row) => {
    const wide = [...row].map((char) => char.repeat(scale)).join('');
    return Array.from({ length: scale }, () => wide);
  });
}

for (const [size, font, scale] of VARIANTS) {
  const rows = enlarge(render('WEBIQUETTE', font), scale);
  console.log(`  // figlet "${font}"${scale > 1 ? `, every cell drawn ${scale}x${scale}` : ''}`);
  console.log(`  ${size}: {`);
  console.log(`    width: ${stringWidth(rows[0] ?? '')},`);
  console.log(`    height: ${rows.length},`);
  console.log('    rows: [');
  for (const row of rows) console.log(`      ${JSON.stringify(row)},`);
  console.log('    ],');
  console.log('  },');
}
