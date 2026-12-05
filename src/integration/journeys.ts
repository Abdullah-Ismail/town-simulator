/**
 * Journeys: the quickest way to test an ordinary web app with the town.
 *
 * A journey is one thing a person does with the app, written as named steps
 * ("Sign up", "Search", "Add to cart", "Pay"). `defineAppTest` turns a list
 * of journeys into a full `AppAdapter`:
 *
 *  - residents who adopt the app get an account each (email/password made
 *    from their name), and their own logged-in session;
 *  - every sim hour, each app user who is awake may start a journey, based on
 *    how often it happens (`perDay`), the hours it happens in, what they are
 *    doing (`during`), whether they feel sick (`onSick`), or once (`once`);
 *  - each step's API result is checked; the first step that fails ends the
 *    journey and is recorded as "where people got stuck";
 *  - the report lists every journey: how many residents tried it, how many
 *    finished, and the step and error that stopped the rest.
 *
 * Decisions about who does what and when use the world's seeded RNG; steps
 * get their own seeded RNG per run, so the same seed gives the same story.
 */
import type { KeyMoment } from '../sim/behavior/brain';
import { hash01, Rng } from '../sim/rng';
import type { Activity, Resident } from '../sim/types';
import type { AdapterContext, AdapterReport, AppAdapter } from './adapter';
import type { ApiClient, ApiResult, Session } from './http';
import { SessionPool } from './http';
import { TaskQueue } from './queue';
import { esc, htmlTable } from './report';

/** A resident using the app, as seen from inside a journey. */
export interface Actor {
  /** The resident (read-only): age, occupation, traits, illness, activity... */
  readonly resident: Readonly<Resident>;
  readonly id: number;
  readonly firstName: string;
  readonly lastName: string;
  readonly name: string;
  readonly email: string;
  readonly password: string;
  /** Seeded randomness for this journey run. Use it instead of Math.random. */
  readonly rng: Rng;
  /** Kept between this resident's journeys (e.g. ids of things they created). */
  readonly memory: Record<string, unknown>;
  /** Shared by everyone in this run; fill it in `setup` (e.g. a product list). */
  readonly shared: Record<string, unknown>;
  /** Current time on the app's calendar. */
  readonly now: Date;
  /** Logged-in session for this resident (logs in on first use). */
  readonly session: Session;
  /** Calls without logging in (sign-up, public pages). */
  readonly anon: Anon;
  /**
   * One named step. `call` makes the API request(s); the step fails if the
   * result is not ok or `expect` returns false or a reason. Returns the data.
   */
  step<T>(name: string, call: () => Promise<ApiResult<T>>, expect?: (data: T) => boolean | string): Promise<T>;
  /** A step with no API call, for checking something you already have. */
  check(name: string, ok: boolean, reason?: string): void;
  /** End the journey early without counting it as stuck (e.g. nothing to buy today). */
  skip(reason: string): never;
}

export interface Anon {
  get<T>(route: string, path: string): Promise<ApiResult<T>>;
  post<T>(route: string, path: string, body: unknown): Promise<ApiResult<T>>;
  put<T>(route: string, path: string, body: unknown): Promise<ApiResult<T>>;
  delete<T>(route: string, path: string): Promise<ApiResult<T>>;
}

export interface Journey {
  /** Shown in the report, e.g. "Checkout". */
  name: string;
  /** One line on what it covers. */
  description?: string;
  /** Who does this journey at all (default: every app user). */
  who?: (r: Readonly<Resident>) => boolean;
  /** Run once per app user, as early as possible (e.g. sign up). */
  once?: boolean;
  /** Average times per day an app user does this. */
  perDay?: number;
  /** Hours of the day it can start in, [from, to) (default [8, 22]). */
  hours?: [number, number];
  /** Only while the resident is doing one of these (e.g. 'shopping', 'working'). */
  during?: Activity[];
  /** Run when the resident starts feeling sick. */
  onSick?: boolean;
  /** Only after this journey has finished once for the resident (e.g. "Sign up"). */
  after?: string;
  run(actor: Actor): Promise<void>;
}

