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
 * Residents behave like real users (see personas.ts): each has a style
 * (everyday, impatient, not good with technology, careful) that sets how long
 * they wait, whether they retry after a server error, whether they tap a
 * submit button twice, how often they slip, and after how many failures they
 * stop using the app. Apps can list the languages they offer; residents who
 * cannot read any of them are counted instead of adopting. `--behaviour simple`
 * turns all of this off (residents act like a test script).
 *
 * Decisions about who does what and when use the world's seeded RNG; steps
 * get their own seeded RNG per run, so the same seed gives the same story.
 */
import type { KeyMoment } from '../sim/behavior/brain';
import { hash01, Rng } from '../sim/rng';
import type { Activity, Resident } from '../sim/types';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AdapterContext, AdapterReport, AppAdapter, BugReport, BugStep } from './adapter';
import type { ApiClient, ApiResult, RequestTrace, Session } from './http';
import { SessionPool } from './http';
import { TaskQueue } from './queue';
import { languageName, stars, userStyle, type PersonaId, type UserStyle } from './personas';
import { esc, fmt, htmlTable } from './report';
import { ideasFromNotes, type DiaryEntry, type ResidentVoice } from './ideas';
import { BrowserPool, deviceFor, makeUi, type BrowserOptions, type Device, type Ui } from './browser';
import { membership, staff, townInfo, USER_TYPES, type Detail, type Membership, type TownInfo, type UserType } from './usertypes';

/** What one journey try did so far, for bug reports (requests are matched to the try that sent them). */
interface Trace {
  pending: RequestTrace[];
  steps: BugStep[];
}
const traces = new AsyncLocalStorage<Trace>();
/** "hidden on /courses/1" and "hidden on /courses/4" are the same problem. */
export const errorKind = (e: string) => e.replace(/\/\d+/g, '/:id').replace(/\d+(\.\d+)?/g, '#');
const MAX_STEPS = 15;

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
  /** How this resident behaves as a user: persona, patience, retries, languages they read. */
  readonly style: UserStyle;
  /** User groups this resident is in (see `users` in the spec), e.g. ['shopper', 'parent']. */
  readonly types: readonly string[];
  /** Details from their groups, e.g. budget, currency, householdSize, level, vehicle. */
  readonly details: Readonly<Record<string, Detail>>;
  /** Is this resident in that user group? */
  is(type: string): boolean;
  /**
   * True when this resident slips here (a typo, the wrong field, a skipped
   * box). Low-tech users slip most. Use it to try the app's error handling:
   * `const q = a.mistake() ? 'braed' : 'bread'`.
   */
  mistake(): boolean;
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
   * The app's web pages in a real browser (needs Playwright): open pages,
   * click by visible text, fill fields by label, check what is on screen.
   * Each action is a step. This resident's browser keeps its cookies, so
   * they stay logged in between journeys.
   */
  readonly ui: Ui;
  /** Phone or computer: the screen this resident's browser uses. */
  readonly device: Device;
  /**
   * One named step. `call` makes the API request(s); the step fails if the
   * result is not ok or `expect` returns false or a reason. Returns the data.
   */
  step<T>(name: string, call: () => Promise<ApiResult<T>>, expect?: (data: T) => boolean | string, opts?: StepOptions): Promise<T>;
  /** A step with no API call, for checking something you already have. */
  check(name: string, ok: boolean, reason?: string): void;
  /** End the journey early without counting it as stuck (e.g. nothing to buy today). */
  skip(reason: string): never;
}

export interface StepOptions {
  /**
   * A submit-style step (pay, send, book) that impatient or low-tech users
   * may tap twice: the call is then sent twice at once. Good for finding
   * duplicate orders. Check for duplicates in a later step.
   */
  doubleTap?: boolean;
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
  /** Only for residents in one of these user groups (ids from the spec's `users`), e.g. ['driver']. */
  for?: string[];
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
  /** Login name for a resident (default first.last.<id>@example.com; example.com passes strict email checks). */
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
  /**
   * Languages the app can be used in (ISO codes, e.g. ['en'] or ['ar', 'en']).
   * Residents who read none of them do not adopt it and are counted in the
   * report. Leave out if unknown.
   */
  languages?: string[];
  /** 'realistic' (default): residents act like real users. 'simple': like a test script. `--behaviour` overrides. */
  behaviour?: 'realistic' | 'simple';
  /**
   * Who the app is for: user groups from `USER_TYPES` (shopper, student,
   * learner, patient, parent, driver, customer), `staff(...)`, or your own.
   * Only residents in at least one group adopt the app; journeys can target
   * groups with `for`, and actors get each group's details (e.g. a shopper's
   * budget). Leave out to treat everyone eligible as one group.
   */
  users?: UserType[];
  /**
   * Browser settings for journeys that use `a.ui` (true = defaults). Setting
   * it also runs fewer journeys at once (4), since each needs a browser tab.
   */
  browser?: boolean | BrowserOptions;
}

