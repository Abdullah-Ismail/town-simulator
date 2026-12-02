export const MINUTES_PER_DAY = 1440;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Sim time is counted in minutes since Monday 00:00 of day 0. */
export class Clock {
  /** Absolute sim minutes (fractional while moving between whole minutes). */
  time: number;

  constructor(startMinute = 6 * 60) {
    this.time = startMinute;
  }

  get minute(): number {
    return Math.floor(this.time);
  }
  get day(): number {
    return Math.floor(this.time / MINUTES_PER_DAY);
  }
  get minuteOfDay(): number {
    return this.minute % MINUTES_PER_DAY;
  }
  get weekday(): number {
    return this.day % 7;
  }
  get isWeekend(): boolean {
    return this.weekday >= 5;
  }

  label(): string {
    return `Day ${this.day + 1} · ${WEEKDAYS[this.weekday]} ${formatMinuteOfDay(this.minuteOfDay)}`;
  }
}

export function formatMinuteOfDay(m: number): string {
  const mm = ((Math.round(m) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const h = Math.floor(mm / 60);
  const min = mm % 60;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function hm(h: number, m = 0): number {
  return h * 60 + m;
}

/** Is minute-of-day m inside [start, end), handling wrap past midnight. */
export function inWindow(m: number, start: number, end: number): boolean {
  return start <= end ? m >= start && m < end : m >= start || m < end;
}
