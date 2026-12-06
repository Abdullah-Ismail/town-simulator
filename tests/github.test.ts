import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prFromEnv, upsertComment, writeWorkflow } from '../src/cli/github';
import type { TaskResult } from '../src/integration/adapter';
import { COMMENT_MARKER, reportMarkdown } from '../src/integration/markdown';
import type { RunReport } from '../src/integration/report';
import { scoreRun } from '../src/integration/score';

const report = (tasks: TaskResult[]): RunReport =>
  ({
    run: { adapter: 'shop', adapterName: 'Shop', days: 2, seed: 42, profile: 'generic', profileName: 'Generic town', baseUrl: 'x', baseDate: '2027-01-04T00:00:00.000Z', start: '2027-01-04', strictOrder: false, residents: 100, eligible: 70, appUsers: 40, wallSeconds: 1, repeatCommand: 'npx town-tester run --seed 42' },
    fingerprint: 'aaaa-bbbb',
    score: scoreRun(tasks, []),
    findings: ['Checkout failed for 5 people.'],
    outcomes: {} as RunReport['outcomes'],
    api: { calls: 90, errors: 5, byRoute: [] },
    adapter: { findings: [], sections: [], data: null, tasks },
  }) as RunReport;

describe('pull request summary', () => {
  const r = report([
    { name: 'Sign up', tried: 40, finished: 40 },
    { name: 'Checkout | pay', tried: 20, finished: 15, stuckAt: 'Pay', topError: 'HTTP 500', failures: [{ step: 'Pay', count: 5, error: 'HTTP 500' }] },
  ]);

  it('leads with the score, then what to fix and a task table', () => {
    const md = reportMarkdown(r, { reportUrl: 'https://example.test/run/1' });
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md).toMatch(new RegExp(`## .* Town test: Shop: ${r.score.score}/100, ${r.score.grade}`));
    expect(md).toContain('### Fix these first');
    expect(md).toContain('| Checkout \\| pay | 75% | 20 | Pay: HTTP 500 |');
    expect(md).toContain('[Full report and replay](https://example.test/run/1)');
    expect(md).toContain('`npx town-tester run --seed 42`');
  });

  it('shows the change from the base branch', () => {
    const before = report([{ name: 'Sign up', tried: 40, finished: 40 }]);
    expect(reportMarkdown(r, { before })).toMatch(/\(-\d+ since the base branch\)/);
  });
});

describe('pull request comment', () => {
  const env = (event: object) => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-'));
    const path = join(dir, 'event.json');
    writeFileSync(path, JSON.stringify(event));
    return { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'me/app', GITHUB_EVENT_PATH: path };
  };

  it('finds the pull request from the Actions event, and nothing off a pull request', () => {
    expect(prFromEnv(env({ pull_request: { number: 7 } }))).toMatchObject({ repo: 'me/app', pr: 7, api: 'https://api.github.com' });
    expect(prFromEnv(env({ ref: 'refs/heads/main' }))).toBeUndefined();
    expect(prFromEnv({ GITHUB_REPOSITORY: 'me/app' })).toBeUndefined();
  });

  it('posts a new comment, then updates the same one on the next push', async () => {
    const comments: { id: number; body: string }[] = [{ id: 1, body: 'Looks good' }];
    const calls: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url.replace('https://api.github.com', '')}`);
      if (!init?.method) return new Response(JSON.stringify(comments));
      const body = JSON.parse(String(init.body)).body as string;
      if (init.method === 'POST') comments.push({ id: 2, body });
      else comments.find((c) => c.id === 2)!.body = body;
      return new Response(JSON.stringify({ html_url: 'https://github.com/me/app/pull/7#issuecomment-2' }));
    }) as typeof fetch;
    const t = { repo: 'me/app', pr: 7, token: 't', api: 'https://api.github.com' };
    expect(await upsertComment('Score 80', t, f)).toMatchObject({ updated: false });
    expect(await upsertComment('Score 90', t, f)).toMatchObject({ updated: true });
    expect(comments).toHaveLength(2);
    expect(comments[1].body).toContain('Score 90');
    expect(calls).toContain('PATCH /repos/me/app/issues/comments/2');
  });

  it('explains a refused token in plain words', async () => {
    const f = (async () => new Response('Resource not accessible by integration', { status: 403 })) as unknown as typeof fetch;
    await expect(upsertComment('x', { repo: 'me/app', pr: 7, token: 't', api: 'https://api.github.com' }, f)).rejects.toThrow(/pull-requests: write/);
  });
});

describe('starter workflow', () => {
  it('fills in the start command from package.json and never overwrites', () => {
    const app = mkdtempSync(join(tmpdir(), 'app-'));
    writeFileSync(join(app, 'package.json'), JSON.stringify({ scripts: { dev: 'next dev' } }));
    const w = writeWorkflow({ app, url: 'http://localhost:4000' });
    expect(w.written).toBe(true);
    const text = readFileSync(w.file, 'utf8');
    expect(text).toContain('start: npm run dev');
    expect(text).toContain('url: http://localhost:4000');
    expect(text).toContain('uses: Abdullah-Ismail/town-simulator@');
    expect(text).not.toContain('__');
    expect(writeWorkflow({ app }).written).toBe(false);
    expect(existsSync(join(app, '.github/workflows/town-test.yml'))).toBe(true);
  });
});
