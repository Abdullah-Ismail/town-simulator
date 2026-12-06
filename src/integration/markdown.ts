import { bugMarkdown } from './bugs';
import type { RunReport } from './report';

/** Hidden marker so a CI job updates its own comment instead of adding a new one each push. */
export const COMMENT_MARKER = '<!-- town-tester-report -->';

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 100);
const badge = (score: number) => (score >= 90 ? '🟢' : score >= 75 ? '🟡' : score >= 50 ? '🟠' : '🔴');

/**
 * A short Markdown summary of a run, for a pull request comment or a CI job
 * summary: the score, what to fix first, how each task went, what stood out
 * and how to repeat the run. `before` adds the change since another run.
 */
export function reportMarkdown(r: RunReport, opts: { before?: RunReport; reportUrl?: string; title?: string } = {}): string {
  const s = r.score;
  const out: string[] = [COMMENT_MARKER];
  const change = opts.before ? s.score - opts.before.score.score : undefined;
  const changeText = change === undefined ? '' : change === 0 ? ' (no change)' : ` (${change > 0 ? '+' : ''}${change} since the base branch)`;
  out.push(`## ${badge(s.score)} ${opts.title ?? `Town test: ${r.run.adapterName}`}: ${s.score}/100, ${s.grade}${changeText}`);
  out.push('');
  out.push(`${r.run.residents} residents used the app for ${r.run.days} simulated day${r.run.days === 1 ? '' : 's'} (town \`${r.run.profile}\`${r.run.scenarios?.length ? `, scenarios: ${r.run.scenarios.join(', ')}` : ''}). ${r.api.calls} requests, ${r.api.errors} failed.`);
  if (s.cappedBy) out.push('', `The score is held down because ${s.cappedBy}.`);
  if (s.problems.length) {
    out.push('', '### Fix these first', '');
    s.problems.forEach((p, i) => out.push(`${i + 1}. ${p.what}`));
  } else out.push('', 'No problems stood out. ✅');
  const tasks = r.adapter.tasks ?? [];
  if (tasks.length) {
    out.push('', '| Task | Worked | Tries | Where it failed |', '| --- | ---: | ---: | --- |');
    for (const t of tasks) out.push(`| ${esc(t.name)} | ${pct(t.finished, t.tried)}% | ${t.tried} | ${t.finished === t.tried ? '' : esc([t.stuckAt, t.topError].filter(Boolean).join(': '))} |`);
  }
  const bugs = r.adapter.bugs ?? [];
  if (bugs.length) {
    out.push('', `### Bugs with steps to reproduce`, '');
    for (const b of bugs.slice(0, 3)) out.push(`<details><summary>${b.title.replace(/</g, '&lt;')} (${b.count}×)</summary>`, '', bugMarkdown(b, r, { heading: '####' }), '</details>');
    if (bugs.length > 3) out.push('', `${bugs.length - 3} more in the report's \`.bugs.md\` file.`);
  }
  const ideas = r.adapter.ideas ?? [];
  if (ideas.length) {
    out.push('', '### What residents wished for', '');
    for (const i of ideas.slice(0, 3)) out.push(`- **${i.title}** (${i.votes} resident${i.votes === 1 ? '' : 's'}): ${i.wish}`);
    out.push('', `All ideas, with a brief for your AI assistant, are in the report's \`.ideas.md\` file.`);
  }
  if (r.findings.length) {
    out.push('', '<details><summary>What stood out</summary>', '');
    for (const f of r.findings) out.push(`- ${f}`);
    out.push('', '</details>');
  }
  out.push('', `<details><summary>Score parts</summary>`, '');
  for (const p of s.parts) out.push(`- **${p.name}** ${p.score}/100: ${p.detail}`);
  out.push('', '</details>');
  const foot: string[] = [];
  if (opts.reportUrl) foot.push(`[Full report and replay](${opts.reportUrl})`);
  if (r.run.repeatCommand) foot.push(`Repeat this run: \`${r.run.repeatCommand}\``);
  foot.push(`Fingerprint \`${r.fingerprint}\``);
  out.push('', foot.join(' · '), '', '<sub>Made by <a href="https://github.com/Abdullah-Ismail/town-simulator">town-tester</a>.</sub>');
  return out.join('\n') + '\n';
}
