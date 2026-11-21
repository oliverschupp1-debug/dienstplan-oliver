import type { StationShiftModel } from '../shiftModelsDefault';
export type ModelVersion = { id: string; version_no: number; station_id: string; valid_from: string; model: StationShiftModel };
export type ModelDay = { station_id: string; date: string; model: StationShiftModel };
export type ModelResolver = (station: string, date: string) => StationShiftModel;
export function createModelResolver(versions: ModelVersion[], days: ModelDay[]): ModelResolver {
  const fixed = new Map(days.map(d => [`${d.station_id}|${d.date}`, d.model]));
  const sorted = [...versions].sort((a,b) => b.valid_from.localeCompare(a.valid_from) || b.version_no - a.version_no);
  return (station, date) => {
    const model = fixed.get(`${station}|${date}`) ?? sorted.find(v => v.station_id === station && v.valid_from <= date)?.model;
    if (!model) throw new Error('Schichtmodell nicht verfügbar. Bitte neu laden.');
    return model;
  };
}
