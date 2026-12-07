/**
 * The town tester as plain functions, shared by the command line
 * (`town-tester ...`) and the MCP server (any AI tool). Node only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AppAdapter } from '../integration/adapter';
import { discover, plan, type Discovery, type Plan } from '../integration/discover';
import { generateAdapter } from '../integration/generate';
import { crawlSite, generateSiteAdapter, type SiteMap } from '../integration/crawl';
import { BROWSER_MISSING } from '../integration/browser';
import { probeApp, type ProbeResult } from '../integration/probe';
import { kit } from '../integration/journeys';
import { loadProfile } from '../integration/loadProfile';
import type { RunReport } from '../integration/report';
import { runAdapter } from '../integration/runner';

/** Root of this town-tester installation (the repo or the npm package). */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_TEST = 'town-test/adapter.ts';

export interface DetectResult {
  discovery: Discovery;
  plan: Plan;
  /** The site's pages and forms, when it was explored in a browser. */
  site?: SiteMap;
  /** Plain-language summary for people and AI tools. */
  summary: string[];
}

export async function detect(opts: { url?: string; app?: string; browser?: boolean; signUp?: boolean }): Promise<DetectResult> {
  const discovery = await discover({ url: opts.url, dir: opts.app ? resolve(opts.app) : undefined });
  const p = plan(discovery);
  const result: DetectResult = { discovery, plan: p, summary: summarize(discovery, p) };
  const url = (opts.url ?? 'http://localhost:3000').replace(/\/$/, '');
  // No API to read (or asked for): look at the web pages instead.
  // Routes read from the code that answer with web pages (Flask, Django, Rails, Express with templates) are a website, not an API.
  const htmlRoutes = opts.browser !== false && discovery.source === 'source' && (await routesServeHtml(url, discovery));
  if (opts.browser === true || htmlRoutes || (opts.browser !== false && discovery.source === 'none' && (await isWebsite(url)))) {
    try {
      result.site = await crawlSite(url, { signUp: opts.signUp });
      result.summary = summarizeSite(result.site, opts.browser === true);
      if (htmlRoutes && opts.browser !== true) result.summary[0] = `The routes in the code (${discovery.endpoints.length}) answer with web pages, not data, so the test will use the site in a real browser. Looked around: ${result.site.pages.length} pages and ${result.site.forms.length} forms.`;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (opts.browser === true) throw e;
      result.summary.push(msg === BROWSER_MISSING ? `The app has web pages but no API was found. To test it through its pages in a real browser, install Playwright (npm i -D playwright && npx playwright install chromium) and run init again.` : `Could not look at the web pages: ${msg}`);
    }
  }
  return result;
}

/** Do the app's plain GET routes answer with web pages rather than data? */
export async function routesServeHtml(url: string, d: Discovery): Promise<boolean> {
  const gets = d.endpoints.filter((e) => e.method === 'GET' && !e.path.includes('{')).slice(0, 6);
  let html = 0;
  let data = 0;
  for (const e of gets) {
    try {
      const res = await fetch(url + d.basePath + e.path, { signal: AbortSignal.timeout(5000), redirect: 'follow' });
      if (res.status === 404 || res.status >= 500) continue;
      const type = res.headers.get('content-type') ?? '';
      if (/text\/html/i.test(type)) html++;
      else if (/json|xml|text\/plain/i.test(type)) data++;
    } catch {
      // not answering: no vote
    }
  }
  return html > 0 && html > data;
}

/** Does the address answer with a web page? */
async function isWebsite(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(8000) });
    return /text\/html/i.test(res.headers.get('content-type') ?? '');
  } catch {
    return false;
  }
}

/** What the browser found, in plain language. */
export function summarizeSite(m: SiteMap, asked: boolean): string[] {
  const out: string[] = [];
  out.push(asked ? `Looked at the web pages in a browser: ${m.pages.length} pages and ${m.forms.length} forms.` : `No API was found, so the test will use the web pages in a real browser. Looked around: ${m.pages.length} pages and ${m.forms.length} forms.`);
  const of = (k: string) => m.forms.filter((f) => f.kind === k);
  const list = (k: string, label: string) => of(k).length && out.push(`${label}: ${of(k).map((f) => f.page).join(', ')}`);
  const signupForm = of('signup')[0];
  if (signupForm) out.push(`Sign-up form: ${signupForm.page}${signupForm.steps?.length ? ` (${signupForm.steps.length + 1} steps)` : ''}`);
  list('login', 'Log-in form');
  list('search', 'Search');
  if (of('other').length) out.push(`Other forms: ${of('other').map((f) => `${f.title} (${f.page}${f.needsLogin ? ', members only' : ''})`).join('; ')}`);
  if (m.actions.length) out.push(`Buttons people press: ${m.actions.map((a) => `"${a.text}" (${a.pages.length} page${a.pages.length === 1 ? '' : 's'})`).join(', ')}`);
  if (m.pages.some((p) => p.needsLogin)) out.push(`Members-only pages: ${m.pages.filter((p) => p.needsLogin).map((p) => p.path).slice(0, 8).join(', ')}`);
  out.push(...m.notes);
  for (const u of m.unlabelled) out.push(`Accessibility: on ${u.page}, ${u.fields.length} field${u.fields.length === 1 ? ' has a label' : 's have labels'} on screen that ${u.fields.length === 1 ? 'is' : 'are'} not linked to the field (${u.fields.slice(0, 4).join(', ')}), so screen readers cannot name ${u.fields.length === 1 ? 'it' : 'them'}.`);
  if (m.problems.length) out.push(`Already seen while looking around: ${m.problems.slice(0, 4).join('; ')}`);
  return out;
}

