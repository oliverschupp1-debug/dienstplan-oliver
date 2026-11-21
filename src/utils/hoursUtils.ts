// src/utils/hoursUtils.ts
import { getShiftModelForStation } from "../shiftModelsDefault";
import type { ModelResolver } from "./shiftModels";
import { isHoliday } from "../calendar/holidays";
import { durationHours } from "./time";
import { normalizeShiftName } from "./normalizeShiftName";

export type AssignmentLike = {
  date: string;          // "2025-01-15"
  shift_name: string;    // "Früh", "Früh 2", "Mittel", ...
  station_id: string;
  override_start_time?: string | null; // "06:00"
  override_end_time?: string | null;   // "12:00"
};

function getWeekdayIndex(date: Date): number {
  // Mo=0 … So=6
  return (date.getDay() + 6) % 7;
}

export function calculateHoursForAssignments(
  stationId: string,
  assignments: AssignmentLike[],
  resolve: ModelResolver = getShiftModelForStation
): number {
  if (!stationId || !assignments || assignments.length === 0) return 0;

  const safeStation = (stationId ?? "").toLowerCase();


  let total = 0;

  for (const a of assignments) {
    const model = resolve(safeStation, a.date);
    const date = new Date(`${a.date}T12:00:00`);
    const iso = a.date;
    const holiday = isHoliday(iso);

    const weekdayIndex = getWeekdayIndex(date);
    const normalizedName = normalizeShiftName(a.shift_name);

if (
  safeStation === "seelbach" &&
  (normalizedName === "Ersatz 1" || normalizedName === "Ersatz 2") &&
  !(a.override_start_time && a.override_end_time)
) {
  continue;
}

    // passendes Schichtmodell wählen
    let shiftList = model.weekdays;
    if (holiday?.name) {
      shiftList = model.holiday;
    } else if (weekdayIndex === 5) {
      shiftList = model.saturday;
    } else if (weekdayIndex === 6) {
      shiftList = model.sunday;
    }

    const baseShift = shiftList.find(
      (s) => normalizeShiftName(s.name) === normalizedName
    );

    if (!baseShift && !(a.override_start_time && a.override_end_time)) {
      console.warn("Kein Modell für Schicht:", stationId, iso, normalizedName);
      continue;
    }

    const startTime = a.override_start_time ?? baseShift?.start ?? "";
    const endTime = a.override_end_time ?? baseShift?.end ?? "";

    total += durationHours(startTime, endTime);
  }

  return Number(total.toFixed(2));
}
