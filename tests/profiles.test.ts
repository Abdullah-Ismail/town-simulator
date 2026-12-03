import { describe, expect, it } from 'vitest';
import { hm } from '../src/sim/clock';
import { seasonFactor } from '../src/sim/profile';
import { iraqProfile } from '../src/sim/profiles';
import { World } from '../src/sim/world';

const DAY = 1440;
// Weekday indices: 0 Mon ... 4 Fri, 5 Sat, 6 Sun.
const SUN = 6;
const FRI = 4;

/** Population statistics over many towns, so tolerances can be tight. */
function stats(towns: number) {
  let n = 0, homes = 0, homePeople = 0, under15 = 0, over65 = 0, adults = 0, htn = 0, dm = 0;
  for (let seed = 1; seed <= towns; seed++) {
    const w = new World({ seed, profile: 'iraq' });
    const sizes = new Map<number, number>();
    for (const r of w.residents) {
      n++;
      if (r.age < 15) under15++;
      if (r.age >= 65) over65++;
      if (r.age >= 18) {
        adults++;
        if (r.chronic.includes('hypertension')) htn++;
        if (r.chronic.includes('diabetes')) dm++;
      }
      sizes.set(r.homeId, (sizes.get(r.homeId) ?? 0) + 1);
    }
    const list = [...sizes.values()];
    homes += list.length - 1; // last home is cut short when the town fills
    homePeople += list.reduce((a, b) => a + b, 0) - list[list.length - 1];
  }
  return { household: homePeople / homes, under15: under15 / n, over65: over65 / n, htn: htn / adults, dm: dm / adults };
}

describe('Iraq profile', () => {
  it('matches census 2024 and STEPS 2015 targets', () => {
    const s = stats(150);
    expect(s.household).toBeGreaterThan(4.9);
    expect(s.household).toBeLessThan(5.7); // census: 5.3
    expect(s.under15).toBeGreaterThan(0.32);
    expect(s.under15).toBeLessThan(0.4); // census: 36.1%
    expect(s.over65).toBeGreaterThan(0.02);
    expect(s.over65).toBeLessThan(0.055); // census: 3.7%
    expect(s.htn).toBeGreaterThan(0.32);
    expect(s.htn).toBeLessThan(0.41); // STEPS: 36.2%
    expect(s.dm).toBeGreaterThan(0.11);
    expect(s.dm).toBeLessThan(0.17); // STEPS: 14.0%
  });

  it('keeps the Sunday-Thursday week: PHC and school closed on Friday, busy on Sunday', () => {
    // Start on a Sunday at 06:00.
    const w = new World({ seed: 5, profile: 'iraq', startWeekday: SUN });
    const phc = w.map.slot('clinicEast');
    const school = w.map.slot('school');
    expect(w.map.isOpen(phc, hm(10), SUN)).toBe(true);
    expect(w.map.isOpen(phc, hm(10), FRI)).toBe(false);
    expect(w.map.isOpen(phc, hm(16), SUN)).toBe(false);

    w.advance(hm(10) - hm(6)); // Sunday 10:00
    expect(w.clock.weekday).toBe(SUN);
    const pupils = w.residents.filter((r) => r.locationId === school.id && r.activity === 'school').length;
    expect(pupils).toBeGreaterThan(5);

    w.advance(5 * DAY); // Friday 10:00
    expect(w.clock.weekday).toBe(FRI);
    expect(w.residents.filter((r) => r.locationId === school.id).length).toBe(0);
    expect(w.residents.filter((r) => r.locationId === phc.id && r.activity === 'working').length).toBe(0);
  });

  it('staffs the private evening clinic with public doctors (dual practice)', () => {
    const w = new World({ seed: 5, profile: 'iraq', startWeekday: SUN });
    const priv = w.map.slot('clinicWest');
    const dual = w.residents.filter((r) => r.occupation === 'doctor' && r.secondJob?.workId === priv.id);
    expect(dual.length).toBeGreaterThanOrEqual(1);
    w.advance(hm(18) - hm(6)); // Sunday 18:00
    const working = w.residents.filter((r) => r.locationId === priv.id && r.activity === 'working');
    expect(working.length).toBeGreaterThanOrEqual(1);
  });

  it('runs a two-week Iraqi town without errors', () => {
    const w = new World({ seed: 3, profile: 'iraq', startMonth: 0 });
    w.advance(14 * DAY);
    expect(w.counters.illnesses).toBeGreaterThan(3);
    expect(w.residents.every((r) => Number.isFinite(r.pos.x) && r.needs.health >= 0)).toBe(true);
  });

  it('moves flu to winter and diarrhoea to late summer without changing the yearly total', () => {
    expect(seasonFactor(iraqProfile, 'flu', 11)).toBeGreaterThan(2);
    expect(seasonFactor(iraqProfile, 'flu', 6)).toBeLessThan(0.3);
    expect(seasonFactor(iraqProfile, 'gastro', 8)).toBeGreaterThan(2);
    const mean = (d: 'flu' | 'gastro') => Array.from({ length: 12 }, (_, m) => seasonFactor(iraqProfile, d, m)).reduce((a, b) => a + b) / 12;
    expect(mean('flu')).toBeCloseTo(1, 6);
    expect(mean('gastro')).toBeCloseTo(1, 6);
  });

  it('leaves the generic town unchanged by default', () => {
    const w = new World({ seed: 1 });
    expect(w.profile.id).toBe('generic');
    expect(w.map.slot('hospital').name).toBe('St. Mercy Hospital');
  });
});
