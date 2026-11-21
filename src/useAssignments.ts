import { readRows } from "./lib/readRows";
// src/useAssignments.ts
import { useEffect, useState, useCallback } from "react";
import { writeSchedule, showSaveError } from "./lib/scheduling";
import { supabase } from "./lib/supabaseClient";
import { onAssignmentsChanged } from "./events";

export type Assignment = {
  id: string;
  station_id: string;
  date: string;
  shift_name: string;
  employee_id: string;
};

export function useAssignments(stationId: string) {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAssignments = useCallback(async () => {
    if (!stationId) {
      setAssignments([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const data = await readRows<Assignment>(supabase.from('assignments').select('*').eq('station_id', stationId).order('date').order('id'));
      setAssignments(data);
    } catch (error) { showSaveError(error); }

    setLoading(false);
  }, [stationId]);

  async function addAssignment(a: {
    date: string;
    shift_name: string;
    employee_id: string;
    station_id: string;
  }) {
    try { return await writeSchedule('assign', a.station_id, a.date, a); }
    catch (error) { showSaveError(error); return false; }
  }

  async function removeAssignment(id: string) {
    const row = assignments.find(a => a.id === id);
    if (!row) return false;
    try { return await writeSchedule('remove', row.station_id, row.date, { id }); }
    catch (error) { showSaveError(error); return false; }
  }

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  useEffect(() => {
    const off = onAssignmentsChanged(() => {
      loadAssignments();
    });

    return () => {
      off();
    };
  }, [loadAssignments]);

  return {
    assignments,
    loading,
    addAssignment,
    removeAssignment,
    reload: loadAssignments,
  };
}