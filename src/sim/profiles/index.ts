import type { TownProfile } from '../profile';
import { genericProfile } from './generic';
import { iraqProfile } from './iraq';

/** Town profiles by id. Add a new country by writing a profile and listing it here. */
export const PROFILES: Record<string, TownProfile> = {
  [genericProfile.id]: genericProfile,
  [iraqProfile.id]: iraqProfile,
};

export const DEFAULT_PROFILE = genericProfile;

export function profileById(id: string | undefined | null): TownProfile {
  if (!id) return DEFAULT_PROFILE;
  const p = PROFILES[id];
  if (!p) throw new Error(`Unknown town profile "${id}". Known: ${Object.keys(PROFILES).join(', ')}`);
  return p;
}

export { genericProfile, iraqProfile };
