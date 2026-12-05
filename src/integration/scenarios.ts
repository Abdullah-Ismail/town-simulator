import type { Resident } from '../sim/types';
import type { NetworkConditions } from './http';

/**
 * Stress scenarios: the same town on a hard day. A scenario can change how
 * often residents use the app (a sale rush, a holiday, exam week, ten times
 * the users) and the network they use it on (bad internet). The report then
 * compares the stress window with the rest of the run.
 *
 *   npm run bridge -- ... --scenario rush            # one
 *   npm run bridge -- ... --scenario rush,bad-internet --stress-day 3
 *
 * Usage changes apply to journey tests (`defineAppTest`); network trouble
 * applies to every adapter, because it lives in the shared HTTP client.
 */
export interface LoadContext {
  /** Sim day, from 1. */
  day: number;
  hour: number;
  resident: Readonly<Resident>;
  /** The resident's user groups (see usertypes.ts). */
  groups: readonly string[];
}

export interface Scenario {
  id: string;
  name: string;
  /** Plain description for the report; `{day}` is replaced with the stress day. */
  description: string;
  /** When the stress is on (for the before/during comparison). Default: all the time. */
  window?(day: number, hour: number, stressDay: number): boolean;
  /** Multiplier on how often a resident starts journeys (1 = normal). */
  load?(c: LoadContext, stressDay: number): number;
  network?: NetworkConditions;
}

const isStudent = (c: LoadContext) => c.resident.occupation === 'student' || c.groups.includes('student') || c.groups.includes('learner');

export const SCENARIOS: Record<string, Scenario> = {
  rush: {
    id: 'rush',
    name: 'Sale rush',
    description: 'A big sale on day {day}: from 17:00 to 23:00 everyone uses the app six times as often.',
    window: (day, hour, sd) => day === sd && hour >= 17 && hour < 23,
    load: (c, sd) => (c.day === sd && c.hour >= 17 && c.hour < 23 ? 6 : 1),
  },
  holiday: {
    id: 'holiday',
    name: 'Holiday',
    description: 'A two-day holiday from day {day}: people are off and use the app twice as often, mostly late morning to night.',
    window: (day, _h, sd) => day === sd || day === sd + 1,
    load: (c, sd) => (c.day === sd || c.day === sd + 1 ? (c.hour < 10 ? 0.5 : 2.5) : 1),
  },
  'exam-week': {
    id: 'exam-week',
    name: 'Exam week',
    description: 'Exams for five days from day {day}: students and learners use the app four times as often, most of all in the evening.',
    window: (day, _h, sd) => day >= sd && day < sd + 5,
    load: (c, sd) => (c.day >= sd && c.day < sd + 5 && isStudent(c) ? (c.hour >= 16 ? 5 : 3) : 1),
  },
  'load-10x': {
    id: 'load-10x',
    name: '10 times the users',
    description: 'Ten times the usual traffic for the whole run, as if the town were ten times bigger.',
    load: () => 10,
  },
  'bad-internet': {
    id: 'bad-internet',
    name: 'Bad internet',
    description: 'A weak mobile network for the whole run: answers take 0.3 to 8 s longer, 4% of requests never arrive and 2% of answers are lost after the app did the work.',
    network: {
      label: 'bad mobile network',
      // Mostly a few hundred ms, with a long tail of multi-second waits.
      extraMs: (rng) => Math.round(300 + 7700 * rng.next() ** 3),
      dropBefore: 0.04,
      dropAfter: 0.02,
    },
  },
};

export interface ActiveStress {
  scenarios: Scenario[];
  stressDay: number;
  load(c: LoadContext): number;
  inWindow(day: number, hour: number): boolean;
  /** One line per scenario, for the report. */
  describe(): string[];
}

/** Turn `--scenario a,b` (and extra scenarios from the test) into one active stress setup. */
export function activeStress(ids: string | undefined, days: number, stressDay?: number, extra: Scenario[] = []): ActiveStress | undefined {
  if (!ids) return undefined;
  const all: Record<string, Scenario> = { ...SCENARIOS, ...Object.fromEntries(extra.map((s) => [s.id, s])) };
  const scenarios = ids.split(',').map((id) => {
    const s = all[id.trim()];
    if (!s) throw new Error(`Unknown scenario "${id}". Try: ${Object.keys(all).join(', ')}.`);
    return s;
  });
  const sd = Math.min(days, Math.max(1, stressDay ?? Math.min(2, days)));
  return {
    scenarios,
    stressDay: sd,
    load: (c) => scenarios.reduce((m, s) => m * (s.load?.(c, sd) ?? 1), 1),
    // Scenarios without a window (bad internet, 10x) last the whole run; the
    // window is the timed ones, if any.
    inWindow: (day, hour) => {
      const timed = scenarios.filter((s) => s.window);
      return timed.length ? timed.some((s) => s.window!(day, hour, sd)) : true;
    },
    describe: () => scenarios.map((s) => `${s.name}: ${s.description.replace('{day}', String(sd))}`),
  };
}
