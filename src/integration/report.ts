import type { TimedEvent } from '../sim/events';
import type { Resident } from '../sim/types';
import type { AdapterReport } from './adapter';
import type { CallRecord } from './http';
import { scoreRun, type RunScore } from './score';
import { bugsHtml } from './bugs';
import { ideasHtml } from './ideas';

/** Report sections every adapter run gets, whatever the app. */
export interface RunInfo {
  adapter: string;
  adapterName: string;
  days: number;
  seed: number;
  profile: string;
  profileName: string;
  baseUrl: string;
  baseDate: string;
  residents: number;
  eligible: number;
  appUsers: number;
  wallSeconds: number;
  /** Whether the health comparison section is shown. */
  healthOutcomes?: boolean;
  /** Day 1 on the app's calendar (YYYY-MM-DD). */
  start?: string;
  /** Requests were sent one at a time (--strict-order). */
  strictOrder?: boolean;
  /** Command that repeats this run. */
  repeatCommand?: string;
  /** Stress scenarios that were on, one plain line each. */
  scenarios?: string[];
}

/** How the app did inside the stress window compared with the rest of the run. */
export interface StressPhase {
  calls: number;
  errors: number;
  p95: number;
  tries: number;
  worked: number;
}
export interface StressReport {
  scenarios: string[];
  /** False when the stress lasts the whole run, so there is nothing to compare with. */
  hasWindow: boolean;
  during: StressPhase;
  otherwise: StressPhase;
}

export interface GroupOutcome {
  residents: number;
  illnesses: number;
  hospitalStays: number;
  clinicVisits: number;
  sickHoursPerIllness: number;
}

export interface RouteHealth {
  route: string;
  calls: number;
  errors: number;
  p50: number;
  p95: number;
  topError?: string;
}

export interface RunReport {
  run: RunInfo;
  /**
   * Short code summarising what happened (town events, API calls and errors
   * per route; never timings). Two runs with the same fingerprint behaved the
   * same; see docs/repeatable-runs.md.
   */
  fingerprint: string;
  /** 0-100 score with its parts and the biggest problems (see score.ts). Not part of the fingerprint: speed varies. */
  score: RunScore;
  findings: string[];
  /** Present when stress scenarios were on. */
  stress?: StressReport;
  outcomes: { appUsers: GroupOutcome; nonUsers: GroupOutcome };
  api: { calls: number; errors: number; byRoute: RouteHealth[] };
  adapter: AdapterReport;
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i];
}

export function countBy<T>(items: readonly T[], key: (t: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) out[key(it)] = (out[key(it)] ?? 0) + 1;
  return out;
}

/** Hours each resident spent symptomatic, per illness, from the event log. */
export function sickHours(events: readonly TimedEvent[]): Map<number, number[]> {
  const started = new Map<number, number>();
  const out = new Map<number, number[]>();
  for (const e of events) {
    if (e.type === 'illness.symptoms') started.set(e.residentId, e.time);
    else if (e.type === 'illness.recovered' && started.has(e.residentId)) {
      const list = out.get(e.residentId) ?? [];
      list.push((e.time - started.get(e.residentId)!) / 60);
      out.set(e.residentId, list);
      started.delete(e.residentId);
    }
  }
  return out;
}

export function groupOutcome(group: readonly Resident[], hours: Map<number, number[]>): GroupOutcome {
  const all = group.flatMap((r) => hours.get(r.id) ?? []);
  return {
    residents: group.length,
    illnesses: group.reduce((s, r) => s + r.stats.illnesses, 0),
    hospitalStays: group.reduce((s, r) => s + r.stats.hospitalStays, 0),
    clinicVisits: group.reduce((s, r) => s + r.stats.clinicVisits, 0),
    sickHoursPerIllness: all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0,
  };
}

export function apiHealth(calls: readonly CallRecord[]): RunReport['api'] {
  const routes = new Map<string, CallRecord[]>();
  for (const c of calls) {
    const list = routes.get(c.route) ?? [];
    list.push(c);
    routes.set(c.route, list);
  }
  const byRoute = [...routes.entries()]
    .map(([route, cs]) => {
      const ms = cs.map((c) => c.ms).sort((a, b) => a - b);
      const errs = cs.filter((c) => !c.ok);
      const top = Object.entries(countBy(errs, (c) => c.error ?? `HTTP ${c.status}`)).sort((a, b) => b[1] - a[1])[0];
      return { route, calls: cs.length, errors: errs.length, p50: quantile(ms, 0.5), p95: quantile(ms, 0.95), topError: top?.[0] };
    })
    .sort((a, b) => b.calls - a.calls);
  return { calls: calls.length, errors: calls.filter((c) => !c.ok).length, byRoute };
}

