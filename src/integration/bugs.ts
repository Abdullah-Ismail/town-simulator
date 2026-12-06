import type { BugReport, BugStep } from './adapter';
import type { RequestTrace } from './http';
import type { RunReport } from './report';
import { esc } from './report';

/**
 * Bug reports a developer can act on: for each problem, how often it
 * happened, the exact steps of one resident who hit it, the request (or the
 * page and a screenshot) where it failed, and the command that repeats the
 * whole run. Written as issue-ready Markdown and shown in the HTML report.
 */

const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 100);
const json = (v: unknown) => {
  try {
    return typeof v === 'string' ? v : JSON.stringify(v);
  } catch {
    return String(v);
  }
};
const short = (s: string, n = 160) => (s.length > n ? s.slice(0, n - 3) + '...' : s);
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** One request as a line of a bug report. */
export function requestLine(q: RequestTrace): string {
  const body = q.body === undefined ? '' : ` with \`${short(json(q.body), 200)}\``;
  const answer = q.ok ? `${q.status}` : `**${q.status || 'no answer'}**${q.error ? ` (${short(q.error, 120)})` : ''}`;
  return `\`${q.method} ${q.path}\`${body}${q.loggedIn ? ' (logged in)' : ''} → ${answer}`;
}

/** The request that failed, as a curl command to send it again. */
export function curlFor(q: RequestTrace, baseUrl: string): string {
  const parts = [`curl -i -X ${q.method} ${sh(baseUrl.replace(/\/$/, '') + q.path)}`];
  if (q.loggedIn) parts.push(`-H 'cookie: <your session cookie or token>'`);
  if (q.body !== undefined) {
    const form = typeof q.body === 'string' && /=/.test(q.body) && !q.body.trim().startsWith('{');
    parts.push(`-H 'content-type: ${form ? 'application/x-www-form-urlencoded' : 'application/json'}'`, `-d ${sh(json(q.body))}`);
  }
  return parts.join(' \\\n  ');
}

/** The steps in order, as numbered lines. */
function stepLines(b: BugReport): string[] {
  const out: string[] = [];
  if (b.before.length) out.push(`Start as a user who has already done: ${b.before.map((x) => `"${x}"`).join(', ')}.`);
  for (const s of b.steps) {
    const mark = s.ok ? '' : ' ❌';
    if (s.action) out.push(`${s.action.startsWith(s.step) || s.step === 'Open a page' ? s.action : `**${s.step}**: ${s.action}`}${mark}${s.ok ? '' : ` → ${s.error}`}`);
    else if (s.requests?.length) {
      out.push(`**${s.step}**${mark}`);
      for (const q of s.requests) out.push(`   - ${requestLine(q)}`);
      if (!s.ok && !s.requests.some((q) => !q.ok)) out.push(`   - the answer was not what the test expected: ${s.error}`);
    } else out.push(`**${s.step}**${mark}${s.ok ? '' : ` → ${s.error}`}`);
  }
  let n = 0;
  return out.map((l) => (l.startsWith('   ') ? l : `${++n}. ${l}`));
}

function lastFailedRequest(b: BugReport): RequestTrace | undefined {
  const failed = [...b.steps].reverse().find((s) => !s.ok);
  return failed?.requests?.filter((q) => !q.ok).pop() ?? failed?.requests?.slice(-1)[0];
}

