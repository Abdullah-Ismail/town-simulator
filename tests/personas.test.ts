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

describe('user groups', () => {
  it('give residents groups and seeded details, and only group members adopt', async () => {
    const { USER_TYPES, membership, townInfo, staff } = await import('../src/integration/usertypes');
    const w = new World({ seed: 5, profile: 'iraq' });
    const town = townInfo(w.residents, w.profile);
    const types = [USER_TYPES.shopper, USER_TYPES.student, USER_TYPES.parent, USER_TYPES.patient, staff('doctor', 'nurse')];
    const ms = w.residents.map((r) => membership(r, types, town, 5));
    expect(ms).toEqual(w.residents.map((r) => membership(r, types, town, 5)));
    const shopper = ms.find((m) => m.types.includes('shopper'))!;
    expect(shopper.details.currency).toBe('IQD');
    expect(Number(shopper.details.budget) % 1000).toBe(0);
    for (const [i, r] of w.residents.entries()) {
      if (r.occupation === 'student') expect(ms[i].types).toContain('student');
      if (ms[i].types.includes('parent')) expect((ms[i].details.childrenAges as number[]).length).toBeGreaterThan(0);
      if (r.occupation === 'doctor') expect(ms[i].details.role).toBe('doctor');
    }
  });

  it('targets journeys at groups and reports each group', async () => {
    const { USER_TYPES } = await import('../src/integration/usertypes');
    const seen = new Map<string, Set<string>>();
    const fetchImpl: FetchLike = async (url) => (url.endsWith('/login') ? json(200, { token: 't' }) : json(200, {}));
    const adapter = defineAppTest({
      id: 'school',
      name: 'School app',
      description: 'test',
      defaultUrl: 'http://app',
      http: { loginPath: '/login', auth: 'bearer', fetch: fetchImpl },
      eligible: (r) => r.age >= 6,
      users: [USER_TYPES.student, USER_TYPES.parent],
      journeys: [
        { name: 'Homework', for: ['student'], perDay: 2, async run(a) { seen.set('Homework', (seen.get('Homework') ?? new Set()).add(a.types.join())); await a.step('Open', () => a.session.get('/hw', '/hw')); expect(a.details.level).toBeDefined(); } },
        { name: 'Check grades', for: ['parent'], perDay: 2, async run(a) { expect(a.is('parent')).toBe(true); await a.step('Open', () => a.session.get('/grades', '/grades')); } },
      ],
    });
    const { report } = await runAdapter(adapter, { days: 2, seed: 8, start: '2027-01-04', strictOrder: true, outDir: out(), log: () => {} });
    for (const t of seen.get('Homework')!) expect(t).toContain('student');
    const f = (report.adapter.data as { users: UserFeelings }).users;
    expect(f.byGroup.map((g) => g.label)).toEqual(['Students', 'Parents']);
    expect(f.byGroup.every((g) => g.users > 0 && g.tries > 0)).toBe(true);
    expect(() => defineAppTest({ id: 'x', name: 'x', description: 'x', defaultUrl: 'x', journeys: [{ name: 'J', for: ['driver'], async run() {} }] })).toThrow(/not in the test's users/);
  });
});
