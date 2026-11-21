import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { readRows } from '../lib/readRows';
import { calculateMonthlyHours } from '../utils/monthlyHours';
import type { Employee, Assignment, DayOverride, OverrideShift } from '../utils/monthlyHours';
import { onAssignmentsChanged } from '../events';

import { useShiftModels } from "../store/useShiftModels";
type Access = { employee_id: string; station_id: string };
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
        const last = `${year}-${String(month + 1).padStart(2, '0')}-${new Date(year, month + 1, 0).getDate()}`;
        const [home, access] = await Promise.all([
          readRows<Employee>(supabase.from('employees').select('id,name,station_id').eq('station_id', stationId).order('id')),
          readRows<Access>(supabase.from('employee_station_access').select('employee_id,station_id').eq('station_id', stationId).order('id')),
        ]);
        const extras = access.length ? await readRows<Employee>(supabase.from('employees').select('id,name,station_id').in('id', access.map(a => a.employee_id)).order('id')) : [];
        const employees = [...new Map([...home, ...extras].map(e => [e.id, e])).values()];
        if (!employees.length) { if (!cancelled) setHoursMap({}); return; }
        const ids = employees.map(e => e.id);
        const allAccess = await readRows<Access>(supabase.from('employee_station_access').select('employee_id,station_id').in('employee_id', ids).order('id'));
        const stations = [...new Set([stationId, ...employees.map(e => e.station_id), ...allAccess.map(a => a.station_id)].filter(Boolean))];
        const [assignments, days] = await Promise.all([
          readRows<Assignment>(supabase.from('assignments').select('*').in('station_id', stations).in('employee_id', ids).gte('date', first).lte('date', last).order('id')),
          readRows<DayOverride>(supabase.from('day_overrides').select('id,date,station_id').in('station_id', stations).gte('date', first).lte('date', last).order('id')),
        ]);
        const shifts: OverrideShift[] = [];
        for (let offset = 0; offset < days.length; offset += 100) {
          shifts.push(...await readRows<OverrideShift>(supabase.from('override_shifts').select('override_id,name,start_time,end_time,employee').in('override_id', days.slice(offset, offset + 100).map(d => d.id)).order('id')));
        }
        if (!cancelled) setHoursMap(calculateMonthlyHours(employees, assignments, days, shifts, resolve));
      } catch (cause) {
        if (!cancelled) { setHoursMap({}); setError(cause instanceof Error ? cause.message : 'Stunden konnten nicht vollständig geladen werden.'); }
      } finally { if (!cancelled) setLoading(false); }
    }
    load();
    return () => { cancelled = true; };
  }, [stationId, year, month, reloadFlag, revision, resolve]);
  return { hoursMap, loading, error };
}
