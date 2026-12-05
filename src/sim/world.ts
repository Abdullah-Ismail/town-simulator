import type { Brain, BrainContext, Decision, KeyMoment } from './behavior/brain';
import { blockAt } from './behavior/plan';
import { RuleBrain } from './behavior/ruleBrain';
import { Clock, MINUTES_PER_DAY, dayOfYear } from './clock';
import { EventBus, type SimEvent } from './events';
import {
  DISCHARGE,
  DISEASES,
  HOSPITAL,
  SICK_LEAVE,
  canCatch,
  contract,
  isContagious,
  progressHour,
  susceptibility,
  treat,
} from './health';
import { TownMap } from './map';
import { PluginRegistry, type AppAdvice, type AppPlugin, type PluginAPI } from './plugins/plugin';
import { generatePopulation } from './population';
import { seasonFactor, type TownProfile } from './profile';
import { profileById } from './profiles';
import { Rng, hash01 } from './rng';
import type { Activity, Building, DiseaseId, Point, Resident } from './types';

export interface WorldConfig {
  seed?: number;
  population?: number;
  /** Sim minute to start at (default 06:00 on day 0). */
  startMinute?: number;
  /** Town profile (or its id): population, working week, hours, staffing, seasons. Default 'generic'. */
  profile?: TownProfile | string;
  /** Weekday of sim day 0, 0 = Monday ... 6 = Sunday. Default Monday. */
  startWeekday?: number;
  /** Calendar month of sim day 0 (0 = January), for the seasons. Default: the profile's. */
  startMonth?: number;
  /** Day of the month of sim day 0 (1-based). Default 1. */
  startDayOfMonth?: number;
  brain?: Brain;
  plugins?: AppPlugin[];
}

export interface HourSnapshot {
  time: number;
  ill: number;
  symptomatic: number;
  hospitalized: number;
  avgHealth: number;
  avgFitness: number;
}

export interface Counters {
  illnesses: number;
  recoveries: number;
  clinicVisits: number;
  admissions: number;
  discharges: number;
  appUses: number;
  appFailures: number;
}

/** Activities that are skipped when a resident is too sick. */
const SKIPPED_WHEN_SICK: ReadonlySet<Activity> = new Set<Activity>([
  'working', 'school', 'exercising', 'playing', 'walking', 'shopping', 'socializing',
]);
/** Leave a few minutes early so people arrive roughly on time. */
const DEPART_LEAD = 12;

export class World {
  readonly rng: Rng;
  readonly map: TownMap;
  readonly clock: Clock;
  readonly bus = new EventBus();
  readonly residents: Resident[];
  readonly plugins = new PluginRegistry();
  readonly history: HourSnapshot[] = [];
  readonly counters: Counters = { illnesses: 0, recoveries: 0, clinicVisits: 0, admissions: 0, discharges: 0, appUses: 0, appFailures: 0 };
  brain: Brain;
  readonly seed: number;
  readonly profile: TownProfile;

  private readonly fallbackBrain = new RuleBrain();
  private lastMinute: number;
  /** Residents waiting on an async brain decision. */
  readonly thinking = new Set<number>();
  readonly pluginApi: PluginAPI;

  constructor(cfg: WorldConfig = {}) {
    this.seed = cfg.seed ?? 42;
    this.rng = new Rng(this.seed);
    this.profile = typeof cfg.profile === 'string' || cfg.profile === undefined ? profileById(cfg.profile) : cfg.profile;
    this.map = new TownMap(this.profile);
    this.residents = generatePopulation(this.map, this.rng, cfg.population ?? 100, this.profile);
    // Internet use comes from its own random stream, so adding it to a profile
    // leaves the rest of the town (people, jobs, illness) exactly as before.
    if (this.profile.online) {
      const net = new Rng((this.seed ^ 0x0e11ce) >>> 0);
      for (const r of this.residents) r.traits.online = net.chance(this.profile.online(r.age, r.sex));
    }
    this.brain = cfg.brain ?? this.fallbackBrain;
    this.clock = new Clock(
      cfg.startMinute ?? 6 * 60,
      cfg.startWeekday ?? 0,
      dayOfYear(cfg.startMonth ?? this.profile.defaultStartMonth, cfg.startDayOfMonth ?? 1),
    );
    this.lastMinute = this.clock.minute;

    const world = this;
    this.pluginApi = {
      get now() {
        return world.clock.minute;
      },
      rng: this.rng,
      residents: () => this.residents,
      resident: (id) => this.residents[id],
      emit: (e) => this.emit(e),
    };
    for (const p of cfg.plugins ?? []) this.installPlugin(p);

    for (const r of this.residents) {
      this.replan(r);
      const d = this.desired(r, this.clock.minuteOfDay);
      r.locationId = d.buildingId;
      r.activity = d.activity;
      r.pos = this.spot(r, this.map.get(d.buildingId));
    }
  }

