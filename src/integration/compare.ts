import type { TaskResult } from './adapter';
import { esc, fmt, htmlTable, type RunReport } from './report';

/**
 * Before/after: two runs of the same test (usually two versions of an app)
 * side by side. Tells you what got better, what got worse and whether the two
 * runs are a fair comparison (same seed, start date, days and town).
 */
export type Verdict = 'better' | 'worse' | 'same' | 'new' | 'gone';

export interface TaskChange {
  name: string;
  before?: { tried: number; finished: number; rate: number };
  after?: { tried: number; finished: number; rate: number };
  /** Change in success rate, in percentage points. */
  change: number;
  verdict: Verdict;
  /** Main reason it failed after (or before, if fixed). */
  note?: string;
}

export interface RouteChange {
  route: string;
  errorsBefore: number;
  errorsAfter: number;
  p95Before?: number;
  p95After?: number;
  verdict: Verdict;
}

export interface Comparison {
  before: { label: string; score: number; grade: string; fingerprint: string; when: string };
  after: { label: string; score: number; grade: string; fingerprint: string; when: string };
  scoreChange: number;
  verdict: Verdict;
  /** Score parts side by side. */
  parts: { name: string; before?: number; after?: number }[];
  tasks: TaskChange[];
  routes: RouteChange[];
  /** Problems in "Fix these first" that went away, and ones that are new. */
  fixed: string[];
  newProblems: string[];
  /** Why the two runs may not be a fair comparison. */
  warnings: string[];
  /** Same fingerprint: the app behaved exactly the same. */
  identical: boolean;
  /** Plain-language summary lines, most important first. */
  summary: string[];
}

/** A change in success rate under this many points counts as "the same" (noise). */
export const SAME_POINTS = 2;
/** A p95 response time change under 25% (or 100 ms) counts as "the same". */
const slower = (a: number, b: number) => b > a * 1.25 && b - a > 100;

const rateOf = (t: TaskResult) => (t.tried ? t.finished / t.tried : 1);
const pct = (x: number) => Math.round(x * 100);
/** Problem text without the counts, so "failed 3 of 50" and "failed 5 of 52" match. */
const problemKey = (p: string) => p.replace(/\d+ of \d+ times/g, '#').replace(/\(\d+ calls\)/g, '').replace(/^\d+ answers/, '# answers').trim();

