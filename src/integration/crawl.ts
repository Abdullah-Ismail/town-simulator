/**
 * Find a website's pages and forms by visiting it in a real browser, for apps
 * with no API to read (or when a test should use the real screens).
 *
 * `crawlSite` starts at the home page and follows links on the same site
 * (never "log out" or "delete"), noting each page's forms (fields by their
 * label, the submit button's text) and buttons. Forms are sorted into
 * sign-up, log-in, search and other. When it finds a sign-up form it creates
 * one test account (town.tester.<time>@example.com) and looks around again
 * logged in, to find the pages only members see.
 *
 * `generateSiteAdapter` turns the map into a first test file with browser
 * journeys: sign up, look around, search, use each form, press each repeated
 * button (Enrol, Add to basket...).
 */
import { launchBrowser, PAGE_HELPERS, routeOf } from './browser';

export interface SiteField {
  /** What to pass to `a.ui.fill`: the label, placeholder, or name. */
  key: string;
  label: string;
  name: string;
  type: string;
  required: boolean;
  options?: string[];
  placeholder?: string;
  /** Shortest and longest answer, and the input's pattern, when the page says. */
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  /** The label is only next to the field, not linked to it (screen readers cannot name it). */
  unlinkedLabel?: boolean;
}

/** One screen of a form that comes in steps ("Continue" between them). */
export interface FormStep {
  fields: SiteField[];
  submit: string;
}

export interface SiteForm {
  page: string;
  title: string;
  kind: 'signup' | 'login' | 'search' | 'other';
  method: string;
  fields: SiteField[];
  /** Text of the button that sends it (or goes to the next step). */
  submit: string;
  needsLogin: boolean;
  /** Later steps of a form in steps; the first step is `fields` and `submit`. */
  steps?: FormStep[];
}

export interface SitePage {
  path: string;
  title: string;
  status: number;
  needsLogin: boolean;
}

/** A button that appears on similar pages (e.g. "Enrol" on every course page). */
export interface SiteAction {
  text: string;
  pages: string[];
  needsLogin: boolean;
  /** A form that is only a button (sends something), rather than a loose button. */
  sends?: boolean;
}

export interface SiteMap {
  url: string;
  title?: string;
  pages: SitePage[];
  forms: SiteForm[];
  actions: SiteAction[];
  /** Words people could search for, taken from link texts. */
  words: string[];
  /** The page with the log-in form, if any. */
  loginPage?: string;
  /** After signing up, the site sent the new user to the log-in page. */
  loginAfterSignup?: boolean;
  signedUp?: { email: string; password: string };
  /** Fields whose label is not linked to them, by page: a problem for screen readers. */
  unlabelled: { page: string; fields: string[] }[];
  problems: string[];
  notes: string[];
}

const AVOID = /log ?out|sign ?out|delete|remove|unsubscribe|deactivate|close account|cancel/i;
const FILES = /\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3|docx?|xlsx?|pptx?|csv|json|xml|txt)$/i;

interface RawForm {
  title: string;
  method: string;
  action: string;
  fields: SiteField[];
  submit: string;
  role: string;
}
interface RawPage {
  title: string;
  h1: string;
  links: { text: string; href: string }[];
  forms: RawForm[];
  buttons: string[];
  lang: string;
}