  installPlugin(plugin: AppPlugin): void {
    this.plugins.register(plugin);
    for (const r of this.residents) if (r.traits.online && plugin.adoption(r, this.rng)) r.apps.push(plugin.id);
  }

  /** Advance the simulation by (possibly fractional) sim minutes. */
  advance(minutes: number): void {
    const target = this.clock.time + minutes;
    while (this.clock.time < target - 1e-9) {
      const next = Math.min(target, Math.floor(this.clock.time) + 1);
      const dt = next - this.clock.time;
      for (const r of this.residents) this.move(r, dt);
      this.clock.time = next;
      if (Math.floor(next) > this.lastMinute) {
        this.lastMinute = Math.floor(next);
        this.minuteTick();
      }
    }
  }

  emit(e: SimEvent): void {
    switch (e.type) {
      case 'illness.contracted':
        this.counters.illnesses++;
        break;
      case 'illness.recovered':
        this.counters.recoveries++;
        break;
      case 'clinic.visit':
        this.counters.clinicVisits++;
        break;
      case 'hospital.admitted':
        this.counters.admissions++;
        break;
      case 'hospital.discharged':
        this.counters.discharges++;
        break;
      case 'app.used':
        this.counters.appUses++;
        break;
      case 'app.failed':
        this.counters.appFailures++;
        break;
    }
    this.bus.emit(e, this.clock.minute);
    const timed = this.bus.history[this.bus.history.length - 1];
    for (const p of this.plugins.plugins) p.onEvent?.(timed, this.pluginApi);
  }

  /** Where the resident wants to be (and doing what) at a minute of the day. */
  desired(r: Resident, minuteOfDay: number): { activity: Activity; buildingId: number } {
    if (r.care.admitted || r.care.hospitalBound) return { activity: 'hospitalized', buildingId: this.hospital().id };
    if (r.care.clinicId !== null) return { activity: 'clinic', buildingId: r.care.clinicId };
    const block = blockAt(r.plan, minuteOfDay) ?? { activity: 'home' as Activity, buildingId: r.homeId };
    const ill = r.illness;
    if (ill && ill.stage === 'symptomatic' && ill.severity >= SICK_LEAVE && SKIPPED_WHEN_SICK.has(block.activity)) {
      return { activity: 'resting', buildingId: r.homeId };
    }
    return { activity: block.activity, buildingId: block.buildingId };
  }

  context(): BrainContext {
    return {
      map: this.map,
      rng: this.rng,
      day: this.clock.day,
      weekday: this.clock.weekday,
      restDay: this.profile.restDays.includes(this.clock.weekday),
      month: this.clock.month,
      profile: this.profile,
      minuteOfDay: this.clock.minuteOfDay,
      consultApps: (r, moment) => this.consultApps(r, moment),
    };
  }

  hospital(): Building {
    return this.map.byKind('hospital')[0];
  }

  /** Count of residents currently inside a building. */
  occupants(buildingId: number): Resident[] {
    return this.residents.filter((r) => r.locationId === buildingId);
  }

  // ---------------------------------------------------------------- internals

  private replan(r: Resident): void {
    r.plan = this.brain.planDay(r, this.context());
    r.planDay = this.clock.day;
  }

  private minuteTick(): void {
    const m = this.clock.minuteOfDay;
    if (m === 0) {
      this.emit({ type: 'day.started', day: this.clock.day });
      for (const r of this.residents) this.replan(r);
    }
    if (m % 60 === 0) this.hourTick();

    const now = this.clock.minute;
    for (const r of this.residents) {
      this.updateNeeds(r);
      if (r.care.pendingClinic && r.activity !== 'sleeping') {
        const clinic = this.nearestOpenClinic(r);
        if (clinic) {
          r.care.pendingClinic = false;
          r.care.clinicId = clinic.id;
        }
      }
      if (r.care.atClinicUntil !== null && now >= r.care.atClinicUntil) this.finishClinic(r);
      this.route(r, (m + DEPART_LEAD) % MINUTES_PER_DAY);
    }
  }

