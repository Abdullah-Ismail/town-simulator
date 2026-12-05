import type { TimedEvent } from '../sim/events';
import type { Activity, Resident } from '../sim/types';
import type { World } from '../sim/world';

/**
 * Live dashboard beside the map: what the town is doing now, the last 24 sim
 * hours, app use and app problems per hour, and a day-by-hour heatmap of app
 * use. Canvas charts with hover tooltips; data comes from the World only, so
 * it works for any app plugged into the town.
 *
 * Colours: categorical slots validated for the dark panel (dataviz validator);
 * app problems use the reserved status red and are always labelled.
 */

export const GROUPS = [
  { id: 'work', label: 'Work & school', color: '#e24d8b' },
  { id: 'asleep', label: 'Asleep', color: '#338ced' },
  { id: 'home', label: 'At home', color: '#00a888' },
  { id: 'out', label: 'Out & about', color: '#e76624' },
  { id: 'care', label: 'Resting or in care', color: '#9887ef' },
] as const;
export type GroupId = (typeof GROUPS)[number]['id'];

const GROUP_OF: Record<Activity, GroupId> = {
  working: 'work',
  school: 'work',
  sleeping: 'asleep',
  home: 'home',
  eating: 'home',
  exercising: 'out',
  playing: 'out',
  walking: 'out',
  shopping: 'out',
  socializing: 'out',
  commuting: 'out',
  resting: 'care',
  clinic: 'care',
  hospitalized: 'care',
};

export function groupCounts(residents: readonly Readonly<Resident>[]): Record<GroupId, number> {
  const out = { work: 0, asleep: 0, home: 0, out: 0, care: 0 };
  for (const r of residents) out[GROUP_OF[r.activity]]++;
  return out;
}

/** App uses and problems per sim hour, for the hours [fromHour, toHour). */
export function appPerHour(events: readonly TimedEvent[], fromHour: number, toHour: number): { uses: number[]; problems: number[] } {
  const n = Math.max(0, toHour - fromHour);
  const uses = new Array<number>(n).fill(0);
  const problems = new Array<number>(n).fill(0);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const h = Math.floor(e.time / 60);
    if (h < fromHour) break;
    if (h >= toHour) continue;
    if (e.type === 'app.used') uses[h - fromHour]++;
    else if (e.type === 'app.failed') problems[h - fromHour]++;
  }
  return { uses, problems };
}

const MUTED = '#8a99ab';
const TEXT = '#e6edf3';
const GRID = '#2c3a4b';
const PROBLEM = '#eb6263';
const SURFACE = '#1f2a37';

interface Hit {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  tip: string;
}

/** A canvas sized for the device's pixel ratio, with a hover tooltip over hit areas. */
class Chart {
  readonly ctx: CanvasRenderingContext2D;
  hits: Hit[] = [];
  readonly w: number;
  readonly h: number;

  constructor(
    readonly canvas: HTMLCanvasElement,
    tooltip: HTMLElement,
  ) {
    const dpr = window.devicePixelRatio || 1;
    this.w = canvas.clientWidth || 300;
    this.h = Number(canvas.getAttribute('height')) || 80;
    canvas.width = this.w * dpr;
    canvas.height = this.h * dpr;
    canvas.style.height = `${this.h}px`;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    canvas.addEventListener('mousemove', (ev) => {
      const r = canvas.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      const hit = this.hits.find((h) => x >= h.x0 && x < h.x1 && y >= h.y0 && y < h.y1);
      if (!hit) return void (tooltip.hidden = true);
      tooltip.hidden = false;
      tooltip.textContent = hit.tip;
      tooltip.style.left = `${Math.min(ev.clientX + 12, window.innerWidth - 200)}px`;
      tooltip.style.top = `${ev.clientY + 12}px`;
    });
    canvas.addEventListener('mouseleave', () => (tooltip.hidden = true));
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.hits = [];
  }
}

export class Dashboard {
  private now: Chart;
  private day: Chart;
  private app: Chart;
  private week: Chart;
  /** Hourly samples of the groups, collected while the page is open. */
  private samples: { hour: number; counts: Record<GroupId, number> }[] = [];

