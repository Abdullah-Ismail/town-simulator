import type { TimedEvent } from '../sim/events';
import type { World } from '../sim/world';
import { applyFrame, FRAME_MINUTES, frameAt, replayMarkers, type ReplayFile } from '../integration/replay';

/**
 * Plays a recorded run back in the browser town. The World is rebuilt from
 * the file's settings (same map, same people); the player then moves the
 * clock and puts every resident where the recording says, and refills the
 * event log, history and counters up to the current moment. Seeking works in
 * both directions, so a run can be scrubbed like a video.
 */
export class ReplayPlayer {
  readonly start: number;
  readonly end: number;
  readonly markers: ReturnType<typeof replayMarkers>;
  private time: number;
  private eventIdx = 0;
  private historyIdx = 0;

  constructor(
    readonly world: World,
    readonly file: ReplayFile,
  ) {
    this.start = file.frames[0][0];
    this.end = file.frames[file.frames.length - 1][0];
    this.markers = replayMarkers(file.events);
    file.apps.forEach((apps, id) => {
      if (world.residents[id]) world.residents[id].apps = [...apps];
    });
    for (const r of world.residents) r.plan = [];
    this.time = this.start;
    this.seek(this.start);
  }

  get now(): number {
    return this.time;
  }

  get atEnd(): boolean {
    return this.time >= this.end;
  }

  /** Move forward by sim minutes (playback). */
  advance(minutes: number): void {
    if (minutes > 0 && !this.atEnd) this.seek(Math.min(this.end, this.time + minutes));
  }

  seek(minute: number): void {
    const t = Math.max(this.start, Math.min(this.end, minute));
    const backwards = t < this.time;
    this.time = t;
    const frames = this.file.frames;
    const i = frameAt(frames, t);
    applyFrame(this.world.residents, frames, i, Math.min(1, (t - frames[i][0]) / FRAME_MINUTES));
    this.world.clock.time = t;
    this.syncEvents(t, backwards);
  }

  private syncEvents(t: number, backwards: boolean): void {
    const w = this.world;
    const ev = this.file.events;
    const hist = this.file.history;
    if (backwards) {
      w.bus.history.length = 0;
      w.history.length = 0;
      this.eventIdx = 0;
      this.historyIdx = 0;
      for (const k of Object.keys(w.counters) as (keyof typeof w.counters)[]) w.counters[k] = 0;
    }
    while (this.eventIdx < ev.length && ev[this.eventIdx].time <= t) {
      const e = ev[this.eventIdx++];
      w.bus.history.push(e);
      count(w, e);
    }
    while (this.historyIdx < hist.length && hist[this.historyIdx].time <= t) w.history.push(hist[this.historyIdx++]);
  }
}

function count(w: World, e: TimedEvent): void {
  const c = w.counters;
  if (e.type === 'illness.contracted') c.illnesses++;
  else if (e.type === 'illness.recovered') c.recoveries++;
  else if (e.type === 'clinic.visit') c.clinicVisits++;
  else if (e.type === 'hospital.admitted') c.admissions++;
  else if (e.type === 'hospital.discharged') c.discharges++;
  else if (e.type === 'app.used') c.appUses++;
  else if (e.type === 'app.failed') c.appFailures++;
}
