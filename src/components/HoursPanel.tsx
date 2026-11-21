import { useEmployees } from "../hooks/useEmployees";
import { useAllMonthlyHours } from "../hooks/useAllMonthlyHours";
import "./HoursPanel.css";

type Props = {
  stationId: string;
  year: number;
  month: number;
  onClose: () => void;
};

export default function HoursPanel({ stationId, year, month, onClose }: Props) {
  const { employees, loading: loadingEmp } = useEmployees(stationId);

  const { hoursMap, loading, error } = useAllMonthlyHours(stationId, year, month, 0);

  if (loadingEmp) {
    return (
      <div className="hours-panel">
        <div className="panel-header">
          <h2>Stundenübersicht</h2>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>
        <p>Lade Mitarbeiter…</p>
      </div>
    );
  }

  return (
    <div className="hours-panel">
      <div className="panel-header">
        <h2>Stundenübersicht</h2>
        <button className="close-btn" onClick={onClose}>✕</button>
      </div>

      {error && <p role="alert">Stunden konnten nicht geladen werden: {error}</p>}
      <table className="hours-table">
        <thead>
          <tr>
            <th>Mitarbeiter</th>
            <th>Stunden</th>
            <th>Max</th>
            <th>Diff</th>
          </tr>
        </thead>

        <tbody>
          {employees.map((emp) => {
            const hours = hoursMap[emp.id] ?? 0;

            if (loading || error) {
              return (
                <tr key={emp.id}>
                  <td>{emp.name}</td>
                  <td colSpan={3}>{error ? "Nicht verfügbar" : "Berechne…"}</td>
                </tr>
              );
            }

            const max = emp.max_hours ?? 0;
            const diff = hours - max;

            return (
              <tr key={emp.id}>
                <td>{emp.name}</td>
                <td>{hours.toFixed(1)}</td>
                <td>{max}</td>
                <td
                  className={
                    diff > 0
                      ? "diff-over"
                      : diff < 0
                      ? "diff-under"
                      : "diff-neutral"
                  }
                >
                  {diff > 0 ? "+" : ""}
                  {diff.toFixed(1)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
