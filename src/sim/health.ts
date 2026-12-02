import type { Rng } from './rng';
import type { DiseaseId, Illness, Resident } from './types';

export interface Disease {
  id: DiseaseId;
  label: string;
  /** Per-hour transmission chance per contagious contact (0 = not contagious). */
  beta: number;
  incubationHours: [number, number];
  durationHours: [number, number];
  peak: [number, number];
  /** Days of immunity after recovering. */
  immunityDays: number;
  /** Background chance per resident per day (seeds outbreaks). */
  backgroundPerDay: number;
}

export const DISEASES: Record<DiseaseId, Disease> = {
  cold: {
    id: 'cold',
    label: 'Common cold',
    beta: 0.004,
    incubationHours: [24, 48],
    durationHours: [72, 168],
    peak: [0.15, 0.45],
    immunityDays: 30,
    backgroundPerDay: 0.004,
  },
  flu: {
    id: 'flu',
    label: 'Flu',
    beta: 0.004,
    incubationHours: [24, 72],
    durationHours: [120, 240],
    peak: [0.35, 0.8],
    immunityDays: 180,
    backgroundPerDay: 0.0012,
  },
  gastro: {
    id: 'gastro',
    label: 'Stomach bug',
    beta: 0.003,
    incubationHours: [12, 48],
    durationHours: [24, 72],
    peak: [0.3, 0.6],
    immunityDays: 60,
    backgroundPerDay: 0.001,
  },
  foodPoisoning: {
    id: 'foodPoisoning',
    label: 'Food poisoning',
    beta: 0,
    incubationHours: [2, 8],
    durationHours: [12, 48],
    peak: [0.35, 0.7],
    immunityDays: 0,
    backgroundPerDay: 0,
  },
  sprain: {
    id: 'sprain',
    label: 'Sprain / sports injury',
    beta: 0,
    incubationHours: [0, 0],
    durationHours: [72, 240],
    peak: [0.3, 0.55],
    immunityDays: 0,
    backgroundPerDay: 0,
  },
  chronicFlare: {
    id: 'chronicFlare',
    label: 'Chronic condition flare-up',
    beta: 0,
    incubationHours: [0, 6],
    durationHours: [24, 96],
    peak: [0.45, 0.9],
    immunityDays: 0,
    backgroundPerDay: 0,
  },
};

/** Severity at which a resident stays home instead of work/school/sports. */
export const SICK_LEAVE = 0.35;
/** Severity that needs a hospital. */
export const HOSPITAL = 0.7;
/** Hospitalised residents go home below this. */
export const DISCHARGE = 0.25;

export function frailty(r: Resident): number {
  let f = 1;
  if (r.age >= 70) f += 0.4;
  else if (r.age < 6) f += 0.2;
  f += r.chronic.length * 0.15;
  f -= (r.needs.fitness - 50) / 250;
  return Math.max(0.6, f);
}

export function susceptibility(r: Resident): number {
  let s = 1;
  if (r.age < 10 || r.age >= 70) s += 0.5;
  if (r.needs.energy < 30) s += 0.3;
  if (r.needs.satiety < 25) s += 0.2;
  s -= (r.needs.fitness - 50) / 200;
  return Math.max(0.3, s);
}

export function contract(r: Resident, disease: DiseaseId, rng: Rng): Illness {
  const d = DISEASES[disease];
  const peak = Math.min(0.98, rng.range(d.peak[0], d.peak[1]) * frailty(r));
  return {
    disease,
    stage: d.incubationHours[1] > 0 ? 'incubating' : 'symptomatic',
    incubationLeft: rng.range(d.incubationHours[0], d.incubationHours[1]),
    progress: 0,
    duration: rng.range(d.durationHours[0], d.durationHours[1]),
    peak,
    severity: 0,
    treated: false,
    reportedLevel: 0,
  };
}

export function isContagious(r: Resident): boolean {
  const ill = r.illness;
  return !!ill && ill.stage === 'symptomatic' && DISEASES[ill.disease].beta > 0;
}

export function canCatch(r: Resident, disease: DiseaseId, now: number): boolean {
  if (r.illness) return false;
  const until = r.immunity[disease];
  return until === undefined || until <= now;
}

/**
 * Advance an illness by one hour. Severity follows a bell curve over the
 * illness duration; treatment and hospital care speed recovery.
 * Returns 'recovered' when it is over.
 */
export function progressHour(r: Resident): 'ongoing' | 'symptoms' | 'recovered' {
  const ill = r.illness;
  if (!ill) return 'ongoing';
  if (ill.stage === 'incubating') {
    ill.incubationLeft -= 1;
    if (ill.incubationLeft > 0) return 'ongoing';
    ill.stage = 'symptomatic';
    ill.severity = Math.max(0.05, ill.peak * 0.25);
    return 'symptoms';
  }
  let rate = 1;
  if (ill.treated) rate *= 1.6;
  if (r.care.admitted) rate *= 1.8;
  if (r.activity === 'sleeping' || r.activity === 'resting') rate *= 1.15;
  if (r.activity === 'working' || r.activity === 'exercising') rate *= 0.85;
  ill.progress += rate;
  const t = ill.progress / ill.duration;
  if (t >= 1) return 'recovered';
  // Rise quickly to the peak (at 30% of the course), then decline.
  const shape = t < 0.3 ? 0.25 + 0.75 * (t / 0.3) : 1 - (t - 0.3) / 0.7;
  ill.severity = Math.max(0.02, ill.peak * shape);
  return 'ongoing';
}

/** Medical treatment lowers the remaining peak of the illness. */
export function treat(r: Resident, strength: number): void {
  const ill = r.illness;
  if (!ill) return;
  ill.treated = true;
  ill.peak *= 1 - 0.4 * strength;
  ill.severity = Math.min(ill.severity, ill.peak);
}