  constructor(
    private readonly world: World,
    root: HTMLElement,
  ) {
    const tooltip = document.createElement('div');
    tooltip.className = 'viz-tip';
    tooltip.hidden = true;
    document.body.appendChild(tooltip);
    const q = (s: string) => root.querySelector(s) as HTMLCanvasElement;
    this.now = new Chart(q('#dash-now'), tooltip);
    this.day = new Chart(q('#dash-day'), tooltip);
    this.app = new Chart(q('#dash-app'), tooltip);
    this.week = new Chart(q('#dash-week'), tooltip);
    const legend = root.querySelector('#dash-legend')!;
    legend.innerHTML = GROUPS.map((g) => `<span class="chip"><i style="background:${g.color}"></i>${g.label} <b data-g="${g.id}"></b></span>`).join('');
  }

  /** Collect a sample when the sim hour changes. Cheap; call every frame or tick. */
  sample(): void {
    const hour = Math.floor(this.world.clock.minute / 60);
    // A rewound replay: forget samples from the future.
    while (this.samples.length && this.samples[this.samples.length - 1].hour > hour) this.samples.pop();
    const last = this.samples[this.samples.length - 1];
    if (last && last.hour === hour) return;
    this.samples.push({ hour, counts: groupCounts(this.world.residents) });
    if (this.samples.length > 24 * 8) this.samples.splice(0, this.samples.length - 24 * 8);
  }

  render(root: HTMLElement): void {
    this.sample();
    const counts = groupCounts(this.world.residents);
    for (const g of GROUPS) {
      const el = root.querySelector(`[data-g="${g.id}"]`);
      if (el) el.textContent = String(counts[g.id]);
    }
    this.drawNow(counts);
    this.drawDay();
    this.drawApp();
    this.drawWeek();
  }

  private drawNow(counts: Record<GroupId, number>): void {
    const c = this.now;
    c.clear();
    const total = this.world.residents.length || 1;
    let x = 0;
    const y = 4;
    const h = c.h - 8;
    for (const g of GROUPS) {
      const w = (counts[g.id] / total) * c.w;
      if (w <= 0) continue;
      c.ctx.fillStyle = g.color;
      roundRect(c.ctx, x, y, Math.max(0, w - 2), h, 4);
      c.hits.push({ x0: x, x1: x + w, y0: 0, y1: c.h, tip: `${g.label}: ${counts[g.id]} of ${total}` });
      x += w;
    }
  }

