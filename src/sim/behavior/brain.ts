import type { TownMap } from '../map';
import type { TownProfile } from '../profile';
import type { Rng } from '../rng';
import type { Illness, PlanBlock, Resident } from '../types';
import type { AppAdvice } from '../plugins/plugin';

export interface BrainContext {
  map: TownMap;
  rng: Rng;
  day: number;
  weekday: number;
  /** Is today a weekly rest day in this town (e.g. Friday/Saturday in Iraq)? */
  restDay: boolean;
  /** Calendar month, 0 = January. */
  month: number;
  profile: TownProfile;
  minuteOfDay: number;
  /** Ask the resident's installed apps for advice about this moment. */
  consultApps(resident: Resident, moment: KeyMoment): AppAdvice[];
}

/**
 * Key moments are the decisions worth spending "thinking" on. Today the rule
 * brain answers them instantly; a later Claude-powered brain can answer the
 * same moments asynchronously without changing the simulation loop.
 */
export type KeyMoment =
  | { kind: 'feltSick'; illness: Illness }
  | { kind: 'worsened'; illness: Illness };

export type CareAction = 'hospital' | 'clinic' | 'rest' | 'ignore';

export interface Decision {
  action: CareAction;
  reason: string;
}

export interface Brain {
  readonly id: string;
  /** Build the resident's plan for the given day (called at midnight). */
  planDay(resident: Resident, ctx: BrainContext): PlanBlock[];
  /** Decide what to do at a key moment. May be async (e.g. an LLM call). */
  decide(resident: Resident, moment: KeyMoment, ctx: BrainContext): Decision | Promise<Decision>;
}
