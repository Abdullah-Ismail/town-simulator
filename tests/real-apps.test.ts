// Regression tests for what broke when the tester met real open-source apps
// (Flaskr, Django Oscar, Memos; see examples/real-apps).
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromOpenApi, fromSource, parseOpenApi, plan } from '../src/integration/discover';
import { loadPlaywright } from '../src/integration/browser';
import { crawlSite, generateSiteAdapter } from '../src/integration/crawl';
import { run } from '../src/cli/tester';

const tmp = () => mkdtempSync(join(tmpdir(), 'town-real-'));

describe('finding the API of real apps', () => {
  it('reads an OpenAPI document written in YAML (Memos keeps proto/gen/openapi.yaml)', () => {
    const doc = parseOpenApi(`openapi: 3.0.3
info:
  title: ""
paths:
  /api/v1/memos:
    get:
      operationId: ListMemos
  /api/v1/memos/-/linkMetadata:
    get:
      parameters:
        - name: link
          in: query
          required: true
  /api/v1/identity-providers/{identity-provider}:
    get: {}
  /api/v1/identity-providers:
    get: {}
`);
    expect(doc).toBeDefined();
    const d = fromOpenApi(doc!, 'openapi.yaml');
    const p = plan(d);
    // A route that needs ?link=... is not a list to browse.
    expect(p.browse.map((e) => e.path)).toEqual(['/api/v1/memos', '/api/v1/identity-providers']);
    // Parameter names with a hyphen are still parameters.
    expect(p.open.map((o) => o.detail.path)).toEqual(['/api/v1/identity-providers/{identity-provider}']);
    // No security anywhere in the document: unknown, not "open to everyone".
    expect(d.endpoints[0].secured).toBeUndefined();
  });

  it('does not take test files (@mock.patch) for routes', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'tests', 'test_checkout.py'), `@mock.patch("shop.utils.notify")\ndef test_it(): pass\n@app.get("/fake")\ndef fake(): pass\n`);
    writeFileSync(join(dir, 'views.py'), `@mock.patch("x")\ndef helper(): pass\n`);
    expect(fromSource(dir).endpoints).toEqual([]);
  });
});

let hasBrowser = true;
try {
  const pw = await loadPlaywright();
  await (await pw.chromium.launch()).close();
} catch {
  hasBrowser = false;
}

describe.skipIf(!hasBrowser)('a site with two forms on one page, a log-in after sign-up and a phone menu', () => {
  const port = 4310 + Math.floor(Math.random() * 500);
  const url = `http://127.0.0.1:${port}`;
  let server: ChildProcess;
  beforeAll(async () => {
    server = spawn(process.execPath, ['tests/fixtures/two-forms-site.mjs'], { env: { ...process.env, PORT: String(port) }, stdio: 'pipe' });
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        // not yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  });
  afterAll(() => server?.kill());

  it('maps the site, signs up, logs in and finds the members-only pages', async () => {
    const map = await crawlSite(url);
    expect(map.forms.find((f) => f.kind === 'signup')?.submit).toBe('Register');
    expect(map.forms.find((f) => f.kind === 'login')?.submit).toBe('Log in');
    expect(map.loginAfterSignup).toBe(true);
    // Members-only means a visitor cannot open it, not "first seen while logged in".
    expect(map.pages.filter((p) => p.needsLogin).map((p) => p.path)).toEqual(['/notes']);
    expect(map.forms.find((f) => f.page === '/notes')?.title).toBe('My notes');

    // The written test signs up (the button, not the menu link), logs in, and finds the search box behind the phone menu.
    const dir = tmp();
    const file = join(dir, 'adapter.ts');
    writeFileSync(file, generateSiteAdapter(map, { id: 'notebook', name: 'Notebook', url, kit: resolve('src/integration/journeys'), runCommand: 'npx town-tester run' }));
    const { report } = await run({ file, days: 1, seed: 3, url, quiet: true, out: dir, options: { 'browser-concurrency': '6' } });
    const text = [...report.findings, ...report.score.problems.map((p) => p.what)].join('\n');
    expect(text).toMatch(/Sign up: (\d+) of \1 tries finished \(100%\)/);
    expect(text).not.toMatch(/hidden on a phone screen/);
    expect(JSON.stringify(report.adapter.sections)).toMatch(/Opened the menu/);
  }, 240_000);
});
