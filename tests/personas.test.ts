import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../src/integration/http';
import { defineAppTest, type UserFeelings } from '../src/integration/journeys';
import { stars, userStyle } from '../src/integration/personas';
import { runAdapter } from '../src/integration/runner';
import { World } from '../src/sim/world';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const out = () => mkdtempSync(join(tmpdir(), 'town-'));

describe('user styles', () => {
  it('are fixed per resident and seed, and follow tech-savviness', () => {
    const w = new World({ seed: 11 });
    const a = w.residents.map((r) => userStyle(r, w.profile, 11));
    const b = w.residents.map((r) => userStyle(r, w.profile, 11));
    expect(a).toEqual(b);
    for (const [i, r] of w.residents.entries()) if (r.traits.techSavvy < 0.3) expect(a[i].persona).toBe('low-tech');
    expect(new Set(a.map((s) => s.persona)).size).toBe(4);
    expect(a.every((s) => s.reads.join() === 'en')).toBe(true);
  });

  it('read Arabic in the Iraq profile, English more among the young', () => {
    const w = new World({ seed: 11, profile: 'iraq' });
    const styles = w.residents.map((r) => ({ age: r.age, reads: userStyle(r, w.profile, 11).reads }));
    expect(styles.filter((s) => s.reads.includes('ar')).length).toBeGreaterThan(w.residents.length * 0.9);
    const en = (xs: typeof styles) => xs.filter((s) => s.reads.includes('en')).length / Math.max(1, xs.length);
    expect(en(styles.filter((s) => s.age < 40))).toBeGreaterThan(en(styles.filter((s) => s.age >= 60)));
  });

  it('rate from 5 stars down to 1 for those who gave up', () => {
    expect([stars(10, 0, false), stars(20, 1, false), stars(10, 2, false), stars(10, 4, false), stars(10, 6, false), stars(10, 0, true)]).toEqual([5, 4, 3, 2, 1, 1]);
  });
});

describe('realistic behaviour in journeys', () => {
  const make = (behaviour?: 'simple', languages?: string[]) => {
    let pays = 0;
    const fetchImpl: FetchLike = async (url, init) => {
      const path = url.replace('http://app', '');
      if (path === '/') return json(200, {});
      if (path === '/login') return json(200, { token: 't' });
      if (path === '/pay' && init.method === 'POST') return ++pays % 2 ? json(503, { error: 'busy' }) : json(200, { ok: true });
      if (path === '/broken') return json(500, { error: 'always broken' });
      return json(200, {});
    };
    return defineAppTest({
      id: 'fake',
      name: 'Fake',
      description: 'test',
      defaultUrl: 'http://app',
      http: { loginPath: '/login', auth: 'bearer', fetch: fetchImpl },
      behaviour,
      languages,
      journeys: [
        { name: 'Pay', perDay: 2, async run(a) { await a.step('Pay', () => a.session.post('/pay', '/pay', {}), undefined, { doubleTap: true }); } },
        { name: 'Broken', perDay: 2, async run(a) { await a.step('Open', () => a.session.get('/broken', '/broken')); } },
      ],
    });
  };
  const users = (r: Awaited<ReturnType<typeof runAdapter>>['report']) => (r.adapter.data as { users: UserFeelings }).users;

  it('retries server errors, double-taps, gives up and rates the app', async () => {
    const { report } = await runAdapter(make(), { days: 3, seed: 4, start: '2027-01-04', strictOrder: true, outDir: out(), log: () => {} });
    const f = users(report);
    expect(f.behaviour).toBe('realistic');
    expect(f.retries).toBeGreaterThan(0);
    expect(f.retriesThatWorked).toBeGreaterThan(0);
    expect(f.gaveUp).toBeGreaterThan(0);
    expect(f.rating).toBeLessThan(4);
    expect(f.complaints[0].text).toContain('always broken');
    expect(report.findings.join(' ')).toMatch(/gave up on it/);
    expect(report.adapter.sections.some((s) => s.title === 'How users felt')).toBe(true);
  });

  it('acts like a test script with behaviour "simple"', async () => {
    const { report } = await runAdapter(make('simple'), { days: 3, seed: 4, start: '2027-01-04', strictOrder: true, outDir: out(), log: () => {} });
    const f = users(report);
    expect([f.retries, f.gaveUp, f.doubleTaps]).toEqual([0, 0, 0]);
  });

  it('counts residents left out by the app\'s languages', async () => {
    const { report } = await runAdapter(make(undefined, ['en']), { days: 1, seed: 4, profile: 'iraq', start: '2027-01-04', strictOrder: true, outDir: out(), log: () => {} });
    const f = users(report);
    expect(f.languageLeftOut.find((l) => l.reads === 'Arabic')!.residents).toBeGreaterThan(5);
    expect(report.findings.join(' ')).toMatch(/not offered in a language they read/);
  });
});