/** What was found, in plain language. */
export function summarize(discovery: Discovery, p: Plan): string[] {
  const summary: string[] = [];
  if (discovery.source === 'none') return [...discovery.notes];
  summary.push(`Found ${discovery.endpoints.length} API endpoints from ${discovery.source === 'openapi' ? `the API document (${discovery.where})` : `the code in ${discovery.where}`}.`);
  const full = (path: string) => discovery.basePath + path;
  summary.push(p.signup ? `Sign-up: POST ${full(p.signup.path)}` : 'No sign-up endpoint found.');
  summary.push(p.login ? `Log-in: POST ${full(p.login.path)}` : 'No log-in endpoint found.');
  if (p.browse.length) summary.push(`Lists to browse: ${p.browse.map((e) => full(e.path)).join(', ')}`);
  if (p.open.length) summary.push(`Open one item: ${p.open.map((o) => full(o.detail.path)).join(', ')}`);
  if (p.create.length) summary.push(`Create: ${p.create.map((e) => 'POST ' + full(e.path)).join(', ')}`);
  if (p.skipped.length) summary.push(`Left for later: ${p.skipped.length} endpoints (edits, deletes, admin and multi-step routes).`);
  summary.push(...discovery.notes);
  return summary;
}

/** Where the generated file should import its editor types from. */
function kitImport(file: string, app: string): string {
  try {
    const pkg = JSON.parse(readFileSync(resolve(app, 'package.json'), 'utf8')) as { dependencies?: object; devDependencies?: object };
    if ('town-tester' in { ...pkg.dependencies, ...pkg.devDependencies }) return 'town-tester';
  } catch {
    // no package.json
  }
  let k = relative(dirname(file), resolve(ROOT, 'src/integration/journeys')).replace(/\\/g, '/');
  if (!k.startsWith('.')) k = './' + k;
  return k;
}

export interface InitResult extends DetectResult {
  file: string;
  written: boolean;
  runCommand: string;
}

/** Find the API and write a first test file. Never overwrites unless `force`. */
export async function init(opts: { url?: string; app?: string; name?: string; out?: string; force?: boolean; probe?: boolean; browser?: boolean }): Promise<InitResult> {
  const app = resolve(opts.app ?? '.');
  const url = (opts.url ?? 'http://localhost:3000').replace(/\/$/, '');
  const file0 = resolve(app, opts.out ?? DEFAULT_TEST);
  // Exploring signs up a test account, so only do it when the file will be written.
  const d = await detect({ url, app, browser: opts.browser, signUp: opts.probe !== false && (!existsSync(file0) || opts.force) });
  let name = opts.name;
  if (!name) {
    try {
      name = (JSON.parse(readFileSync(resolve(app, 'package.json'), 'utf8')) as { name?: string }).name;
    } catch {
      // not a Node app
    }
  }
  // Monorepo package names (@scope/source) say little; the folder name is clearer.
  if (name?.includes('/')) name = undefined;
  name = name || d.discovery.title || d.site?.title || basename(app);
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app';
  const file = resolve(app, opts.out ?? DEFAULT_TEST);
  const shown = relative(process.cwd(), file).replace(/\\/g, '/') || file;
  const runCommand = `npx town-tester run ${shown === DEFAULT_TEST ? '' : `"${shown}" `}--url ${url}`.replace(/\s+/g, ' ').trim();
  if (existsSync(file) && !opts.force) return { ...d, file, written: false, runCommand };
  if (d.site?.pages.length) {
    const text = generateSiteAdapter(d.site, { id, name, url, kit: kitImport(file, app), runCommand });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return { ...d, file, written: true, runCommand };
  }
  // Routes read from code have no known bodies: try common shapes on the running app.
  let probe: ProbeResult | undefined;
  // Also check which lists a normal user may open, even when the API is documented.
  if (opts.probe !== false && (d.plan.signup || d.plan.login || d.plan.create.length)) {
    probe = await probeApp(url, d.discovery.basePath, d.plan, fetch, d.discovery.auth.basicLogin && !d.plan.login?.body?.length);
    const forbidden = new Set(probe.forbidden);
    d.plan.skipped.push(...d.plan.browse.filter((e) => forbidden.has(e.path)));
    d.plan.browse = d.plan.browse.filter((e) => !forbidden.has(e.path));
    d.plan.open = d.plan.open.filter((o) => !forbidden.has(o.list.path));
    // Bodies the probe saw work on the running app beat the document's (which can list fields the server fills in itself).
    d.discovery.notes.push(...probe.notes);
    d.summary = summarize(d.discovery, d.plan);
  }
  const text = generateAdapter(d.discovery, d.plan, { id, name, url, kit: kitImport(file, app), runCommand, probe });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return { ...d, file, written: true, runCommand };
}