/** How app users felt, from the realistic-behaviour layer. */
export interface UserFeelings {
  behaviour: 'realistic' | 'simple';
  users: number;
  /** Average star rating 1-5 over users who tried something. */
  rating: number;
  ratings: Record<number, number>;
  gaveUp: number;
  byPersona: { persona: PersonaId; label: string; users: number; tries: number; worked: number; rating: number; gaveUp: number }[];
  /** The same per user group, when the test lists `users`. */
  byGroup: { group: string; label: string; users: number; tries: number; worked: number; rating: number; gaveUp: number }[];
  /** Most common complaints, from each unhappy user's worst moment. */
  complaints: { text: string; users: number }[];
  retries: number;
  retriesThatWorked: number;
  doubleTaps: number;
  doubleTapsBothAccepted: number;
  waitedTooLong: number;
  /** Browser tests: opened the menu (☰) on a phone to find something the small screen tucks away. */
  menuOpens?: number;
  /** Residents who would have used the app but read none of its languages. */
  languageLeftOut: { reads: string; residents: number }[];
}

export interface JourneyResult {
  name: string;
  description?: string;
  residents: number;
  started: number;
  finished: number;
  skipped: number;
  /** The most common reason a try was skipped. */
  skipReason?: string;
  stuck: number;
  /** Steps where people got stuck, most common first, with the different reasons (similar messages grouped). */
  stuckAt: { step: string; count: number; topError: string; errors: { error: string; count: number }[] }[];
  steps: { step: string; ok: number; failed: number }[];
  avgSeconds: number;
}

class StepFailed extends Error {
  constructor(
    readonly step: string,
    readonly reason: string,
    /** HTTP status when the app answered with an error. */
    readonly status?: number,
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
  /** Why tries were skipped, most common first in the report. */
  skips: Map<string, number>;
  ms: number;
  stuck: Map<string, Map<string, number>>;
  steps: Map<string, { ok: number; failed: number }>;
}

const DEFAULT_HOURS: [number, number] = [8, 22];
const AWAKE_BLOCKERS: Activity[] = ['sleeping', 'hospitalized'];

export function defaultEmail(r: Readonly<Resident>): string {
  const clean = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '') || 'x';
  return `${clean(r.firstName)}.${clean(r.lastName)}.${r.id}@example.com`;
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
  const tallies = new Map<string, Tally>(spec.journeys.map((j) => [j.name, { residents: new Set(), started: 0, finished: 0, skipped: 0, skips: new Map(), ms: 0, stuck: new Map(), steps: new Map() }]));
  const names = new Set<string>();
  for (const j of spec.journeys) {
    if (names.has(j.name)) throw new Error(`Two journeys are called "${j.name}"; names must be unique.`);
    names.add(j.name);
    if (j.after && !spec.journeys.some((x) => x.name === j.after)) throw new Error(`Journey "${j.name}" runs after "${j.after}", which does not exist.`);
  }
  let runs = 0;
  let adapterBugs: string[] = [];
  // Realistic behaviour
  let simple = spec.behaviour === 'simple';
  const styles = new Map<number, UserStyle>();
  const people = new Map<number, { tries: number; failed: number; complaint?: string }>();
  // Each resident's diary of what they tried, for resident ideas.
  const diaries = new Map<number, DiaryEntry[]>();
  const residentsSeen = new Map<number, Readonly<Resident>>();
  const whenNow = (min: number) => `day ${Math.floor(min / 1440) + 1}, ${String(Math.floor((min % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const write = (r: Readonly<Resident>, e: DiaryEntry) => {
    residentsSeen.set(r.id, r);
    const d = diaries.get(r.id) ?? [];
    d.push(e);
    if (d.length > 12) d.splice(d.findIndex((x) => x.ok) >= 0 ? d.findIndex((x) => x.ok) : 0, 1);
    diaries.set(r.id, d);
  };
  // One written-up example per journey, step and kind of error.
  const bugs = new Map<string, { journey: string; step: string; error: string; count: number; residents: Set<number>; example: Omit<BugReport, 'title' | 'journey' | 'step' | 'error' | 'count' | 'tries' | 'residents'> }>();
  const quit = new Set<number>();
  const leftOut = new Map<string, number>();
  const timeline: { at: number; ok: boolean }[] = [];
  const counters = { retries: 0, retriesThatWorked: 0, doubleTaps: 0, doubleTapsBothAccepted: 0, waitedTooLong: 0, menuOpens: 0 };
  const styleOf = (ctx: AdapterContext, r: Readonly<Resident>) => {
    let st = styles.get(r.id);
    if (!st) styles.set(r.id, (st = userStyle(r, ctx.world.profile, ctx.world.seed, simple)));
    return st;
  };
  // Browser residents (only started when a journey uses a.ui)
  const browserOpts: BrowserOptions = typeof spec.browser === 'object' ? spec.browser : {};
  let pool: BrowserPool | undefined;
  const poolFor = (ctx: AdapterContext) =>
    (pool ??= new BrowserPool(ctx.client.baseUrl, browserOpts, {
      record: (c) => ctx.client.calls.push(c),
      clock: () => ctx.client.clock?.(),
      network: ctx.client.network,
      networkRng: ctx.client.networkRng,
    }));
  let town: TownInfo | undefined;
  const members = new Map<number, Membership>();
  const memberOf = (ctx: AdapterContext, r: Readonly<Resident>) => {
    let m = members.get(r.id);
    if (!m) {
      town ??= townInfo(ctx.world.residents, ctx.world.profile);
      members.set(r.id, (m = spec.users?.length ? membership(r, spec.users, town, ctx.world.seed) : { types: [], details: {} }));
    }
    return m;
  };
  for (const j of spec.journeys)
    for (const g of j.for ?? []) if (!spec.users?.some((u) => u.id === g)) throw new Error(`Journey "${j.name}" is for "${g}", which is not in the test's users.`);
  const RETRYABLE = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;

