import gradient from 'gradient-string';
import { BRAND_GRADIENT, colorEnabled } from './theme';

/** Bits of colour the terminal reports; 24 means truecolor. */
function colorDepth(): number {
  if (process.env.COLORTERM === 'truecolor' || process.env.COLORTERM === '24bit') return 24;
  const stream = process.stdout as { getColorDepth?: () => number };
  try {
    return stream.getColorDepth?.() ?? 4;
  } catch {
    return 4;
  }
}

/**
 * gradient-string always writes 24-bit colour codes, so the gradient is only
 * used where the terminal understands them. Elsewhere the artwork is drawn in
 * the flat primary colour, which Ink maps to the nearest of 16 or 256 colours.
 */
export const gradientEnabled = colorEnabled && colorDepth() >= 24;

const brand = gradient(BRAND_GRADIENT);

/**
 * Paint rows with the brand gradient, aligned by column so the colour runs
 * straight down the artwork. Returns the rows untouched when the gradient is off.
 */
export function paintRows(rows: readonly string[]): string[] {
  if (!gradientEnabled) return [...rows];
  return brand.multiline(rows.join('\n')).split('\n');
}

export function paintLine(text: string): string {
  return gradientEnabled ? brand(text) : text;
}