  private drawDay(): void {
    const c = this.day;
    c.clear();
    const ctx = c.ctx;
    const nowHour = Math.floor(this.world.clock.minute / 60);
    const pts = this.samples.filter((s) => s.hour > nowHour - 24);
    const top = 6;
    const bottom = c.h - 14;
    const left = 22;
    const max = Math.max(10, ...pts.map((p) => Math.max(p.counts.out, p.counts.care)));
    const X = (hour: number) => left + ((hour - (nowHour - 23)) / 23) * (c.w - left - 4);
    const Y = (v: number) => bottom - (v / max) * (bottom - top);
    axes(ctx, left, top, c.w - 4, bottom, max);
    ctx.fillStyle = MUTED;
    ctx.font = '10px system-ui';
    ctx.fillText('24 h ago', left, c.h - 2);
    ctx.textAlign = 'right';
    ctx.fillText('now', c.w - 4, c.h - 2);
    ctx.textAlign = 'left';
    if (pts.length < 2) {
      ctx.fillText('Collecting… (one point per sim hour)', left + 6, top + 14);
      return;
    }
    for (const id of ['out', 'care'] as const) {
      const g = GROUPS.find((x) => x.id === id)!;
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(X(p.hour), Y(p.counts[id])) : ctx.moveTo(X(p.hour), Y(p.counts[id]))));
      ctx.stroke();
      // Direct label at the line's end.
      const lastP = pts[pts.length - 1];
      ctx.fillStyle = TEXT;
      ctx.textAlign = 'right';
      ctx.fillText(`${g.label} ${lastP.counts[id]}`, c.w - 6, Math.max(top + 10, Y(lastP.counts[id]) - 4));
      ctx.textAlign = 'left';
    }
    const step = (c.w - left - 4) / 23;
    for (const p of pts)
      c.hits.push({
        x0: X(p.hour) - step / 2,
        x1: X(p.hour) + step / 2,
        y0: 0,
        y1: c.h,
        tip: `${hourLabel(p.hour)}: ${p.counts.out} out & about, ${p.counts.care} resting or in care`,
      });
  }

  private drawApp(): void {
    const c = this.app;
    c.clear();
    const ctx = c.ctx;
    const nowHour = Math.floor(this.world.clock.minute / 60);
    const from = nowHour - 23;
    const { uses, problems } = appPerHour(this.world.bus.history, from, nowHour + 1);
    const top = 6;
    const bottom = c.h - 14;
    const left = 22;
    const max = Math.max(4, ...uses.map((u, i) => u + problems[i]));
    axes(ctx, left, top, c.w - 4, bottom, max);
    const slot = (c.w - left - 4) / 24;
    const bw = Math.max(2, slot - 2);
    const Y = (v: number) => (v / max) * (bottom - top);
    for (let i = 0; i < 24; i++) {
      const x = left + i * slot + 1;
      const hu = Y(uses[i]);
      const hp = Y(problems[i]);
      if (uses[i]) {
        ctx.fillStyle = '#338ced';
        roundRect(ctx, x, bottom - hu, bw, hu, Math.min(3, hu / 2), true);
      }
      if (problems[i]) {
        ctx.fillStyle = PROBLEM;
        roundRect(ctx, x, bottom - hu - hp - (uses[i] ? 2 : 0), bw, hp, Math.min(3, hp / 2), true);
      }
      c.hits.push({ x0: x - 1, x1: x + slot, y0: 0, y1: c.h, tip: `${hourLabel(from + i)}: ${uses[i]} app uses, ${problems[i]} problems` });
    }
    ctx.fillStyle = MUTED;
    ctx.font = '10px system-ui';
    const totalP = problems.reduce((a, b) => a + b, 0);
    ctx.fillText(`${uses.reduce((a, b) => a + b, 0)} uses · ${totalP} problems in 24 h`, left, c.h - 2);
  }

  private drawWeek(): void {
    const c = this.week;
    c.clear();
    const ctx = c.ctx;
    const today = Math.floor(this.world.clock.minute / 1440);
    const days = 7;
    const firstDay = Math.max(0, today - days + 1);
    const { uses } = appPerHour(this.world.bus.history, firstDay * 24, (firstDay + days) * 24);
    const max = Math.max(1, ...uses);
    const left = 26;
    const top = 2;
    const cw = (c.w - left - 2) / 24;
    const ch = (c.h - top - 12) / days;
    ctx.font = '10px system-ui';
    for (let d = 0; d < days; d++) {
      const day = firstDay + d;
      ctx.fillStyle = MUTED;
      ctx.fillText(`D${day + 1}`, 2, top + d * ch + ch - 2);
      for (let h = 0; h < 24; h++) {
        const v = uses[d * 24 + h] ?? 0;
        const future = day > today || (day === today && h > Math.floor((this.world.clock.minute % 1440) / 60));
        const x = left + h * cw;
        const y = top + d * ch;
        ctx.fillStyle = future ? SURFACE : v ? `rgba(51,140,237,${0.18 + 0.82 * (v / max)})` : GRID;
        ctx.fillRect(x, y, cw - 1.5, ch - 1.5);
        if (!future) c.hits.push({ x0: x, x1: x + cw, y0: y, y1: y + ch, tip: `Day ${day + 1}, ${String(h).padStart(2, '0')}:00: ${v} app uses` });
      }
    }
    ctx.fillStyle = MUTED;
    for (const h of [0, 6, 12, 18]) ctx.fillText(`${h}:00`, left + h * cw, c.h - 1);
  }
}

function axes(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, max: number): void {
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const f of [0, 0.5, 1]) {
    const y = Math.round(y1 - f * (y1 - y0)) + 0.5;
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
  }
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.font = '10px system-ui';
  ctx.textAlign = 'right';
  ctx.fillText(String(max), x0 - 4, y0 + 8);
  ctx.fillText('0', x0 - 4, y1);
  ctx.textAlign = 'left';
}

/** Rounded bar; `topOnly` keeps the baseline end square. */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, topOnly = false): void {
  if (w <= 0 || h <= 0) return;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, topOnly ? [r, r, 0, 0] : r);
  ctx.fill();
}

const hourLabel = (hour: number) => `Day ${Math.floor(hour / 24) + 1}, ${String(hour % 24).padStart(2, '0')}:00`;
