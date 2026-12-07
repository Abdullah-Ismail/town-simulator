/**
 * Browser residents: people who use an app's web pages instead of its API.
 *
 * With Playwright installed, a journey can use `a.ui` to open pages, click
 * buttons and links by their visible text, fill fields by their label and
 * check what is on the screen, the way a person does. So apps with no API at
 * all (a server-rendered site, a shop builder, a learning portal...) can be
 * tested, and apps with an API can be tested through their real screens.
 *
 *  - Each resident gets their own browser profile (cookies, storage), so once
 *    they log in they stay logged in, like a real person.
 *  - About half use a phone-sized screen (younger residents more often), the
 *    rest a computer; the report compares the two.
 *  - The browser asks for the resident's own language first.
 *  - Every page and API request the browser makes is logged like the API
 *    tester's calls, so "App health" shows pages and requests too.
 *  - JavaScript errors, console errors, broken links and missing files are
 *    collected; when someone gets stuck, a screenshot of what they saw is
 *    kept for the report.
 *  - Realistic behaviour carries over: impatient users give up on slow pages
 *    (judged on the app's own response times, not the test machine's speed),
 *    some users press a submit button twice, and after a server error some
 *    go back and try again.
 *
 * Playwright is optional: only browser tests need it
 * (`npm i -D playwright && npx playwright install chromium`).
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Rng } from '../sim/rng';
import { hash01 } from '../sim/rng';
import type { Resident } from '../sim/types';
import type { ApiResult, CallRecord, NetworkConditions } from './http';
import type { UserStyle } from './personas';

// Playwright types are used loosely so the tester loads without Playwright installed.
/* eslint-disable @typescript-eslint/no-explicit-any */
type PwBrowser = any;
type PwContext = any;
export type Page = any;
type Locator = any;

export interface BrowserOptions {
  /** Show the browser window while the test runs (default false; `--headed` on the command line). */
  headed?: boolean;
  /** Browser journeys running at once (default 4). Each needs a browser tab. */
  concurrency?: number;
  /** Share of residents on a phone-sized screen (default 0.5, more for the young). 0 = everyone on a computer. */
  phones?: number;
  /** Keep a screenshot of the first time people get stuck at each step (default true). */
  screenshots?: boolean;
  /** How long to look for a button, link or field before calling it missing, in ms (default 8000). */
  findTimeoutMs?: number;
}

export const BROWSER_MISSING =
  'This test uses a real browser, which needs Playwright. Install it in your app (or wherever you run the test) with:\n' +
  '  npm i -D playwright\n  npx playwright install chromium\nthen run again.';

let pwCache: any;
/** Load Playwright from this package, the current folder or NODE_PATH. */
export async function loadPlaywright(): Promise<any> {
  if (pwCache) return pwCache;
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const m = await import(name);
      return (pwCache = m.chromium ? m : m.default);
    } catch {
      // try the next place
    }
  }
  const req = createRequire(resolve(process.cwd(), 'package.json'));
  for (const name of ['playwright', 'playwright-core']) {
    try {
      return (pwCache = req(name));
    } catch {
      // try the next place
    }
  }
  throw new Error(BROWSER_MISSING);
}

export async function launchBrowser(headed = false): Promise<PwBrowser> {
  const pw = await loadPlaywright();
  try {
    return await pw.chromium.launch({ headless: !headed });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/Executable doesn't exist|browserType\.launch/i.test(msg) && /install/i.test(msg))
      throw new Error('Playwright is installed but its browser is not. Run:\n  npx playwright install chromium\nthen run again.');
    throw e;
  }
}

/**
 * Functions sent into the page are compiled by tsx/esbuild, which may wrap
 * them in a `__name` helper the page does not have. Give the page a stand-in.
 */
export const PAGE_HELPERS = 'globalThis.__name = globalThis.__name || ((f) => f);';

export type Device = 'phone' | 'computer';

/** Phone or computer, fixed per resident and seed. Younger people use phones more. */
export function deviceFor(r: Readonly<Resident>, seed: number, phones = 0.5): Device {
  if (phones <= 0) return 'computer';
  const ageTilt = r.age < 30 ? 0.15 : r.age >= 60 ? -0.2 : 0;
  return hash01(seed, r.id, 0xde71ce) < Math.min(1, Math.max(0, phones + ageTilt)) ? 'phone' : 'computer';
}

const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36 TownTester',
};
const COMPUTER = { viewport: { width: 1280, height: 800 } };

