import type { TimedEvent } from '../sim/events';
import { DISEASES } from '../sim/health';
import type { Resident } from '../sim/types';
import type { World } from '../sim/world';

/**
 * What a resident would say right now, in the first person, for the speech
 * bubble above them ("Heading to FreshMart", "Using the symptom checker:
 * it says see a doctor"). Fresh events (the last `freshMinutes`) win over
 * the routine activity. Pure, so it can be tested without a browser.
 */
export interface Thought {
  text: string;
  /** Something worth noticing (app use, illness, care), not just routine. */
  notable: boolean;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function eventThought(e: TimedEvent, w: World): string | null {
  switch (e.type) {
    case 'app.used':
      return `Using ${e.appId}: ${lower(e.detail)}`;
    case 'app.failed':
      return `Ugh, ${e.appId} isn't working: ${lower(e.detail)}`;
    case 'illness.symptoms':
      return `I don't feel well… (${lower(DISEASES[e.disease].label)})`;
    case 'illness.worsened':
      return 'I feel worse than before';
    case 'illness.recovered':
      return 'Feeling better now!';
    case 'care.decision':
      return e.action === 'hospital'
        ? 'I need to get to the hospital'
        : e.action === 'clinic'
          ? `Going to see a doctor (${e.reason})`
          : e.action === 'rest'
            ? `I'd better rest at home (${e.reason})`
            : `It's nothing, I'll carry on (${e.reason})`;
    case 'clinic.visit':
      return e.staffed ? `Seen by the doctor at ${w.map.get(e.clinicId).name}` : `No doctor on duty… long wait at ${w.map.get(e.clinicId).name}`;
    case 'hospital.admitted':
      return "I've been admitted to hospital";
    case 'hospital.discharged':
      return 'Going home from hospital';
    default:
      return null;
  }
}

export function routineThought(r: Readonly<Resident>, w: World): string {
  const at = (id: number | null) => (id === null ? '' : w.map.get(id).name);
  const here = at(r.locationId);
  switch (r.activity) {
    case 'sleeping':
      return 'Zzz…';
    case 'home':
      return 'Relaxing at home';
    case 'eating':
      return here ? `Having a meal at ${here}` : 'Having a meal';
    case 'working':
      return `Working at ${here || at(r.workId)}`;
    case 'school':
      return `In class at ${here || 'school'}`;
    case 'exercising':
      return `Working out at ${here}`;
    case 'playing':
      return 'Playing outside';
    case 'walking':
      return `Out for a walk${here ? ` in ${here}` : ''}`;
    case 'shopping':
      return `Picking up a few things at ${here}`;
    case 'socializing':
      return `Catching up with friends at ${here}`;
    case 'commuting':
      return `Heading to ${at(r.targetId ?? r.homeId)}`;
    case 'resting':
      return 'Resting until I feel better';
    case 'clinic':
      return `Waiting to see the doctor at ${here}`;
    case 'hospitalized':
      return `Being treated at ${here}`;
  }
}

/** Newest fresh event about this resident, else their routine. */
export function thoughtOf(r: Readonly<Resident>, w: World, recent: readonly TimedEvent[], freshMinutes = 60): Thought {
  const now = w.clock.minute;
  if (r.activity === 'sleeping') return { text: 'Zzz…', notable: false };
  for (let i = recent.length - 1; i >= 0; i--) {
    const e = recent[i];
    if (now - e.time > freshMinutes) break;
    if (!('residentId' in e) || e.residentId !== r.id) continue;
    const t = eventThought(e, w);
    if (t) return { text: t, notable: true };
  }
  return { text: routineThought(r, w), notable: false };
}

/** Residents with something notable to say right now, newest first (for bubbles over everyone). */
export function notableNow(w: World, freshMinutes = 45, max = 8): { residentId: number; text: string }[] {
  const out: { residentId: number; text: string }[] = [];
  const seen = new Set<number>();
  const h = w.bus.history;
  const now = w.clock.minute;
  for (let i = h.length - 1; i >= 0 && out.length < max; i--) {
    const e = h[i];
    if (now - e.time > freshMinutes) break;
    if (!('residentId' in e) || seen.has(e.residentId)) continue;
    const t = eventThought(e, w);
    if (!t) continue;
    seen.add(e.residentId);
    out.push({ residentId: e.residentId, text: t });
  }
  return out;
}

/** This resident's events since midnight, oldest first: "their day" for the inspector. */
export function dayStory(r: Readonly<Resident>, w: World): TimedEvent[] {
  const dayStart = w.clock.minute - w.clock.minuteOfDay;
  const out: TimedEvent[] = [];
  const h = w.bus.history;
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i];
    if (e.time < dayStart) break;
    if ('residentId' in e && e.residentId === r.id) out.push(e);
  }
  return out.reverse();
}
