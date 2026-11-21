import { calculateHoursForAssignments } from "./hoursUtils";
import { normalizeShiftName } from "./normalizeShiftName";
import { durationHours } from "./time";
import type { ModelResolver } from "./shiftModels";
export type Employee = {
  id: string;
  name: string | null;
  station_id: string;
};

export type Assignment = {
  id: string;
  date: string;
  shift_name: string;
  station_id: string;
  employee_id: string;
  override_start_time?: string | null;
  override_end_time?: string | null;
};

export type DayOverride = {
  id: string;
  date: string;
  station_id: string;
};

export type OverrideShift = {
  override_id: string;
  name: string;
  start_time: string;
  end_time: string;
  employee: string | null;
};

export function calculateMonthlyHours(visibleEmployees: Employee[], assignments: Assignment[], dayOverrides: DayOverride[], overrideShifts: OverrideShift[], resolve?: ModelResolver) {
  const overrideInfoById = new Map<
    string,
    { date: string; stationId: string }
  >();

  for (const row of (dayOverrides ?? []) as DayOverride[]) {
    overrideInfoById.set(row.id, {
      date: row.date,
      stationId: row.station_id,
    });
  }

  const overrideTimeByStationDateAndShift = new Map<
    string,
    { start: string; end: string }
  >();

  for (const shift of overrideShifts) {
    const info = overrideInfoById.get(shift.override_id);
    if (!info) continue;

    const key = `${info.stationId}|${info.date}|${normalizeShiftName(
      shift.name
    )}`;

    overrideTimeByStationDateAndShift.set(key, {
      start: shift.start_time,
      end: shift.end_time,
    });
  }

  const enhancedAssignments: Assignment[] = (
    (assignments ?? []) as Assignment[]
  ).map((assignment) => {
    const key = `${assignment.station_id}|${
      assignment.date
    }|${normalizeShiftName(assignment.shift_name)}`;

    const overrideTime = overrideTimeByStationDateAndShift.get(key);

    if (!overrideTime) return assignment;

    return {
      ...assignment,
      override_start_time: overrideTime.start,
      override_end_time: overrideTime.end,
    };
  });

  const byEmployeeAndStation: Record<string, Record<string, Assignment[]>> =
    {};

  for (const assignment of enhancedAssignments) {
    if (!byEmployeeAndStation[assignment.employee_id]) {
      byEmployeeAndStation[assignment.employee_id] = {};
    }

    if (!byEmployeeAndStation[assignment.employee_id][assignment.station_id]) {
      byEmployeeAndStation[assignment.employee_id][assignment.station_id] =
    [];
    }

    byEmployeeAndStation[assignment.employee_id][assignment.station_id].push(
      assignment
    );
  }

  const result: Record<string, number> = {};

  for (const [employeeId, byStation] of Object.entries(
    byEmployeeAndStation
  )) {
    let total = 0;

    for (const [assignmentStationId, list] of Object.entries(byStation)) {
      total += calculateHoursForAssignments(assignmentStationId, list, resolve);
    }

    result[employeeId] = Number(total.toFixed(2));
  }

  const employeesByName = new Map<string, Employee>();

  for (const employee of visibleEmployees) {
    if (employee.name) {
      employeesByName.set(employee.name.trim().toLowerCase(), employee);
    }
  }

  for (const shift of overrideShifts) {
    if (!shift.employee) continue;

    const employee = employeesByName.get(
      shift.employee.trim().toLowerCase()
    );
    if (!employee) continue;

    const info = overrideInfoById.get(shift.override_id);
    if (!info) continue;

    const alreadyHasAssignment = enhancedAssignments.some(
      (assignment) =>
    assignment.employee_id === employee.id &&
    assignment.station_id === info.stationId &&
    assignment.date === info.date &&
    normalizeShiftName(assignment.shift_name) ===
      normalizeShiftName(shift.name)
    );

    if (alreadyHasAssignment) continue;

    const hours = durationHours(shift.start_time, shift.end_time);
    result[employee.id] = Number(
      ((result[employee.id] ?? 0) + hours).toFixed(2)
    );
  }

  return result;
}