  const start = (ctx: AdapterContext, sessions: SessionPool, r: Readonly<Resident>, j: Journey) => {
    const n = ++runs;
    const startedAt = ctx.world.clock.minute;
    const t = tallies.get(j.name)!;
    t.residents.add(r.id);
    t.started++;
    ctx.client.onTrace ??= (x) => {
      const tr = traces.getStore();
      if (tr && tr.pending.length < 10) tr.pending.push(x);
    };
    queue.push(r.id, async () => {
      const trace: Trace = { pending: [], steps: [] };
      const note = (step: BugStep) => {
        trace.steps.push(step);
        if (trace.steps.length > MAX_STEPS) trace.steps.shift();
      };
      const seed = Math.floor(hash01(ctx.world.seed, r.id, n) * 1e5) * 7919 + n;
      const style = styleOf(ctx, r);
      // Separate stream for behaviour, so turning it on or off does not change the journey's own choices.
      const habits = new Rng(seed ^ 0x5bd1e995);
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
        style,
        types: memberOf(ctx, r).types,
        details: memberOf(ctx, r).details,
        is: (type: string) => memberOf(ctx, r).types.includes(type),
        mistake: () => habits.chance(style.mistakes),
        memory: mem,
        shared,
        now: new Date(ctx.baseDate.getTime() + ctx.world.clock.minute * 60_000),
        session: sessions.get(email(r)),
        anon,
        step<T>(name: string, call: () => Promise<ApiResult<T>>, expect?: (data: T) => boolean | string, opts?: StepOptions): Promise<T> {
          return runStep(name, call, expect, opts, false);
        },
        check(name: string, ok: boolean, reason = 'check failed') {
          mark(name, ok);
          note({ step: name, ok, error: ok ? undefined : reason, requests: trace.pending.splice(0) });
          if (!ok) throw new StepFailed(name, reason);
        },
        skip(reason: string): never {
          throw new Skipped(reason);
        },
        get ui(): Ui {
          ui ??= makeUi({
            pool: poolFor(ctx),
            resident: r,
            device: actor.device,
            style,
            habits,
            rng: actor.rng,
            counters,
            step: (name, call) => runStep(name, call, undefined, undefined, true),
          });
          return ui;
        },
        get device(): Device {
          return deviceFor(r, ctx.world.seed, browserOpts.phones);
        },
      };
      let ui: ReturnType<typeof makeUi> | undefined;
      // Browser steps retry on their own (going back first) and are timed by the app's answers, not the test machine.
      async function runStep<T>(name: string, call: () => Promise<ApiResult<T>>, expect: ((data: T) => boolean | string) | undefined, opts: StepOptions | undefined, inBrowser: boolean): Promise<T> {
          let res: ApiResult<T>;
          let ms = 0;
          for (let attempt = 0; ; attempt++) {
            const t0 = performance.now();
            try {
              if (opts?.doubleTap && habits.chance(style.doubleTap)) {
                counters.doubleTaps++;
                const [first, second] = await Promise.all([call(), call()]);
                if (first.ok && second.ok) counters.doubleTapsBothAccepted++;
                res = first;
              } else res = await call();
            } catch (err) {
              res = { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
            }
            ms = performance.now() - t0;
            if (attempt > 0 && res.ok) counters.retriesThatWorked++;
            if (res.ok || inBrowser || !RETRYABLE(res.status) || attempt >= style.retries) break;
            counters.retries++;
          }
          ms = inBrowser ? (res.ms ?? 0) : Math.max(ms, res.ms ?? 0);
          const requests = trace.pending.splice(0);
          const noteStep = (ok: boolean, error?: string) => note({ step: name, ok, error, action: res.detail, requests: inBrowser ? undefined : requests });
          if (res.ok && ms > style.patienceMs) {
            counters.waitedTooLong++;
            mark(name, false);
            noteStep(false, `gave up waiting (${(ms / 1000).toFixed(1)} s)`);
            throw new StepFailed(name, `gave up waiting (${(ms / 1000).toFixed(1)} s)`);
          }
          if (!res.ok) {
            mark(name, false);
            noteStep(false, res.error ?? `HTTP ${res.status}`);
            throw new StepFailed(name, res.error ?? `HTTP ${res.status}`, res.status);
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
              noteStep(false, typeof verdict === 'string' ? verdict : 'unexpected answer');
              throw new StepFailed(name, typeof verdict === 'string' ? verdict : 'unexpected answer');
            }
          }
          mark(name, true);
          noteStep(true);
          return res.data as T;
      }
      const t0 = performance.now();
      const person = people.get(r.id) ?? { tries: 0, failed: 0 };
      people.set(r.id, person);
      try {
        await traces.run(trace, () => j.run(actor));
        person.tries++;
        timeline.push({ at: startedAt, ok: true });
        t.finished++;
        t.ms += performance.now() - t0;
        let d = done.get(r.id);
        if (!d) done.set(r.id, (d = new Set()));
        d.add(j.name);
        ctx.world.emit({ type: 'app.used', residentId: r.id, appId: spec.id, detail: j.name });
        write(r, { journey: j.name, ok: true, when: whenNow(ctx.world.clock.minute) });
        if (ui) pool!.tally(actor.device, r.id, true);
      } catch (err) {
        if (err instanceof Skipped) {
          t.skipped++;
          t.skips.set(err.message, (t.skips.get(err.message) ?? 0) + 1);
          return;
        }
        if (ui) {
          pool!.tally(actor.device, r.id, false);
          if (err instanceof StepFailed) await ui._failedShot(j.name, err.step, err.reason);
        }
        const step = err instanceof StepFailed ? err.step : '(error in the test itself)';
        const reason = err instanceof StepFailed ? err.reason : err instanceof Error ? err.message : String(err);
        person.tries++;
        person.failed++;
        timeline.push({ at: startedAt, ok: false });
        person.complaint ??= `${j.name}: stuck at "${step}" (${reason})`;
        ctx.world.emit({ type: 'app.failed', residentId: r.id, appId: spec.id, detail: `${j.name}: stuck at "${step}" (${reason})` });
        if (person.failed >= style.giveUpAfter && !quit.has(r.id)) {
          quit.add(r.id);
          ctx.world.emit({ type: 'custom', source: spec.id, message: `${r.firstName} ${r.lastName} stopped using ${spec.name} after ${person.failed} failed tries`, data: { residentId: r.id } });
        }
        if (!(err instanceof StepFailed) && adapterBugs.length < 20) adapterBugs.push(`${j.name}: ${reason}`);
        write(r, { journey: j.name, ok: false, step, error: reason, status: err instanceof StepFailed ? err.status : undefined, when: whenNow(ctx.world.clock.minute) });
        const key = `${j.name}\u0000${step}\u0000${errorKind(reason)}`;
        let bug = bugs.get(key);
        if (!bug) {
          const min = ctx.world.clock.minute;
          const hhmm = `${String(Math.floor((min % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
          const m = memberOf(ctx, r);
          bug = {
            journey: j.name,
            step,
            error: reason,
            count: 0,
            residents: new Set(),
            example: {
              who: { name: `${r.firstName} ${r.lastName}`, email: email(r), style: style.label, device: ui ? actor.device : undefined, types: m.types.length ? m.types : undefined },
              when: `day ${Math.floor(min / 1440) + 1}, ${hhmm}`,
              before: [...(done.get(r.id) ?? [])],
              steps: trace.steps.slice(),
              page: ui ? ui.path() : undefined,
            },
          };
          if (trace.pending.length) bug.example.steps.push({ step, ok: false, error: reason, requests: trace.pending.splice(0) });
          bugs.set(key, bug);
        }
        bug.count++;
        bug.residents.add(r.id);
        const byErr = t.stuck.get(step) ?? new Map<string, number>();
        byErr.set(reason, (byErr.get(reason) ?? 0) + 1);
        t.stuck.set(step, byErr);
      } finally {
        await ui?._close();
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
          // "hidden on /courses/1" and "hidden on /courses/4" are the same problem.
          const groups = new Map<string, { error: string; count: number }>();
          for (const [error, n] of errs) {
            const k = error.replace(/\/\d+/g, '/:id').replace(/\d+(\.\d+)?/g, '#');
            const g = groups.get(k) ?? { error, count: 0 };
            g.count += n;
            groups.set(k, g);
          }
          return { step, count, topError, errors: [...groups.values()].sort((a, b) => b.count - a.count) };
        })
        .sort((a, b) => b.count - a.count);
      return {
        name: j.name,
        description: j.description,
        residents: t.residents.size,
        started: t.started,
        finished: t.finished,
        skipped: t.skipped,
        skipReason: [...t.skips.entries()].sort((a, b) => b[1] - a[1])[0]?.[0],
        stuck: stuckAt.reduce((a, s) => a + s.count, 0),
        stuckAt,
        steps: [...t.steps.entries()].map(([step, s]) => ({ step, ...s })),
        avgSeconds: t.finished ? t.ms / t.finished / 1000 : 0,
      };
    });

  const feelings = (ctx: AdapterContext): UserFeelings => {
    const users = ctx.world.residents.filter((r) => r.apps.includes(spec.id));
    const ratings: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const byPersona = new Map<PersonaId, UserFeelings['byPersona'][number] & { starSum: number; rated: number }>();
    const complaints = new Map<string, number>();
    let starSum = 0;
    let rated = 0;
    for (const r of users) {
      const st = styleOf(ctx, r);
      const p = people.get(r.id) ?? { tries: 0, failed: 0 };
      const row = byPersona.get(st.persona) ?? { persona: st.persona, label: st.label, users: 0, tries: 0, worked: 0, rating: 0, gaveUp: 0, starSum: 0, rated: 0 };
      byPersona.set(st.persona, row);
      row.users++;
      row.tries += p.tries;
      row.worked += p.tries - p.failed;
      if (quit.has(r.id)) row.gaveUp++;
      if (p.tries === 0) continue;
      const s5 = stars(p.tries, p.failed, quit.has(r.id));
      ratings[s5]++;
      starSum += s5;
      rated++;
      row.starSum += s5;
      row.rated++;
      if (s5 <= 2 && 'complaint' in p && p.complaint) complaints.set(p.complaint, (complaints.get(p.complaint) ?? 0) + 1);
    }
    const byGroup = (spec.users ?? []).map((u) => {
      const row = { group: u.id, label: u.label, users: 0, tries: 0, worked: 0, rating: 0, gaveUp: 0 };
      let sum = 0;
      let n = 0;
      for (const r of users) {
        if (!memberOf(ctx, r).types.includes(u.id)) continue;
        const p = people.get(r.id) ?? { tries: 0, failed: 0 };
        row.users++;
        row.tries += p.tries;
        row.worked += p.tries - p.failed;
        if (quit.has(r.id)) row.gaveUp++;
        if (p.tries) {
          sum += stars(p.tries, p.failed, quit.has(r.id));
          n++;
        }
      }
      row.rating = n ? sum / n : 0;
      return row;
    });
    const order: PersonaId[] = ['everyday', 'impatient', 'low-tech', 'careful'];
    return {
      behaviour: simple ? 'simple' : 'realistic',
      users: users.length,
      rating: rated ? starSum / rated : 0,
      ratings,
      gaveUp: quit.size,
      byPersona: [...byPersona.values()]
        .sort((a, b) => order.indexOf(a.persona) - order.indexOf(b.persona))
        .map(({ starSum: sum, rated: n, ...row }) => ({ ...row, rating: n ? sum / n : 0 })),
      byGroup,
      complaints: [...complaints.entries()].map(([text, n]) => ({ text, users: n })).sort((a, b) => b.users - a.users).slice(0, 6),
      ...counters,
      languageLeftOut: [...leftOut.entries()].map(([reads, residents]) => ({ reads, residents })).sort((a, b) => b.residents - a.residents),
    };
  };

  const times = (n: number) => `${n} time${n === 1 ? '' : 's'}`;
  const feelingsSection = (f: UserFeelings): { title: string; html: string } => {
    const starBar = (n: number) => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));
    const parts: string[] = [];
    if (f.behaviour === 'simple') parts.push('<p>Residents acted like a test script (<code>--behaviour simple</code>): no waiting limits, retries, double taps, slips or giving up.</p>');
    else
      parts.push(
        `<p>Average rating <b>${esc(fmt(f.rating))} ${esc(starBar(f.rating))}</b> from ${esc(f.ratings[1] + f.ratings[2] + f.ratings[3] + f.ratings[4] + f.ratings[5])} users who tried something. ` +
          `${esc(f.gaveUp)} of ${esc(f.users)} stopped using the app after repeated failures.</p>`,
      );
    parts.push(
      htmlTable(
        ['Kind of user', 'Users', 'Tries', 'Worked', 'Success', 'Rating', 'Gave up'],
        f.byPersona.map((p) => [p.label, p.users, p.tries, p.worked, p.tries ? `${Math.round((p.worked / p.tries) * 100)}%` : '–', p.rating ? fmt(p.rating) : '–', p.gaveUp]),
      ),
    );
    if (f.byGroup.length)
      parts.push(
        `<p>By user group (a resident can be in several):</p>` +
          htmlTable(
            ['User group', 'Users', 'Tries', 'Worked', 'Success', 'Rating', 'Gave up'],
            f.byGroup.map((g) => [g.label, g.users, g.tries, g.worked, g.tries ? `${Math.round((g.worked / g.tries) * 100)}%` : '–', g.rating ? fmt(g.rating) : '–', g.gaveUp]),
          ),
      );
    if (f.complaints.length) parts.push(`<p>What unhappy users would say (their first bad moment):</p>${htmlTable(['Complaint', 'Users'], f.complaints.map((c) => [c.text, c.users]))}`);
    const habits: (string | number)[][] = [];
    if (f.retries) habits.push(['Tried a step again after a server error or no answer', `${times(f.retries)}; ${f.retriesThatWorked} then worked`]);
    if (f.doubleTaps) habits.push(['Tapped a submit button twice', `${times(f.doubleTaps)}; the app accepted both taps ${times(f.doubleTapsBothAccepted)}`]);
    if (f.waitedTooLong) habits.push(['Gave up waiting for an answer', f.waitedTooLong]);
    if (f.menuOpens) habits.push(['Opened the menu (☰) on a phone to find something', times(f.menuOpens)]);
    if (habits.length) parts.push(htmlTable(['What users did', 'How often'], habits));
    if (f.languageLeftOut.length)
      parts.push(`<p>Left out by language (wanted the app, but it is not offered in a language they read):</p>${htmlTable(['Reads', 'Residents'], f.languageLeftOut.map((l) => [l.reads, l.residents]))}`);
    return { title: 'How users felt', html: parts.join('') };
  };

  const feelingFindings = (f: UserFeelings): string[] => {
    const out: string[] = [];
    if (f.behaviour === 'realistic' && f.users) {
      out.push(`Users rated the app ${fmt(f.rating)} out of 5 on average; ${f.gaveUp} of ${f.users} gave up on it after repeated failures.`);
      const rows = f.byPersona.filter((p) => p.tries >= 5);
      const best = [...rows].sort((a, b) => b.worked / b.tries - a.worked / a.tries)[0];
      const worst = [...rows].sort((a, b) => a.worked / a.tries - b.worked / b.tries)[0];
      if (best && worst && best !== worst && best.worked / best.tries - worst.worked / worst.tries >= 0.1)
        out.push(`"${worst.label}" users did worst: ${Math.round((worst.worked / worst.tries) * 100)}% of their tries worked, against ${Math.round((best.worked / best.tries) * 100)}% for "${best.label}".`);
      const groups = f.byGroup.filter((g) => g.tries >= 5);
      const gWorst = [...groups].sort((a, b) => a.worked / a.tries - b.worked / b.tries)[0];
      const gBest = [...groups].sort((a, b) => b.worked / b.tries - a.worked / a.tries)[0];
      if (gWorst && gBest && gWorst !== gBest && gBest.worked / gBest.tries - gWorst.worked / gWorst.tries >= 0.1)
        out.push(`${gWorst.label} had the hardest time: ${Math.round((gWorst.worked / gWorst.tries) * 100)}% of their tries worked, against ${Math.round((gBest.worked / gBest.tries) * 100)}% for ${gBest.label.toLowerCase()}.`);
      if (f.doubleTapsBothAccepted) out.push(`The app accepted both taps when users pressed a submit button twice (${f.doubleTapsBothAccepted} times). Check for duplicate orders or bookings.`);
    }
    const left = f.languageLeftOut.reduce((a, l) => a + l.residents, 0);
    if (left) out.push(`${left} residents who would have used the app could not, because it is not offered in a language they read (${f.languageLeftOut.map((l) => `${l.residents} read ${l.reads}`).join(', ')}).`);
    return out;
  };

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
      if (spec.browser) queue.concurrency = browserOpts.concurrency ?? 4;
      if (ctx.options['browser-concurrency']) queue.concurrency = Math.max(1, Number(ctx.options['browser-concurrency']) || 4);
      if (ctx.options.headed) browserOpts.headed = ctx.options.headed !== 'false';
      if (ctx.strictOrder) queue.concurrency = 1;
      if (ctx.options.behaviour) {
        if (ctx.options.behaviour !== 'simple' && ctx.options.behaviour !== 'realistic') throw new Error('--behaviour must be "realistic" or "simple".');
        simple = ctx.options.behaviour === 'simple';
      }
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
      const ready = (r: Readonly<Resident>, j: Journey) =>
        (!j.who || j.who(r)) && (!j.for || j.for.some((g) => memberOf(ctx, r).types.includes(g))) && (!j.after || done.get(r.id)?.has(j.after) === true);
      return {
        id: spec.id,
        name: spec.name,
        description: spec.description,
        adoption: (r, rng) => {
          if (!eligible(r) || (spec.users?.length && memberOf(ctx, r).types.length === 0) || !adoption(r, rng)) return false;
          const reads = styleOf(ctx, r).reads;
          if (spec.languages?.length && !reads.some((l) => spec.languages!.includes(l))) {
            const key = reads.map(languageName).join(' and ');
            leftOut.set(key, (leftOut.get(key) ?? 0) + 1);
            return false;
          }
          return true;
        },
        onKeyMoment(r, moment: KeyMoment) {
          if (moment.kind !== 'feltSick' || quit.has(r.id)) return;
          for (const j of spec.journeys) if (j.onSick && ready(r, j)) start(ctx, sessions, r, j);
        },
        onHour(api) {
          const hour = Math.floor((api.now % 1440) / 60);
          for (const r of api.residents()) {
            if (!r.apps.includes(spec.id) || AWAKE_BLOCKERS.includes(r.activity) || quit.has(r.id)) continue;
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
                // we assume about two matching hours a day. Stress scenarios
                // multiply it; above 1 a resident may start it more than once.
                const window = j.during ? 2 : Math.max(1, to - from);
                const load = ctx.stress ? ctx.stress.load({ day: Math.floor(api.now / 1440) + 1, hour, resident: r, groups: memberOf(ctx, r).types }) : 1;
                const p = (j.perDay * load) / window;
                const times = Math.floor(p) + (api.rng.chance(p - Math.floor(p)) ? 1 : 0);
                for (let k = 0; k < times; k++) start(ctx, sessions, r, j);
              }
            }
          }
        },
      };
    },

    flush: () => queue.flush(),

    async close() {
      await pool?.close();
    },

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
        if (!tried) {
          findings.push(`${r.name}: all ${r.skipped} tries were skipped${r.skipReason ? ` ("${r.skipReason}")` : ''}, so it was not really tested.`);
          continue;
        }
        const pct = tried ? Math.round((r.finished / tried) * 100) : 100;
        let line = `${r.name}: ${r.finished} of ${tried} tries finished (${pct}%) by ${r.residents} residents.`;
        if (r.stuckAt.length) {
          const s = r.stuckAt[0];
          line += ` Most who failed got stuck at "${s.step}" (${s.count}×: ${s.topError}).`;
        }
        findings.push(line);
      }
      const felt = feelings(ctx);
      findings.push(...feelingFindings(felt));
      const web = pool && pool.devices.size ? browserReport(pool) : undefined;
      if (web) findings.push(...web.findings);
      if (adapterBugs.length) findings.push(`The test code itself threw errors (not the app's fault): ${adapterBugs.slice(0, 3).join('; ')}.`);
      findings.push(...(spec.findings?.(rs, ctx) ?? []));

      const pct = (r: JourneyResult) => (r.started - r.skipped ? `${Math.round((r.finished / (r.started - r.skipped)) * 100)}%` : '–');
      const journeysHtml = htmlTable(
        ['Journey', 'Residents', 'Tries', 'Finished', 'Success', 'Skipped', 'Avg seconds', 'Where people got stuck'],
        rs.map((r) => [r.name, r.residents, r.started - r.skipped, r.finished, pct(r), r.skipped, r.avgSeconds, r.stuckAt.map((s) => `${s.step} (${s.count})`).join(', ') || 'nowhere']),
      );
      const stuckRows = rs.flatMap((r) => r.stuckAt.flatMap((s) => s.errors.slice(0, 4).map((e) => [r.name, s.step, e.count, e.error])));
      const stepRows = rs.flatMap((r) => r.steps.map((s) => [r.name, s.step, s.ok, s.failed]));
      const described = rs.filter((r) => r.description);
      const tries = new Map(rs.map((r) => [r.name, r.started - r.skipped]));
      const bugList: BugReport[] = [...bugs.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 12)
        .map((b) => {
          const shot = pool?.shots.find((x) => x.journey === b.journey && x.step === b.step && errorKind(x.error) === errorKind(b.error));
          return {
            title: `"${b.journey}" fails at "${b.step}": ${b.error}`.slice(0, 120),
            journey: b.journey,
            step: b.step,
            error: b.error,
            count: b.count,
            tries: tries.get(b.journey) ?? b.count,
            residents: b.residents.size,
            ...b.example,
            screenshot: shot?.dataUrl,
            page: shot?.url ?? b.example.page,
          };
        });
      const voices: ResidentVoice[] = [...residentsSeen.values()].map((r) => {
        const st = styleOf(ctx, r);
        const p = people.get(r.id) ?? { tries: 0, failed: 0 };
        return {
          id: r.id,
          name: `${r.firstName} ${r.lastName}`,
          age: r.age,
          job: r.occupation,
          style: st.label,
          device: pool ? deviceFor(r, ctx.world.seed, browserOpts.phones) : undefined,
          types: memberOf(ctx, r).types,
          reads: st.reads.map(languageName),
          tries: p.tries,
          failed: p.failed,
          gaveUp: quit.has(r.id),
          diary: diaries.get(r.id) ?? [],
        };
      });
      const ideas = ideasFromNotes(voices, { languageLeftOut: felt.languageLeftOut, bugs: bugList });
      return {
        findings,
        bugs: bugList,
        ideas,
        ideasNote: 'From the residents\' own notes: where they got stuck, waited too long, could not find something or gave up.',
        voices,
        tasks: rs
          .filter((r) => r.started - r.skipped > 0)
          .map((r) => ({ name: r.name, tried: r.started - r.skipped, finished: r.finished, stuckAt: r.stuckAt[0]?.step, topError: r.stuckAt[0]?.topError, failures: r.stuckAt.flatMap((x) => {
            // A second reason at the same step is its own problem when it is common enough.
            const main = x.errors.filter((e, i) => i === 0 || e.count >= Math.max(2, x.count * 0.2));
            return main.length > 1 ? main.map((e) => ({ step: x.step, count: e.count, error: e.error })) : [{ step: x.step, count: x.count, error: x.topError }];
          }) })),
        sections: [
          {
            title: 'Journeys',
            html:
              (described.length ? `<ul>${described.map((r) => `<li><b>${esc(r.name)}</b>: ${esc(r.description)}</li>`).join('')}</ul>` : '') + journeysHtml,
          },
          ...(stuckRows.length ? [{ title: 'Where people got stuck', html: htmlTable(['Journey', 'Step', 'Times', 'Why'], stuckRows) }] : []),
          feelingsSection(felt),
          ...(web ? web.sections : []),
          { title: 'Every step', html: htmlTable(['Journey', 'Step', 'Worked', 'Failed'], stepRows) },
        ],
        timeline,
        data: { journeys: rs, adapterBugs, users: felt, browser: web?.data },
      };
    },
  };
}

/** Everything an adapter file outside this repo needs, passed to its default export. */
export const kit = { defineAppTest, htmlTable, esc, defaultEmail, Rng, USER_TYPES, staff };
export type { Ui, Device, BrowserOptions };
export type TownTesterKit = typeof kit;
export type { ApiClient };

/** What the browser residents saw: by device, problems on the pages, screenshots of where people got stuck. */
export function browserReport(pool: BrowserPool): { findings: string[]; sections: { title: string; html: string }[]; data: unknown } {
  const findings: string[] = [];
  const label: Record<Device, string> = { phone: 'Phone', computer: 'Computer' };
  const devices = (['phone', 'computer'] as Device[]).filter((d) => pool.devices.has(d)).map((d) => {
    const x = pool.devices.get(d)!;
    return { device: d, label: label[d], users: x.users.size, tries: x.tries, worked: x.worked };
  });
  const rate = (x: { tries: number; worked: number }) => (x.tries ? x.worked / x.tries : 1);
  const phone = devices.find((d) => d.device === 'phone');
  const computer = devices.find((d) => d.device === 'computer');
  if (phone && computer && phone.tries >= 5 && computer.tries >= 5 && Math.abs(rate(phone) - rate(computer)) >= 0.1) {
    const [worse, better] = rate(phone) < rate(computer) ? [phone, computer] : [computer, phone];
    findings.push(`${worse.label} users did worse in the browser: ${Math.round(rate(worse) * 100)}% of their tries worked, against ${Math.round(rate(better) * 100)}% on a ${better.label.toLowerCase()}.${worse.device === 'phone' ? ' Check the small-screen layout (hidden menus, buttons off screen).' : ''}`);
  }
  const problems = [...pool.problems.values()].sort((a, b) => b.count - a.count);
  const where = (pages: string[]) => (pages.length === 1 ? pages[0] : `${pages[0]} and ${pages.length - 1} more page${pages.length === 2 ? '' : 's'}`);
  const byKind = (k: string) => problems.filter((p) => p.kind === k);
  const js = byKind('JavaScript error');
  if (js.length) findings.push(`The pages threw ${js.length === 1 ? 'a JavaScript error' : `${js.length} different JavaScript errors`} (${js.reduce((a, p) => a + p.count, 0)} times), e.g. "${js[0].message}" on ${where(js[0].pages)}.`);
  const notFound = byKind('Page not found');
  if (notFound.length) findings.push(`Broken links: ${notFound.slice(0, 3).map((p) => p.message.replace(' answered 404', '')).join(', ')} ${notFound.length === 1 ? 'is' : 'are'} linked from the site but not found (404).`);
  const missing = byKind('Missing file');
  if (missing.length) findings.push(`${missing.length === 1 ? 'A file' : `${missing.length} files`} the pages load (images, styles or scripts) could not be found, e.g. ${missing[0].message} (on ${where(missing[0].pages)}).`);
  const sections: { title: string; html: string }[] = [];
  sections.push({
    title: 'In the browser',
    html:
      `<p>Residents used the app's pages in a real browser, each with their own login and screen size.</p>` +
      htmlTable(['Screen', 'Users', 'Tries', 'Worked', 'Success'], devices.map((d) => [d.label, d.users, d.tries, d.worked, d.tries ? `${Math.round(rate(d) * 100)}%` : '–'])) +
      (problems.length
        ? `<p>Problems the browser noticed on the pages:</p>${htmlTable(['Kind', 'What', 'On pages', 'Times'], problems.slice(0, 25).map((p) => [p.kind, p.message, where(p.pages), p.count]))}`
        : '<p>No JavaScript errors, broken links or missing files were seen.</p>'),
  });
  if (pool.shots.length)
    sections.push({
      title: 'What people saw when they got stuck',
      html:
        `<div style="display:flex;flex-wrap:wrap;gap:16px">` +
        pool.shots
          .map(
            (s) =>
              `<figure style="margin:0;max-width:${s.device === 'phone' ? 220 : 420}px"><img src="${s.dataUrl}" alt="${esc(s.journey)}: ${esc(s.step)}" style="width:100%;max-height:420px;object-fit:cover;object-position:top;border:1px solid #ccc;border-radius:6px">` +
              `<figcaption style="font-size:12px"><b>${esc(s.journey)}</b>, stuck at "${esc(s.step)}" on ${esc(s.url)} (${esc(s.device)}): ${esc(s.error)}</figcaption></figure>`,
          )
          .join('') +
        `</div>`,
    });
  return { findings, sections, data: { devices, problems, screenshots: pool.shots.map(({ dataUrl: _d, ...s }) => s) } };
}
