import type { TownProfile } from '../profile';
import { genericProfile } from './generic';
import { erbilProfile } from './examples/erbil';
import { iraqProfile } from './examples/iraq';
import { turkeyProfile } from './examples/turkey';

/**
 * Town profiles by id. `generic` is the default everywhere: a neutral town that
 * belongs to no country. The others are worked examples of real places, each
 * calibrated with sources (see docs/profiles.md); copy one to add your own, or
 * load your own file with `--profile ./my-town.ts` (see docs/add-your-place.md).
 */
export const PROFILES: Record<string, TownProfile> = {
  [genericProfile.id]: genericProfile,
  [iraqProfile.id]: iraqProfile,
  [erbilProfile.id]: erbilProfile,
  [turkeyProfile.id]: turkeyProfile,
};

export const DEFAULT_PROFILE = genericProfile;

/** Make a profile available by id (used when a profile is loaded from a file). */
export function registerProfile(p: TownProfile): TownProfile {
  PROFILES[p.id] = p;
  return p;
}

export function profileById(id: string | undefined | null): TownProfile {
  if (!id) return DEFAULT_PROFILE;
  const p = PROFILES[id];
  if (!p) throw new Error(`Unknown town profile "${id}". Built in: ${Object.keys(PROFILES).join(', ')}. To use your own, pass the path to its file (for example --profile ./my-town.ts).`);
  return p;
}

export { erbilProfile, genericProfile, iraqProfile, turkeyProfile };
