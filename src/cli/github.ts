/**
 * GitHub helpers for CI: post (or update) the town test summary as a pull
 * request comment, and write a starter workflow. Node only; uses the
 * GITHUB_TOKEN that every Actions job has, nothing else.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { COMMENT_MARKER } from '../integration/markdown';
import { ROOT } from './tester';

type Fetch = typeof fetch;

export interface CommentTarget {
  repo: string;
  pr: number;
  token: string;
  api: string;
}

/** Work out which pull request this Actions job is for. Undefined when not on a pull request. */
export function prFromEnv(env: NodeJS.ProcessEnv = process.env): CommentTarget | undefined {
  const token = env.GITHUB_TOKEN ?? env.GH_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  if (!token || !repo) return undefined;
  let pr = Number(env.TOWN_TESTER_PR ?? 0);
  if (!pr && env.GITHUB_EVENT_PATH && existsSync(env.GITHUB_EVENT_PATH)) {
    try {
      const ev = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) as { pull_request?: { number?: number }; issue?: { number?: number; pull_request?: unknown } };
      pr = ev.pull_request?.number ?? (ev.issue?.pull_request ? ev.issue.number ?? 0 : 0);
    } catch {
      // not JSON
    }
  }
  if (!pr) return undefined;
  return { repo, pr, token, api: (env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/$/, '') };
}

/** Post the summary on the pull request, replacing this tool's earlier comment if there is one. */
export async function upsertComment(body: string, t: CommentTarget, f: Fetch = fetch): Promise<{ url: string; updated: boolean }> {
  const headers = { authorization: `Bearer ${t.token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'town-tester' };
  const text = body.includes(COMMENT_MARKER) ? body : `${COMMENT_MARKER}\n${body}`;
  let existing: { id: number } | undefined;
  for (let page = 1; page <= 10 && !existing; page++) {
    const res = await f(`${t.api}/repos/${t.repo}/issues/${t.pr}/comments?per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error(await explain(res, 'read the pull request comments'));
    const list = (await res.json()) as { id: number; body?: string }[];
    existing = list.find((c) => c.body?.includes(COMMENT_MARKER));
    if (list.length < 100) break;
  }
  const res = existing
    ? await f(`${t.api}/repos/${t.repo}/issues/comments/${existing.id}`, { method: 'PATCH', headers, body: JSON.stringify({ body: text }) })
    : await f(`${t.api}/repos/${t.repo}/issues/${t.pr}/comments`, { method: 'POST', headers, body: JSON.stringify({ body: text }) });
  if (!res.ok) throw new Error(await explain(res, 'post the comment'));
  const json = (await res.json()) as { html_url: string };
  return { url: json.html_url, updated: !!existing };
}

async function explain(res: Response, what: string): Promise<string> {
  const detail = (await res.text().catch(() => '')).slice(0, 200);
  if (res.status === 403 || res.status === 404)
    return `GitHub refused to ${what} (${res.status}). Give the job permission to write pull request comments:\n  permissions:\n    pull-requests: write\nPull requests from forks get a read-only token, so the summary is shown in the job summary instead.\n(${detail})`;
  return `GitHub could not ${what} (${res.status}): ${detail}`;
}

export const WORKFLOW_FILE = '.github/workflows/town-test.yml';

/** Write the starter workflow into an app's repo. Never overwrites unless `force`. */
export function writeWorkflow(opts: { app?: string; start?: string; url?: string; test?: string; force?: boolean }): { file: string; written: boolean } {
  const app = resolve(opts.app ?? '.');
  const file = resolve(app, WORKFLOW_FILE);
  if (existsSync(file) && !opts.force) return { file, written: false };
  let text = readFileSync(resolve(ROOT, 'templates/github-workflow.yml'), 'utf8');
  let start = opts.start;
  if (!start) {
    try {
      const pkg = JSON.parse(readFileSync(resolve(app, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
      start = pkg.scripts?.start ? 'npm start' : pkg.scripts?.dev ? 'npm run dev' : undefined;
    } catch {
      // not a Node app
    }
  }
  text = text
    .replace('__START__', start ?? 'npm start')
    .replace('__URL__', opts.url ?? 'http://localhost:3000')
    .replace('__TEST__', opts.test ?? 'town-test/adapter.ts');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return { file, written: true };
}
