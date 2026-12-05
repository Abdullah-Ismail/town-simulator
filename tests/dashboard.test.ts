import { describe, expect, it } from 'vitest';
import { symptomChecker } from '../src/sim/plugins/examples/symptomChecker';
import { World } from '../src/sim/world';
import { appPerHour, groupCounts } from '../src/ui/dashboard';
import { HeatField } from '../src/ui/heat';

describe('dashboard data', () => {
  it('puts every resident in exactly one group', () => {
    const w = new World({ seed: 9 });
    w.advance(60 * 13);
    const c = groupCounts(w.residents);
    expect(Object.values(c).reduce((a, b) => a + b, 0)).toBe(w.residents.length);
    expect(c.work).toBeGreaterThan(0);
  });

  it('counts app uses and problems per hour', () => {
    const ev = [
      { type: 'app.used', residentId: 1, appId: 'a', detail: '', time: 61 },
      { type: 'app.failed', residentId: 1, appId: 'a', detail: '', time: 119 },
      { type: 'app.used', residentId: 2, appId: 'a', detail: '', time: 130 },
    ] as const;
    expect(appPerHour(ev as never, 1, 3)).toEqual({ uses: [1, 1], problems: [1, 0] });
    const w = new World({ seed: 9, plugins: [symptomChecker] });
    w.advance(60 * 24 * 10);
    const { uses } = appPerHour(w.bus.history, 0, 240);
    expect(uses.reduce((a, b) => a + b, 0)).toBe(w.counters.appUses);
  });

  it('heat builds up where people are and fades', () => {
    const w = new World({ seed: 9 });
    const h = new HeatField(w);
    expect(h.update()).toBe(true);
    expect(h.update()).toBe(false);
    w.advance(60 * 12);
    h.update();
    expect(h.max).toBeGreaterThan(1);
    let hot = 0;
    for (let y = 0; y < h.rows; y++) for (let x = 0; x < h.cols; x++) if (h.level(x, y) > 0.5) hot++;
    expect(hot).toBeGreaterThan(0);
    expect(hot).toBeLessThan(h.rows * h.cols / 4);
  });
});
