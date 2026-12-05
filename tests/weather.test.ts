import { describe, expect, it } from 'vitest';
import { Clock } from '../src/sim/clock';
import { genericProfile, iraqProfile } from '../src/sim/profiles';
import { weatherAt, type WeatherKind } from '../src/sim/weather';
import { darknessAt, glowAt, skyLook } from '../src/ui/sky';

const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

/** Count weather kinds over a month, sampled every 6 hours, across a few seeds. */
function tally(profile = iraqProfile, month: number): Record<WeatherKind, number> {
  const out: Record<WeatherKind, number> = { clear: 0, cloudy: 0, rain: 0, dust: 0 };
  for (let seed = 1; seed <= 5; seed++) {
    const clock = new Clock(0, 0, MONTH_START[month]);
    for (let t = 3 * 60; t < 30 * 1440; t += 360) {
      clock.time = t;
      out[weatherAt(seed, profile, clock).kind]++;
    }
  }
  return out;
}

describe('weather', () => {
  it('is the same for the same seed and time', () => {
    const a = new Clock(0, 0, 100);
    const b = new Clock(0, 0, 100);
    for (let t = 0; t < 10 * 1440; t += 37) {
      a.time = b.time = t;
      expect(weatherAt(9, iraqProfile, a)).toEqual(weatherAt(9, iraqProfile, b));
    }
  });

  it('changes with the seed', () => {
    const c = new Clock(0, 0, 60);
    const kinds = (seed: number) => {
      const k: string[] = [];
      for (let t = 0; t < 20 * 1440; t += 360) {
        c.time = t;
        k.push(weatherAt(seed, iraqProfile, c).kind);
      }
      return k.join();
    };
    expect(kinds(1)).not.toBe(kinds(2));
  });

  it('follows the Iraqi seasons: dust storms in spring, no rain in summer, rain in winter', () => {
    const april = tally(iraqProfile, 3);
    const july = tally(iraqProfile, 6);
    const january = tally(iraqProfile, 0);
    expect(april.dust).toBeGreaterThan(january.dust);
    expect(july.rain).toBe(0);
    expect(january.rain).toBeGreaterThan(0);
    expect(july.clear).toBeGreaterThan(january.clear);
  });

  it('has no dust storms in the generic town', () => {
    for (const m of [3, 6]) expect(tally(genericProfile, m).dust).toBe(0);
  });

  it('gives hot Iraqi summer afternoons and mild winter nights', () => {
    const summer = new Clock(0, 0, MONTH_START[6]);
    summer.time = 15 * 60;
    expect(weatherAt(1, iraqProfile, summer).temperature).toBeGreaterThanOrEqual(36);
    const winter = new Clock(0, 0, MONTH_START[0]);
    winter.time = 3 * 60;
    expect(weatherAt(1, iraqProfile, winter).temperature).toBeLessThanOrEqual(10);
  });

  it('fades in and out at the edges of a spell', () => {
    const c = new Clock(0, 0, 90);
    for (let t = 0; t < 30 * 1440; t += 10) {
      c.time = t;
      const w = weatherAt(3, iraqProfile, c);
      expect(w.strength).toBeGreaterThanOrEqual(0);
      expect(w.strength).toBeLessThanOrEqual(1);
    }
  });
});

describe('sky', () => {
  it('is dark at night, light by day, with sunrise and sunset glow', () => {
    expect(darknessAt(2)).toBe(1);
    expect(darknessAt(12)).toBe(0);
    expect(darknessAt(6)).toBeCloseTo(0.5);
    expect(glowAt(6)).toBeGreaterThan(0.9);
    expect(glowAt(18.75)).toBeGreaterThan(0.9);
    expect(glowAt(12)).toBe(0);
    expect(glowAt(0)).toBe(0);
  });

  it('shows rain drops only in rain and dust only in a dust storm', () => {
    const rain = skyLook(12, { kind: 'rain', strength: 1, temperature: 10 });
    const dust = skyLook(12, { kind: 'dust', strength: 1, temperature: 30 });
    const clear = skyLook(12, { kind: 'clear', strength: 1, temperature: 20 });
    expect(rain.drops).toBeGreaterThan(0);
    expect(rain.motes).toBe(0);
    expect(dust.motes).toBeGreaterThan(0);
    expect(dust.drops).toBe(0);
    expect(clear.weather.alpha).toBe(0);
    expect(dust.weather.alpha).toBeGreaterThan(rain.weather.alpha);
  });

  it('lets clouds hide the sunset', () => {
    const clear = skyLook(18.75, { kind: 'clear', strength: 1, temperature: 20 });
    const cloudy = skyLook(18.75, { kind: 'cloudy', strength: 1, temperature: 20 });
    expect(cloudy.glow.alpha).toBeLessThan(clear.glow.alpha);
  });
});
