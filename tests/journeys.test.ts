import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import makeShopAdapter from '../examples/sample-shop/town-test/adapter';
import { ApiClient, type FetchLike } from '../src/integration/http';
import { defineAppTest, kit } from '../src/integration/journeys';
import { runAdapter } from '../src/integration/runner';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('bearer sessions', () => {
  it('sends the token from the login body and records why a login failed', async () => {
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      const h = init.headers as Record<string, string>;
      if (url.endsWith('/login')) {
        const body = JSON.parse(String(init.body));
        return body.password === 'ok' ? json(200, { accessToken: 'T1' }) : json(401, { error: 'Wrong password' });
      }
      seen.push(h.authorization ?? 'none');
      return json(200, { me: true });
    };
    const client = new ApiClient({ baseUrl: 'http://app', fetch: fetchImpl, loginPath: '/login', auth: 'bearer' });
    expect((await client.session('a', 'ok').get('/me', '/me')).ok).toBe(true);
    expect(seen).toEqual(['Bearer T1']);
    const bad = await client.session('b', 'no').get('/me', '/me');
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain('Wrong password');
  });
});

describe('defineAppTest', () => {
  it('runs journeys in order, records where people get stuck, and hides the health table', async () => {
    const fetchImpl: FetchLike = async (url, init) => {
      const path = url.replace('http://app', '');
      if (path === '/') return json(200, {});
      if (path === '/signup') return json(201, {});
      if (path === '/login') return json(200, { token: 't' });
      if (path === '/pay') return init.method === 'POST' ? json(500, { error: 'boom' }) : json(404, {});
      return json(200, { items: [1] });
    };
    const adapter = defineAppTest({
      id: 'fake',
      name: 'Fake',
      description: 'test',
      defaultUrl: 'http://app',
      http: { loginPath: '/login', auth: 'bearer', fetch: fetchImpl },
      journeys: [
        {
          name: 'Sign up',
          once: true,
          async run(a) {
            await a.step('Create', () => a.anon.post('/signup', '/signup', { email: a.email }));
          },
        },
        {
          name: 'Buy',
          after: 'Sign up',
          perDay: 1,
          async run(a) {
            await a.step('List', () => a.session.get<{ items: number[] }>('/list', '/list'), (d) => d.items.length > 0);
            await a.step('Pay', () => a.session.post('/pay', '/pay', {}));
          },
        },
      ],
    });
    const { report } = await runAdapter(adapter, { days: 2, seed: 3, outDir: mkdtempSync(join(tmpdir(), 'town-')), log: () => {} });
    const data = report.adapter.data as { journeys: { name: string; started: number; finished: number; stuckAt: { step: string; topError: string }[] }[] };
    const [signup, buy] = data.journeys;
    expect(signup.finished).toBe(report.run.appUsers);
    expect(buy.started).toBeGreaterThan(0);
    expect(buy.finished).toBe(0);
    expect(buy.stuckAt[0]).toMatchObject({ step: 'Pay', topError: 'boom' });
    expect(report.findings.some((f) => f.includes('stuck at "Pay"'))).toBe(true);
    expect(report.run.healthOutcomes).toBe(false);
  });
});

describe('sample shop, end to end', () => {
  let server: ChildProcess | undefined;
  afterEach(() => server?.kill());

  const startShop = async (port: number) => {
    server = spawn(process.execPath, ['examples/sample-shop/server.mjs'], { env: { ...process.env, PORT: String(port) }, stdio: 'pipe' });
    await new Promise<void>((resolve, reject) => {
      server!.stdout!.on('data', (d) => String(d).includes('running') && resolve());
      server!.on('error', reject);
    });
  };

  it('finds both planted bugs, the same way every time', async () => {
    const runs = [];
    for (const port of [4191, 4192]) {
      await startShop(port);
      // A fixed start date and strict order: the same story on any day the test runs.
      const { report } = await runAdapter(makeShopAdapter(kit), { days: 3, seed: 42, start: '2027-01-04', strictOrder: true, url: `http://127.0.0.1:${port}`, outDir: mkdtempSync(join(tmpdir(), 'town-')), log: () => {} });
      server!.kill();
      runs.push(report);
    }
    const text = runs[0].findings.join('\n');
    expect(text).toContain('discount rate undefined');
    expect(text).toContain('out of stock');
    expect(runs[1].findings).toEqual(runs[0].findings);
    expect(runs[1].fingerprint).toBe(runs[0].fingerprint);
    expect(runs[0].run.repeatCommand).toMatch(/--start 2027-01-04 .*--strict-order/);
  }, 30_000);
});
