import { supabase } from './supabaseClient';
import { assignmentsChanged } from '../events';

import { useShiftModels } from "../store/useShiftModels";

type Conflict = { employee: string; station: string; date: string; shift: string; start: number | null; end: number | null; new_shift: string; new_start: number | null; new_end: number | null; overlap: boolean };
const clock = (n: number | null) => n === null ? 'Zeit offen' : `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
export async function writeSchedule(operation: 'assign' | 'remove' | 'override', station: string, date: string, payload: unknown, revision?: string): Promise<boolean> {
  const guardedPayload = { ...(payload as object), model: useShiftModels.getState().resolve(station, date) };
  let confirmation: string | null = null;
  // A changed conflict set always requires a new acknowledgement.
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await supabase.rpc('schedule_write', {
      p_operation: operation, p_station: station, p_date: date,
      p_payload: guardedPayload, p_revision: revision ?? null, p_confirmation: confirmation,
    });
    const error = response.error;
    const data = response.data as { status: string; conflicts?: Conflict[]; confirmation?: string; message?: string } | null;
    if (error) throw new Error(error.message || 'Speichern fehlgeschlagen. Bitte neu laden und erneut versuchen.');
    if (data?.status === 'saved') { assignmentsChanged(); return true; }
    const details = ((data?.conflicts ?? []) as Conflict[]).map(c =>
      `${c.overlap ? 'ACHTUNG: ZEITLICHE ÜBERSCHNEIDUNG ODER UNKLARE ZEITEN' : 'Bereits eingeplant'}\n${c.employee} · ${c.date}\nVorhanden: ${c.station} · ${c.shift} · ${clock(c.start)}–${clock(c.end)}\nZusätzlich/geändert: ${c.new_shift} · ${clock(c.new_start)}–${clock(c.new_end)}`
    ).join('\n\n');
    if (data?.status === 'confirm') {
      if (!window.confirm(`${details}\n\nSoll diese Mehrfachbelegung trotzdem gespeichert werden? Mit OK bestätigst du die Ausnahme bewusst.`)) return false;
      confirmation = data.confirmation ?? null;
      continue;
    }
    throw new Error([data?.message ?? 'Speichern fehlgeschlagen.', details].filter(Boolean).join('\n\n'));
  }
  throw new Error('Der Plan wird gerade mehrfach geändert. Bitte neu laden und erneut prüfen.');
}

export function showSaveError(error: unknown) {
  window.alert(error instanceof Error ? error.message : 'Speichern fehlgeschlagen. Bitte erneut versuchen.');
}
