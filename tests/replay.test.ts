import { describe, expect, it } from 'vitest';
import { applyFrame, frameAt, FRAME_MINUTES, ReplayRecorder, replayMarkers } from '../src/integration/replay';
import { symptomChecker } from '../src/sim/plugins/examples/symptomChecker';
import { World } from '../src/sim/world';
import { ReplayPlayer } from '../src/ui/replayPlayer';

const record = () => {
  const opts = { seed: 12, profile: 'generic', population: 100, startWeekday: 0, startMonth: 0, startDayOfMonth: 4 };
  const w = new World({ ...opts, plugins: [symptomChecker] });
  const rec = new ReplayRecorder();
  rec.record(w);
  for (let i = 0; i < (3 * 1440) / FRAME_MINUTES; i++) {
    w.advance(FRAME_MINUTES);
    rec.record(w);
  }
  w.emit({ type: 'app.failed', residentId: 3, appId: 'x', detail: 'Pay: stuck' });
  return { w, file: rec.build(w, opts, { adapterName: 'Test', days: 3 }) };
};

describe('replays', () => {
  it('rebuild the same town and put everyone where the recording says', () => {
    const { w, file } = record();
    const copy = new World({ ...file.world, plugins: [] });
    expect(copy.residents.map((r) => r.firstName + r.lastName)).toEqual(w.residents.map((r) => r.firstName + r.lastName));
    const last = file.frames.length - 1;
    applyFrame(copy.residents, file.frames, last, 0);
    for (const [i, r] of copy.residents.entries()) {
      expect(r.pos.x).toBeCloseTo(w.residents[i].pos.x, 1);
      expect(r.activity).toBe(w.residents[i].activity);
      expect(r.locationId).toBe(w.residents[i].locationId);
      expect(r.illness?.disease).toBe(w.residents[i].illness?.disease);
    }
    expect(frameAt(file.frames, file.frames[5][0] + 3)).toBe(5);
  });

  it('play, seek back and forth, and keep events and counters in step', () => {
    const { w, file } = record();
    const p = new ReplayPlayer(new World({ ...file.world, plugins: [] }), file);
    p.seek(p.end);
    expect(p.world.counters.appUses).toBe(w.counters.appUses);
    expect(p.world.bus.history.length).toBe(file.events.length);
    const mid = p.start + 1440;
    p.seek(mid);
    expect(p.world.clock.minute).toBe(mid);
    expect(p.world.bus.history.every((e) => e.time <= mid)).toBe(true);
    expect(p.world.counters.appUses).toBe(file.events.filter((e) => e.type === 'app.used' && e.time <= mid).length);
    p.advance(30);
    expect(p.now).toBe(mid + 30);
    const ms = replayMarkers(file.events);
    expect(ms.some((m) => m.kind === 'problem' && m.residentId === 3)).toBe(true);
  });
});