  private route(r: Resident, lookahead: number): void {
    const d = this.desired(r, lookahead);
    if (r.locationId === null) {
      if (r.targetId !== d.buildingId) this.startTrip(r, d.buildingId, d.activity);
      else r.targetActivity = d.activity;
      return;
    }
    if (r.locationId === d.buildingId) {
      r.activity = d.activity;
      return;
    }
    // Do not walk out in the middle of a consultation or hospital stay.
    if (r.care.atClinicUntil !== null || r.care.admitted) return;
    this.startTrip(r, d.buildingId, d.activity);
  }

  private startTrip(r: Resident, targetId: number, activity: Activity): void {
    const target = this.map.get(targetId);
    const lane = (hash01(r.id, 7) - 0.5) * 0.7;
    const lanePt = (p: Point): Point => ({ x: p.x + 0.5 + lane, y: p.y + 0.5 + lane });
    const path: Point[] = [];
    let fromRoad: Point;
    if (r.locationId !== null) {
      fromRoad = this.map.get(r.locationId).entrance;
    } else {
      fromRoad = this.map.nearestRoad(r.pos);
    }
    for (const p of this.map.roadRoute(fromRoad, target.entrance)) path.push(lanePt(p));
    path.push(this.spot(r, target));
    r.path = path;
    r.pathIndex = 0;
    r.locationId = null;
    r.targetId = targetId;
    r.targetActivity = activity;
    r.activity = 'commuting';
  }