export interface AppTestSpec {
  id: string;
  name: string;
  description: string;
  defaultUrl: string;
  /** Login and response settings, see ApiClientOptions in http.ts. */
  http?: AppAdapter['http'];
  /** Town profile (default 'generic'). */
  defaultProfile?: string;
  maxDays?: number;
  /** Path checked before the run starts (default '/'). Any HTTP answer counts as "running". */
  healthPath?: string;
  /** Who could use the app at all (default 16 and over). */
  eligible?: (r: Readonly<Resident>) => boolean;
  /** Who adopts it, from the eligible (default: more likely the more tech-savvy, about 60%). */
  adoption?: (r: Readonly<Resident>, rng: Rng) => boolean;
  /** Login name for a resident (default first.last.<id>@town.test). */
  email?: (r: Readonly<Resident>) => string;
  /** Password for a resident (default "Town-<id>-pass1!"). */
  password?: (r: Readonly<Resident>) => string;
  /** Runs once after the health check, e.g. to load a product list into `shared`. */
  setup?: (ctx: AdapterContext, shared: Record<string, unknown>) => Promise<void>;
  journeys: Journey[];
  /** Extra plain-language findings at the top of the report. */
  findings?: (results: JourneyResult[], ctx: AdapterContext) => string[];
  /** Parallel API work (default 8). */
  concurrency?: number;
}

export interface JourneyResult {
  name: string;
  description?: string;
  residents: number;
  started: number;
  finished: number;
  skipped: number;
  stuck: number;
  /** Steps where people got stuck, most common first. */
  stuckAt: { step: string; count: number; topError: string }[];
  steps: { step: string; ok: number; failed: number }[];
  avgSeconds: number;
}

class StepFailed extends Error {
  constructor(
    readonly step: string,
    readonly reason: string,
  ) {
    super(`${step}: ${reason}`);
  }
}
class Skipped extends Error {}

interface Tally {
  residents: Set<number>;
  started: number;
  finished: number;
  skipped: number;
  ms: number;
  stuck: Map<string, Map<string, number>>;
  steps: Map<string, { ok: number; failed: number }>;
}

const DEFAULT_HOURS: [number, number] = [8, 22];
const AWAKE_BLOCKERS: Activity[] = ['sleeping', 'hospitalized'];

export function defaultEmail(r: Readonly<Resident>): string {
  const clean = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '') || 'x';
  return `${clean(r.firstName)}.${clean(r.lastName)}.${r.id}@town.test`;
}

