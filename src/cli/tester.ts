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
  /** Plain-language summary for people and AI tools. */
  summary: string[];
}

export async function detect(opts: { url?: string; app?: string }): Promise<DetectResult> {
  const discovery = await discover({ url: opts.url, dir: opts.app ? resolve(opts.app) : undefined });
  const p = plan(discovery);
  return { discovery, plan: p, summary: summarize(discovery, p) };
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
export async function init(opts: { url?: string; app?: string; name?: string; out?: string; force?: boolean; probe?: boolean }): Promise<InitResult> {
  const app = resolve(opts.app ?? '.');
  const url = (opts.url ?? 'http://localhost:3000').replace(/\/$/, '');
  const d = await detect({ url, app });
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
  name = name ?? d.discovery.title ?? basename(app);
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app';
  const file = resolve(app, opts.out ?? DEFAULT_TEST);
  const shown = relative(process.cwd(), file).replace(/\\/g, '/') || file;
  const runCommand = `npx town-tester run ${shown === DEFAULT_TEST ? '' : `"${shown}" `}--url ${url}`.replace(/\s+/g, ' ').trim();
  if (existsSync(file) && !opts.force) return { ...d, file, written: false, runCommand };
  // Routes read from code have no known bodies: try common shapes on the running app.
  let probe: ProbeResult | undefined;
  // Also check which lists a normal user may open, even when the API is documented.
  if (opts.probe !== false && (d.plan.signup || d.plan.login || d.plan.create.length)) {
    probe = await probeApp(url, d.discovery.basePath, d.plan, fetch, d.discovery.auth.basicLogin && !d.plan.login?.body?.length);
    const forbidden = new Set(probe.forbidden);
    d.plan.skipped.push(...d.plan.browse.filter((e) => forbidden.has(e.path)));
    d.plan.browse = d.plan.browse.filter((e) => !forbidden.has(e.path));
    d.plan.open = d.plan.open.filter((o) => !forbidden.has(o.list.path));
    // A documented API already gives the bodies; keep the probe's notes on what it checked.
    if (d.discovery.source === 'openapi') probe = { ...probe, signup: undefined, login: undefined, create: {} };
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
  files: { html: string; json: string; replay?: string };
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
      outDir: opts.out ?? 'town-test/results',
      options: opts.options,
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
  return { report, files: { html: files[0], json: files[1], replay: files[2] }, summary };
}

/** Turn a low-level error into something a person can act on. */
export function explainError(message: string, url: string): string {
  if (/not answering|ECONNREFUSED|fetch failed/i.test(message))
    return `Nothing is answering at ${url}. Start your app first (for example "npm run dev"), then run again, or pass --url with the address it runs on.\n(${message})`;
  if (/Cannot find module|ERR_MODULE_NOT_FOUND/.test(message)) return `The test file imports something that is not installed: ${message}`;
  if (/SyntaxError|Transform failed/.test(message)) return `The test file has a typing mistake that stops it loading: ${message}`;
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
  if (failing.filter((x) => status(x) === 401 || status(x) === 403).length >= Math.max(1, failing.length / 2))
    out.push('Logged-in requests are refused (401/403). Check the login step: loginPath, loginBody and whether the app uses a cookie or a token (http.auth "cookie" or "bearer", http.authPrefix).');
  if (failing.some((x) => status(x) === 400 || status(x) === 422)) out.push('Some requests were rejected as invalid (400/422). Their request bodies are probably guesses: open the test file and match them to what the app expects.');
  const loginFail = r.adapter.tasks?.find((t) => /log ?in|sign ?up/i.test(t.name) && t.tried && t.finished === 0);
  if (loginFail) {
    out.push(`Nobody got past "${loginFail.name}"${loginFail.topError ? ` (${loginFail.topError})` : ''}, so the other journeys could not start. Fix that one first.`);
    if (/sign ?up/i.test(loginFail.name))
      out.push('If this worked on an earlier run, the accounts probably exist already: the same seed makes the same residents. Reset the app\'s test database, or run with a different --seed.');
  }
  return out;
}
