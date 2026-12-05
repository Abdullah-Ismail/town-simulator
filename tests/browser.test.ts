import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceFor, loadPlaywright, routeOf } from '../src/integration/browser';
import { crawlSite, generateSiteAdapter, type SiteMap } from '../src/integration/crawl';
import { kit } from '../src/integration/journeys';
import { runAdapter } from '../src/integration/runner';
import { World } from '../src/sim/world';
import makeSiteAdapter from '../examples/sample-site/town-test/adapter';

describe('browser helpers', () => {
  it('groups page addresses like API routes', () => {
    expect(routeOf('GET', 'http://x/courses/12?x=1')).toBe('GET /courses/:id');
    expect(routeOf('POST', 'http://x/courses/3/enrol')).toBe('POST /courses/:id/enrol');
    expect(routeOf('GET', 'http://x/')).toBe('GET /');
  });

  it('puts about half the residents on a phone, the young more often, the same way every run', () => {
    const world = new World({ seed: 7, population: 200 });
    const phones = world.residents.filter((r) => deviceFor(r, 7) === 'phone');
    expect(phones.length / world.residents.length).toBeGreaterThan(0.35);
    expect(phones.length / world.residents.length).toBeLessThan(0.7);
    expect(world.residents.map((r) => deviceFor(r, 7))).toEqual(world.residents.map((r) => deviceFor(r, 7)));
    expect(world.residents.every((r) => deviceFor(r, 7, 0) === 'computer')).toBe(true);
  });

  it('writes a browser test from a site map', () => {
    const map: SiteMap = {
      url: 'http://localhost:4200',
      title: 'Demo',
      pages: [{ path: '/', title: 'Home', status: 200, needsLogin: false }],
      forms: [
        { page: '/join', title: 'Join', kind: 'signup', method: 'post', submit: 'Create account', needsLogin: false, fields: [{ key: 'Email', label: 'Email', name: 'email', type: 'email', required: true }, { key: 'Password', label: 'Password', name: 'pw', type: 'password', required: true }] },
        { page: '/login', title: 'Log in', kind: 'login', method: 'post', submit: 'Log in', needsLogin: false, fields: [{ key: 'Email', label: 'Email', name: 'email', type: 'email', required: true }, { key: 'Password', label: 'Password', name: 'pw', type: 'password', required: true }] },
        { page: '/book', title: 'Book a visit', kind: 'other', method: 'post', submit: 'Book', needsLogin: true, fields: [{ key: 'Date', label: 'Date', name: 'd', type: 'date', required: true }, { key: 'Clinic', label: 'Clinic', name: 'c', type: 'select', required: true, options: ['A', 'B'] }] },
      ],
      actions: [{ text: 'Add to basket', pages: ['/p/1', '/p/2'], needsLogin: false }],
      words: ['Bread'],
      loginPage: '/login',
      unlabelled: [],
      problems: [],
      notes: [],
    };
    const text = generateSiteAdapter(map, { id: 'demo', name: 'Demo', url: map.url, kit: 'town-tester', runCommand: 'npx town-tester run' });
    expect(text).toContain('browser: true');
    expect(text).toContain("await a.ui.open('/join')");
    expect(text).toContain("{ Email: a.email, Password: a.password }");
    expect(text).toContain("await openLoggedIn(a, '/book')");
    expect(text).toContain("await a.ui.select('Clinic')");
    expect(text).toContain("Date: inDays(a, a.rng.int(1, 14))");
    expect(text).toContain("name: 'Press \"Add to basket\"'");
    expect(text).toContain("if (!(await a.ui.has('Add to basket')))");
  });
});

let hasBrowser = true;
try {
  const pw = await loadPlaywright();
  await (await pw.chromium.launch()).close();
} catch {
  hasBrowser = false;
}

describe.skipIf(!hasBrowser)('sample website in a real browser, end to end', () => {
  let server: ChildProcess | undefined;
  const port = 4291;
  const url = `http://127.0.0.1:${port}`;
  beforeAll(async () => {
    server = spawn(process.execPath, ['examples/sample-site/server.mjs'], { env: { ...process.env, PORT: String(port) }, stdio: 'pipe' });
    await new Promise<void>((resolve, reject) => {
      server!.stdout!.on('data', (d) => String(d).includes('running') && resolve());
      server!.on('error', reject);
    });
  });
  afterAll(() => server?.kill());

  it('maps the pages and forms, logged in too', async () => {
    const m = await crawlSite(url);
    const kinds = m.forms.map((f) => f.kind);
    expect(kinds).toEqual(expect.arrayContaining(['signup', 'login', 'search', 'other']));
    expect(m.signedUp).toBeDefined();
    expect(m.pages.some((p) => p.path === '/my' && p.needsLogin)).toBe(true);
    const enrol = m.actions.find((a) => a.text === 'Enrol');
    expect(enrol?.pages.length).toBe(6);
    expect(m.problems.join('\n')).toMatch(/timetable answered HTTP 404/);
    expect(m.problems.join('\n')).toMatch(/JavaScript error/);
  }, 60_000);

  it('finds the planted problems by clicking and typing like people', async () => {
    const { report } = await runAdapter(makeSiteAdapter(kit), { days: 1, seed: 42, start: '2027-01-04', url, outDir: mkdtempSync(join(tmpdir(), 'town-')), options: { 'browser-concurrency': '8' }, log: () => {} });
    const text = report.findings.join('\n') + '\n' + report.score.problems.map((p) => p.what).join('\n');
    expect(text).toMatch(/POST \/courses\/:id\/enrol/);
    expect(text).toMatch(/\/timetable/);
    expect(text).toMatch(/JavaScript error/);
    expect(text).toMatch(/hidden on a phone screen/);
    const sections = report.adapter.sections.map((s) => s.title);
    expect(sections).toContain('In the browser');
    expect(sections).toContain('What people saw when they got stuck');
    expect(report.api.calls).toBeGreaterThan(50);
  }, 240_000);
});
