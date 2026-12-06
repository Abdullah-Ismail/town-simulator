/**
 * MCP server: lets any AI tool that speaks the Model Context Protocol (Claude,
 * ChatGPT, Gemini, Cursor, VS Code, Windsurf...) use the town tester.
 *
 *   npx town-tester mcp        (stdio)
 *
 * Tools: detect_api, create_test, run_test, read_report, list_town_profiles, guide.
 * Nothing is written to stdout except protocol messages.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { PROFILES } from '../sim/profiles';
import { DEFAULT_TEST, detect, explainReport, init, ROOT, run } from './tester';
import type { RunReport } from '../integration/report';
import { ideasMarkdown } from '../integration/ideas';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const fail = (e: unknown) => ({ content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }], isError: true });

function reportDigest(r: RunReport): object {
  return {
    score: r.score.score,
    grade: r.score.grade,
    heldDownBecause: r.score.cappedBy,
    fixFirst: r.score.problems.map((p) => p.what),
    findings: r.findings,
    hints: explainReport(r),
    tasks: r.adapter.tasks,
    // Steps to reproduce each problem (screenshots are in the HTML report and next to the .bugs.md file).
    bugs: (r.adapter.bugs ?? []).map(({ screenshot: _s, ...b }) => b),
    // What residents wished for, most asked first (the resident_ideas tool gives the full brief).
    ideas: (r.adapter.ideas ?? []).slice(0, 10).map(({ residentIds: _r, key: _k, ...i }) => i),
    api: { calls: r.api.calls, errors: r.api.errors, routes: r.api.byRoute.slice(0, 20) },
    fingerprint: r.fingerprint,
    repeat: r.run.repeatCommand,
  };
}

export function createServer(): McpServer {
  const server = new McpServer({ name: 'town-tester', version: '0.4.0' });
  const inApp = (app: string | undefined, file: string | undefined) => resolve(app ?? '.', file ?? DEFAULT_TEST);

  server.registerTool(
    'detect_api',
    {
      title: 'Find an app\'s API',
      description:
        'Look for the API of a web app: first an OpenAPI/Swagger document on the running app, then one in its folder, then routes in its code (Next.js, Express, Fastify, NestJS, FastAPI, Flask...). When there is no API (or browser is true) it visits the running site in a real browser instead and maps its pages, forms and buttons (needs Playwright). Returns what a first test would use. Writes nothing and creates no accounts.',
      inputSchema: {
        url: z.string().optional().describe('Where the app runs, e.g. http://localhost:3000'),
        app_dir: z.string().optional().describe('The app\'s source folder (default: current folder)'),
        browser: z.boolean().optional().describe('Look at the web pages in a browser even if an API is found'),
      },
    },
    async ({ url, app_dir, browser }) => {
      try {
        const d = await detect({ url, app: app_dir ?? '.', browser: browser ? true : undefined, signUp: false });
        const details = d.site
          ? { pages: d.site.pages, forms: d.site.forms.map((f) => ({ page: f.page, kind: f.kind, fields: f.fields.map((x) => `${x.key} (${x.type})`), submit: f.submit, membersOnly: f.needsLogin })), buttons: d.site.actions }
          : { endpoints: d.discovery.endpoints.map((e) => `${e.method} ${d.discovery.basePath}${e.path}`), auth: d.discovery.auth };
        return text(d.summary.join('\n') + '\n\n' + JSON.stringify(details, null, 2));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'create_test',
    {
      title: 'Write a first town test',
      description: `Find the app's API and write a first test file (journeys: sign up, log in, browse, open one item, create something) to <app_dir>/${DEFAULT_TEST}. With no API (or browser: true) it explores the running site in a real browser and writes a browser test instead: residents click links and buttons by their text and fill forms by their labels, about half on a phone (needs Playwright: npm i -D playwright && npx playwright install chromium). Exploring signs up one test account. Returns the file. Edit it afterwards to add the journeys real users do. Does not overwrite an existing file unless force is true.`,
      inputSchema: {
        url: z.string().optional().describe('Where the app runs (default http://localhost:3000)'),
        app_dir: z.string().optional().describe('The app\'s source folder (default: current folder)'),
        name: z.string().optional().describe('App name for the report'),
        force: z.boolean().optional().describe('Overwrite an existing test file'),
        browser: z.boolean().optional().describe('Write a browser test (through the web pages) even if an API is found; false = never use the browser'),
      },
    },
    async ({ url, app_dir, name, force, browser }) => {
      try {
        const r = await init({ url, app: app_dir, name, force, browser });
        const note = r.written ? `Wrote ${r.file}.` : `${r.file} already exists and was left alone (pass force to rewrite).`;
        return text(`${r.summary.join('\n')}\n\n${note}\nRun it with the run_test tool (the app must be running).\n\n${readFileSync(r.file, 'utf8')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'run_test',
    {
      title: 'Run the town against the app',
      description: 'About 100 simulated residents use the running app over several simulated days, following the journeys in the test file (over its API, or in a real browser for browser tests). Returns a score out of 100, what to fix first, plain-language findings and hints, and the path of the HTML report. The app must be running.',
      inputSchema: {
        app_dir: z.string().optional().describe('The app\'s folder (default: current folder)'),
        test_file: z.string().optional().describe(`Test file, relative to app_dir (default ${DEFAULT_TEST})`),
        url: z.string().optional().describe('Where the app runs (default: the test file\'s defaultUrl)'),
        days: z.number().int().min(1).max(30).optional().describe('Simulated days (default 3)'),
        profile: z.string().optional().describe('Town profile: generic (default), iraq, erbil, turkey, or a path to a profile file'),
        scenario: z.string().optional().describe('Stress: rush, holiday, exam-week, load-10x, bad-internet (comma-separated)'),
        seed: z.number().int().optional().describe('Same seed, same town (default 42)'),
        ideas: z.enum(['notes', 'ai', 'off']).optional().describe('Resident ideas: notes (default, free, from where residents got stuck), ai (a few residents also think it through with Claude; needs ANTHROPIC_API_KEY and costs API credits), off'),
      },
    },
    async ({ app_dir, test_file, url, days, profile, scenario, seed, ideas }) => {
      try {
        const r = await run({ file: inApp(app_dir, test_file), url, days, profile, scenario, seed, ideas, quiet: true, out: resolve(app_dir ?? '.', 'town-test/results') });
        return text(`${r.summary.join('\n')}\n\nDetails (JSON report: ${r.files.json}):\n${JSON.stringify(reportDigest(r.report), null, 2)}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'read_report',
    {
      title: 'Read a town test report',
      description: 'Summarise a finished run from its JSON report (score, problems, findings, per-journey results, failing routes, and bug reports with the exact steps and requests that failed).',
      inputSchema: { json_file: z.string().describe('Path of the .json report written by run_test') },
    },
    async ({ json_file }) => {
      try {
        if (!existsSync(json_file)) return fail(`No report at ${json_file}.`);
        return text(JSON.stringify(reportDigest(JSON.parse(readFileSync(json_file, 'utf8')) as RunReport), null, 2));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'resident_ideas',
    {
      title: 'What residents wished the app did',
      description:
        'The improvement ideas from a finished run, ranked by how many residents raised each one, with their words, who they were and the evidence (steps, errors, bug report numbers). Use it after run_test: read the app\'s code, then turn the top ideas into a plan for each (files to change, steps, how to test, size), most votes first, and offer to build the best one.',
      inputSchema: { json_file: z.string().describe('Path of the .json report written by run_test') },
    },
    async ({ json_file }) => {
      try {
        if (!existsSync(json_file)) return fail(`No report at ${json_file}.`);
        return text(ideasMarkdown(JSON.parse(readFileSync(json_file, 'utf8')) as RunReport));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'list_town_profiles',
    {
      title: 'List town profiles',
      description: 'Town profiles make the residents live like people in a real place (week, hours, ages, income, languages, internet use). generic is the default.',
      inputSchema: {},
    },
    async () => text(Object.values(PROFILES).map((p) => `${p.id}: ${p.name}. ${p.description}`).join('\n') + '\n\nTo add your own place: npx town-tester new-profile --name "Your place", then pass profile: "<path to the file>".'),
  );

  server.registerTool(
    'guide',
    {
      title: 'How to write journeys',
      description: 'The instructions for writing and fixing town tests (journeys, steps, browser steps with a.ui, user groups, realistic behaviour, stress). Read before editing a test file.',
      inputSchema: {},
    },
    async () => text(readFileSync(resolve(ROOT, 'AGENTS.md'), 'utf8')),
  );

  return server;
}

export async function startMcp(): Promise<void> {
  // Anything printed by mistake would break the protocol; send it to stderr.
  console.log = (...a: unknown[]) => console.error(...a);
  const server = createServer();
  await server.connect(new StdioServerTransport());
}