export async function loadAdapterFile(file: string): Promise<AppAdapter> {
  if (!existsSync(file)) throw new Error(`No test file at ${file}. Create one with: npx town-tester init --url <your app's address>`);
  const mod = await import(pathToFileURL(resolve(file)).href + `?t=${Date.now()}`);
  const exp = mod.default?.default ?? mod.default ?? mod.adapter;
  const adapter = typeof exp === 'function' ? await exp(kit) : exp;
  if (!adapter || typeof adapter.plugin !== 'function') throw new Error(`${file} must export default an adapter, or a function (kit) => adapter.`);
  return adapter;
}

export interface RunResult {
  report: RunReport;
  files: { html: string; json: string; replay?: string; bugs?: string; ideas?: string };
  /** Plain-language summary: score, what to fix, what stood out, hints. */
  summary: string[];
}

export async function run(opts: {
  file?: string;
  url?: string;
  days?: number;
  seed?: number;
  profile?: string;
  scenario?: string;
  out?: string;
  start?: string;
  strictOrder?: boolean;
  quiet?: boolean;
  /** Show the browser window for browser tests. */
  headed?: boolean;
  /** Resident ideas: 'notes' (default, free), 'ai' (a few residents think it through with Claude; needs a key) or 'off'. */
  ideas?: 'notes' | 'ai' | 'off';
  ideasModel?: string;
  ideasResidents?: number;
  options?: Record<string, string>;
}): Promise<RunResult> {
  const file = resolve(opts.file ?? DEFAULT_TEST);
  const adapter = await loadAdapterFile(file);
  const p = opts.profile ? await loadProfile(opts.profile) : undefined;
  let result;
  try {
    result = await runAdapter(adapter, {
      days: opts.days ?? 3,
      seed: opts.seed ?? 42,
      profile: p?.id,
      url: opts.url,
      start: opts.start,
      strictOrder: opts.strictOrder,
      scenario: opts.scenario,
      adapterFile: relative(process.cwd(), file),
      via: 'cli',
      ideas: opts.ideas,
      ideasModel: opts.ideasModel,
      ideasResidents: opts.ideasResidents,
      outDir: opts.out ?? 'town-test/results',
      options: { ...opts.options, ...(opts.headed ? { headed: 'true' } : {}) },
      log: opts.quiet ? () => {} : undefined,
    });
  } catch (e) {
    throw new Error(explainError(e instanceof Error ? e.message : String(e), opts.url ?? adapter.defaultUrl));
  }
  const { report, files } = result;
  const s = report.score;
  const summary = [`Score: ${s.score}/100 (${s.grade})${s.cappedBy ? `, held down because ${s.cappedBy}` : ''}.`];
  if (s.problems.length) summary.push('Fix these first:', ...s.problems.map((x, i) => `  ${i + 1}. ${x.what}`));
  summary.push('What stood out:', ...report.findings.map((f) => `  - ${f}`));
  const hints = explainReport(report);
  // Steps the first test had to guess: failures there usually mean the test needs fixing, not the app.
  const source = readFileSync(file, 'utf8');
  if (/Guessed (login )?body/.test(source)) {
    const guessedFails = report.score.problems.filter((x) => /POST|Create|Sign up|Log in/i.test(x.what));
    if (guessedFails.length)
      hints.unshift(`This test was written automatically and some request bodies are guesses (marked "Guessed" in ${relative(process.cwd(), file)}). Failures such as ${guessedFails.slice(0, 2).map((x) => x.what.split(' at ')[0]).join(' and ')} probably mean the guess is wrong: change the body to what the app expects, or ask your AI assistant to read the app's code and fix it.`);
  }
  if (hints.length) summary.push('Hints:', ...hints.map((h) => `  - ${h}`));
  summary.push(`Report: ${files[0]}`);
  const bugsFile = files.find((f) => f.endsWith('.bugs.md'));
  if (bugsFile) summary.push(`Bug reports with steps to reproduce (ready to paste into issues): ${bugsFile}`);
  const ideasFile = files.find((f) => f.endsWith('.ideas.md'));
  const ideas = report.adapter.ideas ?? [];
  if (ideas.length) {
    summary.push('What residents wished for:', ...ideas.slice(0, 3).map((i) => `  - ${i.title} (${i.votes} resident${i.votes === 1 ? '' : 's'})`));
    if (ideasFile) summary.push(`All resident ideas, with a brief for your AI assistant to plan each one: ${ideasFile}`);
  }
  return { report, files: { html: files[0], json: files[1], replay: files[2], bugs: bugsFile, ideas: ideasFile }, summary };
}

