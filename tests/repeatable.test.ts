import { describe, expect, it } from 'vitest';
import type { AppAdapter } from '../src/integration/adapter';
import { apiHealth, runFingerprint } from '../src/integration/report';
import { repeatCommand, startDate } from '../src/integration/runner';
import type { TimedEvent } from '../src/sim/events';

describe('repeatable runs', () => {
  it('starts tomorrow by default, or on the given date', () => {
    const now = new Date(2026, 11, 31, 15, 30);
    expect(startDate(undefined, now)).toEqual(new Date(2027, 0, 1));
    expect(startDate('2027-03-02')).toEqual(new Date(2027, 2, 2));
    expect(() => startDate('2027-02-30')).toThrow(/--start/);
    expect(() => startDate('next monday')).toThrow(/--start/);
  });

  it('writes the command that repeats a run', () => {
    const adapter = { id: 'shop' } as AppAdapter;
    const cmd = repeatCommand(adapter, { days: 7, seed: 9, profile: 'iraq', strictOrder: true, options: { triage: 'ai', verbose: 'true' } }, new Date(2027, 0, 4));
    expect(cmd).toBe('npm run bridge -- --adapter shop --days 7 --seed 9 --start 2027-01-04 --profile iraq --strict-order --triage ai --verbose');
    expect(repeatCommand(adapter, { days: 1, seed: 1, adapterFile: 'my app/adapter.ts' }, new Date(2027, 0, 4))).toContain('--adapter-file "my app/adapter.ts"');
  });

  it('fingerprints what happened, not the order requests finished in or how long they took', () => {
    const a: TimedEvent = { type: 'app.used', residentId: 1, appId: 'x', detail: 'Pay', time: 60 };
    const b: TimedEvent = { type: 'app.used', residentId: 2, appId: 'x', detail: 'Pay', time: 60 };
    const call = (ms: number, ok = true) => ({ route: 'POST /pay', status: ok ? 200 : 500, ok, ms, error: ok ? undefined : 'boom' });
    const fast = apiHealth([call(5), call(7)]);
    const slow = apiHealth([call(500), call(900)]);
    expect(runFingerprint([a, b], fast)).toBe(runFingerprint([b, a], slow));
    expect(runFingerprint([a, b], fast)).not.toBe(runFingerprint([a], fast));
    expect(runFingerprint([a, b], fast)).not.toBe(runFingerprint([a, b], apiHealth([call(5), call(7, false)])));
    expect(runFingerprint([], fast)).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
  });
});
