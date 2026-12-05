import type { TimedEvent } from '../sim/events';
import type { Activity, DiseaseId, Resident } from '../sim/types';
import type { HourSnapshot, World } from '../sim/world';

/**
 * Replays: a finished run saved so the browser town can play it back like a
 * video. Every 10 sim minutes the runner records where each resident is and
 * what they are doing; the file also keeps every event (including app
 * problems) and the town's settings, so the browser rebuilds the same town and
 * moves everyone along the recorded path.
 *
 *   npm run bridge -- ... (writes results/<app>-<time>.replay.json)
 *   npm run dev, then open http://localhost:5173/?replay=results/<file>.replay.json
 *   (or use "Open a replay…" in the side panel)
 */
export const REPLAY_VERSION = 1;
export const FRAME_MINUTES = 10;

export const ACTIVITIES: Activity[] = ['sleeping', 'home', 'eating', 'working', 'school', 'exercising', 'playing', 'walking', 'shopping', 'socializing', 'commuting', 'resting', 'clinic', 'hospitalized'];
export const DISEASE_IDS: DiseaseId[] = ['cold', 'flu', 'gastro', 'foodPoisoning', 'sprain', 'chronicFlare'];

/** Values stored per resident per frame. */
export const PER_RESIDENT = 9;

export interface ReplayFile {
  version: number;
  title: string;
  /** World settings that rebuild the same town. */
  world: { seed: number; profile: string; population: number; startWeekday: number; startMonth: number; startDayOfMonth: number };
  run: { adapterName: string; days: number; start?: string; score?: number; grade?: string; scenarios?: string[]; repeatCommand?: string };
  /** Apps each resident uses, by resident id. */
  apps: string[][];
  /**
   * One frame every FRAME_MINUTES: [time, ...per resident: x*100, y*100,
   * activity, locationId (-1 none), targetId (-1 none), disease (-1 none),
   * stage (0 incubating, 1 symptomatic), severity*100, health].
   */
  frames: number[][];
  events: TimedEvent[];
  history: HourSnapshot[];
}

export class ReplayRecorder {
  readonly frames: number[][] = [];

  record(world: World): void {
    const f: number[] = [world.clock.minute];
    for (const r of world.residents) {
      const ill = r.illness;
      f.push(
        Math.round(r.pos.x * 100),
        Math.round(r.pos.y * 100),
        ACTIVITIES.indexOf(r.activity),
        r.locationId ?? -1,
        r.targetId ?? -1,
        ill ? DISEASE_IDS.indexOf(ill.disease) : -1,
        ill?.stage === 'symptomatic' ? 1 : 0,
        ill ? Math.round(ill.severity * 100) : 0,
        Math.round(r.needs.health),
      );
    }
    this.frames.push(f);
  }

  build(world: World, worldOptions: ReplayFile['world'], run: ReplayFile['run']): ReplayFile {
    return {
      version: REPLAY_VERSION,
      title: `${run.adapterName} in the town`,
      world: worldOptions,
      run,
      apps: world.residents.map((r) => [...r.apps]),
      frames: this.frames,
      events: world.bus.history,
      history: world.history,
    };
  }
}

/** Put residents where frame `i` (blended toward frame `i + 1` by `t`) says they are. */
export function applyFrame(residents: Resident[], frames: number[][], i: number, t: number): void {
  const a = frames[i];
  const b = frames[Math.min(i + 1, frames.length - 1)];
  for (let k = 0; k < residents.length; k++) {
    const r = residents[k];
    const o = 1 + k * PER_RESIDENT;
    const ax = a[o] / 100;
    const ay = a[o + 1] / 100;
    // Blend positions for smooth walking, unless they jumped (moved in or out of a building far away).
    const bx = b[o] / 100;
    const by = b[o + 1] / 100;
    const near = Math.abs(bx - ax) + Math.abs(by - ay) < 12;
    r.pos.x = near ? ax + (bx - ax) * t : ax;
    r.pos.y = near ? ay + (by - ay) * t : ay;
    r.activity = ACTIVITIES[a[o + 2]] ?? 'home';
    r.locationId = a[o + 3] >= 0 ? a[o + 3] : null;
    r.targetId = a[o + 4] >= 0 ? a[o + 4] : null;
    const d = a[o + 5];
    r.illness =
      d >= 0
        ? ({ disease: DISEASE_IDS[d], stage: a[o + 6] ? 'symptomatic' : 'incubating', severity: a[o + 7] / 100, treated: false, incubationLeft: 0, progress: 0, duration: 0, peak: 0, reportedLevel: 0 } as Resident['illness'])
        : null;
    r.needs.health = a[o + 8];
  }
}

/** Index of the last frame at or before `minute` (frames are in time order). */
export function frameAt(frames: number[][], minute: number): number {
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid][0] <= minute) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Moments worth jumping to: app problems first, then hospital admissions. */
export function replayMarkers(events: readonly TimedEvent[]): { time: number; kind: 'problem' | 'care'; label: string; residentId?: number }[] {
  const out: { time: number; kind: 'problem' | 'care'; label: string; residentId?: number }[] = [];
  for (const e of events) {
    if (e.type === 'app.failed') out.push({ time: e.time, kind: 'problem', label: e.detail, residentId: e.residentId });
    else if (e.type === 'hospital.admitted') out.push({ time: e.time, kind: 'care', label: 'hospital admission', residentId: e.residentId });
  }
  return out;
}
