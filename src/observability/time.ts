const UNITS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/**
 * Parses "now", a relative time such as "-30m" / "-2h", or an ISO timestamp.
 * Relative times are measured from the investigation's "now", not the wall
 * clock, so recorded incidents replay the same way every time.
 */
export function parseTime(value: string | undefined, now: number, fallback: number): number {
  if (!value) return fallback;
  if (value === 'now') return now;
  const rel = /^-(\d+)([smhd])$/.exec(value.trim());
  if (rel) return now - Number(rel[1]) * UNITS[rel[2]!]!;
  const abs = Date.parse(value);
  if (Number.isNaN(abs))
    throw new Error(`cannot parse time "${value}"; use "now", "-30m", "-2h" or ISO 8601`);
  return abs;
}

export function hhmm(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

export function iso(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}
