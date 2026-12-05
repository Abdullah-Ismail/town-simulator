import type { TaskResult } from './adapter';
import type { CallRecord } from './http';

/**
 * One 0-100 score for a run, the same way for every app:
 *
 *   Tasks done     60%  average success rate of each task (every task counts
 *                       the same, so a rare task that always fails still hurts)
 *   No errors      25%  share of API calls that worked
 *   Speed          15%  share of calls answered within 1 s (1-3 s counts half)
 *
 * Without task results (an adapter that does not report them) the score is
 * built from errors (60%) and speed (40%) alone.
 *
 * A task that often fails matters more than the average shows, so the score
 * is capped: at most 74 ("Needs work") when any task fails more than 1 try in
 * 10, and at most 49 ("Not ready") when any task fails half the time or more.
 */
export interface ScorePart {
  name: string;
  /** 0-100. */
  score: number;
  /** Share of the total, 0-1. */
  weight: number;
  detail: string;
}

export interface Problem {
  /** What went wrong, in plain words. */
  what: string;
  /** Failed tries or calls it caused. */
  count: number;
}

export interface RunScore {
  score: number;
  /** Why the score was capped, if it was. */
  cappedBy?: string;
  grade: 'Ready' | 'Good, with problems' | 'Needs work' | 'Not ready';
  parts: ScorePart[];
  /** Biggest problems first, at most 5. */
  problems: Problem[];
}

export const SLOW_MS = 1000;
export const VERY_SLOW_MS = 3000;

export function gradeFor(score: number): RunScore['grade'] {
  if (score >= 90) return 'Ready';
  if (score >= 75) return 'Good, with problems';
  if (score >= 50) return 'Needs work';
  return 'Not ready';
}

const pct = (x: number) => Math.round(x * 100);

export function scoreRun(tasks: readonly TaskResult[] | undefined, calls: readonly CallRecord[]): RunScore {
  const parts: ScorePart[] = [];
  const tried = (tasks ?? []).filter((t) => t.tried > 0);
  if (tried.length) {
    const rates = tried.map((t) => t.finished / t.tried);
    const avg = rates.reduce((a, b) => a + b, 0) / rates.length;
    const perfect = rates.filter((r) => r === 1).length;
    parts.push({ name: 'Tasks done', score: pct(avg), weight: 0.6, detail: `${perfect} of ${tried.length} tasks always worked; average success ${pct(avg)}%` });
  }
  const ok = calls.filter((c) => c.ok).length;
  const reliability = calls.length ? ok / calls.length : 1;
  parts.push({
    name: 'No errors',
    score: pct(reliability),
    weight: tried.length ? 0.25 : 0.6,
    detail: calls.length ? `${calls.length - ok} of ${calls.length} requests to the app failed` : 'no requests to the app',
  });
  const answered = calls.filter((c) => c.status > 0);
  const speed = answered.length ? answered.reduce((a, c) => a + (c.ms <= SLOW_MS ? 1 : c.ms <= VERY_SLOW_MS ? 0.5 : 0), 0) / answered.length : 1;
  const slow = answered.filter((c) => c.ms > SLOW_MS).length;
  parts.push({ name: 'Speed', score: pct(speed), weight: tried.length ? 0.15 : 0.4, detail: answered.length ? `${slow} of ${answered.length} answers took over ${SLOW_MS / 1000} s` : 'no answers' });

  let score = Math.round(parts.reduce((a, p) => a + p.score * p.weight, 0));
  let cappedBy: string | undefined;
  const worst = [...tried].sort((a, b) => a.finished / a.tried - b.finished / b.tried)[0];
  if (worst) {
    const rate = worst.finished / worst.tried;
    const cap = rate <= 0.5 ? 49 : rate < 0.9 ? 74 : 100;
    if (score > cap) {
      score = cap;
      cappedBy = `"${worst.name}" worked only ${pct(rate)}% of the time`;
    }
  }

  const problems: Problem[] = tried
    .filter((t) => t.finished < t.tried)
    .flatMap((t) =>
      t.failures?.length
        ? t.failures.map((f) => ({ what: `"${t.name}" failed ${f.count} of ${t.tried} times at "${f.step}": ${f.error}`, count: f.count }))
        : [
            {
              what: `"${t.name}" failed ${t.tried - t.finished} of ${t.tried} times` + (t.stuckAt ? ` at "${t.stuckAt}"` : '') + (t.topError ? `: ${t.topError}` : ''),
              count: t.tried - t.finished,
            },
          ],
    );
  if (!tried.length) {
    const byErr = new Map<string, number>();
    for (const c of calls) if (!c.ok) byErr.set(`${c.route}: ${c.error ?? `HTTP ${c.status}`}`, (byErr.get(`${c.route}: ${c.error ?? `HTTP ${c.status}`}`) ?? 0) + 1);
    for (const [what, count] of byErr) problems.push({ what: `${what} (${count} calls)`, count });
  }
  problems.sort((a, b) => b.count - a.count);
  // Slowness comes after failures: a slow answer still worked.
  if (slow) problems.push({ what: `${slow} answers took over ${SLOW_MS / 1000} s`, count: slow });
  return { score, cappedBy, grade: gradeFor(score), parts, problems: problems.slice(0, 5) };
}
