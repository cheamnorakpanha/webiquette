/**
 * Pre-renders the Webiquette wordmark in every size with figlet and prints
 * the result as TypeScript. The output is pasted into
 * `src/ui/theme/logo.ts`; nothing here runs when the app starts.
 *
 *   bun run scripts/render-logo.ts
 */
import stringWidth from 'string-width';
import { render } from './survey-fonts';

const VARIANTS = [
  ['xxl', 'Big Mono 12'],
  ['xl', 'Mono 12'],
  ['lg', 'ANSI Shadow'],
  ['md', 'ANSI Compact'],
  ['sm', 'Calvin S'],
] as const;

for (const [size, font] of VARIANTS) {
  const rows = render('WEBIQUETTE', font);
  console.log(`  // figlet "${font}"`);
  console.log(`  ${size}: {`);
  console.log(`    width: ${stringWidth(rows[0] ?? '')},`);
  console.log(`    height: ${rows.length},`);
  console.log('    rows: [');
  for (const row of rows) console.log(`      ${JSON.stringify(row)},`);
  console.log('    ],');
  console.log('  },');
}
