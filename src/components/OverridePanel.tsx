import React, { useState, useEffect } from "react";
import { supabase } from "../lib/supabaseClient";
import { writeSchedule, showSaveError } from "../lib/scheduling";
import { useEmployees } from "../hooks/useEmployees";
import { normalizeTime } from "../utils/time";
import TimeInput from "./TimeInput";
import "./OverridePanel.css";

type ShiftRow = {
  id?: string;
  name: string;
  start_time: string;
  end_time: string;
  employee?: string | null;
};

type Props = {
  date: string;
  stationName: string;
  onClose: () => void;
};

const ORDER = ["Früh", "Früh 2", "Mittel", "Spät"];

export default function OverridePanel({ date, stationName, onClose }: Props) {
  const [note, setNote] = useState("");
  const [revision, setRevision] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const { employees } = useEmployees(stationName);
  const [dragActive, setDragActive] = useState<number | null>(null);

  const defaultShifts: ShiftRow[] = [
    { name: "Früh", start_time: "", end_time: "" },
    { name: "Früh 2", start_time: "", end_time: "" },
    { name: "Mittel", start_time: "", end_time: "" },
    { name: "Spät", start_time: "", end_time: "" },
  ];

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setRevision(null);
      setLoadError(null);
      const { data, error } = await supabase.rpc('schedule_day', { p_station: stationName, p_date: date });
      if (cancelled) return;
      if (error) { setLoadError(error.message); return; }
      if (data.days.length > 1) { setLoadError('Mehrere Overrides für diesen Tag gefunden. Bitte zuerst vom Admin prüfen lassen.'); return; }
      setNote(data.days[0]?.note ?? '');
      setShifts(data.shifts.length ? data.shifts : defaultShifts);
      setRevision(data.revision);
    }
    load();
    return () => { cancelled = true; };
  }, [date, stationName]);

  function updateShift(index: number, field: keyof ShiftRow, value: string | null) {
    setShifts((prev) =>
      prev.map((shift, i) => (i === index ? { ...shift, [field]: value } : shift))
    );
  }

  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault();
    setDragActive(index);
  }

  function handleDragLeave() {
    setDragActive(null);
  }

  function handleDrop(e: React.DragEvent, index: number) {
    e.preventDefault();
    setDragActive(null);

    const raw = e.dataTransfer.getData("text/plain");
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw);
      const emp = employees.find((x) => x.id === parsed.employeeId);
      if (!emp) return;
      updateShift(index, "employee", emp.name);
    } catch {}
  }

  function addShift() {
    setShifts((prev) => [
      ...prev,
      { name: "Sonstige", start_time: "", end_time: "", employee: null },
    ]);
  }

  function deleteShift(index: number) {
    setShifts((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSave(remove = false) {
    if (busy || !revision) return;
    try {
      const validShifts = remove ? [] : shifts.filter(s => s.start_time.trim() || s.end_time.trim() || s.employee).map(s => {
        const start = normalizeTime(s.start_time), end = normalizeTime(s.end_time);
        if (!start || !end || start === end || !s.name.trim()) throw new Error('Bitte für jede Schicht gültige, unterschiedliche Start- und Endzeiten und einen Namen eingeben.');
        return { name: s.name.trim(), start_time: start, end_time: end, employee: s.employee ?? null };
      });
      if (new Set(validShifts.map(s => s.name)).size !== validShifts.length) throw new Error('Bitte jeder Schicht einen eindeutigen Namen geben.');
      setBusy(true);
      if (await writeSchedule('override', stationName, date, { note: remove ? '' : note, shifts: validShifts }, revision)) onClose();
    } catch (error) { showSaveError(error); }
    finally { setBusy(false); }
  }

  function getGroupedShifts() {
    const groups: Record<string, ShiftRow[]> = {
      Früh: [],
      "Früh 2": [],
      Mittel: [],
      Spät: [],
      Sonstige: [],
    };

    for (const s of shifts) {
      if (ORDER.includes(s.name)) groups[s.name].push(s);
      else groups.Sonstige.push(s);
    }

    return groups;
  }

  const groups = getGroupedShifts();

  return (
    <div
      className="override-backdrop"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="override-panel" onClick={(e) => e.stopPropagation()}>
        <h2 className="override-title">{date}</h2>
        {loadError && <p role="alert">Laden fehlgeschlagen: {loadError}</p>}
        {!revision && !loadError && <p>Lade gespeicherten Stand…</p>}
        <fieldset disabled={busy || !revision} style={{ border: 0, padding: 0, minWidth: 0 }}>

        <label className="override-label">Notiz</label>
        <textarea
          className="override-input"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />

        {Object.keys(groups).map((group) => (
          <div key={group} className="override-group">
            <h3 className="override-group-title">{group}</h3>

            {groups[group].map((shift) => {
              const globalIndex = shifts.indexOf(shift);

              return (
                <div
                  key={globalIndex}
                  className={
                    "shift-card" +
                    (dragActive === globalIndex ? " shift-card-active" : "")
                  }
                  onDragOver={(e) => handleDragOver(e, globalIndex)}
                  onDragLeave={handleDragLeave}
                  onDrop={(e) => handleDrop(e, globalIndex)}
                >
                  <div className="shift-card-header">
                    <input
                      className="shift-name-input"
                      value={shift.name}
                      onChange={(e) =>
                        updateShift(globalIndex, "name", e.target.value)
                      }
                    />

                    <button
                      className="shift-delete"
                      type="button"
                      onClick={() => deleteShift(globalIndex)}
                    >
                      ✕
                    </button>
                  </div>

                  <div className="shift-time-row">
                    <TimeInput
                      className="shift-time-input"
                      value={shift.start_time}
                      onChange={(value) =>
                        updateShift(globalIndex, "start_time", value)
                      }
                      placeholder="Start, z. B. 530"
                      aria-label={`${shift.name} Startzeit`}
                    />

                    <span>–</span>

                    <TimeInput
                      className="shift-time-input"
                      value={shift.end_time}
                      onChange={(value) =>
                        updateShift(globalIndex, "end_time", value)
                      }
                      placeholder="Ende, z. B. 1300"
                      aria-label={`${shift.name} Endzeit`}
                    />
                  </div>

                  <select
                    className="shift-employee-select"
                    value={shift.employee ?? ""}
                    onChange={(e) =>
                      updateShift(globalIndex, "employee", e.target.value || null)
                    }
                  >
                    <option value="">(kein Mitarbeiter)</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.name ?? ""}>
                        {emp.name}
                      </option>
                    ))}
                  </select>

                  <div className="shift-dropzone">
                    {shift.employee ? (
                      <div className="employee-chip">{shift.employee}</div>
                    ) : (
                      <span className="drop-hint">Mitarbeiter hier ablegen</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}

        <button className="override-add" type="button" onClick={addShift}>
          + Schicht hinzufügen
        </button>

        </fieldset>
        <div className="override-actions">
          <button type="button" disabled={busy || !revision} onClick={() => handleSave(true)}>Override entfernen</button>
          <button className="override-cancel" type="button" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>

          <button className="override-save" type="button" disabled={busy || !revision} onClick={() => handleSave()}>
            Speichern
          </button>
        </div>
      </div>
    </div>
  );
}