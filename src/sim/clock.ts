export const MINUTES_PER_DAY = 1440;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** Day of the year (0-based, non-leap) for a month (0 = Jan) and day of month (1-based). */
export function dayOfYear(month: number, dayOfMonth = 1): number {
  let d = 0;
  for (let m = 0; m < month; m++) d += MONTH_DAYS[m];
  return d + dayOfMonth - 1;
}

/**
 * Sim time is counted in minutes since 00:00 of day 0. Day 0 is a Monday unless
 * `startWeekday` says otherwise (0 = Monday ... 6 = Sunday), and falls on
 * `startDayOfYear` of a (non-leap) calendar year, which drives the seasons.
 */
export class Clock {
  /** Absolute sim minutes (fractional while moving between whole minutes). */
  time: number;

  constructor(
    startMinute = 6 * 60,
    readonly startWeekday = 0,
    readonly startDayOfYear = 0,
  ) {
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
    return (this.day + this.startWeekday) % 7;
  }
  /** Month of the calendar year, 0 = January. */
  get month(): number {
    let d = (this.startDayOfYear + this.day) % 365;
    for (let m = 0; m < 12; m++) {
      if (d < MONTH_DAYS[m]) return m;
      d -= MONTH_DAYS[m];
    }
    return 11;
  }
  get dayOfMonth(): number {
    let d = (this.startDayOfYear + this.day) % 365;
    for (let m = 0; m < 12; m++) {
      if (d < MONTH_DAYS[m]) return d + 1;
      d -= MONTH_DAYS[m];
    }
    return 31;
  }
  label(): string {
    return `Day ${this.day + 1} · ${WEEKDAYS[this.weekday]} ${this.dayOfMonth} ${MONTHS[this.month]} ${formatMinuteOfDay(this.minuteOfDay)}`;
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
