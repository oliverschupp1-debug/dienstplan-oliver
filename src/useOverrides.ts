import { readRows } from "./lib/readRows";
// src/useOverrides.ts
import { useEffect, useState, useCallback } from "react";
import { supabase } from "./lib/supabaseClient";
import { onAssignmentsChanged } from "./events";

type OverrideDayRow = {
  id: string;
  date: string;
};

type OverrideShiftRow = {
  id: string;
  override_id: string;
  name: string;
  start_time: string;
  end_time: string;
  employee: string | null;
};

export type OverrideShift = {
  name: string;
  start: string;
  end: string;
  employee: string | null;
};

export function useOverrides(stationId: string) {
  const [overrides, setOverrides] = useState<Record<string, OverrideShift[]>>(
    {}
  );
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!stationId) {
      setOverrides({});
      setLoading(false);
      return;
    }

    setLoading(true);

    let overrideDays: OverrideDayRow[];
    const shifts: OverrideShiftRow[] = [];
    try {
      overrideDays = await readRows<OverrideDayRow>(supabase.from('day_overrides').select('id,date').eq('station_id', stationId).order('id'));
      for (let offset = 0; offset < overrideDays.length; offset += 100) {
        const ids = overrideDays.slice(offset, offset + 100).map(day => day.id);
        shifts.push(...await readRows<OverrideShiftRow>(supabase.from('override_shifts').select('id,override_id,name,start_time,end_time,employee').in('override_id', ids).order('id')));
      }
    } catch (error) {
      console.error('Overrides konnten nicht vollständig geladen werden:', error);
      setLoading(false);
      return;
    }

    const map: Record<string, OverrideShift[]> = {};

    for (const day of overrideDays) {
      map[day.date] = [];
    }

    for (const shift of (shifts ?? []) as OverrideShiftRow[]) {
      const day = overrideDays.find((entry) => entry.id === shift.override_id);
      if (!day) continue;

      map[day.date].push({
        name: shift.name,
        start: shift.start_time,
        end: shift.end_time,
        employee: shift.employee ?? null,
      });
    }

    setOverrides(map);
    setLoading(false);
  }, [stationId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const off = onAssignmentsChanged(() => load());

    return () => {
      off();
    };
  }, [load]);


  return { overrides, loading, reload: load };
}