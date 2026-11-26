import { sortDisplayShifts } from "../utils/sortDisplayShifts";
import { useMemo, useState } from "react";
import { useAssignments } from "../useAssignments";
import { useOverrides } from "../useOverrides";
import { isHoliday } from "../calendar/holidays";
import { useShiftModels } from "../store/useShiftModels";
import { useEmployees } from "../hooks/useEmployees";
import "./MobileMonthView.css";
import { useAppStore } from "../store/useAppStore";

type Employee = {
  id: string;
  name: string;
};

type Props = {
  stationName: string;
  stationIds?: string[];
  employees: Employee[];
};

type SelectedDay = {
  iso: string;
  date: Date;
  day: number;
};

function getLocalISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeShiftName(name: string) {
  return name
    .replace(/^Feiertag\s+/i, "")
    .replace(/^Samstag\s+/i, "")
    .replace(/^Sonntag\s+/i, "")
    .trim();
}

function getStoredShiftName(date: Date, shiftName: string, holidayName?: string) {
  const jsDay = date.getDay();

  if (holidayName) return `Feiertag ${shiftName}`;
  if (jsDay === 0) return `Sonntag ${shiftName}`;
  if (jsDay === 6) return `Samstag ${shiftName}`;

  return shiftName;
}

function formatStationName(stationId: string) {
  return stationId.charAt(0).toUpperCase() + stationId.slice(1);
}

function buildWeeks(year: number, month: number) {
  const first = new Date(year, month, 1);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7));

  const result: { days: SelectedDay[] }[] = [];
  const current = new Date(start);

  for (let week = 0; week < 6; week++) {
    const days: SelectedDay[] = [];

    for (let day = 0; day < 7; day++) {
      days.push({
        iso: getLocalISO(current),
        date: new Date(current),
        day: current.getDate(),
      });

      current.setDate(current.getDate() + 1);
    }

    result.push({ days });
  }

  return result;
}

