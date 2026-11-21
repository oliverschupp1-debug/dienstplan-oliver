/** Accept compact input and legacy database times; reject impossible clocks. */
export function normalizeTime(raw: string): string | null {
  const value = raw.trim();
  let h: number, m: number;
  if (/^\d{1,4}$/.test(value)) {
    h = Number(value.length <= 2 ? value : value.slice(0, -2));
    m = value.length <= 2 ? 0 : Number(value.slice(-2));
  } else {
    const match = /^(\d{1,2}):(\d{2})(?::00(?:\.0+)?)?$/.exec(value);
    if (!match) return null;
    h = Number(match[1]); m = Number(match[2]);
  }
  return h < 24 && m < 60 ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` : null;
}

export function timeMinutes(raw: string): number | null {
  const value = normalizeTime(raw);
  if (!value) return null;
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

export function durationHours(start: string, end: string): number {
  const a = timeMinutes(start), b = timeMinutes(end);
  if (a === null || b === null) return 0;
  return ((b - a + 1440) % 1440) / 60;
}
