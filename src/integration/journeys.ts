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
import type { AdapterContext, AdapterReport, AppAdapter } from './adapter';
import type { ApiClient, ApiResult, Session } from './http';
import { SessionPool } from './http';
import { TaskQueue } from './queue';
import { languageName, stars, userStyle, type PersonaId, type UserStyle } from './personas';
import { esc, fmt, htmlTable } from './report';
import { membership, staff, townInfo, USER_TYPES, type Detail, type Membership, type TownInfo, type UserType } from './usertypes';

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
  const tallies = new Map<string, Tally>(spec.journeys.map((j) => [j.name, { residents: new Set(), started: 0, finished: 0, skipped: 0, ms: 0, stuck: new Map(), steps: new Map() }]));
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
  const quit = new Set<number>();
  const leftOut = new Map<string, number>();
  const timeline: { at: number; ok: boolean }[] = [];
  const counters = { retries: 0, retriesThatWorked: 0, doubleTaps: 0, doubleTapsBothAccepted: 0, waitedTooLong: 0 };
  const styleOf = (ctx: AdapterContext, r: Readonly<Resident>) => {
    let st = styles.get(r.id);
    if (!st) styles.set(r.id, (st = userStyle(r, ctx.world.profile, ctx.world.seed, simple)));
    return st;
  };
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
    queue.push(r.id, async () => {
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
        async step<T>(name: string, call: () => Promise<ApiResult<T>>, expect?: (data: T) => boolean | string, opts?: StepOptions): Promise<T> {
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
            if (res.ok || !RETRYABLE(res.status) || attempt >= style.retries) break;
            counters.retries++;
          }
          ms = Math.max(ms, res.ms ?? 0);
          if (res.ok && ms > style.patienceMs) {
            counters.waitedTooLong++;
            mark(name, false);
            throw new StepFailed(name, `gave up waiting (${(ms / 1000).toFixed(1)} s)`);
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
      const person = people.get(r.id) ?? { tries: 0, failed: 0 };
      people.set(r.id, person);
      try {
        await j.run(actor);
        person.tries++;
        timeline.push({ at: startedAt, ok: true });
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
      const felt = feelings(ctx);
      findings.push(...feelingFindings(felt));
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
          feelingsSection(felt),
          { title: 'Every step', html: htmlTable(['Journey', 'Step', 'Worked', 'Failed'], stepRows) },
        ],
        timeline,
        data: { journeys: rs, adapterBugs, users: felt },
      };
    },
  };
}

/** Everything an adapter file outside this repo needs, passed to its default export. */
export const kit = { defineAppTest, htmlTable, esc, defaultEmail, Rng, USER_TYPES, staff };
export type TownTesterKit = typeof kit;
export type { ApiClient };
