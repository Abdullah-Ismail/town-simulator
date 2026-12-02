import { describe, expect, it } from 'vitest';
import { World } from '../src/sim/world';
import { symptomChecker } from '../src/sim/plugins/examples/symptomChecker';
import { hm } from '../src/sim/clock';
import type { Activity } from '../src/sim/types';

const DAY = 1440;

function count(world: World, pred: (a: Activity) => boolean): number {
  return world.residents.filter((r) => pred(r.activity)).length;
}

describe('town simulation', () => {
  it('creates 100 diverse residents with homes and jobs', () => {
    const w = new World({ seed: 1 });
    expect(w.residents).toHaveLength(100);
    const groups = new Set(w.residents.map((r) => r.ageGroup));
    for (const g of ['child', 'adult', 'elderly']) expect(groups.has(g as never)).toBe(true);
    const jobs = new Set(w.residents.map((r) => r.occupation));
    for (const j of ['doctor', 'nurse', 'police', 'teacher', 'office', 'student', 'retired']) expect(jobs.has(j as never)).toBe(true);
    for (const r of w.residents) expect(w.map.get(r.homeId).kind).toBe('home');
  });

  it('follows daily routines: asleep at night, at work/school on a weekday', () => {
    const w = new World({ seed: 2, startMinute: hm(6) });
    w.advance(hm(10) - hm(6)); // Monday 10:00
    const atWorkOrSchool = count(w, (a) => a === 'working' || a === 'school');
    expect(atWorkOrSchool).toBeGreaterThan(40);
    w.advance(hm(27) - hm(10)); // Tuesday 03:00
    const asleep = count(w, (a) => a === 'sleeping');
    expect(asleep).toBeGreaterThan(70);
  });

  it('is reproducible from a seed', () => {
    const a = new World({ seed: 7 });
    const b = new World({ seed: 7 });
    a.advance(2 * DAY);
    b.advance(2 * DAY);
    expect(a.residents.map((r) => [r.pos.x, r.pos.y, r.activity])).toEqual(b.residents.map((r) => [r.pos.x, r.pos.y, r.activity]));
    expect(a.counters).toEqual(b.counters);
  });

  it('residents get sick, seek care and recover over two weeks', () => {
    const w = new World({ seed: 3, plugins: [symptomChecker] });
    w.advance(14 * DAY);
    expect(w.counters.illnesses).toBeGreaterThan(5);
    expect(w.counters.recoveries).toBeGreaterThan(0);
    expect(w.counters.clinicVisits).toBeGreaterThan(0);
    expect(w.counters.appUses).toBeGreaterThan(0);
    for (const r of w.residents) {
      expect(r.needs.health).toBeGreaterThanOrEqual(0);
      expect(r.needs.health).toBeLessThanOrEqual(100);
      expect(Number.isFinite(r.pos.x) && Number.isFinite(r.pos.y)).toBe(true);
    }
  });

  it('supports async (e.g. LLM) brains for key moments', async () => {
    const w = new World({ seed: 4 });
    const rules = w.brain;
    let calls = 0;
    w.brain = {
      id: 'async-test',
      planDay: (r, ctx) => rules.planDay(r, ctx),
      decide: async () => {
        calls++;
        return { action: 'clinic', reason: 'test' };
      },
    };
    w.advance(5 * DAY);
    await new Promise((res) => setTimeout(res, 0));
    w.advance(1);
    expect(calls).toBeGreaterThan(0);
    expect(w.bus.history.some((e) => e.type === 'care.decision' && e.brain === 'async-test')).toBe(true);
  });
});
