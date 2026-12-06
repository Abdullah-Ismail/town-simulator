import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bugMarkdown, curlFor } from '../src/integration/bugs';
import type { FetchLike } from '../src/integration/http';
import { defineAppTest } from '../src/integration/journeys';
import { reportMarkdown } from '../src/integration/markdown';
import { runAdapter } from '../src/integration/runner';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('bug reports', () => {
  const fetchImpl: FetchLike = async (url) => {
    const path = url.replace('http://app', '');
    if (path === '/signup') return json(201, {});
    if (path === '/login') return json(200, { token: 't' });
    if (path === '/pay') return json(500, { error: 'discount rate undefined' });
    return json(200, { items: [1, 2] });
  };
  const make = () => defineAppTest({
    id: 'fake',
    name: 'Fake shop',
    description: 'test',
    defaultUrl: 'http://app',
    http: { loginPath: '/login', auth: 'bearer', fetch: fetchImpl },
    journeys: [
      { name: 'Sign up', once: true, async run(a) { await a.step('Create account', () => a.anon.post('/signup', '/signup', { email: a.email })); } },
      {
        name: 'Buy',
        after: 'Sign up',
        perDay: 1,
        async run(a) {
          await a.step('Add to basket', () => a.session.post('/cart', '/cart', { productId: 3, qty: 2 }));
          await a.step('Pay', () => a.session.post('/pay', '/pay', { card: 'test' }));
        },
      },
    ],
  });
  const adapter = make();

  it('writes each problem up with the exact requests of one resident, and an issue file', async () => {
    const out = mkdtempSync(join(tmpdir(), 'bugs-'));
    const { report, files } = await runAdapter(adapter, { days: 2, seed: 5, outDir: out, log: () => {} });
    const bugs = report.adapter.bugs!;
    expect(bugs).toHaveLength(1);
    const b = bugs[0];
    expect(b.title).toBe('"Buy" fails at "Pay": discount rate undefined');
    expect(b.count).toBeGreaterThan(0);
    expect(b.before).toEqual(['Sign up']);
    expect(b.steps.map((s) => [s.step, s.ok])).toEqual([['Add to basket', true], ['Pay', false]]);
    // The lazy login belongs to the first logged-in step; the failing request keeps its body and answer.
    expect(b.steps[0].requests!.map((q) => `${q.method} ${q.path}`)).toEqual(['POST /login', 'POST /cart']);
    expect(b.steps[1].requests![0]).toMatchObject({ method: 'POST', path: '/pay', body: { card: 'test' }, status: 500, ok: false, loggedIn: true });

    const md = bugMarkdown(b, report);
    expect(md).toContain('### Steps to reproduce');
    expect(md).toContain('1. Start as a user who has already done: "Sign up".');
    expect(md).toContain('`POST /pay` with `{"card":"test"}` (logged in) → **500** (discount rate undefined)');
    expect(md).toContain("curl -i -X POST 'http://app/pay'");
    expect(md).toContain(report.run.repeatCommand!);

    const file = files.find((f) => f.endsWith('.bugs.md'))!;
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('## "Buy" fails at "Pay"');
    expect(readFileSync(files[0], 'utf8')).toContain('Copy as an issue');
    expect(reportMarkdown(report)).toContain('### Bugs with steps to reproduce');
  });

  it('runs are repeatable: the same seed gives the same first resident and steps', async () => {
    const a = await runAdapter(make(), { days: 1, seed: 9, start: '2027-01-04', strictOrder: true, outDir: mkdtempSync(join(tmpdir(), 'bugs-')), log: () => {} });
    const b = await runAdapter(make(), { days: 1, seed: 9, start: '2027-01-04', strictOrder: true, outDir: mkdtempSync(join(tmpdir(), 'bugs-')), log: () => {} });
    const pick = (r: typeof a) => r.report.adapter.bugs!.map((x) => ({ who: x.who.email, when: x.when, count: x.count }));
    expect(pick(a)).toEqual(pick(b));
  });

  it('makes a curl command that sends form bodies as a form', () => {
    expect(curlFor({ method: 'POST', path: '/token', body: 'username=a&password=b', status: 400, ok: false, loggedIn: false }, 'http://app/')).toContain(`-H 'content-type: application/x-www-form-urlencoded'`);
  });
});