/** FNV-1a, 32 bit, as 8 hex digits. */
export function hashText(text: string, seed = 0x811c9dc5): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * What happened in a run, as a short code like "3fa9-0c1d". Built from the
 * town's events (sorted, so requests finishing in a different order within
 * the same sim hour do not matter) and each route's call and error counts.
 * Response times are left out on purpose: they always vary.
 */
export function runFingerprint(events: readonly TimedEvent[], api: RunReport['api']): string {
  const ev = events.map((e) => JSON.stringify(e)).sort();
  const routes = [...api.byRoute].sort((a, b) => a.route.localeCompare(b.route)).map((r) => `${r.route}|${r.calls}|${r.errors}|${r.topError ?? ''}`);
  const text = ev.join('\n') + '\n--\n' + routes.join('\n');
  const h = hashText(text) + hashText(text, 0x2545f491);
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
}

export function buildRunReport(args: {
  run: RunInfo;
  calls: readonly CallRecord[];
  events: readonly TimedEvent[];
  eligible: readonly Resident[];
  appId: string;
  adapter: AdapterReport;
  stress?: import('./scenarios').ActiveStress;
}): RunReport {
  const hours = sickHours(args.events);
  const users = args.eligible.filter((r) => r.apps.includes(args.appId));
  const nonUsers = args.eligible.filter((r) => !r.apps.includes(args.appId));
  const api = apiHealth(args.calls);
  const findings = [...args.adapter.findings];
  if (api.errors) {
    const worst = api.byRoute
      .filter((x) => x.errors > 0)
      .slice(0, 3)
      .map((x) => `${x.route} (${x.errors}: ${x.topError})`);
    findings.push(`${api.errors} of ${api.calls} requests to the app failed. Most: ${worst.join('; ')}.`);
  } else if (api.calls) {
    findings.push(`All ${api.calls} requests to the app worked.`);
  } else {
    findings.push('The app received no API calls. Check that residents adopt the app and that its journeys can start.');
  }
  const offline = args.eligible.filter((r) => !r.traits.online).length;
  if (offline) findings.push(`${offline} of ${args.eligible.length} residents do not use the internet (town profile data), so they could not use the app. Think about how they are reached: a family member, a desk, SMS or a phone line.`);
  const slow = api.byRoute.filter((x) => x.calls >= 5 && x.p95 > 1000).slice(0, 3);
  if (slow.length) findings.push(`Slow: ${slow.map((x) => `${x.route} (95% under ${(x.p95 / 1000).toFixed(1)} s)`).join('; ')}.`);
  const stress = args.stress ? stressReport(args.stress, args.calls, args.adapter.timeline ?? []) : undefined;
  if (stress) findings.unshift(...stressFindings(stress));
  return { run: args.run, stress, fingerprint: runFingerprint(args.events, api), score: scoreRun(args.adapter.tasks, args.calls), findings, outcomes: { appUsers: groupOutcome(users, hours), nonUsers: groupOutcome(nonUsers, hours) }, api, adapter: args.adapter };
}

export function stressReport(s: import('./scenarios').ActiveStress, calls: readonly CallRecord[], timeline: readonly { at: number; ok: boolean }[]): StressReport {
  const inside = (at: number) => s.inWindow(Math.floor(at / 1440) + 1, Math.floor((at % 1440) / 60));
  const phase = (pick: (at: number) => boolean): StressPhase => {
    const cs = calls.filter((c) => c.at !== undefined && pick(c.at));
    const ts = timeline.filter((t) => pick(t.at));
    return {
      calls: cs.length,
      errors: cs.filter((c) => !c.ok).length,
      p95: quantile(cs.map((c) => c.ms).sort((a, b) => a - b), 0.95),
      tries: ts.length,
      worked: ts.filter((t) => t.ok).length,
    };
  };
  const during = phase(inside);
  const otherwise = phase((at) => !inside(at));
  return { scenarios: s.describe(), hasWindow: otherwise.calls + otherwise.tries > 0, during, otherwise };
}

const dur = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const rate = (worked: number, tries: number) => (tries ? Math.round((worked / tries) * 100) : 100);