/** "GET /courses/12?x=1" -> "GET /courses/:id". */
export function routeOf(method: string, url: string): string {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // already a path
  }
  path = path
    .split('/')
    .map((s) => (/^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(s) || /^[0-9a-f]{24}$/i.test(s) ? ':id' : s))
    .join('/');
  return `${method} ${path || '/'}`;
}

export interface BrowserProblem {
  kind: 'JavaScript error' | 'Console error' | 'Page not found' | 'Page error' | 'Missing file';
  message: string;
  /** Pages it happened on. */
  pages: string[];
  count: number;
}

/** One request the browser made while a step ran. */
interface Seen {
  method: string;
  route: string;
  type: string;
  status: number;
  ms: number;
}

/**
 * One browser for the whole run, one profile (context) per resident.
 * Records requests and problems for the report.
 */
export class BrowserPool {
  private browser?: Promise<PwBrowser>;
  private readonly contexts = new Map<number, Promise<PwContext>>();
  readonly problems = new Map<string, BrowserProblem>();
  readonly devices = new Map<Device, { users: Set<number>; tries: number; worked: number }>();
  readonly shots: { journey: string; step: string; error: string; device: Device; url: string; dataUrl: string }[] = [];
  readonly origin: string;

  constructor(
    readonly baseUrl: string,
    readonly opts: BrowserOptions,
    private readonly hooks: {
      record: (c: CallRecord) => void;
      clock: () => number | undefined;
      network?: NetworkConditions;
      networkRng?: Rng;
    },
  ) {
    this.origin = new URL(baseUrl).origin;
  }

  private problem(kind: BrowserProblem['kind'], message: string, page: string): void {
    const msg = message.split('\n')[0].slice(0, 200);
    const key = `${kind}|${msg}`;
    const p = this.problems.get(key);
    if (!p) this.problems.set(key, { kind, message: msg, pages: [page], count: 1 });
    else {
      p.count++;
      if (!p.pages.includes(page) && p.pages.length < 50) p.pages.push(page);
    }
  }

  async context(id: number, device: Device, languages: string[]): Promise<PwContext> {
    let c = this.contexts.get(id);
    if (!c) {
      this.browser ??= launchBrowser(this.opts.headed);
      c = this.browser.then(async (b: PwBrowser) => {
        const ctx = await b.newContext({ ...(device === 'phone' ? PHONE : COMPUTER), locale: languages[0] ?? 'en', baseURL: this.baseUrl, ignoreHTTPSErrors: true });
        await ctx.addInitScript(PAGE_HELPERS);
        return ctx;
      });
      this.contexts.set(id, c);
    }
    return c;
  }

