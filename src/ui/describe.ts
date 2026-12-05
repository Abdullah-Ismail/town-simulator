import { DISEASES } from '../sim/health';
import type { TimedEvent } from '../sim/events';
import type { Activity, Occupation, Resident } from '../sim/types';
import type { World } from '../sim/world';

export const ACTIVITY_LABELS: Record<Activity, string> = {
  sleeping: 'Sleeping',
  home: 'At home',
  eating: 'Eating',
  working: 'Working',
  school: 'At school',
  exercising: 'Working out',
  playing: 'Playing',
  walking: 'Walking',
  shopping: 'Shopping',
  socializing: 'Socializing',
  commuting: 'On the way',
  resting: 'Resting (sick)',
  clinic: 'At the clinic',
  hospitalized: 'In hospital',
};

export const OCCUPATION_LABELS: Record<Occupation, string> = {
  none: 'Young child',
  student: 'Student',
  doctor: 'Doctor',
  nurse: 'Nurse',
  police: 'Police officer',
  teacher: 'Teacher',
  office: 'Office worker',
  shop: 'Shop assistant',
  barista: 'Barista',
  trainer: 'Gym trainer',
  retired: 'Retired',
  homemaker: 'Homemaker',
  unemployed: 'Looking for work',
};

export const fullName = (r: Resident) => `${r.firstName} ${r.lastName}`;

export type EventCategory = 'health' | 'care' | 'app' | 'system';

export function categoryOf(e: TimedEvent): EventCategory {
  if (e.type.startsWith('illness')) return 'health';
  if (e.type.startsWith('clinic') || e.type.startsWith('hospital') || e.type === 'care.decision') return 'care';
  if (e.type === 'app.used' || e.type === 'app.failed') return 'app';
  return 'system';
}

export function describeEvent(e: TimedEvent, w: World): string {
  const who = 'residentId' in e ? fullName(w.residents[e.residentId]) : '';
  const pct = (s: number) => `${Math.round(s * 100)}%`;
  switch (e.type) {
    case 'day.started':
      return `A new day begins (day ${e.day + 1})`;
    case 'illness.contracted':
      return `${who} caught ${DISEASES[e.disease].label.toLowerCase()} (${e.source})`;
    case 'illness.symptoms':
      return `${who} feels unwell: ${DISEASES[e.disease].label.toLowerCase()}, severity ${pct(e.severity)}`;
    case 'illness.worsened':
      return `${who}'s ${DISEASES[e.disease].label.toLowerCase()} got worse (${pct(e.severity)})`;
    case 'illness.recovered':
      return `${who} recovered from ${DISEASES[e.disease].label.toLowerCase()}`;
    case 'care.decision':
      return `${who} decides: ${e.action} (${e.reason})`;
    case 'clinic.visit':
      return `${who} was treated at ${w.map.get(e.clinicId).name}${e.staffed ? '' : ' (no doctor on duty, long wait)'}`;
    case 'hospital.admitted':
      return `${who} was admitted to hospital`;
    case 'hospital.discharged':
      return `${who} was discharged from hospital`;
    case 'app.used':
      return `${who} used ${e.appId}: ${e.detail}`;
    case 'app.failed':
      return `${who} had a problem with ${e.appId}: ${e.detail}`;
    case 'custom':
      return `[${e.source}] ${e.message}`;
  }
}