/** Runs in the page: read links, forms and buttons. Kept plain so it can be passed to the browser as is. */
function readPage(): RawPage {
  const shown = (e: Element) => {
    const h = e as HTMLElement;
    return !!(h.offsetWidth || h.offsetHeight || h.getClientRects().length);
  };
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').replace(/[*:]\s*$/, '').trim();
  // A label's own words, without the text of a control inside it (e.g. a drop-down's options).
  const labelText = (l: Element) => {
    const c = l.cloneNode(true) as Element;
    c.querySelectorAll('input, select, textarea, option').forEach((x) => x.remove());
    return clean(c.textContent);
  };
  const labelOf = (el: HTMLInputElement): { text: string; unlinked: boolean } => {
    const byFor = el.labels?.[0] ? labelText(el.labels[0]) : '';
    const aria = clean(el.getAttribute('aria-label'));
    const by = el.getAttribute('aria-labelledby');
    const labelled = by ? clean(document.getElementById(by)?.textContent) : '';
    if (byFor || aria || labelled) return { text: byFor || aria || labelled, unlinked: false };
    // A <label> next to the field but not linked to it: people see it, screen readers do not.
    let box: Element | null = el.parentElement;
    for (let i = 0; box && i < 3; i++, box = box.parentElement) {
      const near = [...box.querySelectorAll('label')].filter((l) => !(l as HTMLLabelElement).control && l.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      const fieldsHere = box.querySelectorAll('input:not([type=hidden]), select, textarea').length;
      if (near.length === 1 && fieldsHere === 1) return { text: labelText(near[0]), unlinked: true };
      if (near.length) break;
    }
    return { text: '', unlinked: false };
  };
  const fieldsFrom = (els: Element[]) =>
    els
      .filter((e) => shown(e) && !['hidden', 'submit', 'button', 'image', 'reset', 'file'].includes((e as HTMLInputElement).type))
      .map((e) => {
        const el = e as HTMLInputElement;
        const lab = labelOf(el);
        const type = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : (el.type || 'text');
        return {
          key: lab.text || el.name || el.id || clean(el.placeholder),
          label: lab.text,
          name: el.name || el.id || '',
          type,
          required: el.required || el.getAttribute('aria-required') === 'true',
          options: el.tagName === 'SELECT' ? [...(el as unknown as HTMLSelectElement).options].filter((o) => o.value).map((o) => o.label) : undefined,
          placeholder: el.placeholder || undefined,
          minLength: el.minLength > 0 ? el.minLength : undefined,
          maxLength: el.maxLength > 0 && el.maxLength < 10000 ? el.maxLength : undefined,
          pattern: el.pattern || undefined,
          unlinkedLabel: lab.unlinked || undefined,
        };
      })
      .filter((f) => f.key);
  const fieldsIn = (root: Element | Document) => fieldsFrom([...root.querySelectorAll('input, select, textarea')]);
  const textOf = (b: Element) => clean(b.tagName === 'INPUT' ? (b as HTMLInputElement).value : (b as HTMLElement).innerText || b.getAttribute('aria-label'));
  const NOT_SUBMIT = /^(back|previous|cancel|close|reset|clear|show|hide|menu)$/i;
  const submitOf = (root: Element, fields: Element[]) => {
    const buttons = [...root.querySelectorAll('button, input[type=submit], [role=button]')].filter((b) => shown(b) && textOf(b) && !NOT_SUBMIT.test(textOf(b)));
    const real = buttons.find((x) => x.tagName !== 'DIV' && (x as HTMLButtonElement).type === 'submit');
    if (real) return textOf(real);
    // No real submit button (apps that handle clicks in script): the first button after the last field.
    const last = fields[fields.length - 1];
    const after = last ? buttons.filter((b) => last.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) : buttons;
    return after[0] ? textOf(after[0]) : '';
  };
  const controls = (root: Element | Document) => [...root.querySelectorAll('input, select, textarea')].filter((e) => shown(e) && !['hidden', 'submit', 'button', 'image', 'reset'].includes((e as HTMLInputElement).type));
  const forms: RawForm[] = [...document.querySelectorAll('form')].filter(shown).map((f) => ({
    title: clean(f.querySelector('legend, h1, h2, h3')?.textContent) || clean(f.getAttribute('aria-label')),
    method: (f.getAttribute('method') || 'get').toLowerCase(),
    action: f.action,
    fields: fieldsIn(f),
    submit: submitOf(f, controls(f)),
    role: f.getAttribute('role') || '',
  }));
  // Apps that do not use <form>: treat the page's loose fields as one form.
  // Leave out the page's frame: menus, side bars, headers and footers (language pickers and the like).
  const CHROME = 'form, nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary], [role=dialog]';
  const loose = controls(document).filter((x) => !x.closest(CHROME));
  if (loose.length) {
    const fields = fieldsFrom(loose);
    // Only a real form if there is something to type (a lone drop-down next to some button is not).
    if (fields.some((f) => !['select', 'checkbox', 'radio'].includes(f.type))) forms.push({ title: '', method: 'post', action: location.href, fields, submit: submitOf(document.querySelector('main') ?? document.body, loose), role: '' });
  }
  const titleOf = (e: Element | null) => clean((e as HTMLElement | null)?.innerText ?? e?.textContent);
  return {
    title: document.title,
    // The page's own heading, not a site name in the menu bar.
    h1: titleOf([...document.querySelectorAll('h1')].find((h) => !h.closest('nav, [role=navigation]')) ?? document.querySelector('h1')),
    links: [...document.querySelectorAll('a[href]')].filter(shown).map((a) => ({ text: clean(a.textContent), href: (a as HTMLAnchorElement).href })),
    forms,
    buttons: [...document.querySelectorAll('button, [role=button], input[type=submit]')]
      .filter((b) => shown(b) && !b.closest(CHROME) && !b.hasAttribute('aria-expanded') && !b.hasAttribute('aria-pressed') && b.getAttribute('role') !== 'tab' && !b.closest('[role=tablist]'))
      .map((b) => textOf(b))
      .filter((t) => t && t.length < 40),
    lang: document.documentElement.lang,
  };
}

const isPassword = (f: SiteField) => f.type === 'password';
const NEXT_STEP = /^(continue|next|next step|proceed|weiter|suivant|siguiente|التالي|متابعة|دواتر|ileri|devam)\b/i;
function kindOf(form: RawForm, page: { path: string; title: string }, steps: FormStep[] = []): SiteForm['kind'] {
  const words = `${form.title} ${form.submit} ${page.title} ${page.path} ${steps.map((x) => x.submit).join(' ')}`;
  const all = [...form.fields, ...steps.flatMap((x) => x.fields)];
  const passwords = all.filter(isPassword).length;
  if (passwords >= 2 || (passwords === 1 && /sign ?up|register|create (an |your )?account|new account|join|get started/i.test(words) && !/^(log ?in|sign ?in)$/i.test(form.submit))) return 'signup';
  if (passwords === 1) return 'login';
  const text = form.fields.filter((f) => !['checkbox', 'radio', 'select', 'hidden'].includes(f.type));
  if (form.role === 'search' || (text.length === 1 && (text[0].type === 'search' || /^(q|query|search|s|keywords?)$/i.test(text[0].name) || /search|find|look for|filter/i.test(`${text[0].label} ${text[0].placeholder ?? ''} ${form.submit}`)))) return 'search';
  return 'other';
}

/** Visit the site and map its pages and forms. Creates one test account when it finds a sign-up form (unless `signUp` is false). */
export async function crawlSite(url: string, opts: { maxPages?: number; signUp?: boolean; log?: (l: string) => void } = {}): Promise<SiteMap> {
  const base = url.replace(/\/$/, '');
  const origin = new URL(base).origin;
  const max = opts.maxPages ?? 25;
  const map: SiteMap = { url: base, pages: [], forms: [], actions: [], words: [], unlabelled: [], problems: [], notes: [] };
  const browser = await launchBrowser();
  const seenForms = new Set<string>();
  const actionMap = new Map<string, SiteAction>();
  const words = new Set<string>();
  const linked = new Map<string, Set<string>>(); // route pattern -> paths seen in links
  const problem = (p: string) => {
    if (!map.problems.includes(p) && map.problems.length < 20) map.problems.push(p);
  };
  try {
    const visit = async (loggedIn: boolean, ctx: any, start: string[] = ['/']) => {
      const page = await ctx.newPage();
      page.on('pageerror', (e: Error) => problem(`JavaScript error: ${e.message.split('\n')[0]}`));
      const queue = [...start];
      const done = new Set<string>();
      const perPattern = new Map<string, number>();
      const before = new Set(map.pages.map((p) => p.path));
      let visited = 0;
      // Logged in: pages not seen before (account, orders, settings) come before the ones already mapped.
      const later: string[] = [];
      while ((queue.length || later.length) && visited < max) {
        const path = (queue.length ? queue.shift() : later.shift())!;
        if (done.has(path)) continue;
        done.add(path);
        const pattern = routeOf('GET', path);
        if ((perPattern.get(pattern) ?? 0) >= 2) continue;
        perPattern.set(pattern, (perPattern.get(pattern) ?? 0) + 1);
        let status = 0;
        try {
          const res = await page.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 20_000 });
          status = res?.status() ?? 0;
          await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
        } catch (e) {
          problem(`${path} did not load (${e instanceof Error ? e.message.split('\n')[0] : e})`);
          continue;
        }
        visited++;
        const landed = new URL(page.url());
        if (landed.origin !== origin) continue;
        const here = landed.pathname;
        const raw: RawPage = await page.evaluate(readPage);
        map.title ??= raw.title.split(/[|·–—-]/).pop()?.trim() || undefined;
        if (status >= 400) {
          problem(`${path} answered HTTP ${status}`);
          continue;
        }
        const redirectedToLogin = here !== path && raw.forms.some((f) => f.fields.some(isPassword));
        // A page first seen logged in is members-only only if a visitor without an account cannot open it.
        const membersOnly = loggedIn && !before.has(here) && !(await opensWithoutLogin(base + here + landed.search));
        if (!map.pages.some((p) => p.path === here)) map.pages.push({ path: here, title: raw.h1 || raw.title, status, needsLogin: membersOnly && !redirectedToLogin });
        if (redirectedToLogin && !loggedIn) map.pages.push({ path, title: '(needs log-in)', status, needsLogin: true });
        for (const f of raw.forms) {
          if (!f.submit && !f.fields.length) continue;
          if (!f.fields.length) {
            // A form that is only a button (Enrol, Add to basket, Follow): an action.
            if (AVOID.test(f.submit)) continue;
            const a = actionMap.get(f.submit) ?? { text: f.submit, pages: [], needsLogin: loggedIn, sends: true };
            if (!a.pages.includes(here)) a.pages.push(here);
            actionMap.set(f.submit, a);
            continue;
          }
          if (!f.submit) continue; // fields with no button to send them (e.g. a language picker)
          const key0 = `${f.fields.map((x) => x.key).join(',')}|${f.submit}`;
          if (seenForms.has(key0)) continue;
          seenForms.add(key0);
          // A form in steps: fill each step and press Continue to see the next one (never the last button).
          const steps = NEXT_STEP.test(f.submit) ? await exploreSteps(ctx, base + here, f) : [];
          let kind = kindOf(f, { path: here, title: raw.title }, steps);
          // A password form behind the login is "change password", not a log-in.
          if (kind === 'login' && loggedIn && !before.has(here)) kind = 'other';
          map.forms.push({ page: here, title: f.title || raw.h1 || raw.title, kind, method: f.method, fields: f.fields, submit: f.submit, needsLogin: membersOnly, ...(steps.length ? { steps } : {}) });
          const unlinked = [...f.fields, ...steps.flatMap((x) => x.fields)].filter((x) => x.unlinkedLabel).map((x) => x.key);
          if (unlinked.length && !map.unlabelled.some((u) => u.page === here)) map.unlabelled.push({ page: here, fields: unlinked });
          if (kind === 'login') map.loginPage ??= here;
        }
        for (const b of raw.buttons) {
          if (AVOID.test(b) || /^(menu|close|open|toggle|×|x|search)$/i.test(b)) continue;
          const a = actionMap.get(b) ?? { text: b, pages: [], needsLogin: loggedIn };
          if (!a.pages.includes(here)) a.pages.push(here);
          actionMap.set(b, a);
        }
        for (const l of raw.links) {
          let u: URL;
          try {
            u = new URL(l.href);
          } catch {
            continue;
          }
          if (u.origin !== origin || FILES.test(u.pathname) || AVOID.test(l.text) || AVOID.test(u.pathname)) continue;
          if (l.text && l.text.length > 3 && l.text.length < 40 && !/sign|log|home|contact|about|privacy|terms/i.test(l.text)) words.add(l.text);
          const pat = routeOf('GET', u.pathname);
          if (!linked.has(pat)) linked.set(pat, new Set());
          linked.get(pat)!.add(u.pathname);
          if (!done.has(u.pathname) && !queue.includes(u.pathname) && !later.includes(u.pathname)) (loggedIn && before.has(u.pathname) ? later : queue).push(u.pathname);
        }
      }
      await page.close();
    };

    /** Fill a form step with plain values (the explorer's own test data). */
    const fillStep = async (page: any, fields: SiteField[], w: Who, submit?: string) => {
      // Pages with two forms (log in and sign up side by side) share field names: fill the form that has this button.
      let scope = page;
      if (submit) {
        const form = page
          .getByRole('button', { name: submit, exact: true })
          .or(page.locator(`input[type=submit][value="${submit.replace(/"/g, '\\"')}"]`))
          .first()
          .locator('xpath=ancestor::form[1]');
        if ((await form.count().catch(() => 0)) > 0) scope = form;
      }
      for (const f of fields) {
        const el = locateField(scope, f);
        try {
          if (f.type === 'checkbox') {
            if (f.required) await el.check({ timeout: 3000 });
          } else if (f.type === 'radio') await el.check({ timeout: 3000 });
          else if (f.type === 'select') await el.selectOption({ index: 1 }, { timeout: 3000 });
          else await el.fill(sampleValue(f, w), { timeout: 3000 });
        } catch {
          // leave it; the step check below notices if the form refuses
        }
      }
    };
    const press = async (page: any, text: string) => {
      await page
        .getByRole('button', { name: text, exact: true })
        .or(page.locator(`input[type=submit][value="${text.replace(/"/g, '\\"')}"]`))
        .first()
        .click({ timeout: 5000 });
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(250);
    };
    const probeWho = (): Who => {
      const stamp = Date.now().toString(36);
      return { email: `town.tester.${stamp}@example.com`, password: `Town-${stamp}-pass1!`, name: 'Town Tester', first: 'Town', last: 'Tester', username: `towntester${stamp}`, seq: Date.now() };
    };
    async function exploreSteps(ctx: any, url: string, first: RawForm): Promise<FormStep[]> {
      const steps: FormStep[] = [];
      const page = await ctx.newPage();
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
        let current: { fields: SiteField[]; submit: string } = first;
        const w = probeWho();
        for (let i = 0; i < 5 && NEXT_STEP.test(current.submit); i++) {
          await fillStep(page, current.fields, w, current.submit);
          await press(page, current.submit);
          const raw: RawPage = await page.evaluate(readPage);
          const next = raw.forms.find((f) => f.submit && f.fields.length && f.fields.map((x) => x.key).join() !== current.fields.map((x) => x.key).join());
          if (!next) break;
          steps.push({ fields: next.fields, submit: next.submit });
          current = next;
        }
      } catch {
        // stop exploring; what was found so far is kept
      }
      await page.close().catch(() => {});
      return steps;
    }

    const anon = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await anon.addInitScript(PAGE_HELPERS);
    await visit(false, anon);
    await anon.close();
    opts.log?.(`Looked at ${map.pages.length} pages without logging in.`);

    const signup = map.forms.find((f) => f.kind === 'signup');
    if (signup && opts.signUp !== false) {
      const w = probeWho();
      const { email, password } = w;
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await ctx.addInitScript(PAGE_HELPERS);
      const page = await ctx.newPage();
      try {
        await page.goto(base + signup.page, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
        const screens = [{ fields: signup.fields, submit: signup.submit }, ...(signup.steps ?? [])];
        for (const sc of screens.slice(0, -1)) {
          await fillStep(page, sc.fields, w, sc.submit);
          await press(page, sc.submit);
        }
        const last = screens[screens.length - 1];
        await fillStep(page, last.fields, w, last.submit);
        const before = page.url();
        await press(page, last.submit);
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(1000);
        let still = page.url() === before && (await page.getByRole('button', { name: last.submit, exact: true }).filter({ visible: true }).count()) > 0;
        // Sent back to a page that holds both forms (sign up and log in): try logging in with the new account.
        const login = map.forms.find((f) => f.kind === 'login');
        if (still && login && new URL(page.url()).pathname === login.page) {
          await fillStep(page, login.fields, w, login.submit);
          await press(page, login.submit || 'Log in');
          await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
          if (new URL(page.url()).pathname !== login.page) {
            still = false;
            map.loginAfterSignup = true;
          }
        }
        if (still) {
          const said = (await page.locator('[role=alert], .error, .err, [class*="error"], [class*="red-"]').filter({ visible: true }).first().innerText({ timeout: 1000 }).catch(() => '')).trim();
          map.notes.push(`Tried to sign up a test account on ${signup.page}, but stayed on the form${said ? ` (the page said: "${said.slice(0, 120)}")` : ''}; logged-in pages were not explored.`);
        }
        else {
          map.signedUp = { email, password };
          map.notes.push(`Signed up a test account (${email}) to look at the pages only members see.`);
          // Many sites send you to the log-in page after signing up: log in with the new account.
          if (login && !map.loginAfterSignup && new URL(page.url()).pathname === login.page) {
            map.loginAfterSignup = true;
            await fillStep(page, login.fields, w, login.submit);
            await press(page, login.submit || 'Log in');
            await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
          }
          const landed = new URL(page.url()).pathname;
          await page.close();
          await visit(true, ctx, landed === '/' ? ['/'] : [landed, '/']);
          opts.log?.(`Looked around logged in too: ${map.pages.filter((p) => p.needsLogin).length} more pages.`);
        }
      } catch (e) {
        map.notes.push(`Could not sign up a test account (${e instanceof Error ? e.message.split('\n')[0] : e}); logged-in pages were not explored.`);
      }
      await ctx.close();
    } else if (signup) map.notes.push(`Did not sign up a test account (detect only), so pages only members see were not explored.`);
    else if (map.loginPage) map.notes.push(`Found a log-in form on ${map.loginPage} but no sign-up form: give the test real accounts (see "accounts" in the file) to test the logged-in pages.`);
  } finally {
    await browser.close();
  }
  // A button found on /courses/1 and /courses/2 is probably on every /courses/:id page linked from the site.
  for (const a of actionMap.values()) {
    const more = new Set(a.pages);
    for (const p of a.pages) for (const x of linked.get(routeOf('GET', p)) ?? []) if (more.size < 12) more.add(x);
    a.pages = [...more];
  }
  // Keep buttons that look like doing something, or that repeat across pages (Enrol, Add to basket...); not tabs like "SMS code".
  const DOES = /\b(add|enrol|enroll|book|buy|order|follow|like|save|join|apply|subscribe|reserve|request|download|start|vote|share|rate|accept|confirm)\b/i;
  map.actions = [...actionMap.values()].filter((a) => a.text.length > 1 && !NEXT_STEP.test(a.text) && (a.sends || DOES.test(a.text))).sort((a, b) => b.pages.length - a.pages.length).slice(0, 6);
  // Search words: not empty placeholders or the menu's own labels.
  map.words = [...words].filter((w) => !/^(none|null|undefined|n\/a|browse( store)?|menu|more|basket|cart)$/i.test(w.trim()) && w !== map.title).slice(0, 12);
  if (!map.pages.length) map.notes.push(`Nothing answered at ${base}. Start the app first, or pass --url.`);
  return map;
}

