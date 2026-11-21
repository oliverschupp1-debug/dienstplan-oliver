import { useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabaseClient';
import { onAssignmentsChanged } from '../events';
import { useShiftModels } from '../store/useShiftModels';
import type { ModelVersion, ModelDay } from '../utils/shiftModels';
export default function ShiftModelsGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false, request = 0, previous = "";
    async function load() {
      const n = ++request;
      try {
        const { data, error } = await supabase.rpc('schedule_models_read');
        if (error) throw error;
        const v = data.versions as ModelVersion[], d = data.days as ModelDay[];
        if (!disposed && n === request) {
          const signature = JSON.stringify(data);
          if (signature !== previous) { useShiftModels.getState().replace(v,d); previous = signature; }
          setReady(true); setError('');
        }
      } catch { if (!disposed && n === request) setError('Schichtmodelle konnten nicht geladen werden. Bitte die App neu laden.'); }
    }
    load();
    const off = onAssignmentsChanged(load);
    window.addEventListener('focus', load);
    const timer = window.setInterval(load, 60_000);
    return () => { disposed = true; window.clearInterval(timer); off(); window.removeEventListener('focus', load); };
  }, []);
  if (error) return <p role="alert">{error} <button onClick={() => window.location.reload()}>Neu laden</button></p>;
  return ready ? children : <p>Lade Schichtmodelle…</p>;
}
