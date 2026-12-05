import type { TownProfile } from '../sim/profile';
import { hash01, Rng } from '../sim/rng';
import type { Occupation, Resident } from '../sim/types';

/**
 * User groups: which residents an app is for, and what each of them brings.
 * A shop has shoppers with budgets, a training app has learners with goals,
 * a ride app has drivers and riders, a clinic app has patients. Pick the
 * presets that fit (`USER_TYPES`) or write your own.
 *
 * A resident can belong to several groups (a parent who is also a shopper).
 * Details are seeded per resident, so the same seed gives the same people.
 */
export type Detail = string | number | boolean | string[] | number[];

export interface UserType {
  /** Short id used in journeys' `for`, e.g. 'shopper'. */
  id: string;
  /** Plain name for reports. */
  label: string;
  /** Who in the town fits this group. */
  who: (r: Readonly<Resident>, town: TownInfo) => boolean;
  /** Extra details each member gets (budget, course, vehicle...). */
  details?: (r: Readonly<Resident>, rng: Rng, town: TownInfo) => Record<string, Detail>;
}

/** What a user type may look up about the town. */
export interface TownInfo {
  profile: TownProfile;
  /** Everyone living in the same home as this resident (themself included). */
  household(r: Readonly<Resident>): readonly Readonly<Resident>[];
  currency: string;
  monthlyIncome(r: Readonly<Resident>): number;
}

/** The generic town's monthly income bands, in USD (illustrative, not calibrated). */
export const GENERIC_MONEY: Required<TownProfile>['money'] = {
  currency: 'USD',
  monthlyIncome: (o: Occupation) =>
    ({ doctor: 9000, nurse: 4500, police: 4200, teacher: 4000, office: 4200, shop: 2600, barista: 2200, trainer: 3000, retired: 2000, homemaker: 0, unemployed: 0, student: 0, none: 0 })[o],
};

export function townInfo(residents: readonly Readonly<Resident>[], profile: TownProfile): TownInfo {
  const homes = new Map<number, Readonly<Resident>[]>();
  for (const r of residents) homes.set(r.homeId, [...(homes.get(r.homeId) ?? []), r]);
  const money = profile.money ?? GENERIC_MONEY;
  return {
    profile,
    household: (r) => homes.get(r.homeId) ?? [r],
    currency: money.currency,
    monthlyIncome: (r) => money.monthlyIncome(r.occupation, r.age),
  };
}

/** Household income a month: what everyone at home earns. */
export const householdIncome = (r: Readonly<Resident>, t: TownInfo) => t.household(r).reduce((a, m) => a + t.monthlyIncome(m), 0);

const round = (x: number, to: number) => Math.max(to, Math.round(x / to) * to);

export const USER_TYPES = {
  /** Adults who buy for their home. Budget per shopping trip from household income. */
  shopper: {
    id: 'shopper',
    label: 'Shoppers',
    who: (r) => r.age >= 18,
    details: (r, rng, t) => {
      const home = t.household(r);
      const monthly = householdIncome(r, t);
      const iqd = t.currency === 'IQD';
      // Homes with no earnings live on support or family help (assumed: minimum wage in Iraq, 1,500 USD elsewhere).
      const base = monthly > 0 ? monthly : iqd ? 350_000 : 1500;
      // About a fifth of household income goes on shopping, over about 8 trips a month.
      return {
        budget: round((base * 0.2 * rng.range(0.6, 1.4)) / 8, iqd ? 1000 : 1),
        currency: t.currency,
        householdSize: home.length,
        pays: rng.chance(t.currency === 'IQD' ? 0.7 : 0.15) ? 'cash' : 'card',
      };
    },
  },
  /** School pupils and university students. */
  student: {
    id: 'student',
    label: 'Students',
    who: (r) => r.occupation === 'student',
    details: (r, rng) => ({
      level: r.age < 12 ? 'primary' : r.age < 18 ? 'secondary' : 'university',
      year: r.age < 18 ? Math.max(1, r.age - 5) : rng.int(1, 4),
      studyMinutesPerDay: rng.int(r.age < 12 ? 20 : 45, r.age < 18 ? 120 : 240),
    }),
  },
  /** Adults learning a skill (training, courses, fitness programmes). */
  learner: {
    id: 'learner',
    label: 'Learners',
    who: (r) => r.age >= 16 && r.age < 65,
    details: (r, rng) => ({
      goal: rng.pick(r.occupation === 'unemployed' ? ['find a job', 'new skill'] : ['new skill', 'promotion', 'hobby', 'certificate']),
      level: rng.weighted([
        ['beginner', 0.5],
        ['intermediate', 0.35],
        ['advanced', 0.15],
      ] as const),
      minutesPerDay: rng.pick([10, 15, 20, 30, 45, 60]),
    }),
  },
  /** People who need care now or often: chronic conditions, older age, or ill. */
  patient: {
    id: 'patient',
    label: 'Patients',
    who: (r) => r.chronic.length > 0 || r.age >= 60 || r.illness !== null,
    details: (r) => ({ conditions: [...r.chronic], regularMedicine: r.chronic.length > 0, elderly: r.age >= 60 }),
  },
  /** Parents of children under 18 living at home. */
  parent: {
    id: 'parent',
    label: 'Parents',
    who: (r, t) => r.age >= 20 && t.household(r).some((m) => m.age < 18 && r.age - m.age >= 16),
    details: (r, _rng, t) => ({ childrenAges: t.household(r).filter((m) => m.age < 18 && r.age - m.age >= 16).map((m) => m.age) }),
  },
  /** Working adults who drive for a living or commute by car. */
  driver: {
    id: 'driver',
    label: 'Drivers',
    who: (r) => r.age >= 21 && r.age < 70 && r.workId !== null && hash01(r.id, 4242) < 0.45,
    details: (_r, rng) => ({ vehicle: rng.weighted([['car', 0.75], ['motorbike', 0.1], ['van', 0.15]] as const), rating: Math.round(rng.range(4.2, 5) * 10) / 10 }),
  },
  /** Anyone 16+ who books or pays for a service (rides, deliveries, tickets). */
  customer: {
    id: 'customer',
    label: 'Customers',
    who: (r) => r.age >= 16,
  },
} satisfies Record<string, UserType>;

/** Staff of the app's business, by town occupation, e.g. `staff('shop', 'barista')` or `staff('doctor', 'nurse')`. */
export function staff(...occupations: Occupation[]): UserType {
  return { id: 'staff', label: 'Staff', who: (r) => occupations.includes(r.occupation), details: (r) => ({ role: r.occupation }) };
}

/** Groups and details for one resident. */
export interface Membership {
  types: string[];
  details: Record<string, Detail>;
}

export function membership(r: Readonly<Resident>, types: readonly UserType[], town: TownInfo, seed: number): Membership {
  const out: Membership = { types: [], details: {} };
  for (const t of types) {
    if (!t.who(r, town)) continue;
    out.types.push(t.id);
    const rng = new Rng(Math.floor(hash01(seed, r.id, t.id.length * 977 + t.id.charCodeAt(0)) * 2 ** 31));
    Object.assign(out.details, t.details?.(r, rng, town) ?? {});
  }
  return out;
}
