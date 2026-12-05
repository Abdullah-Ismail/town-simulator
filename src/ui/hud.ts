import { WEEKDAYS, formatMinuteOfDay } from '../sim/clock';
import { DISEASES } from '../sim/health';
import type { TimedEvent } from '../sim/events';
import type { Activity, Resident } from '../sim/types';
import type { SimController } from '../controller';
import { AGE_COLORS, toCss } from '../render/palette';
import { ACTIVITY_LABELS, OCCUPATION_LABELS, categoryOf, describeEvent, fullName, type EventCategory } from './describe';
import { dayStory, eventThought, thoughtOf } from './thoughts';
import { Dashboard } from './dashboard';
import { WEATHER_LABELS, weatherAt } from '../sim/weather';

const SPEEDS = [1, 5, 15, 60, 240];
const MAX_LOG = 250;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class Hud {
  private lastRender = 0;
  private log: TimedEvent[] = [];
  private logDirty = true;
  private filter: EventCategory | 'all' = 'all';
  private lastSpeed = 15;
  private dashboard!: Dashboard;
  private seenEvents = -1;

  constructor(
    private ctl: SimController,
    private root: HTMLElement,
  ) {
    this.root.innerHTML = this.template();
    this.dashboard = new Dashboard(ctl.world, this.root);
    this.bind();
    ctl.world.bus.on((e) => {
      if (e.type === 'day.started') return;
      this.log.unshift(e);
      if (this.log.length > MAX_LOG) this.log.length = MAX_LOG;
      this.logDirty = true;
    });
    ctl.onTick(() => {
      this.dashboard.sample(); // every frame, so no sim hour is missed
      // A replay fills the event history directly (no live events), so rebuild the log from it.
      if (ctl.replay && ctl.world.bus.history.length !== this.seenEvents) {
        this.seenEvents = ctl.world.bus.history.length;
        this.log = ctl.world.bus.history.filter((e) => e.type !== 'day.started').slice(-MAX_LOG).reverse();
        this.logDirty = true;
      }
      this.maybeRender();
    });
    ctl.onSelect(() => this.render());
    this.render();
  }

  private $(sel: string): HTMLElement {
    return this.root.querySelector(sel) as HTMLElement;
  }

  private template(): string {
    const legend = Object.entries(AGE_COLORS)
      .map(([g, c]) => `<span class="chip"><i style="background:${toCss(c)}"></i>${g}</span>`)
      .join('');
    return `
      <header>
        <h1>Town Simulator</h1>
        <div class="when"><div class="clock" id="clock"></div>
        <div class="weather" id="weather" title="Weather is for looks only; it does not change what residents do."></div></div>
      </header>
      <section class="controls">
        <div class="speeds" role="group" aria-label="Speed">
          <button data-speed="0" title="Pause (space)">⏸</button>
          ${SPEEDS.map((s) => `<button data-speed="${s}">${s}×</button>`).join('')}
        </div>
        <div class="hint">Speed is sim minutes per second. Scroll to zoom, drag to pan, click a resident or building.
          <label class="toggle"><input type="checkbox" id="bubbles" ${this.ctl.bubbles ? 'checked' : ''}> Speech bubbles</label>
          <button id="view-toggle" class="link" title="Switch between the 2.5D town and the flat map">${new URLSearchParams(location.search).get('view') === 'flat' ? 'Show 2.5D town' : 'Show flat map'}</button></div>
      </section>
      <section>
        <h2>Town now</h2>
        <div class="stats" id="stats"></div>
        <canvas id="spark" width="320" height="56" aria-label="Sick residents over the last 7 days"></canvas>
        <div class="legend">${legend}<span class="chip"><i class="sick"></i>sick</span></div>
      </section>
      <section class="dash">
        <details open id="dash-details"><summary><h2>Dashboard</h2></summary>
          <p class="dash-title">What everyone is doing now</p>
          <canvas id="dash-now" height="22" aria-label="What residents are doing now"></canvas>
          <div class="legend" id="dash-legend"></div>
          <p class="dash-title">Last 24 hours: out &amp; about, and resting or in care</p>
          <canvas id="dash-day" height="90" aria-label="Residents out and about, and sick, per hour over the last 24 hours"></canvas>
          <p class="dash-title">App use per hour <span class="chip"><i style="background:#338ced"></i>uses</span> <span class="chip"><i style="background:#eb6263"></i>problems</span></p>
          <canvas id="dash-app" height="80" aria-label="App uses and problems per hour over the last 24 hours"></canvas>
          <p class="dash-title">App use by day and hour</p>
          <canvas id="dash-week" height="96" aria-label="App uses by day and hour over the last 7 days"></canvas>
          <label class="toggle"><input type="checkbox" id="heat"> Show where people spend time on the map</label>
        </details>
      </section>
      <section id="inspector-wrap">
        <h2>Inspector</h2>
        <div id="inspector" class="inspector"><p class="muted">Click a resident or building on the map.</p></div>
      </section>
      <section class="log-wrap">
        <div class="log-head">
          <h2>Event log</h2>
          <select id="filter" aria-label="Filter events">
            <option value="all">All</option><option value="health">Health</option>
            <option value="care">Care</option><option value="app">Apps</option>
          </select>
          <button id="export" title="Download all events and stats as JSON">Export</button>
          <label class="file-btn" title="Play back a finished bridge run (results/*.replay.json)">Open a replay…<input type="file" id="open-replay" accept=".json,application/json" hidden></label>
        </div>
        <ol id="log" class="log"></ol>
      </section>`;
  }

  private bind(): void {
    this.root.querySelector<HTMLInputElement>('#heat')?.addEventListener('change', (e) => {
      this.ctl.showHeat = (e.target as HTMLInputElement).checked;
    });
    this.root.querySelector<HTMLInputElement>('#bubbles')?.addEventListener('change', (e) => {
      this.ctl.bubbles = (e.target as HTMLInputElement).checked;
    });
    this.root.querySelector('#view-toggle')?.addEventListener('click', () => {
      const params = new URLSearchParams(location.search);
      if (params.get('view') === 'flat') params.delete('view');
      else params.set('view', 'flat');
      location.search = params.toString();
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) =>
      b.addEventListener('click', () => this.setSpeed(Number(b.dataset.speed))),
    );
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        this.setSpeed(this.ctl.speed > 0 ? 0 : this.lastSpeed);
      }
    });
    (this.$('#filter') as HTMLSelectElement).addEventListener('change', (e) => {
      this.filter = (e.target as HTMLSelectElement).value as EventCategory | 'all';
      this.logDirty = true;
      this.render();
    });
    this.$('#export').addEventListener('click', () => this.export());
    this.$('#open-replay').addEventListener('change', async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) window.dispatchEvent(new CustomEvent('town:open-replay', { detail: await f.text() }));
    });
    this.root.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-resident]');
      if (t) this.ctl.select({ kind: 'resident', id: Number(t.dataset.resident) });
      const f = (e.target as HTMLElement).closest<HTMLElement>('[data-follow]');
      if (f) {
        this.ctl.follow = !this.ctl.follow;
        this.render();
      }
    });
  }

  private setSpeed(s: number): void {
    if (s > 0) this.lastSpeed = s;
    this.ctl.speed = s;
    this.render();
  }

  private maybeRender(): void {
    const now = performance.now();
    if (now - this.lastRender < 250) return;
    this.render();
  }

  private render(): void {
    this.lastRender = performance.now();
    const w = this.ctl.world;
    this.$('#clock').textContent = w.clock.label();
    const wx = weatherAt(w.seed, w.profile, w.clock);
    this.$('#weather').textContent = `${WEATHER_LABELS[wx.kind]} · ${wx.temperature}°C`;
    this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.speed) === this.ctl.speed);
    });
    this.renderStats();
    this.renderSpark();
    if ((this.$('#dash-details') as HTMLDetailsElement).open) this.dashboard.render(this.root);
    else this.dashboard.sample();
    this.renderInspector();
    if (this.logDirty) this.renderLog();
  }

  private renderStats(): void {
    const w = this.ctl.world;
    const by = (acts: Activity[]) => w.residents.filter((r) => acts.includes(r.activity)).length;
    const sick = w.residents.filter((r) => r.illness?.stage === 'symptomatic').length;
    const c = w.counters;
    const rows: [string, number | string, string?][] = [
      ['Residents', w.residents.length],
      ['Asleep', by(['sleeping'])],
      ['Working', by(['working'])],
      ['At school', by(['school'])],
      ['Active / sports', by(['exercising', 'playing', 'walking'])],
      ['On the move', by(['commuting'])],
      ['Sick now', sick, sick ? 'warn' : ''],
      ['In hospital', by(['hospitalized']), 'warn'],
      ['Illnesses so far', c.illnesses],
      ['Clinic visits', c.clinicVisits],
      ['Hospital stays', c.admissions],
      ['App uses', c.appUses],
    ];
    this.$('#stats').innerHTML = rows
      .map(([k, v, cls]) => `<div class="stat ${cls ?? ''}"><span>${k}</span><b>${v}</b></div>`)
      .join('');
  }

  private renderSpark(): void {
    const canvas = this.$('#spark') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const hist = this.ctl.world.history.slice(-24 * 7);
    const { width: W, height: H } = canvas;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = getComputedStyle(this.root).getPropertyValue('--muted') || '#888';
    ctx.font = '10px system-ui';
    ctx.fillText('Sick residents, last 7 days', 4, 11);
    if (hist.length < 2) return;
    const max = Math.max(5, ...hist.map((h) => h.symptomatic));
    const line = (key: 'symptomatic' | 'hospitalized', color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      hist.forEach((h, i) => {
        const x = (i / (24 * 7 - 1)) * W;
        const y = H - 2 - (h[key] / max) * (H - 18);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };
    line('symptomatic', '#e63946');
    line('hospitalized', '#4cc9f0');
    ctx.fillStyle = '#e63946';
    ctx.fillText(`max ${max}`, W - 40, 11);
  }

  private renderInspector(): void {
    const sel = this.ctl.selected;
    const el = this.$('#inspector');
    if (!sel) {
      el.innerHTML = '<p class="muted">Click a resident or building on the map.</p>';
      return;
    }
    el.innerHTML = sel.kind === 'resident' ? this.residentHtml(this.ctl.world.residents[sel.id]) : this.buildingHtml(sel.id);
  }

  private residentHtml(r: Resident): string {
    const w = this.ctl.world;
    const bar = (label: string, v: number, color: string) =>
      `<div class="bar"><span>${label}</span><div><i style="width:${Math.round(v)}%;background:${color}"></i></div><b>${Math.round(v)}</b></div>`;
    const where = r.locationId !== null ? w.map.get(r.locationId).name : `heading to ${w.map.get(r.targetId ?? r.homeId).name}`;
    const job = (r.occupation === 'none' && r.age >= 6 ? 'Not working' : OCCUPATION_LABELS[r.occupation]) + (r.workId !== null && r.occupation !== 'student' ? ` at ${w.map.get(r.workId).name}` : '') +
      (r.secondJob ? `, evenings at ${w.map.get(r.secondJob.workId).name}` : '');
    const ill = r.illness;
    const illness = ill
      ? `<p class="ill">${DISEASES[ill.disease].label}: ${ill.stage === 'incubating' ? 'incubating (no symptoms yet)' : `severity ${Math.round(ill.severity * 100)}%`}${ill.treated ? ', treated' : ''}${r.care.admitted ? ', admitted' : ''}</p>`
      : '<p class="ok">Healthy</p>';
    const m = w.clock.minuteOfDay;
    const plan = r.plan
      .filter((b) => b.end - b.start >= 10 || (m >= b.start && m < b.end))
      .map((b) => {
        const now = m >= b.start && m < b.end ? ' class="now"' : '';
        return `<li${now}><span>${formatMinuteOfDay(b.start)}</span>${ACTIVITY_LABELS[b.activity]} · ${esc(w.map.get(b.buildingId).name)}</li>`;
      })
      .join('');
    return `
      <div class="who"><i style="background:${toCss(AGE_COLORS[r.ageGroup])}"></i><div>
        <b>${esc(fullName(r))}</b>, ${r.age} <span class="muted">(${r.sex})</span><br>
        <span class="muted">${esc(job)}</span></div>
        <button data-follow class="${this.ctl.follow ? 'active' : ''}">${this.ctl.follow ? 'Following' : 'Follow'}</button>
      </div>
      <p><b>${ACTIVITY_LABELS[r.activity]}</b> · ${esc(where)}</p>
      <p class="saying">“${esc(thoughtOf(r, w, w.bus.history).text)}”</p>
      ${illness}
      ${bar('Health', r.needs.health, '#2a9d8f')}
      ${bar('Energy', r.needs.energy, '#e9c46a')}
      ${bar('Fed', r.needs.satiety, '#f4a261')}
      ${bar('Fitness', r.needs.fitness, '#4cc9f0')}
      <p class="muted small">Home: ${esc(w.map.get(r.homeId).name)}${r.chronic.length ? ` · Conditions: ${r.chronic.join(', ')}` : ''}${r.apps.length ? ` · Apps: ${r.apps.join(', ')}` : ''}<br>
      Clinic visits ${r.stats.clinicVisits} · Hospital stays ${r.stats.hospitalStays} · Illnesses ${r.stats.illnesses}</p>
      <details open><summary>Today so far</summary><ol class="plan story">${this.storyHtml(r)}</ol></details>
      <details open><summary>Today's plan</summary><ol class="plan">${plan}</ol></details>`;
  }

  /** This resident's day in their own words: what happened to them since midnight. */
  private storyHtml(r: Resident): string {
    const w = this.ctl.world;
    const events = dayStory(r, w);
    const lines = events
      .map((e) => ({ e, text: eventThought(e, w) }))
      .filter((x) => x.text)
      .slice(-12)
      .map((x) => `<li class="${categoryOf(x.e)}"><span>${formatMinuteOfDay(x.e.time % 1440)}</span>${esc(x.text!)}</li>`);
    return lines.length ? lines.join('') : '<li class="muted">Nothing out of the ordinary yet today.</li>';
  }

  private buildingHtml(id: number): string {
    const w = this.ctl.world;
    const b = w.map.get(id);
    const occ = w.occupants(id);
    const days = b.days && b.days.some((d) => !d) ? ` (${WEEKDAYS.filter((_, i) => b.days![i]).join(', ')})` : '';
    const hours = (b.hours === 'always' ? 'Open 24/7' : `Open ${formatMinuteOfDay(b.hours.start)}–${formatMinuteOfDay(b.hours.end)}`) + days;
    const staff = w.residents.filter((r) => (r.workId === id && r.occupation !== 'student') || r.secondJob?.workId === id).length;
    const residents = b.kind === 'home' ? w.residents.filter((r) => r.homeId === id) : [];
    const list = (rs: Resident[]) =>
      rs.map((r) => `<li data-resident="${r.id}"><i style="background:${toCss(AGE_COLORS[r.ageGroup])}"></i>${esc(fullName(r))} <span class="muted">${ACTIVITY_LABELS[r.activity]}</span></li>`).join('');
    return `
      <p><b>${esc(b.name)}</b> <span class="muted">${b.kind}</span><br><span class="muted">${hours}${staff ? ` · ${staff} staff` : ''}</span></p>
      ${residents.length ? `<p class="small">Household</p><ul class="people">${list(residents)}</ul>` : ''}
      <p class="small">Inside now: ${occ.length}</p>
      <ul class="people">${list(occ.slice(0, 40))}</ul>`;
  }

  private renderLog(): void {
    this.logDirty = false;
    const w = this.ctl.world;
    const items = this.log.filter((e) => this.filter === 'all' || categoryOf(e) === this.filter).slice(0, 120);
    this.$('#log').innerHTML = items
      .map((e) => {
        const day = Math.floor(e.time / 1440) + 1;
        const rid = 'residentId' in e ? ` data-resident="${e.residentId}"` : '';
        return `<li class="${categoryOf(e)}"${rid}><span>D${day} ${formatMinuteOfDay(e.time % 1440)}</span>${esc(describeEvent(e, w))}</li>`;
      })
      .join('');
  }

  private export(): void {
    const w = this.ctl.world;
    const data = {
      seed: w.seed,
      exportedAtSimMinute: w.clock.minute,
      counters: w.counters,
      hourly: w.history,
      events: w.bus.history,
      residents: w.residents.map((r) => ({
        id: r.id, name: fullName(r), age: r.age, occupation: r.occupation, chronic: r.chronic, apps: r.apps, stats: r.stats, needs: r.needs,
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `town-sim-seed${w.seed}-day${w.clock.day + 1}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