/** One bug as the body of an issue. `image` is where its screenshot file is, if saved. */
export function bugMarkdown(b: BugReport, r: Pick<RunReport, 'run' | 'fingerprint'>, opts: { image?: string; heading?: string } = {}): string {
  const out: string[] = [];
  const h = opts.heading ?? '##';
  const sub = h + '#';
  out.push(`${h} ${b.title}`, '');
  out.push(`**How often:** ${b.count} of ${b.tries} tries of "${b.journey}" (${pct(b.count, b.tries)}%), for ${b.residents} resident${b.residents === 1 ? '' : 's'}. First seen on ${b.when} of a ${r.run.days}-day town test.`);
  const who = [b.who.style, b.who.device && `on a ${b.who.device}`, b.who.types?.length && `(${b.who.types.join(', ')})`].filter(Boolean).join(' ');
  out.push(`**Who hit it first:** ${b.who.name}${who ? `, ${who}` : ''}, account \`${b.who.email}\`.`, '');
  out.push(`${sub} Steps to reproduce`, '', ...stepLines(b), '');
  out.push(`${sub} Expected`, '', `"${b.step}" works and the journey "${b.journey}" carries on.`, '');
  out.push(`${sub} What happened`, '', `${b.error}${b.page ? ` (on ${b.page})` : ''}`, '');
  if (b.screenshot && opts.image) out.push(`![What ${b.who.name.split(' ')[0]} saw](${opts.image})`, '');
  const q = lastFailedRequest(b);
  if (q) out.push(`${sub} Send the failing request yourself`, '', '```bash', curlFor(q, r.run.baseUrl), '```', '');
  if (r.run.repeatCommand) out.push(`${sub} Repeat the whole run`, '', 'The same seed gives the same residents doing the same things:', '', '```bash', r.run.repeatCommand, '```', '');
  out.push(`<sub>Found by town-tester · ${r.run.adapterName} · fingerprint ${r.fingerprint}</sub>`);
  return out.join('\n') + '\n';
}

/** File name for a bug's screenshot, next to the report. */
export const shotName = (base: string, i: number) => `${base}-bug-${i + 1}.jpg`;

/** All bugs of a run as one Markdown file, ready to paste into issues one section at a time. */
export function bugsMarkdown(r: RunReport, images: (string | undefined)[] = []): string {
  const bugs = r.adapter.bugs ?? [];
  const head = [`# Bug reports: ${r.run.adapterName}`, '', `${bugs.length} problem${bugs.length === 1 ? '' : 's'} from a ${r.run.days}-day town test (score ${r.score.score}/100). Each section below is ready to paste into a new issue: the first line is the title.`, ''];
  return head.join('\n') + '\n' + bugs.map((b, i) => bugMarkdown(b, r, { image: images[i] })).join('\n---\n\n');
}

/** The "Bug reports" section of the HTML report: each bug with its steps, screenshot and a copy button. */
export function bugsHtml(r: RunReport): string {
  const bugs = r.adapter.bugs ?? [];
  if (!bugs.length) return '';
  const items = bugs.map((b, i) => {
    const md = bugMarkdown(b, r);
    const steps = b.steps.map((s: BugStep) => {
      const reqs = s.requests?.length ? `<ul>${s.requests.map((q) => `<li><code>${esc(q.method)} ${esc(q.path)}</code>${q.body !== undefined ? ` <code>${esc(short(json(q.body), 160))}</code>` : ''} → <b style="color:${q.ok ? 'inherit' : '#c0392b'}">${q.status || 'no answer'}</b>${q.error && !q.ok ? ` ${esc(short(q.error, 120))}` : ''}</li>`).join('')}</ul>` : '';
      return `<li${s.ok ? '' : ' style="color:#c0392b"'}><b>${esc(s.step)}</b>${s.action && s.action !== s.step ? `: ${esc(s.action)}` : ''}${s.ok ? '' : ` ❌ ${esc(s.error ?? '')}`}${reqs}</li>`;
    });
    return (
      `<details class="bug"${i < 3 ? ' open' : ''}><summary><b>${i + 1}. ${esc(b.title)}</b> <span style="color:#666">${b.count} of ${b.tries} tries, ${b.residents} resident${b.residents === 1 ? '' : 's'}</span></summary>` +
      `<p>First: <b>${esc(b.who.name)}</b> (${esc([b.who.style, b.who.device].filter(Boolean).join(', '))}, <code>${esc(b.who.email)}</code>) on ${esc(b.when)}.${b.before.length ? ` Had already done: ${esc(b.before.join(', '))}.` : ''}</p>` +
      `<ol>${steps.join('')}</ol>` +
      (b.screenshot ? `<img src="${b.screenshot}" alt="screenshot" style="max-width:420px;border:1px solid #ccc;border-radius:6px">` : '') +
      `<p><button onclick="navigator.clipboard.writeText(this.nextElementSibling.textContent);this.textContent='Copied'">Copy as an issue (Markdown)</button><textarea hidden>${esc(md)}</textarea></p>` +
      `</details>`
    );
  });
  return `<p>Each problem with the exact steps one resident took, ready to paste into an issue. All of them are also in the <code>.bugs.md</code> file next to this report.</p>${items.join('')}`;
}
