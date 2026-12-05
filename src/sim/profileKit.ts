import { hm } from './clock';
import { hire, shift, week, type TownProfile } from './profile';
import { erbilProfile, genericProfile, iraqProfile, turkeyProfile } from './profiles';

/**
 * Everything a town profile file needs, handed to it by the simulator so the
 * file works from any folder without import paths:
 *
 *   export default function ({ genericProfile }: ProfileKit): TownProfile {
 *     return { ...genericProfile, id: 'my-town', name: 'My town', ... };
 *   }
 */
export const profileKit = {
  hm,
  hire,
  shift,
  week,
  genericProfile,
  examples: { iraq: iraqProfile, erbil: erbilProfile, turkey: turkeyProfile },
};
export type ProfileKit = typeof profileKit;
export type { TownProfile };
