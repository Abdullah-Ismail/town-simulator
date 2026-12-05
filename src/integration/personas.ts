import type { TownProfile } from '../sim/profile';
import { hash01, Rng } from '../sim/rng';
import type { Resident } from '../sim/types';

/**
 * How a resident behaves as an app user. Real users are not test scripts:
 * some are impatient, some are not good with technology, some only read
 * Arabic, some tap "Pay" twice, and some give up and leave a bad review.
 *
 * A style is fixed per resident (from their age, tech-savviness, the town
 * profile and the seed), so the same seed gives the same people.
 */
export type PersonaId = 'everyday' | 'impatient' | 'low-tech' | 'careful';

export interface UserStyle {
  persona: PersonaId;
  /** Plain name for reports. */
  label: string;
  /** Longest wait for an answer before they give up on a step, in ms. */
  patienceMs: number;
  /** Times they try a step again after a server error or no answer. */
  retries: number;
  /** Chance they tap a "submit" step twice (steps marked doubleTap). */
  doubleTap: number;
  /** Chance of a slip where the test asks (a.mistake()): a typo, a wrong field. */
  mistakes: number;
  /** Failed journeys before they stop using the app. */
  giveUpAfter: number;
  /** Languages they can read the app in. */
  reads: string[];
}

export const PERSONAS: Record<PersonaId, Omit<UserStyle, 'persona' | 'reads'>> = {
  everyday: { label: 'Everyday user', patienceMs: 10_000, retries: 1, doubleTap: 0.03, mistakes: 0.05, giveUpAfter: 4 },
  impatient: { label: 'Impatient', patienceMs: 3_000, retries: 0, doubleTap: 0.12, mistakes: 0.08, giveUpAfter: 2 },
  'low-tech': { label: 'Not good with technology', patienceMs: 20_000, retries: 2, doubleTap: 0.15, mistakes: 0.25, giveUpAfter: 3 },
  careful: { label: 'Patient and careful', patienceMs: 30_000, retries: 2, doubleTap: 0, mistakes: 0.02, giveUpAfter: 6 },
};

/** Test-script behaviour: never gives up, never retries, never slips. For `--behaviour simple`. */
export const SIMPLE_STYLE: Omit<UserStyle, 'reads'> = {
  persona: 'everyday',
  label: 'Simple (test script)',
  patienceMs: Infinity,
  retries: 0,
  doubleTap: 0,
  mistakes: 0,
  giveUpAfter: Infinity,
};

export function userStyle(r: Readonly<Resident>, profile: TownProfile, seed: number, simple = false): UserStyle {
  const rng = new Rng(Math.floor(hash01(seed, r.id, 7331) * 2 ** 31));
  const groups = profile.languages?.(r.age, r.traits.techSavvy) ?? [[['en'], 1]];
  const reads = rng.weighted(groups.map(([langs, w]) => [langs, Math.max(0, w)] as const));
  if (simple) return { ...SIMPLE_STYLE, reads: [...reads] };
  const tech = r.traits.techSavvy;
  let persona: PersonaId;
  if (tech < 0.3 || (r.age >= 65 && tech < 0.5)) persona = 'low-tech';
  else if (rng.chance(r.age < 35 ? 0.3 : 0.18)) persona = 'impatient';
  else if (rng.chance(r.age >= 45 ? 0.3 : 0.15)) persona = 'careful';
  else persona = 'everyday';
  return { persona, ...PERSONAS[persona], reads: [...reads] };
}

const LANGUAGE_NAMES: Record<string, string> = { ar: 'Arabic', en: 'English', ku: 'Kurdish', tr: 'Turkish', fa: 'Persian', fr: 'French', es: 'Spanish', de: 'German' };
export const languageName = (code: string) => LANGUAGE_NAMES[code] ?? code;

/** Star rating (1-5) from how a resident's journeys went. */
export function stars(tried: number, failed: number, quit: boolean): number {
  if (quit) return 1;
  if (tried === 0) return 3;
  const f = failed / tried;
  return f === 0 ? 5 : f < 0.1 ? 4 : f < 0.25 ? 3 : f < 0.5 ? 2 : 1;
}
