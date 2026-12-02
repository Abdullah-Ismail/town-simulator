import { MINUTES_PER_DAY } from '../clock';
import type { Activity, PlanBlock } from '../types';

/** Minute-by-minute scratch pad used to compose a day plan, then compressed to blocks. */
export class PlanBuilder {
  private acts: Activity[];
  private blds: number[];

  constructor(defaultActivity: Activity, defaultBuilding: number) {
    this.acts = new Array(MINUTES_PER_DAY).fill(defaultActivity);
    this.blds = new Array(MINUTES_PER_DAY).fill(defaultBuilding);
  }

  /** Fill [start, end) — wraps past midnight when end < start. */
  fill(start: number, end: number, activity: Activity, buildingId: number): void {
    const n = (((end - start) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    for (let i = 0; i < n; i++) {
      const m = (start + i) % MINUTES_PER_DAY;
      this.acts[m] = activity;
      this.blds[m] = buildingId;
    }
  }

  isFree(start: number, duration: number, freeActivity: Activity = 'home'): boolean {
    if (start < 0 || start + duration > MINUTES_PER_DAY) return false;
    for (let m = start; m < start + duration; m++) if (this.acts[m] !== freeActivity) return false;
    return true;
  }

  /** Place an activity at the first candidate start time that is entirely free. */
  placeIfFree(starts: number[], duration: number, activity: Activity, buildingId: number): boolean {
    for (const s of starts) {
      if (this.isFree(s, duration)) {
        this.fill(s, s + duration, activity, buildingId);
        return true;
      }
    }
    return false;
  }

  activityAt(m: number): Activity {
    return this.acts[m];
  }

  toBlocks(): PlanBlock[] {
    const out: PlanBlock[] = [];
    for (let m = 0; m < MINUTES_PER_DAY; m++) {
      const last = out[out.length - 1];
      if (last && last.activity === this.acts[m] && last.buildingId === this.blds[m]) last.end = m + 1;
      else out.push({ start: m, end: m + 1, activity: this.acts[m], buildingId: this.blds[m] });
    }
    return out;
  }
}

export function blockAt(plan: PlanBlock[], minuteOfDay: number): PlanBlock | undefined {
  return plan.find((b) => minuteOfDay >= b.start && minuteOfDay < b.end);
}
