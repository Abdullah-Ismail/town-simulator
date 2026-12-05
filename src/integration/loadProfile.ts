import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TownProfile } from '../sim/profile';
import { profileById, registerProfile } from '../sim/profiles';
import { profileKit } from '../sim/profileKit';

/** True when a --profile value is a file path rather than a built-in id. */
export const isProfileFile = (v: string) => /[\\/]|\.(ts|js|mjs)$/.test(v);

/**
 * Resolve a --profile value (Node only): a built-in id such as `generic`, or the
 * path to a file that exports a TownProfile (default export or any export with
 * an `id` and `household`). The profile is registered so it can be used by id.
 */
export async function loadProfile(value: string | undefined): Promise<TownProfile> {
  if (!value || !isProfileFile(value)) return profileById(value);
  const mod = (await import(pathToFileURL(resolve(value)).href)) as Record<string, unknown>;
  // A file can export the profile itself, or a function that receives the kit.
  const candidates = [mod.default, ...Object.values(mod)].map((x) => (typeof x === 'function' ? (x as (k: typeof profileKit) => unknown)(profileKit) : x));
  const found = candidates.find(
    (x): x is TownProfile => !!x && typeof x === 'object' && 'id' in x && 'household' in x && 'assignJobs' in x,
  );
  if (!found) throw new Error(`${value} does not export a town profile. Start from the template: npm run new-profile -- --id my-town`);
  return registerProfile(found);
}
