import { create } from 'zustand';
import { createModelResolver, type ModelVersion, type ModelDay, type ModelResolver } from '../utils/shiftModels';
export const useShiftModels = create<{ versions: ModelVersion[]; days: ModelDay[]; resolve: ModelResolver; replace: (v: ModelVersion[], d: ModelDay[]) => void }>(set => ({
  versions: [], days: [], resolve: () => { throw new Error('Schichtmodelle werden geladen.'); },
  replace: (versions, days) => set({ versions, days, resolve: createModelResolver(versions, days) }),
}));