  /** A new tab for one journey, wired up for logging. `watch` gets every finished request. */
  async page(id: number, device: Device, languages: string[], watch: { inflight: number; seen: Seen[]; posts: number }): Promise<Page> {
    const ctx = await this.context(id, device, languages);
    const page = await ctx.newPage();
    const extra = new WeakMap<object, number>();
    const mine = (url: string) => url.startsWith(this.origin);
    const counted = (type: string) => type === 'document' || type === 'fetch' || type === 'xhr';
    const where = () => {
      try {
        return new URL(page.url()).pathname;
      } catch {
        return page.url();
      }
    };
    const net = this.hooks.network;
    const rng = this.hooks.networkRng;
    if (net && rng) {
      await page.route('**/*', async (route: any) => {
        const req = route.request();
        if (!mine(req.url()) || !counted(req.resourceType())) return route.continue();
        if (rng.chance(net.dropBefore)) return route.abort('failed');
        extra.set(req, net.extraMs(rng));
        if (!rng.chance(net.dropAfter)) return route.continue();
        try {
          await route.fetch();
        } catch {
          // the app did or did not get it; either way the user hears nothing
        }
        return route.abort('failed');
      });
    }
    page.on('request', (req: any) => {
      if (!mine(req.url()) || !counted(req.resourceType())) return;
      watch.inflight++;
      if (req.method() === 'POST' || req.method() === 'PUT' || req.method() === 'PATCH') watch.posts++;
    });
    const done = (req: any, status: number, error?: string) => {
      watch.inflight = Math.max(0, watch.inflight - 1);
      const t = req.timing?.();
      const ms = Math.max(0, t && t.responseEnd > 0 ? t.responseEnd : 0) + (extra.get(req) ?? 0);
      const route = routeOf(req.method(), req.url());
      watch.seen.push({ method: req.method(), route, type: req.resourceType(), status, ms });
      this.hooks.record({ route, status, ms, ok: status > 0 && status < 400, error: status === 0 || status >= 400 ? (error ?? `HTTP ${status}`) : undefined, at: this.hooks.clock() });
    };
    page.on('requestfinished', async (req: any) => {
      if (!mine(req.url())) return;
      let status = 0;
      try {
        status = (await req.response())?.status() ?? 0;
      } catch {
        // gone
      }
      if (counted(req.resourceType())) {
        if (status === 0) {
          // Finished without an answer: cancelled by the page itself (e.g. a script router). Not the app's fault.
          watch.inflight = Math.max(0, watch.inflight - 1);
          return;
        }
        done(req, status);
        if (req.resourceType() === 'document' && status === 404) this.problem('Page not found', `${new URL(req.url()).pathname} answered 404`, where());
        else if (req.resourceType() === 'document' && status >= 500) this.problem('Page error', `${routeOf(req.method(), req.url())} answered ${status}`, where());
      } else if (status >= 400) this.problem('Missing file', `${new URL(req.url()).pathname} answered ${status}`, where());
    });
    page.on('requestfailed', (req: any) => {
      if (!mine(req.url()) || !counted(req.resourceType())) return;
      const why = req.failure()?.errorText ?? 'failed';
      // Leaving a page cancels its requests; that is normal.
      if (/ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i.test(why)) {
        watch.inflight = Math.max(0, watch.inflight - 1);
        return;
      }
      done(req, 0, `no answer (${why})`);
    });
    page.on('pageerror', (err: Error) => this.problem('JavaScript error', err.message || String(err), where()));
    page.on('console', (m: any) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      // The browser repeats failed loads as console errors; those are counted already.
      if (/Failed to load resource/i.test(text)) return;
      this.problem('Console error', text, where());
    });
    return page;
  }

  tally(device: Device, id: number, ok: boolean): void {
    const d = this.devices.get(device) ?? { users: new Set<number>(), tries: 0, worked: 0 };
    this.devices.set(device, d);
    d.users.add(id);
    d.tries++;
    if (ok) d.worked++;
  }

  async screenshot(page: Page, info: { journey: string; step: string; error: string; device: Device }): Promise<void> {
    if (this.opts.screenshots === false || this.shots.length >= 8) return;
    const kind = (e: string) => e.replace(/\/\d+/g, '/:id').replace(/\d+(\.\d+)?/g, '#');
    if (this.shots.some((s) => s.journey === info.journey && s.step === info.step && kind(s.error) === kind(info.error))) return;
    try {
      const buf: Buffer = await page.screenshot({ type: 'jpeg', quality: 55, scale: 'css', timeout: 5000 });
      this.shots.push({ ...info, url: new URL(page.url()).pathname, dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` });
    } catch {
      // the page is gone; no picture
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = undefined;
    this.contexts.clear();
    if (b) await (await b.catch(() => undefined))?.close().catch(() => {});
  }
}

/** Words on buttons that send something; some users press these twice. */
export const SUBMIT_WORDS = /\b(pay|order|buy|checkout|check out|submit|send|book|confirm|place|register|sign ?up|create|save|post|enrol|enroll|apply|join|subscribe)\b/i;
/** Buttons that move a form on: if an error message appears after pressing one, the step failed. */
const SENDS = /\b(pay|order|buy|checkout|check out|submit|send|book|confirm|place|register|sign ?up|sign ?in|log ?in|create|save|post|enrol|enroll|apply|join|subscribe|continue|next|update|add)\b/i;
/** Where pages usually put error messages. */
const ERROR_SPOTS = '[role=alert], [aria-live=assertive], .error, .errors, .err, .alert-danger, .alert-error, .invalid-feedback, .field-error, .help-block.error, .error-block, .errorlist, .has-error .help-block, [aria-invalid=true] + .help, [class*="error-message"], [class*="text-red-"], [class*="bg-red-"], [class*="text-danger"]';
const errorTexts = async (p: Page): Promise<string[]> =>
  (await p
    .locator(ERROR_SPOTS)
    .filter({ visible: true })
    .evaluateAll((els: Element[]) =>
      els
        // Red buttons, links and icons are not messages.
        .filter((e) => e instanceof HTMLElement && !e.closest('button, a, label, svg, [role=button]') && !e.querySelector('button, a, input, select, textarea'))
        .map((e) => (e.textContent ?? '').trim())
        .filter((t) => t.length > 3),
    )
    .catch(() => [])) as string[];
/** The menu button small screens show instead of the full menu (☰). */
const MENU_TOGGLE = '.navbar-toggler, .navbar-burger, .menu-toggle, .hamburger, button[aria-label*="menu" i], button[aria-label*="navigation" i], button[aria-controls][aria-expanded="false"]';
const LOOKS_LIKE_CSS = /^[.#[]|^[a-z]+[.#[:]|^\/\/|^xpath=|^css=|^text=|^role=/i;

/** What a journey can do in the browser. Every action is one step in the report. */
export interface Ui {
  /** The Playwright page itself, for anything the helpers do not cover. */
  page(): Promise<Page>;
  /** Go to a path (or full URL) on the app, like typing it in the address bar. Fails on an error page. */
  open(path: string, step?: string): Promise<void>;
  /**
   * Click a button, link, tab or menu item by its visible text (or a CSS
   * selector). Some users press submit-like buttons twice.
   */
  click(target: string, step?: string, opts?: { submit?: boolean }): Promise<void>;
  /** Click one of several matches at random, e.g. one of many "Add to basket" buttons. Returns the text near it. */
  clickAny(target: string, step?: string): Promise<string>;
  /** Click a random link to another page on the same site (a person browsing). Returns the link text. */
  clickLink(step?: string, avoid?: RegExp): Promise<string>;
  /** Type into a field found by its label, placeholder or name. */
  fill(field: string, value: string, step?: string): Promise<void>;
  /** Fill several fields as one step: `{ Email: a.email, Password: a.password }`. */
  form(values: Record<string, string>, step?: string): Promise<void>;
  /** Pick an option in a drop-down (random when `option` is left out). Returns the option chosen. */
  select(field: string, option?: string, step?: string): Promise<string>;
  /** Tick a checkbox or radio button by its label. */
  check(label: string, step?: string): Promise<void>;
  /** Press the submit button of the form being filled (or Enter). */
  submit(step?: string): Promise<void>;
  /** Check that some text is on the screen (waits a little for it). */
  see(text: string | RegExp, step?: string): Promise<void>;
  /** Is this text on the screen now? No step, no waiting. */
  sees(text: string | RegExp): Promise<boolean>;
  /** Is there a button, link, field or text like this on the page, even if hidden? No step, no waiting. */
  has(target: string): Promise<boolean>;
  /** All visible text on the page. */
  text(): Promise<string>;
  /** The page's path now, e.g. "/basket". */
  path(): string;
  /** `text` with one slip a person might make (two letters swapped or one dropped). */
  typo(text: string): string;
}

export interface UiDeps {
  pool: BrowserPool;
  resident: Readonly<Resident>;
  device: Device;
  style: UserStyle;
  /** Behaviour randomness (double taps). */
  habits: Rng;
  /** Journey randomness (which link, which option). */
  rng: Rng;
  counters: { retries: number; retriesThatWorked: number; doubleTaps: number; doubleTapsBothAccepted: number; menuOpens?: number };
  /** Run one recorded step; `ms` in the result is the app's own waiting time. */
  step: (name: string, call: () => Promise<ApiResult<unknown>>) => Promise<unknown>;
}

/** Turn a Playwright error into words a person understands. */
export function explainBrowserError(e: unknown, what: string): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/strict mode violation/i.test(msg)) return `more than one ${what} matches`;
  if (/Timeout|waiting for/i.test(msg)) return `could not find ${what} on the page`;
  if (/not visible|outside of the viewport|intercepts pointer events/i.test(msg)) return `${what} is hidden or covered by something else`;
  if (/disabled|not enabled/i.test(msg)) return `${what} is greyed out`;
  if (/ERR_CONNECTION_REFUSED|ECONNREFUSED/i.test(msg)) return 'the app is not answering';
  if (/net::ERR_|NS_ERROR/i.test(msg)) return `the page did not load (${msg.match(/net::ERR_[A-Z_]+|NS_ERROR_[A-Z_]+/)?.[0]})`;
  return msg.split('\n')[0].slice(0, 160);
}

class UiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function makeUi(d: UiDeps): Ui & { _page?: Page; _close(): Promise<void>; _failedShot(journey: string, step: string, error: string): Promise<void> } {
  const watch = { inflight: 0, seen: [] as Seen[], posts: 0 };
  const timeout = d.pool.opts.findTimeoutMs ?? 8000;
  let pagePromise: Promise<Page> | undefined;
  let lastField: Locator | undefined;
  /** The form filled by the last a.ui.form, when the page has several: its own button wins a click. */
  let lastForm: Locator | undefined;
  const getPage = (): Promise<Page> => (pagePromise ??= d.pool.page(d.resident.id, d.device, d.style.reads, watch).then((p: Page) => (ui._page = p)));

  const quiet = async (p: Page) => {
    try {
      await p.waitForLoadState('domcontentloaded', { timeout: 15_000 });
    } catch {
      // keep going; a step check will catch a broken page
    }
    const until = Date.now() + 8000;
    let calm = 0;
    // Settled when nothing has been loading for a short moment.
    while (Date.now() < until) {
      await p.waitForTimeout(25);
      calm = watch.inflight === 0 ? calm + 25 : 0;
      if (calm >= 75) break;
    }
  };

  // Candidates in order of preference: an exact match wins over a loose one.
  const clickables = (p: Page, target: string): Locator[] => {
    if (LOOKS_LIKE_CSS.test(target)) return [p.locator(target)];
    const exact = { name: target, exact: true };
    const loose = { name: target };
    // Buttons before links: a "Register" button under the form wins over the "Register" link in the menu.
    return [
      p.getByRole('button', exact).or(p.locator(`input[type=submit][value="${target.replace(/"/g, '\\"')}"]`)),
      p.getByRole('link', exact),
      p.getByRole('button', loose).or(p.getByRole('menuitem', loose)).or(p.getByRole('tab', loose)),
      p.getByRole('link', loose),
      p.getByText(target, { exact: true }),
      p.getByText(target),
    ];
  };
  const fields = (p: Page | Locator, field: string): Locator[] => {
    if (LOOKS_LIKE_CSS.test(field)) return [p.locator(field)];
    const q = field.replace(/"/g, '\\"');
    return [
      p.getByLabel(field, { exact: true }).or(p.getByPlaceholder(field, { exact: true })).or(p.locator(`[name="${q}"], [id="${q}"]`)),
      // A label shown just before the field but not linked to it (common in apps built without <form>).
      p
        .locator('label')
        .filter({ hasText: new RegExp(`^\\s*${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') })
        .first()
        .locator('xpath=following::*[self::input or self::select or self::textarea][1]'),
      p.getByLabel(field).or(p.getByPlaceholder(field)),
    ];
  };
  /** The first candidate with something visible, waiting up to the find timeout. Throws a plain message when nothing shows up. */
  const find = async (p: Page, candidates: Locator[], missing: string, all = false): Promise<Locator> => {
    const start = Date.now();
    let openedMenu = false;
    for (;;) {
      for (const c of candidates) {
        const v = c.filter({ visible: true });
        if ((await v.count().catch(() => 0)) > 0) return all ? v : v.first();
      }
      const waited = Date.now() - start;
      // Something hidden that stays hidden for a few seconds is not going to appear: stop looking sooner.
      const hiddenThere = waited > Math.min(timeout, 2500) && (await Promise.all(candidates.map((c) => c.count().catch(() => 0)))).some((n) => n > 0);
      // On a phone, people open the menu (the ☰ button) to find what the small screen tucks away.
      if (hiddenThere && !openedMenu) {
        openedMenu = true;
        // A page can have several (account menu, main menu): open each until the thing shows up.
        const toggles = p.locator(MENU_TOGGLE).filter({ visible: true });
        let shows = false;
        for (let i = 0; i < Math.min(3, await toggles.count().catch(() => 0)) && !shows; i++) {
          if (!(await toggles.nth(i).click({ timeout: 2000 }).then(() => true, () => false))) continue;
          await p.waitForTimeout(400);
          for (const c of candidates) if ((await c.filter({ visible: true }).count().catch(() => 0)) > 0) shows = true;
        }
        if (shows) {
          d.counters.menuOpens = (d.counters.menuOpens ?? 0) + 1;
          continue;
        }
      }
      if (waited > timeout || hiddenThere) {
        // There but not shown: say so, it is usually a layout problem on this screen size.
        for (const c of candidates)
          if ((await c.count().catch(() => 0)) > 0) throw new UiFailure(1, `${missing.replace(/^could not find (.*?) on (.*)$/, '$1 is on $2 but hidden')} on a ${d.device} screen`);
        throw new UiFailure(1, missing);
      }
      await p.waitForTimeout(100);
    }
  };


  /** A typed value as a bug report shows it. */
  const shown = (value: string) => (value === '' ? '(nothing)' : `"${value.length > 60 ? value.slice(0, 57) + '...' : value}"`);

  /** The plain action behind the next step, for bug reports (a person's steps run one at a time). */
  let action = '';
  /** Set during a step once it is known what was picked (a random link or option). */
  let found = '';
  const named = (step: string | undefined, plain: string, detail = plain) => {
    action = detail;
    return step ?? plain;
  };

  /** One action as one step: retries after server errors like the person would, then judges the result. */
  const act = (name: string, fn: (p: Page) => Promise<void>, nav = false, retry = true): Promise<unknown> => {
    const what = action || name;
    action = '';
    return d.step(name, async () => {
      const where = ui._page ? ui.path() : undefined;
      found = '';
      const r = await attempt();
      const plain = found || what;
      return { ...r, detail: where && !/^Open /.test(plain) ? `${plain} on ${where}` : plain };
    });
    async function attempt(): Promise<ApiResult<unknown>> {
      const p = await getPage();
      let first: ApiResult<unknown> | undefined;
      for (let attempt = 0; ; attempt++) {
        watch.seen = [];
        watch.posts = 0;
        let res: ApiResult<unknown>;
        const from = p.url();
        try {
          await fn(p);
          await quiet(p);
          res = judge(nav, from === 'about:blank' ? undefined : from);
        } catch (e) {
          res = e instanceof UiFailure ? { ok: false, status: e.status, error: e.message } : { ok: false, status: 1, error: explainBrowserError(e, 'it') };
        }
        // A retry that sent nothing (the form came back empty after going back) did not work: the first failure stands.
        if (attempt > 0 && res.ok && first && !nav && watch.posts === 0 && !watch.seen.some((x) => x.type === 'document')) return first;
        if (attempt > 0 && res.ok) d.counters.retriesThatWorked++;
        // After a retry fails, report what went wrong the first time: that is the real problem.
        if (!res.ok && first) return { ...first, ms: Math.max(first.ms ?? 0, res.ms ?? 0) };
        const retryable = !res.ok && (res.status === 0 || res.status >= 500);
        if (!retryable || !retry || attempt >= d.style.retries) return res;
        first = res;
        d.counters.retries++;
        // Try again the way people do: back to the page they were on, or reload it.
        try {
          if (nav) await p.reload({ timeout: 10_000 });
          else if (watch.seen.some((x) => x.type === 'document')) await p.goBack({ timeout: 10_000 });
          await quiet(p);
        } catch {
          return res;
        }
      }
    }
  };

  /** Did the app answer well while the step ran? `ms` = the app's own waiting time. */
  const judge = (nav: boolean, from?: string): ApiResult<unknown> => {
    const seen = watch.seen;
    const docs = seen.filter((s) => s.type === 'document');
    const ms = docs.length ? Math.max(...docs.map((s) => s.ms)) + seen.filter((s) => s.type !== 'document').reduce((a, s) => Math.max(a, s.ms), 0) : seen.reduce((a, s) => Math.max(a, s.ms), 0);
    const doc = docs[docs.length - 1];
    if (doc && doc.status >= 400) return { ok: false, status: doc.status, error: doc.status === 404 ? `page not found (404) at ${doc.route.split(' ')[1]}` : `the page answered HTTP ${doc.status} (${doc.route})`, ms };
    if (doc && doc.status === 0) return { ok: false, status: 0, error: `the page did not load (${doc.route})`, ms };
    // Apps that change pages in script (React, Vue, Next.js...) load no new document: a new address is enough.
    if (nav && !doc && (from === undefined || ui._page?.url() === from)) return { ok: false, status: 0, error: 'the page did not load', ms };
    const bad = seen.find((s) => s.type !== 'document' && (s.status >= 500 || s.status === 0));
    if (bad) return { ok: false, status: bad.status, error: bad.status ? `the app answered HTTP ${bad.status} to ${bad.route}` : `no answer to ${bad.route}`, ms };
    return { ok: true, status: 200, ms };
  };

  const ui = {
    _page: undefined as Page | undefined,
    page: getPage,
    path() {
      try {
        return ui._page ? new URL(ui._page.url()).pathname : '/';
      } catch {
        return '/';
      }
    },
    async open(path: string, step?: string) {
      await act(named(step, `Open ${path}`),
        async (p) => {
          ui._page = p;
          lastForm = undefined;
          await p.goto(path, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch((e: unknown) => {
            throw new UiFailure(0, explainBrowserError(e, 'the page'));
          });
        },
        true,
      );
    },
    async click(target: string, step?: string, opts?: { submit?: boolean }) {
      await act(named(step, `Click "${target}"`), async (p) => {
        ui._page = p;
        const own = lastForm && !LOOKS_LIKE_CSS.test(target) ? [lastForm.getByRole('button', { name: target, exact: true })] : [];
        lastForm = undefined;
        const el = await find(p, [...own, ...clickables(p, target)], `could not find "${target}" on ${ui.path()}`);
        const sends = opts?.submit ?? SENDS.test(target);
        const before = sends ? new Set((await errorTexts(p)).map((t) => t.trim().replace(/\s+/g, ' '))) : undefined;
        const url = p.url();
        await tap(p, el, opts?.submit ?? SUBMIT_WORDS.test(target));
        if (before) await saidNo(p, before, url);
      });
    },
    async clickAny(target: string, step?: string) {
      let label = '';
      await act(named(step, `Click a "${target}"`), async (p) => {
        ui._page = p;
        const all = await find(p, clickables(p, target), `could not find "${target}" on ${ui.path()}`, true);
        const n = await all.count();
        const el = all.nth(d.rng.int(0, n - 1));
        label = ((await el.evaluate((e: Element) => (e.closest('li,tr,article,section,.card,form,div')?.textContent ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)).catch(() => '')) as string) || target;
        await tap(p, el, SUBMIT_WORDS.test(target));
      });
      return label;
    },
    async clickLink(step?: string, avoid = /log ?out|sign ?out|delete|remove|cancel|unsubscribe/i) {
      let label = '';
      await act(named(step, 'Open a page'),
        async (p) => {
          ui._page = p;
          const links: { i: number; text: string; href: string }[] = await p.$$eval(
            'a[href]',
            (as: HTMLAnchorElement[], origin: string) =>
              as
                .map((a, i) => ({ i, text: (a.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60), href: a.href, shown: !!(a.offsetWidth || a.offsetHeight || a.getClientRects().length) }))
                .filter((l) => l.shown && l.href.startsWith(origin) && !/^(mailto|tel|javascript):/.test(l.href) && !l.href.includes('#') && /\S/.test(l.text)),
            d.pool.origin,
          );
          const usable = links.filter((l) => !avoid.test(l.text) && !avoid.test(l.href) && !/\.(pdf|zip|png|jpe?g|gif|svg|mp4|docx?|xlsx?)$/i.test(l.href));
          if (!usable.length) throw new UiFailure(1, `no links to follow on ${ui.path()}`);
          const link = usable[d.rng.int(0, usable.length - 1)];
          label = `${link.text} (${new URL(link.href).pathname})`;
          found = `Click the link "${link.text}" (to ${new URL(link.href).pathname})`;
          await p.locator('a[href]').nth(link.i).click({ timeout });
        },
        true,
        false, // a person who hits a broken link goes elsewhere rather than clicking it again
      ).catch((e) => {
        if (label && e instanceof Error) e.message = `${e.message} after clicking "${label}"`;
        throw e;
      });
      return label;
    },
    async fill(field: string, value: string, step?: string) {
      await act(named(step, `Fill "${field}"`, `Type ${shown(value)} into "${field}"`), async (p) => {
        ui._page = p;
        await typeInto(p, field, value);
      });
    },
    async form(values: Record<string, string>, step?: string) {
      await act(named(step, `Fill in ${Object.keys(values).join(', ')}`, `Fill in ${Object.entries(values).map(([k, v]) => `${k}: ${shown(v)}`).join(', ')}`), async (p) => {
        ui._page = p;
        // Two forms on one page (log in and sign up side by side) often share labels: fill the one that has every field.
        const scope = await formWith(p, Object.keys(values));
        for (const [field, value] of Object.entries(values)) await typeInto(p, field, value, scope);
        lastForm = scope;
      });
    },
    async select(field: string, option?: string, step?: string) {
      let chosen = option ?? '';
      await act(named(step, `Choose "${field}"`), async (p) => {
        ui._page = p;
        const el = await find(p, fields(p, field), `could not find the "${field}" choice on ${ui.path()}`);
        if (!option) {
          const opts: string[] = await el.evaluate((s: HTMLSelectElement) => [...s.options].filter((o) => o.value && !o.disabled).map((o) => o.label || o.value));
          if (!opts.length) throw new UiFailure(1, `"${field}" has nothing to choose`);
          chosen = opts[d.rng.int(0, opts.length - 1)];
        }
        await el.selectOption({ label: chosen }).catch(() => el.selectOption(chosen));
        found = `Choose "${chosen}" in "${field}"`;
        lastField = el;
      });
      return chosen;
    },
    async check(label: string, step?: string) {
      await act(named(step, `Tick "${label}"`), async (p) => {
        ui._page = p;
        const el = await find(
          p,
          [p.getByLabel(label, { exact: true }), p.getByRole('checkbox', { name: label }).or(p.getByRole('radio', { name: label })), p.getByLabel(label)],
          `could not find "${label}" to tick on ${ui.path()}`,
        );
        await el.check({ timeout });
        lastField = el;
      });
    },
    async submit(step?: string) {
      await act(named(step, 'Send the form'), async (p) => {
        ui._page = p;
        if (!lastField) throw new UiFailure(1, 'nothing was filled in before sending');
        const before = new Set((await errorTexts(p)).map((t) => t.trim().replace(/\s+/g, ' ')));
        const url = p.url();
        const btn = lastField.locator('xpath=ancestor::form[1]').locator('button:not([type=button]):not([type=reset]), input[type=submit]').filter({ visible: true }).first();
        if ((await btn.count()) > 0) await tap(p, btn, true);
        else await lastField.press('Enter');
        await saidNo(p, before, url);
      });
    },
    async see(text: string | RegExp, step?: string) {
      await act(named(step, `See "${String(text)}"`), async (p) => {
        ui._page = p;
        await find(p, [p.getByText(text)], `"${String(text)}" is not on ${ui.path()}`);
      });
    },
    async sees(text: string | RegExp) {
      const p = await getPage();
      return (await p.getByText(text).filter({ visible: true }).count()) > 0;
    },
    async has(target: string) {
      const p = await getPage();
      for (const c of [...clickables(p, target), ...(LOOKS_LIKE_CSS.test(target) ? [] : fields(p, target))]) if ((await c.count().catch(() => 0)) > 0) return true;
      return false;
    },
    async text() {
      const p = await getPage();
      return (await p.locator('body').innerText().catch(() => '')) as string;
    },
    typo(text: string) {
      if (text.length < 3) return text;
      const i = d.rng.int(1, text.length - 2);
      return d.rng.chance(0.5) ? text.slice(0, i) + text[i + 1] + text[i] + text.slice(i + 2) : text.slice(0, i) + text.slice(i + 1);
    },
    async _close() {
      if (pagePromise) await (await pagePromise.catch(() => undefined))?.close().catch(() => {});
    },
    async _failedShot(journey: string, step: string, error: string) {
      if (!pagePromise) return;
      const p = await pagePromise.catch(() => undefined);
      if (p) await d.pool.screenshot(p, { journey, step, error, device: d.device });
    },
  };

  /** The one form on the page that holds all these fields, when there are several forms. */
  async function formWith(p: Page, keys: string[]): Promise<Locator | undefined> {
    if (keys.length < 2 || keys.some((k) => LOOKS_LIKE_CSS.test(k))) return undefined;
    const forms = p.locator('form');
    const n = await forms.count().catch(() => 0);
    if (n < 2) return undefined;
    for (let i = 0; i < n; i++) {
      const f = forms.nth(i);
      let all = true;
      for (const k of keys) {
        let hit = false;
        for (const c of fields(f, k).slice(0, 2)) if ((await c.filter({ visible: true }).count().catch(() => 0)) > 0) { hit = true; break; }
        if (!hit) { all = false; break; }
      }
      if (all) return f;
    }
    return undefined;
  }

  async function typeInto(p: Page, field: string, value: string, scope?: Locator) {
    const el = await find(p, fields(scope ?? p, field), `could not find the "${field}" field on ${ui.path()}`);
    const tag: string = await el.evaluate((e: Element) => `${e.tagName.toLowerCase()}:${(e as HTMLInputElement).type ?? ''}`);
    if (tag.startsWith('select')) await el.selectOption({ label: value }).catch(() => el.selectOption(value));
    else if (/:(checkbox|radio)$/.test(tag)) {
      if (value && value !== 'false') await el.check({ timeout });
    } else await el.fill(value, { timeout });
    lastField = el;
  }

  /** After sending something: a new error message on the page means the app said no. */
  async function saidNo(p: Page, before: Set<string>, url: string = p.url()) {
    await quiet(p);
    // Moving to another page means it went through; a message on the same page means it did not.
    if (p.url() !== url) return;
    const now = (await errorTexts(p)).map((t) => t.trim().replace(/\s+/g, ' ')).filter((t) => t && t.length < 300 && !before.has(t));
    if (!now.length) return;
    // A general banner ("Please fix the errors below") says less than the message next to the field: show both.
    const said = [...new Set(now)].slice(0, 2).map((t) => `"${t.slice(0, 150)}"`);
    throw new UiFailure(1, `the page said: ${said.join(' and ')}`);
  }

  async function tap(_p: Page, el: Locator, submit: boolean) {
    if (submit && d.habits.chance(d.style.doubleTap)) {
      d.counters.doubleTaps++;
      await el.dblclick({ timeout });
      await quiet(_p);
      const answers = watch.seen.filter((s) => s.method !== 'GET');
      if (watch.posts >= 2 && answers.length >= 1 && answers.every((s) => s.status > 0 && s.status < 400)) d.counters.doubleTapsBothAccepted++;
    } else await el.click({ timeout });
  }

  return ui;
}
