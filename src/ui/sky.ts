import type { Weather } from '../sim/weather';

/** A colour wash over the whole screen. */
export interface Wash {
  color: number;
  alpha: number;
}

/** What the sky looks like at one moment: three washes plus falling rain or blowing dust. */
export interface SkyLook {
  /** Blue darkness, 0 by day, full at night. */
  night: Wash;
  /** Orange glow around sunrise and sunset. */
  glow: Wash;
  /** Grey for clouds and rain, sandy for dust. */
  weather: Wash;
  /** 0..1 darkness, used for lit windows and street lamps. */
  dark: number;
  /** Rain drops on screen (0 when dry). */
  drops: number;
  /** Dust motes on screen (0 when there is no storm). */
  motes: number;
}

export const NIGHT_BLUE = 0x0b1a3a;
const SUNSET = 0xff8c42;
const WEATHER_COLOUR = { clear: 0x000000, cloudy: 0x5b6573, rain: 0x2f3b4c, dust: 0xc2853d } as const;
const WEATHER_ALPHA = { clear: 0, cloudy: 0.16, rain: 0.26, dust: 0.5 } as const;

/** Darkness 0 (day) to 1 (night): dawn 05:00-07:00, dusk 18:00-20:30. */
export function darknessAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return h < 5 ? 1 : h < 7 ? 1 - (h - 5) / 2 : h < 18 ? 0 : h < 20.5 ? (h - 18) / 2.5 : 1;
}

/** Sunrise and sunset glow, 0..1, strongest in the middle of each ramp. */
export function glowAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const bump = (c: number, w: number) => Math.max(0, 1 - Math.abs(h - c) / w);
  return Math.max(bump(6, 1.25), bump(18.75, 1.5));
}

export function skyLook(hour: number, weather: Weather, nightStrength = 0.55): SkyLook {
  const dark = darknessAt(hour);
  const s = weather.strength;
  // Clouds and dust hide the sunset.
  const cover = weather.kind === 'clear' ? 0 : s;
  return {
    night: { color: NIGHT_BLUE, alpha: dark * nightStrength },
    glow: { color: SUNSET, alpha: glowAt(hour) * 0.32 * (1 - 0.7 * cover) },
    weather: { color: WEATHER_COLOUR[weather.kind], alpha: WEATHER_ALPHA[weather.kind] * s * (1 - 0.5 * dark) },
    dark,
    drops: weather.kind === 'rain' ? Math.round(240 * s) : 0,
    motes: weather.kind === 'dust' ? Math.round(520 * s) : 0,
  };
}
