import { describe, expect, it } from 'vitest';
import type { CallRecord } from '../src/integration/http';
import { gradeFor, scoreRun } from '../src/integration/score';

const call = (ms: number, ok = true, route = 'POST /pay'): CallRecord => ({ route, status: ok ? 200 : 500, ok, ms, error: ok ? undefined : 'boom' });

describe('run score', () => {
  it('gives 100 when every task works quickly', () => {
    const s = scoreRun([{ name: 'Pay', tried: 10, finished: 10 }], [call(50), call(80)]);
    expect(s.score).toBe(100);
    expect(s.grade).toBe('Ready');
    expect(s.problems).toEqual([]);
  });

  it('counts each task the same, so a rare broken task still hurts', () => {
    const s = scoreRun(
      [
        { name: 'Browse', tried: 1000, finished: 1000 },
        { name: 'Refund', tried: 2, finished: 0, stuckAt: 'Submit', topError: 'HTTP 500' },
      ],
      [call(50)],
    );
    expect(s.parts[0]).toMatchObject({ name: 'Tasks done', score: 50 });
    // 50*0.6 + 100*0.25 + 100*0.15 = 70, then capped because Refund never works
    expect(s.score).toBe(49);
    expect(s.cappedBy).toBe('"Refund" worked only 0% of the time');
    expect(s.grade).toBe('Not ready');
    expect(s.problems[0].what).toBe('"Refund" failed 2 of 2 times at "Submit": HTTP 500');
  });

  it('scores errors and speed alone when the adapter reports no tasks', () => {
    const s = scoreRun(undefined, [call(100), call(100, false, 'GET /x'), call(2000), call(5000)]);
    expect(s.parts.map((p) => p.name)).toEqual(['No errors', 'Speed']);
    // errors: 3/4 ok = 75; speed: (1 + 1 + 0.5 + 0) / 4 = 63
    expect(s.score).toBe(Math.round(75 * 0.6 + 63 * 0.4));
    expect(s.problems[0].what).toContain('GET /x: boom');
    expect(s.problems[s.problems.length - 1].what).toContain('took over 1 s');
  });

  it('holds the score down when a task often fails', () => {
    const s = scoreRun(
      [
        { name: 'A', tried: 100, finished: 100 },
        { name: 'B', tried: 100, finished: 100 },
        { name: 'C', tried: 10, finished: 8, failures: [{ step: 'Pay', count: 1, error: 'x' }, { step: 'List', count: 1, error: 'y' }] },
      ],
      [call(10)],
    );
    expect(s.score).toBe(74);
    expect(s.problems.map((p) => p.what)).toEqual(['"C" failed 1 of 10 times at "Pay": x', '"C" failed 1 of 10 times at "List": y']);
    expect(scoreRun([{ name: 'A', tried: 20, finished: 19 }], []).cappedBy).toBeUndefined();
  });

  it('grades in plain words', () => {
    expect([95, 80, 60, 20].map(gradeFor)).toEqual(['Ready', 'Good, with problems', 'Needs work', 'Not ready']);
  });
});