/** Turn journeys into an adapter the runner can drive. */
export function defineAppTest(spec: AppTestSpec): AppAdapter {
  const queue = new TaskQueue(spec.concurrency ?? 8);
  const eligible = spec.eligible ?? ((r) => r.age >= 16);
  const adoption = spec.adoption ?? ((r, rng) => rng.chance(0.35 + 0.5 * r.traits.techSavvy));
  const email = spec.email ?? defaultEmail;
  const password = spec.password ?? ((r) => `Town-${r.id}-pass1!`);
  const shared: Record<string, unknown> = {};
  const memory = new Map<number, Record<string, unknown>>();
  const done = new Map<number, Set<string>>(); // resident -> journeys finished at least once
  const queued = new Map<number, Set<string>>(); // once-journeys already started
  const tallies = new Map<string, Tally>(spec.journeys.map((j) => [j.name, { residents: new Set(), started: 0, finished: 0, skipped: 0, ms: 0, stuck: new Map(), steps: new Map() }]));
  const names = new Set<string>();
  for (const j of spec.journeys) {
    if (names.has(j.name)) throw new Error(`Two journeys are called "${j.name}"; names must be unique.`);
    names.add(j.name);
    if (j.after && !spec.journeys.some((x) => x.name === j.after)) throw new Error(`Journey "${j.name}" runs after "${j.after}", which does not exist.`);
  }
  let runs = 0;
  let adapterBugs: string[] = [];

  const start = (ctx: AdapterContext, sessions: SessionPool, r: Readonly<Resident>, j: Journey) => {
    const n = ++runs;
    const t = tallies.get(j.name)!;
    t.residents.add(r.id);
    t.started++;
    queue.push(r.id, async () => {
      const seed = Math.floor(hash01(ctx.world.seed, r.id, n) * 1e5) * 7919 + n;
      const mem = memory.get(r.id) ?? {};
      memory.set(r.id, mem);
      const anon: Anon = {
        get: (route, path) => ctx.client.request(route, 'GET', path),
        post: (route, path, body) => ctx.client.request(route, 'POST', path, body),
        put: (route, path, body) => ctx.client.request(route, 'PUT', path, body),
        delete: (route, path) => ctx.client.request(route, 'DELETE', path),
      };
      const mark = (step: string, ok: boolean) => {
        const s = t.steps.get(step) ?? { ok: 0, failed: 0 };
        if (ok) s.ok++;
        else s.failed++;
        t.steps.set(step, s);
      };
      const actor: Actor = {
        resident: r,
        id: r.id,
        firstName: r.firstName,
        lastName: r.lastName,
        name: `${r.firstName} ${r.lastName}`,
        email: email(r),
        password: password(r),
        rng: new Rng(seed),
        memory: mem,
        shared,
        now: new Date(ctx.baseDate.getTime() + ctx.world.clock.minute * 60_000),
        session: sessions.get(email(r)),
        anon,
        async step<T>(name: string, call: () => Promise<ApiResult<T>>, expect?: (data: T) => boolean | string): Promise<T> {
          let res: ApiResult<T>;
          try {
            res = await call();
          } catch (err) {
            mark(name, false);
            throw new StepFailed(name, err instanceof Error ? err.message : String(err));
          }
          if (!res.ok) {
            mark(name, false);
            throw new StepFailed(name, res.error ?? `HTTP ${res.status}`);
          }
          if (expect) {
            let verdict: boolean | string;
            try {
              verdict = expect(res.data as T);
            } catch (err) {
              verdict = `unexpected answer (${err instanceof Error ? err.message : String(err)})`;
            }
            if (verdict !== true) {
              mark(name, false);
              throw new StepFailed(name, typeof verdict === 'string' ? verdict : 'unexpected answer');
            }
          }
          mark(name, true);
          return res.data as T;
        },
        check(name: string, ok: boolean, reason = 'check failed') {
          mark(name, ok);
          if (!ok) throw new StepFailed(name, reason);
        },
        skip(reason: string): never {
          throw new Skipped(reason);
        },
      };
      const t0 = performance.now();
      try {
        await j.run(actor);
        t.finished++;
        t.ms += performance.now() - t0;
        let d = done.get(r.id);
        if (!d) done.set(r.id, (d = new Set()));
        d.add(j.name);
        ctx.world.emit({ type: 'app.used', residentId: r.id, appId: spec.id, detail: j.name });
      } catch (err) {
        if (err instanceof Skipped) {
          t.skipped++;
          return;
        }
        const step = err instanceof StepFailed ? err.step : '(error in the test itself)';
        const reason = err instanceof StepFailed ? err.reason : err instanceof Error ? err.message : String(err);
        if (!(err instanceof StepFailed) && adapterBugs.length < 20) adapterBugs.push(`${j.name}: ${reason}`);
        const byErr = t.stuck.get(step) ?? new Map<string, number>();
        byErr.set(reason, (byErr.get(reason) ?? 0) + 1);
        t.stuck.set(step, byErr);
      }
    });
  };

  const results = (): JourneyResult[] =>
    spec.journeys.map((j) => {
      const t = tallies.get(j.name)!;
      const stuckAt = [...t.stuck.entries()]
        .map(([step, errs]) => {
          const count = [...errs.values()].reduce((a, b) => a + b, 0);
          const topError = [...errs.entries()].sort((a, b) => b[1] - a[1])[0][0];
          return { step, count, topError };
        })
        .sort((a, b) => b.count - a.count);
      return {
        name: j.name,
        description: j.description,
        residents: t.residents.size,
        started: t.started,
        finished: t.finished,
        skipped: t.skipped,
        stuck: stuckAt.reduce((a, s) => a + s.count, 0),
        stuckAt,
        steps: [...t.steps.entries()].map(([step, s]) => ({ step, ...s })),
        avgSeconds: t.finished ? t.ms / t.finished / 1000 : 0,
      };
    });

  return {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    defaultUrl: spec.defaultUrl,
    http: spec.http,
    defaultProfile: spec.defaultProfile,
    maxDays: spec.maxDays,
    healthOutcomes: false,
    isEligible: eligible,

    async connect(ctx) {
      if (ctx.strictOrder) queue.concurrency = 1;
      const path = spec.healthPath ?? '/';
      const res = await ctx.client.request(path, 'GET', path);
      if (res.status === 0) throw new Error(`${spec.name} is not answering at ${ctx.client.baseUrl}${path} (${res.error}). Start the app first, or pass --url.`);
      ctx.client.calls.length = 0; // the health check is not part of the test
      await spec.setup?.(ctx, shared);
    },

    plugin(ctx) {
      const sessions = new SessionPool(ctx.client, (username) => {
        const r = ctx.world.residents.find((x) => email(x) === username);
        return r ? password(r) : '';
      });
      const ready = (r: Readonly<Resident>, j: Journey) => (!j.who || j.who(r)) && (!j.after || done.get(r.id)?.has(j.after) === true);
      return {
        id: spec.id,
        name: spec.name,
        description: spec.description,
        adoption: (r, rng) => eligible(r) && adoption(r, rng),
        onKeyMoment(r, moment: KeyMoment) {
          if (moment.kind !== 'feltSick') return;
          for (const j of spec.journeys) if (j.onSick && ready(r, j)) start(ctx, sessions, r, j);
        },
        onHour(api) {
          const hour = Math.floor((api.now % 1440) / 60);
          for (const r of api.residents()) {
            if (!r.apps.includes(spec.id) || AWAKE_BLOCKERS.includes(r.activity)) continue;
            for (const j of spec.journeys) {
              if (j.onSick && !j.once && !j.perDay) continue;
              const [from, to] = j.hours ?? DEFAULT_HOURS;
              if (hour < from || hour >= to) continue;
              if (j.during && !j.during.includes(r.activity)) continue;
              if (!ready(r, j)) continue;
              if (j.once) {
                let q = queued.get(r.id);
                if (!q) queued.set(r.id, (q = new Set()));
                if (q.has(j.name)) continue;
                q.add(j.name);
                start(ctx, sessions, r, j);
              } else if (j.perDay) {
                // Spread perDay over the hours it can happen in. With `during`
                // we assume about two matching hours a day.
                const window = j.during ? 2 : Math.max(1, to - from);
                if (api.rng.chance(Math.min(1, j.perDay / window))) start(ctx, sessions, r, j);
              }
            }
          }
        },
      };
    },

    flush: () => queue.flush(),

    dailyStatus() {
      const rs = results();
      const fin = rs.reduce((a, r) => a + r.finished, 0);
      const st = rs.reduce((a, r) => a + r.stuck, 0);
      return `journeys ${fin} finished, ${st} stuck`;
    },

    report(ctx): AdapterReport {
      const rs = results();
      const findings: string[] = [];
      for (const r of rs) {
        if (r.started === 0) {
          findings.push(`Nobody did "${r.name}" in this run (check its timing and who it is for).`);
          continue;
        }
        const tried = r.started - r.skipped;
        const pct = tried ? Math.round((r.finished / tried) * 100) : 100;
        let line = `${r.name}: ${r.finished} of ${tried} tries finished (${pct}%) by ${r.residents} residents.`;
        if (r.stuckAt.length) {
          const s = r.stuckAt[0];
          line += ` Most who failed got stuck at "${s.step}" (${s.count}×: ${s.topError}).`;
        }
        findings.push(line);
      }
      if (adapterBugs.length) findings.push(`The test code itself threw errors (not the app's fault): ${adapterBugs.slice(0, 3).join('; ')}.`);
      findings.push(...(spec.findings?.(rs, ctx) ?? []));

      const pct = (r: JourneyResult) => (r.started - r.skipped ? `${Math.round((r.finished / (r.started - r.skipped)) * 100)}%` : '–');
      const journeysHtml = htmlTable(
        ['Journey', 'Residents', 'Tries', 'Finished', 'Success', 'Skipped', 'Avg seconds', 'Where people got stuck'],
        rs.map((r) => [r.name, r.residents, r.started - r.skipped, r.finished, pct(r), r.skipped, r.avgSeconds, r.stuckAt.map((s) => `${s.step} (${s.count})`).join(', ') || 'nowhere']),
      );
      const stuckRows = rs.flatMap((r) => r.stuckAt.map((s) => [r.name, s.step, s.count, s.topError]));
      const stepRows = rs.flatMap((r) => r.steps.map((s) => [r.name, s.step, s.ok, s.failed]));
      const described = rs.filter((r) => r.description);
      return {
        findings,
        tasks: rs
          .filter((r) => r.started - r.skipped > 0)
          .map((r) => ({ name: r.name, tried: r.started - r.skipped, finished: r.finished, stuckAt: r.stuckAt[0]?.step, topError: r.stuckAt[0]?.topError, failures: r.stuckAt.map((x) => ({ step: x.step, count: x.count, error: x.topError })) })),
        sections: [
          {
            title: 'Journeys',
            html:
              (described.length ? `<ul>${described.map((r) => `<li><b>${esc(r.name)}</b>: ${esc(r.description)}</li>`).join('')}</ul>` : '') + journeysHtml,
          },
          ...(stuckRows.length ? [{ title: 'Where people got stuck', html: htmlTable(['Journey', 'Step', 'Times', 'Most common error'], stuckRows) }] : []),
          { title: 'Every step', html: htmlTable(['Journey', 'Step', 'Worked', 'Failed'], stepRows) },
        ],
        data: { journeys: rs, adapterBugs },
      };
    },
  };
}

/** Everything an adapter file outside this repo needs, passed to its default export. */
export const kit = { defineAppTest, htmlTable, esc, defaultEmail, Rng };
export type TownTesterKit = typeof kit;
export type { ApiClient };
