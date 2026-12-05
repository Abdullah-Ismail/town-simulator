import { describe, expect, it } from 'vitest';
import type { TaskResult } from '../src/integration/adapter';
import { compareHtml, compareReports } from '../src/integration/compare';
import type { RunReport } from '../src/integration/report';
import { scoreRun } from '../src/integration/score';

const report = (tasks: TaskResult[], over: Partial<RunReport['run']> = {}, fingerprint = 'aaaa-bbbb-cccc'): RunReport =>
  ({
    run: { adapter: 'shop', adapterName: 'Shop', days: 3, seed: 42, profile: 'generic', profileName: 'Generic town', baseUrl: 'x', baseDate: '2027-01-04T00:00:00.000Z', start: '2027-01-04', strictOrder: true, residents: 100, eligible: 70, appUsers: 40, wallSeconds: 1, ...over },
    fingerprint,
    score: scoreRun(tasks, []),
    findings: [],
    outcomes: {} as RunReport['outcomes'],
    api: { calls: 10, errors: 0, byRoute: [{ route: 'POST /pay', calls: 10, errors: tasks[1].tried - tasks[1].finished, p50: 10, p95: 20 }] },
    adapter: { findings: [], sections: [], data: null, tasks },
  }) as RunReport;

describe('before/after comparison', () => {
  const before = report([
    { name: 'Sign up', tried: 40, finished: 40 },
    { name: 'Pay', tried: 50, finished: 25, failures: [{ step: 'Pay', count: 25, error: 'HTTP 500' }] },
  ]);
  const after = report(
    [
      { name: 'Sign up', tried: 40, finished: 40 },
      { name: 'Pay', tried: 52, finished: 52 },
      { name: 'Refund', tried: 3, finished: 1, failures: [{ step: 'Submit', count: 2, error: 'boom' }] },
    ],
    {},
    'dddd-eeee-ffff',
  );

  it('says what got better, what is new and which problems went away', () => {
    const c = compareReports(before, after, ['v1', 'v2']);
    expect(c.tasks.map((t) => [t.name, t.verdict])).toEqual([
      ['Sign up', 'same'],
      ['Pay', 'better'],
      ['Refund', 'new'],
    ]);
    expect(c.fixed).toEqual(['"Pay" failed 25 of 50 times at "Pay": HTTP 500']);
    expect(c.newProblems).toEqual(['"Refund" failed 2 of 3 times at "Submit": boom']);
    expect(c.routes[0]).toMatchObject({ route: 'POST /pay', errorsBefore: 25, errorsAfter: 0, verdict: 'better' });
    expect(c.warnings).toEqual([]);
    expect(c.summary[0]).toMatch(/^Score (up|down|unchanged)/);
    expect(c.summary).toContain('Better: "Pay" 50% → 100%.');
    expect(compareHtml(c, 'Shop')).toContain('▲ better');
  });

  it('notices identical runs and unfair comparisons', () => {
    const same = compareReports(before, before);
    expect(same.identical).toBe(true);
    expect(same.verdict).toBe('same');
    const unfair = compareReports(before, report(before.adapter.tasks!, { seed: 7, start: '2027-02-01', baseDate: '2027-02-01T00:00:00.000Z', strictOrder: false }));
    expect(unfair.warnings.join(' ')).toMatch(/Different seeds.*Different start dates.*strict-order/);
  });

  it('refuses reports made before scores existed', () => {
    const old = { ...before, score: undefined } as unknown as RunReport;
    expect(() => compareReports(old, after)).toThrow(/before reports had scores/);
  });
});
