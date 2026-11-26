import { timeMinutes } from "./time";

type DisplayShift = { name: string; start: string; end: string };
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Sort only the resolved display list; never mutate models or overrides.
 * Shifts without a valid time follow timed shifts. Equal times use end/name.
 */
export function sortDisplayShifts<T extends DisplayShift>(shifts: readonly T[]): T[] {
  const minutes = (value: string) => timeMinutes(value) ?? 1440;
  return [...shifts].sort((a, b) =>
    minutes(a.start) - minutes(b.start) ||
    minutes(a.end) - minutes(b.end) ||
    compareText(a.name, b.name)
  );
}
