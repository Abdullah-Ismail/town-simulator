import type { TownProfile } from '../profile';
import { genericProfile } from './generic';
import { iraqProfile } from './iraq';
import { erbilProfile } from './erbil';
import { turkeyProfile } from './turkey';

/** Town profiles by id. Add a new country by writing a profile and listing it here. */
export const PROFILES: Record<string, TownProfile> = {
  [genericProfile.id]: genericProfile,
  [iraqProfile.id]: iraqProfile,
  [erbilProfile.id]: erbilProfile,
  [turkeyProfile.id]: turkeyProfile,
};

export const DEFAULT_PROFILE = genericProfile;

export function profileById(id: string | undefined | null): TownProfile {
  if (!id) return DEFAULT_PROFILE;
  const p = PROFILES[id];
  if (!p) throw new Error(`Unknown town profile "${id}". Known: ${Object.keys(PROFILES).join(', ')}`);
  return p;
}

export { erbilProfile, genericProfile, iraqProfile, turkeyProfile };