function StationMonth({
  stationId,
  year,
  month,
  employees,
}: {
  stationId: string;
  year: number;
  month: number;
  employees: Employee[];
}) {
  const [selectedDay, setSelectedDay] = useState<SelectedDay | null>(null);
  const employeeId = useAppStore(
  (s) => s.employeeId
);

  const resolveModel = useShiftModels(s => s.resolve);
  const { assignments } = useAssignments(stationId);
  const { overrides } = useOverrides(stationId);
  const { employees: stationEmployees } = useEmployees(stationId);

  const weeks = useMemo(() => buildWeeks(year, month), [year, month]);

  function getShiftsForDay(date: Date, iso: string, holidayName?: string) {
    const overrideShifts = overrides[iso];

    if (overrideShifts && overrideShifts.length > 0) {
      return sortDisplayShifts(overrideShifts.map((shift) => ({
        name: shift.name,
        start: shift.start,
        end: shift.end,
        employee: shift.employee ?? null,
        isOverride: true,
      })));
    }

    const jsDay = date.getDay();

    const shiftModel = resolveModel(stationId ?? "", iso);
    const baseShifts =
      holidayName
        ? shiftModel.holiday
        : jsDay === 0
        ? shiftModel.sunday
        : jsDay === 6
        ? shiftModel.saturday
        : shiftModel.weekdays;

    return sortDisplayShifts(baseShifts.map((shift) => ({
      ...shift,
      employee: null,
      isOverride: false,
    })));
  }

  function getEmployeeName(employeeId: string) {
  return (
    stationEmployees.find((employee) => employee.id === employeeId)?.name ??
    employees.find((employee) => employee.id === employeeId)?.name ??
    "Unbekannt"
  );
}

  function getDayAssignments(day: SelectedDay) {
    const holiday = isHoliday(day.iso);
    const holidayName = holiday?.name ?? undefined;
    const shifts = getShiftsForDay(day.date, day.iso, holidayName);

    return shifts.map((shift) => {
      const storedShiftName = shift.isOverride
        ? shift.name
        : getStoredShiftName(day.date, shift.name, holidayName);

      const assignmentPeople = assignments
        .filter(
          (assignment) =>
            assignment.date === day.iso &&
            assignment.station_id === stationId &&
            normalizeShiftName(assignment.shift_name) ===
              normalizeShiftName(storedShiftName)
        )
       .map((assignment) => ({
  id: assignment.id,
  employeeId: assignment.employee_id,
  employeeName: getEmployeeName(assignment.employee_id),
}));

      const overridePeople =
  shift.employee && shift.employee.trim() !== ""
    ? [
        {
          id: `${day.iso}-${stationId}-${shift.name.startsWith("Ersatz") ? "Ersatz" : shift.name}-${shift.employee}`,
          employeeId: "",
          employeeName: shift.employee,
        },
      ]
    : [];

      return {
        shiftName: shift.name,
        start: shift.start,
        end: shift.end,
        assignments: [...assignmentPeople, ...overridePeople],
      };
    });
  }

  const weekdayNames = [
    "Sonntag",
    "Montag",
    "Dienstag",
    "Mittwoch",
    "Donnerstag",
    "Freitag",
    "Samstag",
  ];

  return (
    <section className="mobile-employee-station-block">
      <h3 className="mobile-employee-station-title">
        {formatStationName(stationId)}
      </h3>

      <div className="mobile-month-grid">
        {weeks.map((week) =>
          week.days.map((day) => {
            const holiday = isHoliday(day.iso);
            const holidayName = holiday?.name ?? undefined;
            const outside = day.date.getMonth() !== month;

            const compactAssignments = getDayAssignments(day).flatMap((shift) =>
  shift.assignments.map((assignment) => ({
    id: assignment.id,
    employeeId: assignment.employeeId,
    shiftName: shift.shiftName,
    employeeName: assignment.employeeName,
  }))
);

            return (
              <button
                key={`${stationId}-${day.iso}`}
                type="button"
                onClick={() => setSelectedDay(day)}
                className={`
                  mobile-month-cell
                  ${outside ? "mobile-month-outside" : ""}
                  ${holidayName ? "mobile-month-holiday-bg" : ""}
                `}
              >
                <div className="mobile-month-day">{day.day}</div>

                {holidayName && (
                  <div className="mobile-month-holiday">{holidayName}</div>
                )}

                <div className="mobile-month-emp-list">
                  {compactAssignments.map((item) => (
                    <div key={item.id} className="mobile-month-assignment">
                      <strong>{item.shiftName.slice(0, 1)}</strong>
                      <span
                       className={
                        item.employeeId === employeeId
                         ? "mobile-month-emp-pill-own"
                          : "mobile-month-emp-pill"
                      }
                    >
                      {item.employeeName}
                    </span>
                    </div>
                  ))}

                  {compactAssignments.length === 0 && (
                    <span className="mobile-month-empty-dot">–</span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {selectedDay && (
        <div
          className="mobile-day-detail-backdrop"
          onClick={() => setSelectedDay(null)}
        >
          <div
            className="mobile-day-detail"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mobile-day-detail-header">
              <div>
                <h3>
                  {formatStationName(stationId)} ·{" "}
                  {weekdayNames[selectedDay.date.getDay()]},{" "}
                  {selectedDay.day}.{selectedDay.date.getMonth() + 1}.
                  {selectedDay.date.getFullYear()}
                </h3>

                {isHoliday(selectedDay.iso)?.name && (
                  <div className="mobile-day-detail-holiday">
                    {isHoliday(selectedDay.iso)?.name}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="mobile-day-detail-close"
                onClick={() => setSelectedDay(null)}
              >
                ×
              </button>
            </div>

            <div className="mobile-day-detail-shifts">
              {getDayAssignments(selectedDay).map((shift) => (
                <div
                  key={`${selectedDay.iso}-${stationId}-${shift.shiftName.startsWith("Ersatz") ? "Ersatz" : shift.shiftName}-${shift.start}-${shift.end}`}
                  className="mobile-day-detail-shift"
                >
                  <div className="mobile-day-detail-shift-head">
                    <strong>{shift.shiftName.startsWith("Ersatz") ? "Ersatz" : shift.shiftName}</strong>
                    <span>
                      {shift.start} – {shift.end}
                    </span>
                  </div>

                  {shift.assignments.length === 0 ? (
                    <div className="mobile-day-detail-empty">
                      Nicht besetzt
                    </div>
                  ) : (
                    <div className="mobile-day-detail-people">
                      {shift.assignments.map((assignment) => (
                        <span
                          key={assignment.id}
                          className="mobile-day-detail-person"
                        >
                          {assignment.employeeName}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default function MobileMonthViewEmployee({
  stationName,
  stationIds,
  employees,
}: Props) {
  const today = new Date();

  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());

  const visibleStationIds = Array.from(
    new Set((stationIds && stationIds.length > 0 ? stationIds : [stationName]).filter(Boolean))
  );

  function handlePreviousMonth() {
    if (month === 0) {
      setYear((value) => value - 1);
      setMonth(11);
      return;
    }

    setMonth((value) => value - 1);
  }

  function handleNextMonth() {
    if (month === 11) {
      setYear((value) => value + 1);
      setMonth(0);
      return;
    }

    setMonth((value) => value + 1);
  }

  const monthNames = [
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
  ];

  return (
    <div className="mobile-root">
      <div className="mobile-month-topbar">
        <button
          type="button"
          className="mobile-button small"
          onClick={handlePreviousMonth}
        >
          ←
        </button>

        <h2 className="mobile-month-title">
          {monthNames[month]} {year}
        </h2>

        <button
          type="button"
          className="mobile-button small"
          onClick={handleNextMonth}
        >
          →
        </button>
      </div>

      <div className="mobile-month-header-row">
        <div>Mo</div>
        <div>Di</div>
        <div>Mi</div>
        <div>Do</div>
        <div>Fr</div>
        <div>Sa</div>
        <div>So</div>
      </div>

      {visibleStationIds.map((stationId) => (
        <StationMonth
          key={stationId}
          stationId={stationId}
          year={year}
          month={month}
          employees={employees}
        />
      ))}
    </div>
  );
}