  private move(r: Resident, dt: number): void {
    if (r.locationId !== null || r.path.length === 0) return;
    let budget = r.speed * dt * (r.illness && r.illness.severity > 0.4 ? 0.7 : 1);
    while (budget > 0 && r.pathIndex < r.path.length) {
      const wp = r.path[r.pathIndex];
      const dx = wp.x - r.pos.x;
      const dy = wp.y - r.pos.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= budget) {
        r.pos = { x: wp.x, y: wp.y };
        budget -= dist;
        r.pathIndex++;
      } else {
        r.pos = { x: r.pos.x + (dx / dist) * budget, y: r.pos.y + (dy / dist) * budget };
        budget = 0;
      }
    }
    if (r.pathIndex >= r.path.length) this.arrive(r);
  }

  private arrive(r: Resident): void {
    const b = this.map.get(r.targetId!);
    r.locationId = b.id;
    r.targetId = null;
    r.path = [];
    r.pathIndex = 0;
    r.activity = r.targetActivity;
    const now = this.clock.minute;

    if (b.kind === 'hospital' && r.care.hospitalBound && !r.care.admitted) {
      r.care.hospitalBound = false;
      r.care.admitted = true;
      r.stats.hospitalStays++;
      this.emit({ type: 'hospital.admitted', residentId: r.id, disease: r.illness?.disease ?? 'cold', severity: r.illness?.severity ?? 0 });
      if (r.illness) treat(r, 1);
    } else if (b.kind === 'clinic' && r.care.clinicId === b.id && r.care.atClinicUntil === null) {
      // Waiting room time (profile, from the catchment's load) plus the consultation.
      const queue = b.waitMinutes ? this.rng.int(b.waitMinutes[0], b.waitMinutes[1]) : 0;
      const wait = queue + (this.isStaffed(b) ? 0 : 60);
      r.care.atClinicUntil = now + this.rng.int(25, 50) + wait;
    } else if (b.kind === 'cafe' && (r.activity === 'eating' || r.activity === 'socializing') && this.rng.chance(0.004 * seasonFactor(this.profile, 'foodPoisoning', this.clock.month))) {
      this.infect(r, 'foodPoisoning', 'activity');
    }
  }

  private isStaffed(b: Building): boolean {
    return this.residents.some(
      (s) => s.locationId === b.id && s.activity === 'working' && (s.occupation === 'doctor' || s.occupation === 'nurse'),
    );
  }

  private nearestOpenClinic(r: Resident): Building | undefined {
    const m = this.clock.minuteOfDay;
    const open = this.map.byKind('clinic').filter((c) => this.map.isOpen(c, m, this.clock.weekday));
    const home = this.map.center(this.map.get(r.homeId));
    return open.sort((a, b) => dist(this.map.center(a), home) - dist(this.map.center(b), home))[0];
  }

  private finishClinic(r: Resident): void {
    const clinic = this.map.get(r.care.clinicId!);
    const staffed = this.isStaffed(clinic);
    r.care.atClinicUntil = null;
    r.care.clinicId = null;
    r.stats.clinicVisits++;
    this.emit({ type: 'clinic.visit', residentId: r.id, clinicId: clinic.id, staffed });
    if (r.illness) {
      treat(r, staffed ? 1 : 0.5);
      if (r.illness.severity >= 0.6) {
        r.care.hospitalBound = true;
        this.emit({ type: 'care.decision', residentId: r.id, action: 'hospital', reason: 'referred by clinic', brain: 'clinic' });
      }
    }
  }

  private updateNeeds(r: Resident): void {
    const n = r.needs;
    const a = r.activity;
    const energy: Partial<Record<Activity, number>> = {
      sleeping: 0.22, resting: 0.03, hospitalized: 0.05, exercising: -0.18, playing: -0.15,
      walking: -0.09, working: -0.07, school: -0.07, commuting: -0.08,
    };
    n.energy = clamp(n.energy + (energy[a] ?? -0.05), 0, 100);
    if (a === 'eating') n.satiety = clamp(n.satiety + 1.6, 0, 100);
    else if (a !== 'hospitalized') n.satiety = clamp(n.satiety - (a === 'sleeping' ? 0.03 : 0.07), 0, 100);
    const fit: Partial<Record<Activity, number>> = { exercising: 0.045, playing: 0.03, walking: 0.02, commuting: 0.004 };
    n.fitness = clamp(n.fitness + (fit[a] ?? -0.0007), 0, 100);
  }

  private hourTick(): void {
    const now = this.clock.minute;
    // Illness progression and key moments.
    for (const r of this.residents) {
      const ill = r.illness;
      if (!ill) continue;
      const result = progressHour(r);
      if (result === 'recovered') {
        this.recover(r);
        continue;
      }
      if (result === 'symptoms') {
        this.emit({ type: 'illness.symptoms', residentId: r.id, disease: ill.disease, severity: ill.severity });
        ill.reportedLevel = 0.01;
        this.keyMoment(r, { kind: 'feltSick', illness: ill });
        continue;
      }
      if (ill.stage !== 'symptomatic') continue;
      if (r.care.admitted) {
        if (ill.severity < DISCHARGE) this.discharge(r);
        continue;
      }
      const level = ill.severity >= HOSPITAL ? HOSPITAL : ill.severity >= 0.5 ? 0.5 : 0;
      if (level > ill.reportedLevel) {
        ill.reportedLevel = level;
        this.emit({ type: 'illness.worsened', residentId: r.id, disease: ill.disease, severity: ill.severity });
        this.keyMoment(r, { kind: 'worsened', illness: ill });
      }
    }

    // Contact transmission inside buildings.
    const byBuilding = new Map<number, Resident[]>();
    for (const r of this.residents) {
      if (r.locationId === null) continue;
      const list = byBuilding.get(r.locationId);
      if (list) list.push(r);
      else byBuilding.set(r.locationId, [r]);
    }
    for (const [bid, group] of byBuilding) {
      const sources = group.filter(isContagious);
      if (sources.length === 0) continue;
      const factor = this.map.get(bid).outdoor ? 0.25 : 1;
      for (const s of group) {
        if (s.illness) continue;
        for (const src of sources) {
          const disease = src.illness!.disease;
          if (!canCatch(s, disease, now)) continue;
          if (this.rng.chance(DISEASES[disease].beta * susceptibility(s) * factor)) {
            this.infect(s, disease, 'contact');
            break;
          }
        }
      }
    }

    // Background illness (scaled by season), injuries and chronic flare-ups.
    const month = this.clock.month;
    const seasonal = (['cold', 'flu', 'gastro'] as DiseaseId[]).map((d) => [d, seasonFactor(this.profile, d, month)] as const);
    for (const r of this.residents) {
      if (r.illness) continue;
      const sus = susceptibility(r);
      for (const [d, season] of seasonal) {
        if (canCatch(r, d, now) && this.rng.chance((DISEASES[d].backgroundPerDay / 24) * sus * season)) {
          this.infect(r, d, 'background');
          break;
        }
      }
      if (r.illness) continue;
      if ((r.activity === 'exercising' || r.activity === 'playing') && this.rng.chance(0.004)) {
        this.infect(r, 'sprain', 'activity');
      } else if (r.chronic.length > 0) {
        const stress = 1 + (r.needs.satiety < 30 ? 1 : 0) + (r.needs.energy < 25 ? 1 : 0);
        if (this.rng.chance((0.004 * r.chronic.length * stress) / 24)) this.infect(r, 'chronicFlare', 'background');
      }
    }

    // Overall health follows illness, chronic conditions, food, sleep and fitness.
    for (const r of this.residents) {
      const n = r.needs;
      const sev = r.illness?.stage === 'symptomatic' ? r.illness.severity : 0;
      const target = clamp(
        100 - sev * 75 - r.chronic.length * 5 - (n.satiety < 20 ? 10 : 0) - (n.energy < 15 ? 8 : 0) + (n.fitness - 50) * 0.06,
        0,
        100,
      );
      n.health += (target - n.health) * 0.15;
    }

    for (const p of this.plugins.plugins) p.onHour?.(this.pluginApi);
    this.snapshot();
  }

  private infect(r: Resident, disease: DiseaseId, source: 'contact' | 'background' | 'activity'): void {
    r.illness = contract(r, disease, this.rng);
    r.stats.illnesses++;
    this.emit({ type: 'illness.contracted', residentId: r.id, disease, source });
    if (r.illness.stage === 'symptomatic') {
      progressHour(r);
      r.illness.severity = Math.max(r.illness.severity, r.illness.peak * 0.5);
      r.illness.reportedLevel = 0.01;
      this.emit({ type: 'illness.symptoms', residentId: r.id, disease, severity: r.illness.severity });
      this.keyMoment(r, { kind: 'feltSick', illness: r.illness });
    }
  }

  private recover(r: Resident): void {
    const disease = r.illness!.disease;
    r.illness = null;
    const days = DISEASES[disease].immunityDays;
    if (days > 0) r.immunity[disease] = this.clock.minute + days * MINUTES_PER_DAY;
    this.emit({ type: 'illness.recovered', residentId: r.id, disease });
    r.care.pendingClinic = false;
    r.care.clinicId = null;
    r.care.atClinicUntil = null;
    r.care.hospitalBound = false;
    if (r.care.admitted) this.discharge(r);
  }

  private discharge(r: Resident): void {
    r.care.admitted = false;
    r.care.hospitalBound = false;
    this.emit({ type: 'hospital.discharged', residentId: r.id });
  }

  private keyMoment(r: Resident, moment: KeyMoment): void {
    if (r.care.admitted || r.care.hospitalBound || this.thinking.has(r.id)) return;
    let result: Decision | Promise<Decision>;
    try {
      result = this.brain.decide(r, moment, this.context());
    } catch {
      result = this.fallbackBrain.decide(r, moment, this.context());
    }
    if (result instanceof Promise) {
      this.thinking.add(r.id);
      result
        .catch(() => this.fallbackBrain.decide(r, moment, this.context()))
        .then((d) => {
          this.thinking.delete(r.id);
          if (r.illness === moment.illness) this.applyDecision(r, d, this.brain.id);
        });
    } else {
      this.applyDecision(r, result, this.brain.id);
    }
  }

  private applyDecision(r: Resident, d: Decision, brainId: string): void {
    this.emit({ type: 'care.decision', residentId: r.id, action: d.action, reason: d.reason, brain: brainId });
    if (d.action === 'hospital') {
      r.care.hospitalBound = true;
      r.care.clinicId = null;
      r.care.atClinicUntil = null;
      r.care.pendingClinic = false;
    } else if (d.action === 'clinic' && r.care.clinicId === null) {
      const clinic = r.activity === 'sleeping' ? undefined : this.nearestOpenClinic(r);
      if (clinic) r.care.clinicId = clinic.id;
      else r.care.pendingClinic = true;
    }
  }

  private consultApps(r: Resident, moment: KeyMoment): AppAdvice[] {
    const out: AppAdvice[] = [];
    for (const id of r.apps) {
      const advice = this.plugins.get(id)?.onKeyMoment?.(r, moment, this.pluginApi);
      if (advice) {
        out.push(advice);
        r.stats.appUses++;
      }
    }
    return out;
  }

  private spot(r: Resident, b: Building): Point {
    return {
      x: b.x + 0.6 + hash01(r.id, b.id, 1) * (b.w - 1.2),
      y: b.y + 0.6 + hash01(r.id, b.id, 2) * (b.h - 1.2),
    };
  }

  private snapshot(): void {
    let ill = 0;
    let symptomatic = 0;
    let hospitalized = 0;
    let health = 0;
    let fitness = 0;
    for (const r of this.residents) {
      if (r.illness) ill++;
      if (r.illness?.stage === 'symptomatic') symptomatic++;
      if (r.care.admitted) hospitalized++;
      health += r.needs.health;
      fitness += r.needs.fitness;
    }
    const n = this.residents.length;
    this.history.push({ time: this.clock.minute, ill, symptomatic, hospitalized, avgHealth: health / n, avgFitness: fitness / n });
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