/** Turn a low-level error into something a person can act on. */
export function explainError(message: string, url: string): string {
  if (/not answering|ECONNREFUSED|fetch failed/i.test(message))
    return `Nothing is answering at ${url}. Start your app first (for example "npm run dev"), then run again, or pass --url with the address it runs on.\n(${message})`;
  if (/Cannot find module|ERR_MODULE_NOT_FOUND/.test(message)) return `The test file imports something that is not installed: ${message}`;
  if (/SyntaxError|Transform failed/.test(message)) return `The test file has a typing mistake that stops it loading: ${message}`;
  if (/needs Playwright|playwright install/i.test(message)) return message;
  return message;
}

/** Spot common setup problems in a finished run. */
export function explainReport(r: RunReport): string[] {
  const out: string[] = [];
  const routes = r.api.byRoute;
  const status = (x: { topError?: string }) => Number(x.topError?.match(/\b([45]\d\d)\b/)?.[1] ?? 0);
  const failing = routes.filter((x) => x.calls && x.errors === x.calls);
  if (!r.api.calls) out.push('No requests reached the app. Check that the journeys can start (age, hours, "after") and that residents adopt the app.');
  if (failing.length && failing.length === routes.length && failing.every((x) => status(x) === 404))
    out.push('Every request got "not found" (404). The paths probably need a prefix such as /api, or --url points at the wrong app.');
  else if (failing.filter((x) => status(x) === 404).length) out.push(`These paths are not found (404): ${failing.filter((x) => status(x) === 404).map((x) => x.route).slice(0, 5).join(', ')}. Fix the path in the test file, or remove the step.`);
  // 403 while other logged-in requests work: those routes are for admins, the login is fine.
  const refused = failing.filter((x) => status(x) === 403);
  const loginWorks = routes.some((x) => x.calls > x.errors) && !failing.some((x) => status(x) === 401);
  if (refused.length && loginWorks)
    out.push(`These routes refuse ordinary users (403): ${refused.map((x) => x.route).slice(0, 5).join(', ')}. They are probably for admins: remove them from the test, or give it an admin account for those steps.`);
  else if (failing.filter((x) => status(x) === 401 || status(x) === 403).length >= Math.max(1, failing.length / 2))
    out.push('Logged-in requests are refused (401/403). Check the login step: loginPath, loginBody and whether the app uses a cookie or a token (http.auth "cookie" or "bearer", http.authPrefix).');
  const limited = routes.filter((x) => x.errors && status(x) === 429).reduce((n, x) => n + x.errors, 0);
  if (limited)
    out.push(`The app turned away ${limited} request${limited === 1 ? '' : 's'} as "too many requests" (429). Every resident comes from the same computer, so a rate limit sees the whole town as one very busy user. Turn the limit off or raise it for the test copy of the app (often a setting or a flag), or test with fewer residents at once; real users from many addresses would not all hit it.`);
  if (failing.some((x) => status(x) === 400 || status(x) === 422)) out.push('Some requests were rejected as invalid (400/422). Their request bodies are probably guesses: open the test file and match them to what the app expects.');
  const loginFail = r.adapter.tasks?.find((t) => /log ?in|sign ?up/i.test(t.name) && t.tried && t.finished === 0);
  if (loginFail) {
    out.push(`Nobody got past "${loginFail.name}"${loginFail.topError ? ` (${loginFail.topError})` : ''}, so the other journeys could not start. Fix that one first.`);
    if (/sign ?up/i.test(loginFail.name))
      out.push('If this worked on an earlier run, the accounts probably exist already: the same seed makes the same residents. Reset the app\'s test database, or run with a different --seed.');
  }
  return out;
}
