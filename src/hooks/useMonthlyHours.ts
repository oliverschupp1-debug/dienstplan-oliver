import { useAllMonthlyHours } from "./useAllMonthlyHours";

export function useMonthlyHours(stationId: string | null, employeeId: string | null, year: number, month: number) {
  const { hoursMap, loading } = useAllMonthlyHours(stationId, year, month, 0);
  return { hours: employeeId ? hoursMap[employeeId] ?? 0 : 0, loading };
}
