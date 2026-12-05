import type { Rng } from './rng';
import type { Building, BuildingKind, ChronicCondition, DiseaseId, Hours, Occupation, Resident, Shift } from './types';

/**
 * A town profile holds everything that makes a town look like a real place:
 * who lives there, the working week, opening hours, staffing, chronic disease
 * rates and the seasons. The simulation engine stays the same; swap the profile
 * to test an app against a different country.
 *
 * Profiles live in src/sim/profiles/. Every number in a real-world profile
 * should be documented with its source (see docs/calibration.md).
 */
export interface TownProfile {
  id: string;
  name: string;
  /** One line on what the profile is calibrated to. */
  description: string;
  /** Weekly rest days, as weekday indices (0 = Monday ... 6 = Sunday). */
  restDays: number[];
  /** Age from which residents count as "elderly" (slower, frailer). */
  elderlyAge: number;
  names: { female: string[]; male: string[]; family: string[] };
  /** One household's members. Called once per home until the town is full. */
  household(rng: Rng): Member[];
  /** Chronic conditions for a resident of this age and sex. */
  chronic(age: number, sex: 'F' | 'M', rng: Rng): ChronicCondition[];
  /** Mean of the activeness trait (0..1), which drives sport and fitness. */
  activeness(age: number, sex: 'F' | 'M'): number;
  /** Optional address format for homes (house number, street index from 0). */
  homeName?(houseNo: number, street: number): string;
  /** Names, hours and waits of the town's buildings, by layout slot. */
  buildings: Record<BuildingSlot, BuildingSpec>;
  /** Give residents jobs, school places and shifts. */
  assignJobs(residents: Resident[], ctx: JobContext): void;
  /** Daily rhythm: start times (minute of day) tried in order for meals, and default sleep. */
  routine: {
    lunch: number[];
    dinner: number[];
    adultBedtime: number;
    adultWake: number;
  };
  /**
   * Monthly multipliers (Jan..Dec) for each disease's background rate.
   * They are normalised to average 1, so seasons move cases around the year
   * without changing the annual total.
   */
  season: Partial<Record<DiseaseId | 'foodPoisoning', number[]>>;
  /** Month (0 = January) the sim starts in when none is given. */
  defaultStartMonth: number;
  /**
   * Which languages residents can read an app in (ISO codes), as weighted
   * groups. Used by app tests to find residents an app's languages leave out.
   * Default: everyone reads English.
   */
  languages?(age: number, techSavvy: number): readonly (readonly [string[], number])[];
  /**
   * Money, for app tests that need budgets (shops, bills, fares). Monthly
   * personal income by occupation, in the profile's currency. Default: the
   * generic town's US-dollar bands.
   */
  money?: { currency: string; monthlyIncome(occupation: Occupation, age: number): number };
  /**
   * Share of people of this age and sex who use the internet (0..1), from
   * national phone and internet surveys. Residents drawn as offline never use
   * an app. Default: everyone is online.
   */
  online?(age: number, sex: 'F' | 'M'): number;
  /** Weather chances and temperatures by month, for the look of the town (see weather.ts). Default: temperate. */
  climate?: import('./weather').Climate;
}

export type Member = { age: number; sex: 'F' | 'M' };

export interface BuildingSpec {
  name: string;
  hours?: Hours | 'always';
  days?: boolean[];
  waitMinutes?: [number, number];
}

/** Fixed slots in the town layout (see map.ts). Profiles name and time them. */
export type BuildingSlot =
  | 'parkNorth'
  | 'gym'
  | 'school'
  | 'officesNorth'
  | 'hospital'
  | 'clinicEast'
  | 'supermarket'
  | 'police'
  | 'officesCentral'
  | 'officesEast'
  | 'cafeCorner'
  | 'cafeWest'
  | 'clinicWest'
  | 'parkSouth';

export const SLOT_KIND: Record<BuildingSlot, BuildingKind> = {
  parkNorth: 'park',
  gym: 'gym',
  school: 'school',
  officesNorth: 'office',
  hospital: 'hospital',
  clinicEast: 'clinic',
  supermarket: 'supermarket',
  police: 'police',
  officesCentral: 'office',
  officesEast: 'office',
  cafeCorner: 'cafe',
  cafeWest: 'cafe',
  clinicWest: 'clinic',
  parkSouth: 'park',
};

export interface JobContext {
  rng: Rng;
  /** Building id for a layout slot. */
  slot(slot: BuildingSlot): number;
  byKind(kind: BuildingKind): Building[];
  restDays: number[];
}

/** Helpers for writing shifts. */
export const week = {
  all: (pred: (d: number) => boolean): boolean[] => Array.from({ length: 7 }, (_, d) => pred(d)),
  /** Every day that is not a rest day. */
  working: (restDays: number[]): boolean[] => week.all((d) => !restDays.includes(d)),
  /** Every day except the given ones. */
  except: (...days: number[]): boolean[] => week.all((d) => !days.includes(d)),
  /** `n` days on, staggered by `offset` (for 24/7 rotas). */
  rota: (n: number, offset: number): boolean[] => week.all((d) => (d + offset) % 7 < n),
};

export const shift = (start: number, end: number, days: boolean[]): Shift => ({ start, end, days });

/** Give a job to the first free adult who fits. Returns the resident, if any. */
export function hire(
  pool: Resident[],
  occupation: Occupation,
  workId: number,
  s: Shift,
  fits: (r: Resident) => boolean = () => true,
): Resident | undefined {
  const r = pool.find((x) => x.occupation === 'none' && fits(x));
  if (!r) return undefined;
  r.occupation = occupation;
  r.workId = workId;
  r.shift = s;
  return r;
}

/** Normalised monthly factor for a disease (1 when the profile has no season for it). */
export function seasonFactor(profile: TownProfile, disease: DiseaseId | 'foodPoisoning', month: number): number {
  const s = profile.season[disease];
  if (!s || s.length !== 12) return 1;
  const mean = s.reduce((a, b) => a + b, 0) / 12;
  return mean > 0 ? s[((month % 12) + 12) % 12] / mean : 1;
}