export function compareReports(a: RunReport, b: RunReport, labels: [string, string] = ['Before', 'After']): Comparison {
  for (const [r, l] of [
    [a, labels[0]],
    [b, labels[1]],
  ] as const)
    if (!r.score) throw new Error(`The "${l}" report was made before reports had scores. Run it again with the current simulator.`);

  const warnings: string[] = [];
  if (a.run.adapter !== b.run.adapter) warnings.push(`These are runs of different tests (${a.run.adapterName} and ${b.run.adapterName}).`);
  if (a.run.seed !== b.run.seed) warnings.push(`Different seeds (${a.run.seed} and ${b.run.seed}): the town and its people differ, so some change is just chance.`);
  if (a.run.days !== b.run.days) warnings.push(`Different lengths (${a.run.days} and ${b.run.days} sim days).`);
  if (a.run.profile !== b.run.profile) warnings.push(`Different towns (${a.run.profileName} and ${b.run.profileName}).`);
  if ((a.run.start ?? a.run.baseDate.slice(0, 10)) !== (b.run.start ?? b.run.baseDate.slice(0, 10)))
    warnings.push(`Different start dates (${a.run.start ?? a.run.baseDate.slice(0, 10)} and ${b.run.start ?? b.run.baseDate.slice(0, 10)}): weekdays and seasons differ. Use the same --start.`);
  if (!a.run.strictOrder || !b.run.strictOrder) warnings.push('At least one run did not use --strict-order, so requests racing each other may have finished in a different order.');

  const ta = new Map((a.adapter.tasks ?? []).map((t) => [t.name, t]));
  const tb = new Map((b.adapter.tasks ?? []).map((t) => [t.name, t]));
  const tasks: TaskChange[] = [...new Set([...ta.keys(), ...tb.keys()])].map((name) => {
    const x = ta.get(name);
    const y = tb.get(name);
    const before = x && { tried: x.tried, finished: x.finished, rate: rateOf(x) };
    const after = y && { tried: y.tried, finished: y.finished, rate: rateOf(y) };
    const change = before && after ? Math.round((after.rate - before.rate) * 100) : 0;
    const verdict: Verdict = !before ? 'new' : !after ? 'gone' : change >= SAME_POINTS ? 'better' : change <= -SAME_POINTS ? 'worse' : 'same';
    const failing = after && after.rate < 1 ? y : before && before.rate < 1 ? x : undefined;
    const note = failing ? [failing.stuckAt && `at "${failing.stuckAt}"`, failing.topError].filter(Boolean).join(': ') : undefined;
    return { name, before, after, change, verdict, note: note || undefined };
  });

  const ra = new Map(a.api.byRoute.map((r) => [r.route, r]));
  const rb = new Map(b.api.byRoute.map((r) => [r.route, r]));
  const routes: RouteChange[] = [...new Set([...ra.keys(), ...rb.keys()])]
    .map((route) => {
      const x = ra.get(route);
      const y = rb.get(route);
      const eb = x?.errors ?? 0;
      const ea = y?.errors ?? 0;
      let verdict: Verdict = !x ? 'new' : !y ? 'gone' : ea < eb ? 'better' : ea > eb ? 'worse' : 'same';
      if (verdict === 'same' && x && y) verdict = slower(x.p95, y.p95) ? 'worse' : slower(y.p95, x.p95) ? 'better' : 'same';
      return { route, errorsBefore: eb, errorsAfter: ea, p95Before: x?.p95, p95After: y?.p95, verdict };
    })
    .sort((p, q) => q.errorsBefore + q.errorsAfter - (p.errorsBefore + p.errorsAfter));

  const pa = a.score.problems.map((p) => p.what);
  const pb = b.score.problems.map((p) => p.what);
  const keysB = new Set(pb.map(problemKey));
  const keysA = new Set(pa.map(problemKey));
  const fixed = pa.filter((p) => !keysB.has(problemKey(p)));
  const newProblems = pb.filter((p) => !keysA.has(problemKey(p)));

  const scoreChange = b.score.score - a.score.score;
  const verdict: Verdict = scoreChange > 0 ? 'better' : scoreChange < 0 ? 'worse' : 'same';
  const partNames = [...new Set([...a.score.parts.map((p) => p.name), ...b.score.parts.map((p) => p.name)])];
  const parts = partNames.map((name) => ({ name, before: a.score.parts.find((p) => p.name === name)?.score, after: b.score.parts.find((p) => p.name === name)?.score }));
  const identical = a.fingerprint === b.fingerprint;

  const summary: string[] = [];
  summary.push(
    scoreChange === 0
      ? `Score unchanged at ${b.score.score}/100 (${b.score.grade}).`
      : `Score ${scoreChange > 0 ? 'up' : 'down'} ${Math.abs(scoreChange)}: ${a.score.score} → ${b.score.score}/100 (${a.score.grade} → ${b.score.grade}).`,
  );
  if (identical) summary.push('The app behaved exactly the same in both runs (same result fingerprint).');
  const better = tasks.filter((t) => t.verdict === 'better');
  const worse = tasks.filter((t) => t.verdict === 'worse');
  for (const t of worse) summary.push(`Worse: "${t.name}" ${pct(t.before!.rate)}% → ${pct(t.after!.rate)}%${t.note ? ` (${t.note})` : ''}.`);
  for (const t of better) summary.push(`Better: "${t.name}" ${pct(t.before!.rate)}% → ${pct(t.after!.rate)}%.`);
  for (const t of tasks.filter((t) => t.verdict === 'new')) summary.push(`New task: "${t.name}" (${pct(t.after!.rate)}% worked).`);
  for (const t of tasks.filter((t) => t.verdict === 'gone')) summary.push(`No longer tried: "${t.name}".`);
  if (fixed.length) summary.push(`${fixed.length} problem${fixed.length > 1 ? 's' : ''} gone: ${fixed.slice(0, 3).join('; ')}.`);
  if (newProblems.length) summary.push(`${newProblems.length} new problem${newProblems.length > 1 ? 's' : ''}: ${newProblems.slice(0, 3).join('; ')}.`);
  const slowerRoutes = routes.filter((r) => r.verdict === 'worse' && r.errorsAfter <= r.errorsBefore && r.p95Before !== undefined);
  if (slowerRoutes.length) summary.push(`Slower: ${slowerRoutes.slice(0, 3).map((r) => `${r.route} (95% under ${fmt(r.p95Before!, 0)} → ${fmt(r.p95After!, 0)} ms)`).join('; ')}.`);
  summary.push(...warnings);

  const side = (r: RunReport, label: string) => ({ label, score: r.score.score, grade: r.score.grade, fingerprint: r.fingerprint, when: r.run.baseDate.slice(0, 10) });
  return { before: side(a, labels[0]), after: side(b, labels[1]), scoreChange, verdict, parts, tasks, routes, fixed, newProblems, warnings, identical, summary };
}