export function stressFindings(s: StressReport): string[] {
  const d = s.during;
  const o = s.otherwise;
  const errPct = (p: StressPhase) => (p.calls ? Math.round((p.errors / p.calls) * 1000) / 10 : 0);
  if (!s.hasWindow)
    return [`Under stress for the whole run (${s.scenarios.map((x) => x.split(':')[0]).join(', ')}): ${rate(d.worked, d.tries)}% of tries worked, ${errPct(d)}% of calls failed, 95% of answers within ${dur(d.p95)}.`];
  return [
    `During the stress (${s.scenarios.map((x) => x.split(':')[0]).join(', ')}): ${rate(d.worked, d.tries)}% of tries worked against ${rate(o.worked, o.tries)}% otherwise; ` +
      `${errPct(d)}% of calls failed against ${errPct(o)}%; 95% of answers within ${dur(d.p95)} against ${dur(o.p95)}. Calls: ${d.calls} during, ${o.calls} otherwise.`,
  ];
}

// ------------------------------------------------------------------ HTML

export const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const fmt = (n: number, d = 1) => (Number.isInteger(n) ? String(n) : n.toFixed(d));

/** A simple HTML table; numbers are formatted, everything is escaped. */
export function htmlTable(head: string[], rows: (string | number)[][]): string {
  return `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(typeof c === 'number' ? fmt(c) : c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

export function runReportHtml(r: RunReport): string {
  const o = r.outcomes;
  const per100 = (g: GroupOutcome, n: number) => (g.illnesses ? fmt((n / g.illnesses) * 100) : '–');
  const sc = r.score;
  const tone = sc.score >= 90 ? 'good' : sc.score >= 75 ? 'ok' : sc.score >= 50 ? 'warn' : 'bad';
  const scoreCard = `<section class="score ${tone}">
  <div class="big"><span class="num">${esc(sc.score)}</span><span class="of">/100</span><div class="grade">${esc(sc.grade)}</div>${sc.cappedBy ? `<div class="cap">Held down because ${esc(sc.cappedBy)}</div>` : ''}</div>
  <div class="parts">${sc.parts
    .map((p) => `<div class="part"><div class="pname">${esc(p.name)} <span class="w">${esc(Math.round(p.weight * 100))}%</span></div><div class="bar"><i style="width:${esc(p.score)}%"></i></div><div class="pdetail">${esc(p.score)} · ${esc(p.detail)}</div></div>`)
    .join('')}</div>
</section>
${sc.problems.length ? `<h2>Fix these first</h2><ol>${sc.problems.map((p) => `<li>${esc(p.what)}</li>`).join('')}</ol>` : '<p>No problems found in this run.</p>'}
${r.adapter.tasks?.length ? `<h2>Tasks</h2>${htmlTable(['Task', 'Tried', 'Worked', 'Success', 'Where it failed', 'Most common error'], r.adapter.tasks.map((t) => [t.name, t.tried, t.finished, t.tried ? `${Math.round((t.finished / t.tried) * 100)}%` : '–', t.stuckAt ?? '', t.topError ?? '']))}` : ''}`;
  const st = r.stress;
  const stressHtml = st
    ? `<h2>Stress test</h2><ul>${st.scenarios.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` +
      htmlTable(
        ['', 'Tries', 'Worked', 'Success', 'API calls', 'Failed calls', '95% of answers within'],
        [
          [st.hasWindow ? 'During the stress' : 'Whole run', st.during.tries, st.during.worked, `${rate(st.during.worked, st.during.tries)}%`, st.during.calls, st.during.errors, dur(st.during.p95)],
          ...(st.hasWindow ? [['Rest of the run', st.otherwise.tries, st.otherwise.worked, `${rate(st.otherwise.worked, st.otherwise.tries)}%`, st.otherwise.calls, st.otherwise.errors, dur(st.otherwise.p95)]] : []),
        ],
      )
    : '';
  const sections = [
    scoreCard,
    stressHtml,
    `<h2>What stood out</h2><ul>${r.findings.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`,
    ...(r.adapter.bugs?.length ? [`<h2>Bug reports</h2>${bugsHtml(r)}`] : []),
    ...(r.adapter.ideas?.length ? [`<h2>Resident ideas</h2>${ideasHtml(r.adapter.ideas, r.adapter.ideasNote)}`] : []),
    ...r.adapter.sections.map((s) => `<h2>${esc(s.title)}</h2>${s.html}`),
    r.run.healthOutcomes === false
      ? ''
      : `<h2>Outcomes: app users vs. non-users</h2>
     <p>Only residents who could use the app (${esc(r.run.eligible)}) are compared.</p>
     ${htmlTable(
       ['Group', 'Residents', 'Illnesses', 'Hospital stays per 100 illnesses', 'Clinic visits per 100 illnesses', 'Sick hours per illness'],
       [
         ['App users', o.appUsers.residents, o.appUsers.illnesses, per100(o.appUsers, o.appUsers.hospitalStays), per100(o.appUsers, o.appUsers.clinicVisits), o.appUsers.sickHoursPerIllness],
         ['Non-users', o.nonUsers.residents, o.nonUsers.illnesses, per100(o.nonUsers, o.nonUsers.hospitalStays), per100(o.nonUsers, o.nonUsers.clinicVisits), o.nonUsers.sickHoursPerIllness],
       ],
     )}`,
    `<h2>App health</h2>
     ${htmlTable(['Route', 'Calls', 'Errors', 'p50 ms', 'p95 ms', 'Most common error'], r.api.byRoute.map((x) => [x.route, x.calls, x.errors, Math.round(x.p50), Math.round(x.p95), x.topError ?? '']))}`,
    `<h2>Repeat this run</h2>
     <p>Result fingerprint: <b class="fp">${esc(r.fingerprint)}</b>. Running the command below against the app in the same starting state
     (fresh data, same version) gives the same town and the same fingerprint. After fixing a bug, run it again: if the fingerprint
     changes, the app now behaves differently, and the sections above show how.</p>
     ${r.run.repeatCommand ? `<pre>${esc(r.run.repeatCommand)}</pre>` : ''}`,
  ];

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.run.adapterName)} town run</title>
<style>
:root{--bg:#f7f7f5;--fg:#1d1d1b;--muted:#6b6b66;--line:#dcdcd6;--card:#fff;--accent:#2f6f5e}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ececea;--muted:#a3a39d;--line:#34342f;--card:#1f1f1d;--accent:#7cc4ad}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px;color:var(--accent)}
.meta{color:var(--muted);font-size:13px}
table{border-collapse:collapse;width:100%;margin:8px 0;background:var(--card);font-size:14px;display:block;overflow-x:auto}
th,td{border-bottom:1px solid var(--line);padding:6px 10px;text-align:left;white-space:nowrap}
th{font-weight:600;color:var(--muted)}
li{margin:4px 0}
pre{background:var(--card);border:1px solid var(--line);padding:8px 10px;overflow-x:auto;font-size:13px;white-space:pre-wrap}
.fp{font-family:ui-monospace,monospace}
.score{display:flex;gap:24px;align-items:center;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-inline-start:6px solid var(--tone);padding:16px 20px;margin:20px 0 8px}
.score.good{--tone:#2f8f5b}.score.ok{--tone:#7a9a2e}.score.warn{--tone:#c78a1c}.score.bad{--tone:#c2412d}
.big{min-width:120px}.num{font-size:48px;font-weight:700;color:var(--tone);line-height:1}.of{color:var(--muted);margin-inline-start:4px}
.grade{font-weight:600;margin-top:4px}.cap{color:var(--muted);font-size:12px;max-width:180px}
.parts{flex:1;min-width:260px;display:grid;gap:10px}
.pname{font-weight:600;font-size:14px}.w{color:var(--muted);font-weight:400;font-size:12px}
.bar{height:8px;background:var(--line);border-radius:4px;overflow:hidden;margin:3px 0}.bar i{display:block;height:100%;background:var(--tone)}
.pdetail{color:var(--muted);font-size:13px}
</style></head><body><main>
<h1>${esc(r.run.adapterName)} in the town</h1>
<p class="meta">${esc(r.run.days)} sim days · seed ${esc(r.run.seed)} · fingerprint ${esc(r.fingerprint)} · ${esc(r.run.profileName)} · ${esc(r.run.residents)} residents, ${esc(r.run.eligible)} could use the app, ${esc(r.run.appUsers)} did ·
sim day 1 = ${esc(r.run.baseDate.slice(0, 10))} on the app's calendar · ${esc(r.run.baseUrl)} · ran in ${esc(Math.round(r.run.wallSeconds))} s</p>
${sections.join('\n')}
</main></body></html>`;
}
