import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiClient, type FetchLike } from '../src/integration/http';
import { defineAppTest } from '../src/integration/journeys';
import { runAdapter } from '../src/integration/runner';
import { activeStress, SCENARIOS } from '../src/integration/scenarios';
import { Rng } from '../src/sim/rng';
import { World } from '../src/sim/world';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const out = () => mkdtempSync(join(tmpdir(), 'town-'));

describe('stress scenarios', () => {
  it('combine, pick a stress day and know their window', () => {
    const s = activeStress('rush,bad-internet', 5, 3)!;
    expect(s.stressDay).toBe(3);
    const r = new World({ seed: 1 }).residents[0];
    expect(s.load({ day: 3, hour: 18, resident: r, groups: [] })).toBe(6);
    expect(s.load({ day: 2, hour: 18, resident: r, groups: [] })).toBe(1);
    expect(s.inWindow(3, 20)).toBe(true);
    expect(s.inWindow(3, 10)).toBe(false);
    expect(activeStress('bad-internet', 5)!.inWindow(1, 3)).toBe(true);
    expect(s.describe()[0]).toContain('day 3');
    expect(activeStress('rush', 1)!.stressDay).toBe(1);
    expect(() => activeStress('meteor', 3)).toThrow(/Unknown scenario "meteor"/);
    expect(activeStress(undefined, 3)).toBeUndefined();
  });

  it('bad internet adds delay and loses requests, seeded', async () => {
    let served = 0;
    const fetchImpl: FetchLike = async () => (served++, json(200, {}));
    const run = async () => {
      const c = new ApiClient({ baseUrl: 'http://x', fetch: fetchImpl });
      c.network = SCENARIOS['bad-internet'].network;
      c.networkRng = new Rng(3);
      const res = [];
      for (let i = 0; i < 400; i++) res.push(await c.request('/a', 'GET', '/a'));
      return res;
    };
    served = 0;
    const a = await run();
    const servedA = served;
    const b = await run();
    expect(a.map((r) => r.ok)).toEqual(b.map((r) => r.ok));
    const lost = a.filter((r) => !r.ok);
    expect(lost.length).toBeGreaterThan(8);
    expect(lost.some((r) => r.error!.includes('request lost'))).toBe(true);
    expect(lost.some((r) => r.error!.includes('after the app got the request'))).toBe(true);
    expect(servedA).toBeLessThan(400); // lost-before requests never reach the app
    expect(Math.min(...a.map((r) => r.ms!))).toBeGreaterThanOrEqual(300);
  });

  it('a rush multiplies use in its window and the report compares it with the rest', async () => {
    const fetchImpl: FetchLike = async (url) => (url.endsWith('/login') ? json(200, { token: 't' }) : json(200, {}));
    const make = () =>
      defineAppTest({
        id: 'x',
        name: 'X',
        description: 'x',
        defaultUrl: 'http://app',
        http: { loginPath: '/login', auth: 'bearer', fetch: fetchImpl },
        behaviour: 'simple',
        journeys: [{ name: 'Browse', perDay: 1, hours: [8, 23], async run(a) { await a.step('Open', () => a.session.get('/', '/')); } }],
      });
    const base = await runAdapter(make(), { days: 2, seed: 2, start: '2027-01-04', strictOrder: true, outDir: out(), log: () => {} });
    const rush = await runAdapter(make(), { days: 2, seed: 2, start: '2027-01-04', strictOrder: true, scenario: 'rush', outDir: out(), log: () => {} });
    expect(base.report.stress).toBeUndefined();
    const st = rush.report.stress!;
    expect(st.hasWindow).toBe(true);
    // Six hours at 6x vs. the other ~24 active hours at 1x.
    expect(st.during.tries).toBeGreaterThan(st.otherwise.tries * 0.8);
    expect(rush.report.findings[0]).toMatch(/^During the stress \(Sale rush\)/);
    expect(rush.report.run.repeatCommand).toContain('--scenario rush');
  });
});
