import type { Clock } from './clock';
import type { TownProfile } from './profile';
import { hash01 } from './rng';

/**
 * Weather, for the look of the town: clear, cloudy, rain or a dust storm.
 * It changes every 6 sim hours, drawn from the profile's monthly chances and
 * the seed, so the same run (and its replay) always has the same weather.
 * It does not change what residents do (yet), so test results are unaffected.
 */
export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'dust';

export interface Weather {
  kind: WeatherKind;
  /** 0..1, ramps in and out over 45 minutes at the edges of a weather spell. */
  strength: number;
  /** A rough temperature for the label, °C. */
  temperature: number;
}

/** Monthly chances (Jan..Dec) of each kind per 6-hour block, plus average temperatures. */
export interface Climate {
  cloudy: number[];
  rain: number[];
  dust: number[];
  /** Average daily temperature by month, °C. */
  temperature: number[];
}

/** A temperate town (illustrative). */
export const TEMPERATE: Climate = {
  cloudy: [0.35, 0.35, 0.3, 0.3, 0.25, 0.2, 0.18, 0.18, 0.22, 0.3, 0.35, 0.38],
  rain: [0.25, 0.22, 0.2, 0.18, 0.15, 0.12, 0.1, 0.1, 0.14, 0.2, 0.25, 0.26],
  dust: new Array(12).fill(0),
  temperature: [3, 4, 8, 12, 16, 19, 22, 21, 17, 12, 7, 4],
};

const BLOCK = 6 * 60;
const RAMP = 45;

function kindAt(seed: number, climate: Climate, clock: Clock, block: number): WeatherKind {
  const day = Math.floor((block * BLOCK) / 1440);
  // Weather tends to last: half the time a block repeats the one before.
  if (block > 0 && hash01(seed, block, 77) < 0.5) return kindAt(seed, climate, clock, block - 1);
  const month = monthOf(clock, day);
  const x = hash01(seed, block, 91);
  const { dust, rain, cloudy } = climate;
  if (x < dust[month]) return 'dust';
  if (x < dust[month] + rain[month]) return 'rain';
  if (x < dust[month] + rain[month] + cloudy[month]) return 'cloudy';
  return 'clear';
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function monthOf(clock: Clock, day: number): number {
  let d = (clock.startDayOfYear + day) % 365;
  for (let m = 0; m < 12; m++) {
    if (d < MONTH_DAYS[m]) return m;
    d -= MONTH_DAYS[m];
  }
  return 11;
}

export function weatherAt(seed: number, profile: TownProfile, clock: Clock): Weather {
  const climate = profile.climate ?? TEMPERATE;
  const t = clock.time;
  const block = Math.floor(t / BLOCK);
  const kind = kindAt(seed, climate, clock, block);
  const into = t - block * BLOCK;
  const left = BLOCK - into;
  let strength = 0.6 + 0.4 * hash01(seed, block, 5);
  if (block > 0 && kindAt(seed, climate, clock, block - 1) !== kind) strength *= Math.min(1, into / RAMP);
  if (kindAt(seed, climate, clock, block + 1) !== kind) strength *= Math.min(1, left / RAMP);
  // Warmest mid-afternoon, coolest before dawn; rain and dust cool or warm it a little.
  const hour = (t % 1440) / 60;
  const base = climate.temperature[monthOf(clock, Math.floor(t / 1440))];
  const daily = 5 * Math.cos(((hour - 15) / 24) * 2 * Math.PI);
  const temperature = Math.round(base + daily + (kind === 'rain' ? -3 : kind === 'dust' ? 1 : 0));
  return { kind, strength, temperature };
}

export const WEATHER_LABELS: Record<WeatherKind, string> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', dust: 'Dust storm' };
