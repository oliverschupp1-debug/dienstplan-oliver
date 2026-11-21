import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { onAssignmentsChanged } from '../events';

import { useShiftModels } from "../store/useShiftModels";
export function useAllMonthlyHours(stationId: string | null, year: number, month: number, reloadFlag: number) {
  const resolve = useShiftModels(s => s.resolve);
  const [hoursMap, setHoursMap] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => onAssignmentsChanged(() => setRevision(n => n + 1)), []);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true); setError(null);
      if (!stationId) { setHoursMap({}); setLoading(false); return; }
      try {
        const first = `${year}-${String(month + 1).padStart(2, '0')}-01`;
        // The server returns totals only; foreign roster details stay behind RLS.
        const { data, error: rpcError } = await supabase.rpc('schedule_monthly_hours', {
          p_station: stationId, p_month: first,
        });
        if (rpcError) throw new Error(rpcError.message);
        if (!cancelled) setHoursMap(data ?? {});
      } catch (cause) {
        if (!cancelled) { setHoursMap({}); setError(cause instanceof Error ? cause.message : 'Stunden konnten nicht vollständig geladen werden.'); }
      } finally { if (!cancelled) setLoading(false); }
    }
    load();
    return () => { cancelled = true; };
  }, [stationId, year, month, reloadFlag, revision, resolve]);
  return { hoursMap, loading, error };
}