/** Does the page open for a visitor who is not logged in (no redirect, no error)? */
async function opensWithoutLogin(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { redirect: 'manual', headers: { accept: 'text/html' }, signal: AbortSignal.timeout(5000) });
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

interface Who {
  email: string;
  password: string;
  name: string;
  first: string;
  last: string;
  username: string;
  seq: number;
}

/** How many digits a field wants, from its pattern, length limits or hint ("12 digits"). */
export function digitsWanted(f: SiteField): number | undefined {
  const hint = `${f.placeholder ?? ''} ${f.label}`;
  const m = /(\d+)\s*(digits?|أرقام|رقم)/i.exec(hint) ?? /^\^?\\d\{(\d+)\}\$?$/.exec(f.pattern ?? '') ?? /^\^?\[0-9\]\{(\d+)\}\$?$/.exec(f.pattern ?? '');
  if (m) return Number(m[1]);
  if (/national|identity|id number|health number|card number/i.test(hint) && f.maxLength && f.maxLength <= 20 && f.maxLength === f.minLength) return f.maxLength;
  return undefined;
}

/** A field locator the explorer uses: linked label, name, placeholder, then a label just before it. */
function locateField(page: any, f: SiteField): any {
  if (f.label && !f.unlinkedLabel) return page.getByLabel(f.label, { exact: true }).first();
  if (f.name) return page.locator(`[name="${f.name}"], [id="${f.name}"]`).first();
  if (f.label) return page.locator('label', { hasText: new RegExp(`^\\s*${f.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().locator('xpath=following::*[self::input or self::select or self::textarea][1]');
  return page.getByPlaceholder(f.placeholder ?? f.key, { exact: true }).first();
}

/** A plain value for a field, used by the crawler's own sign-up. */
export function sampleValue(f: SiteField, w: Who): string {
  const n = `${f.name} ${f.label} ${f.placeholder ?? ''}`.toLowerCase();
  if (f.type === 'email' || /e-?mail/.test(n)) return w.email;
  if (f.type === 'password') return w.password;
  const digits = digitsWanted(f);
  if (digits) return String(w.seq).padStart(digits, '7').slice(-digits).replace(/^0/, '7');
  if (f.type === 'date' && /birth|dob|born/.test(n)) return '1990-05-15';
  if (/user ?name|login|handle/.test(n)) return w.username;
  if (/first/.test(n)) return w.first;
  if (/last|surname|family/.test(n)) return w.last;
  if (/name/.test(n)) return w.name;
  if (f.type === 'tel' || /phone|mobile/.test(n)) return '0770' + String(w.seq).slice(-7);
  if (f.type === 'number') return '1';
  if (f.type === 'date') return new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  if (f.type === 'url') return 'https://example.com';
  return 'Town tester';
}

// ------------------------------------------------------------------ generate

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k));

/** A sample value for a field, as code a journey runs. */
function valueCode(f: SiteField, words: string[]): string {
  const n = `${f.name} ${f.label} ${f.placeholder ?? ''}`.toLowerCase();
  if (f.type === 'email' || /e-?mail/.test(n)) return 'a.email';
  if (f.type === 'password') return 'a.password';
  if (/user ?name|login|handle|nick/.test(n)) return 'username(a)';
  if (/first/.test(n)) return 'a.firstName';
  if (/last|surname|family/.test(n)) return 'a.lastName';
  if (/name/.test(n)) return 'a.name';
  if (f.type === 'tel' || /phone|mobile/.test(n)) return 'phone(a)';
  const digits = digitsWanted(f);
  if (digits) return `digits(a, ${digits})`;
  if (f.type === 'date' && /birth|dob|born/.test(n)) return 'birthDate(a)';
  if (f.type === 'number' || /qty|quantity|amount|number|count/.test(n)) return 'String(a.rng.int(1, 3))';
  if (f.type === 'date') return 'inDays(a, a.rng.int(1, 14))';
  if (f.type === 'time') return `a.rng.pick(['09:00', '12:30', '17:00'])`;
  if (f.type === 'url' || /website|url|link/.test(n)) return `'https://example.com'`;
  if (f.type === 'search' || /search|query|find/.test(n)) return words.length ? 'searchFor(a)' : `'test'`;
  if (/city|town/.test(n)) return `'Springfield'`;
  if (/address|street/.test(n)) return '`${a.rng.int(1, 99)} Market Street`';
  if (/zip|postal|post ?code/.test(n)) return `'10001'`;
  if (f.type === 'textarea' || /message|comment|question|description|details|note|text|body|ask|write|type here/.test(n)) return 'a.rng.pick(MESSAGES)';
  if (/title|subject/.test(n)) return '`Question from ${a.firstName}`';
  return `'town test'`;
}

/** The fields a person fills in: text-like fields go in a.ui.form, the rest are picked or ticked. */
function fillCode(form: { fields: SiteField[] }, words: string[], indent: string, step: string): string[] {
  const text = form.fields.filter((f) => !['select', 'checkbox', 'radio'].includes(f.type));
  const out: string[] = [];
  if (text.length) out.push(`${indent}await a.ui.form({ ${text.map((f) => `${key(f.key)}: ${valueCode(f, words)}`).join(', ')} }, ${q(step)});`);
  for (const f of form.fields.filter((x) => x.type === 'select')) out.push(`${indent}await a.ui.select(${q(f.key)});`);
  const radios = new Map<string, SiteField[]>();
  for (const f of form.fields.filter((x) => x.type === 'radio')) radios.set(f.name, [...(radios.get(f.name) ?? []), f]);
  for (const group of radios.values()) out.push(`${indent}await a.ui.check(a.rng.pick([${group.map((f) => q(f.key)).join(', ')}]));`);
  for (const f of form.fields.filter((x) => x.type === 'checkbox' && x.required)) out.push(`${indent}await a.ui.check(${q(f.key)});`);
  return out;
}

/** Fill and send a form, step by step when it comes in steps. */
function formCode(form: SiteForm, words: string[], indent: string, what: string, sendStep?: string): string[] {
  const screens = [{ fields: form.fields, submit: form.submit }, ...(form.steps ?? [])];
  const out: string[] = [];
  screens.forEach((sc, i) => {
    const n = screens.length > 1 ? ` (step ${i + 1} of ${screens.length})` : '';
    out.push(...fillCode(sc, words, indent, `Fill in ${what}${n}`));
    const last = i === screens.length - 1;
    const name = last ? sendStep : `Go to step ${i + 2}`;
    out.push(`${indent}await a.ui.click(${q(sc.submit || 'Send')}${name ? `, ${q(name)}` : ''});`);
  });
  return out;
}

const lastSubmit = (f: SiteForm) => (f.steps?.length ? f.steps[f.steps.length - 1].submit : f.submit);

export interface SiteGenerateOptions {
  id: string;
  name: string;
  url: string;
  kit: string;
  runCommand: string;
}

/** Write a browser test file from a site map. */
export function generateSiteAdapter(m: SiteMap, o: SiteGenerateOptions): string {
  const journeys: string[] = [];
  const signup = m.forms.find((f) => f.kind === 'signup');
  const login = m.forms.find((f) => f.kind === 'login');
  const search = m.forms.find((f) => f.kind === 'search');
  // Not account settings that change the password or remove things: residents would lock themselves out.
  const risky = (f: SiteForm) => [f, ...(f.steps ?? [])].some((x) => x.fields.some(isPassword)) || AVOID.test(f.submit);
  // Not the language or currency picker in the menu: that is a setting, not something people come to do.
  const picker = (f: SiteForm) => f.fields.every((x) => x.type === 'select' && /lang|locale|currency/i.test(`${x.name} ${x.label}`));
  const others = m.forms.filter((f) => f.kind === 'other' && !risky(f) && !picker(f)).slice(0, 6);
  const first = signup ? 'Sign up' : login ? 'Log in' : undefined;
  const after = first ? `\n        after: '${first}',` : '';
  const open = (page: string, needsLogin: boolean) => (needsLogin && login ? `await openLoggedIn(a, ${q(page)});` : `await a.ui.open(${q(page)});`);

  if (signup)
    journeys.push(`      {
        name: 'Sign up',
        description: 'Create an account with the sign-up form on ${signup.page}.',
        once: true,
        async run(a) {
          await a.ui.open(${q(signup.page)});
${formCode(signup, m.words, '          ', 'the sign-up form').join('\n')}
${
            login && m.loginAfterSignup && login.page === signup.page
              ? `          // Sign-up and log-in share a page here: whether the account was made shows when logging in with it.`
              : `          // Still on the sign-up page with the form showing usually means the app said no.
          a.check('Account created', !(a.ui.path() === ${q(signup.page)} && (await a.ui.sees(${q(lastSubmit(signup) || 'Sign up')}))), 'still on the sign-up form after sending it');`
          }${
            login && m.loginAfterSignup
              ? `
          // The site asks new users to log in after signing up.
          if (a.ui.path() === ${q(login.page)}) {
${formCode(login, m.words, '            ', 'the log-in form').join('\n')}
            a.check('Logged in', !(a.ui.path() === ${q(login.page)} && (await a.ui.sees(${q(login.submit || 'Log in')}))), 'still on the log-in form after sending it');
          }`
              : ''
          }
        },
      },`);

  if (!signup && login)
    journeys.push(`      {
        name: 'Log in',
        description: 'Log in on ${login.page}. The site has no sign-up page, so the accounts must exist: see email and password below.',
        once: true,
        async run(a) {
          await a.ui.open(${q(login.page)});
${formCode(login, m.words, '          ', 'the log-in form').join('\n')}
          a.check('Logged in', !(a.ui.path() === ${q(login.page)} && (await a.ui.sees(${q(login.submit || 'Log in')}))), 'still on the log-in form (wrong email or password?)');
        },
      },`);

  journeys.push(`      {
        name: 'Look around',
        description: 'Open the home page and click through a few links, like someone browsing.',${after}
        perDay: 0.6,
        async run(a) {
          await a.ui.open('/');
          for (let i = a.rng.int(2, 4); i > 0; i--) await a.ui.clickLink();
        },
      },`);

  if (search)
    journeys.push(`      {
        name: 'Search',
        description: 'Search on ${search.page}; some people make a typo.',${after}
        perDay: 0.4,
        async run(a) {
          ${open(search.page, search.needsLogin)}
${fillCode(search, m.words, '          ', 'Type what to look for').join('\n')}
          ${/search|find|go\b|look/i.test(search.submit) ? `await a.ui.click(${q(search.submit)});` : `await a.ui.submit('Search'); // no search button: press Enter`}
        },
      },`);

  for (const f of others) {
    const name = `Use the ${f.title && f.title.length < 40 ? `"${f.title}"` : f.page} form`.replace(/"/g, '');
    journeys.push(`      {
        name: ${q(name)},
        description: 'Fill in and send the form on ${f.page}${f.needsLogin ? ' (logged in)' : ''}.',${f.needsLogin || first ? after : ''}
        perDay: 0.2,
        async run(a) {
          ${open(f.page, f.needsLogin)}
${formCode(f, m.words, '          ', 'the form').join('\n')}
        },
      },`);
  }

  for (const act of m.actions.filter((x) => x.pages.length >= 1).slice(0, 3)) {
    journeys.push(`      {
        name: ${q(`Press "${act.text}"`)},
        description: 'Open a page with a "${act.text.replace(/'/g, '')}" button and press it (found on ${act.pages.length} page${act.pages.length === 1 ? '' : 's'}).',${act.needsLogin || first ? after : ''}
        perDay: 0.3,
        async run(a) {
          const page = a.rng.pick([${act.pages.slice(0, 12).map(q).join(', ')}]);
          ${act.needsLogin && login ? 'await openLoggedIn(a, page);' : 'await a.ui.open(page);'}
          // Not on the page at all (e.g. already done): nothing to press today. Hidden still counts as a problem.
          if (!(await a.ui.has(${q(act.text)}))) a.skip('no "${act.text.replace(/'/g, '')}" button on this page now');
          await a.ui.click(${q(act.text)});
        },
      },`);
  }

  const helpers: string[] = [];
  const body = journeys.join('\n');
  if (body.includes('username(a)')) helpers.push(`const username = (a: Actor) => \`\${a.firstName}\${a.lastName}\${a.id}\`.toLowerCase().replace(/[^a-z0-9]/g, '');`);
  if (body.includes('digits(a,')) helpers.push(`/** A number with n digits, different for each resident (e.g. a national ID). */\nconst digits = (a: Actor, n: number) => (String(1 + (a.id % 9)) + String(a.id).padStart(5, '0') + String(a.rng.int(0, 999_999_999)).padStart(9, '0')).slice(0, n);`);
  if (body.includes('phone(a)')) helpers.push(`/** A phone number for the resident (random digits, so a new run does not clash with an old one). */\nconst phone = (a: Actor) => '07' + String(a.rng.int(100_000_000, 999_999_999));`);
  if (body.includes('birthDate(a)')) helpers.push(`/** Date of birth that matches the resident's age. */\nconst birthDate = (a: Actor) => \`\${a.now.getFullYear() - a.resident.age}-\${String(1 + (a.id % 12)).padStart(2, '0')}-\${String(1 + (a.id % 28)).padStart(2, '0')}\`;`);
  if (body.includes('inDays(')) helpers.push(`const inDays = (a: Actor, n: number) => new Date(a.now.getTime() + n * 864e5).toISOString().slice(0, 10);`);
  if (body.includes('searchFor(a)')) helpers.push(`// Taken from the site's links; replace with what your users really search for.\nconst WORDS = [${m.words.map(q).join(', ')}];\nconst searchFor = (a: Actor) => {\n  const w = a.rng.pick(WORDS);\n  return a.mistake() ? a.ui.typo(w) : w;\n};`);
  if (body.includes('MESSAGES')) helpers.push(`const MESSAGES = ['Hello, I have a question about my account.', "I'd like to know more, please.", 'Can someone call me back?', "What's the best time to visit?"];`);
  if (body.includes('openLoggedIn') && login)
    helpers.push(`/** Open a members' page; log in first if the site asks. */
async function openLoggedIn(a: Actor, path: string) {
  await a.ui.open(path);
  if (a.ui.path() === ${q(login.page)} && path !== ${q(login.page)}) {
${fillCode(login, m.words, '    ', 'Log in').join('\n')}
    await a.ui.click(${q(login.submit || 'Log in')});
    if (a.ui.path() !== path) await a.ui.open(path, 'Back to the page');
  }
}`);

  const notes = [
    ...m.notes,
    ...m.unlabelled.map((u) => `Fields on ${u.page} have a label on screen that is not linked to the field (${u.fields.slice(0, 4).join(', ')}): screen readers cannot name them. The test finds them by the label just before them.`),
    ...m.problems.slice(0, 5).map((p) => `Seen while looking around: ${p}`),
  ];
  return `/**
 * Town tester browser test for ${o.name}: written automatically by \`town-tester init\`
 * from the app's pages (${m.pages.length} pages and ${m.forms.length} forms found at ${m.url}).
 * Residents use the site in a real browser: they click links and buttons by
 * their text and fill fields by their label, about half on a phone.
 *
 * Run:  ${o.runCommand}
 * Needs Playwright:  npm i -D playwright && npx playwright install chromium
 *
 * Edit freely: add the journeys real people do with your site, using
 * a.ui.open / click / fill / form / select / check / see (see AGENTS.md).
${notes.map((n) => ` * Note: ${n}`).join('\n')}
 */
import type { Actor, TownTesterKit } from '${o.kit}';

${helpers.join('\n\n')}

export default function ({ defineAppTest }: TownTesterKit) {
  return defineAppTest({
    id: ${q(o.id)},
    name: ${q(o.name)},
    description: 'Residents use the website in a real browser.',
    defaultUrl: ${q(o.url)},
    browser: true,${!signup && login ? `
    // No sign-up page: give each resident an account that exists in your test data, e.g.
    // email: (r) => \`user\${r.id}@test.example\`,
    // password: () => 'the-test-password',
    // eligible: (r) => r.id < 50,   // only as many residents as you have accounts` : ''}

    journeys: [
${body}
    ],
  });
}
`;
}
