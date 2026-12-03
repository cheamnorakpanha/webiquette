/** `75_000` → `01:15`, `3_725_000` → `1:02:05`. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** `1500` → `1.5s`, `500` → `500ms`. */
export function formatDelay(ms: number): string {
  return ms >= 1000 ? `${Number((ms / 1000).toFixed(1))}s` : `${ms}ms`;
}

/** Path + query of a URL, for compact display. */
export function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname + parsed.search;
  } catch {
    return url;
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** The slice of a long list to show so that `cursor` stays visible. */
export function windowAround(length: number, cursor: number, size: number): { start: number; end: number } {
  const start = clamp(cursor - Math.floor(size / 2), 0, Math.max(0, length - size));
  return { start, end: Math.min(length, start + size) };
}