// ------------------------------------------------------------------ HTML

const MARK: Record<Verdict, string> = { better: '▲ better', worse: '▼ worse', same: 'same', new: 'new', gone: 'gone' };

export function compareHtml(c: Comparison, title: string): string {
  const tone = (v: Verdict) => (v === 'better' ? 'good' : v === 'worse' ? 'bad' : '');
  const cell = (v: Verdict) => `<td class="${tone(v)}">${esc(MARK[v])}</td>`;
  const rate = (x?: { tried: number; finished: number; rate: number }) => (x ? `${pct(x.rate)}% (${x.finished}/${x.tried})` : '–');
  const taskRows = c.tasks
    .map((t) => `<tr><td>${esc(t.name)}</td><td>${esc(rate(t.before))}</td><td>${esc(rate(t.after))}</td>${cell(t.verdict)}<td>${esc(t.note ?? '')}</td></tr>`)
    .join('');
  const routeRows = c.routes
    .map(
      (r) =>
        `<tr><td>${esc(r.route)}</td><td>${esc(r.errorsBefore)}</td><td>${esc(r.errorsAfter)}</td><td>${esc(r.p95Before === undefined ? '–' : Math.round(r.p95Before))}</td><td>${esc(r.p95After === undefined ? '–' : Math.round(r.p95After))}</td>${cell(r.verdict)}</tr>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}: before and after</title>
<style>
:root{--bg:#f7f7f5;--fg:#1d1d1b;--muted:#6b6b66;--line:#dcdcd6;--card:#fff;--accent:#2f6f5e;--good:#2f8f5b;--bad:#c2412d}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ececea;--muted:#a3a39d;--line:#34342f;--card:#1f1f1d;--accent:#7cc4ad;--good:#6cc495;--bad:#ef7a64}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px;color:var(--accent)}
.meta{color:var(--muted);font-size:13px}
table{border-collapse:collapse;width:100%;margin:8px 0;background:var(--card);font-size:14px;display:block;overflow-x:auto}
th,td{border-bottom:1px solid var(--line);padding:6px 10px;text-align:start;white-space:nowrap}
th{font-weight:600;color:var(--muted)}
td.good{color:var(--good);font-weight:600}td.bad{color:var(--bad);font-weight:600}
.scores{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:20px 0}
.s{background:var(--card);border:1px solid var(--line);padding:12px 18px;min-width:150px}
.s .n{font-size:40px;font-weight:700;line-height:1}.s .l{color:var(--muted);font-size:13px}
.arrow{font-size:28px;font-weight:700}.arrow.good{color:var(--good)}.arrow.bad{color:var(--bad)}
li{margin:4px 0}
</style></head><body><main>
<h1>${esc(title)}: before and after</h1>
<p class="meta">${esc(c.before.label)}: fingerprint ${esc(c.before.fingerprint)} · ${esc(c.after.label)}: fingerprint ${esc(c.after.fingerprint)}</p>
<div class="scores">
  <div class="s"><div class="l">${esc(c.before.label)}</div><div class="n">${esc(c.before.score)}</div><div>${esc(c.before.grade)}</div></div>
  <div class="arrow ${tone(c.verdict)}">${c.scoreChange > 0 ? '+' : ''}${esc(c.scoreChange)} →</div>
  <div class="s"><div class="l">${esc(c.after.label)}</div><div class="n">${esc(c.after.score)}</div><div>${esc(c.after.grade)}</div></div>
</div>
<h2>What changed</h2><ul>${c.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
<h2>Score parts</h2>${htmlTable(['Part', c.before.label, c.after.label], c.parts.map((p) => [p.name, p.before ?? '–', p.after ?? '–']))}
${c.tasks.length ? `<h2>Tasks</h2><table><thead><tr><th>Task</th><th>${esc(c.before.label)}</th><th>${esc(c.after.label)}</th><th>Change</th><th>Why it failed</th></tr></thead><tbody>${taskRows}</tbody></table>` : ''}
${c.fixed.length ? `<h2>Problems gone</h2><ul>${c.fixed.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
${c.newProblems.length ? `<h2>New problems</h2><ul>${c.newProblems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
<h2>API routes</h2><table><thead><tr><th>Route</th><th>Errors ${esc(c.before.label.toLowerCase())}</th><th>Errors ${esc(c.after.label.toLowerCase())}</th><th>p95 ms ${esc(c.before.label.toLowerCase())}</th><th>p95 ms ${esc(c.after.label.toLowerCase())}</th><th>Change</th></tr></thead><tbody>${routeRows}</tbody></table>
</main></body></html>`;
}
