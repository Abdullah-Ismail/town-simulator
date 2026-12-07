/**
 * town-tester: test any web app with a town of simulated people.
 *
 *   npx town-tester init [--url http://localhost:3000] [--app .]     find the API (or the web pages), write town-test/adapter.ts
 *   npx town-tester run [file] [--days 3] [--url ...] [--profile ...]  run it (headless) and write a report
 *   npx town-tester watch [file.replay.json]                       watch a finished run in the 2.5D town
 *   npx town-tester detect [--url ...] [--app .]                    only show what was found
 *   npx town-tester compare before.json after.json                  what got better or worse
 *   npx town-tester new-profile --name "Lagos, Nigeria"             a town for your own country or city
 *   npx town-tester mcp                                              MCP server for AI tools (stdio)
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { detect, init, ROOT, run } from '../src/cli/tester';
import { watch } from '../src/cli/watch';
import { prFromEnv, upsertComment, writeWorkflow, WORKFLOW_FILE } from '../src/cli/github';
import { reportMarkdown } from '../src/integration/markdown';
import { bugMarkdown } from '../src/integration/bugs';
import { ideasMarkdown } from '../src/integration/ideas';
import type { RunReport } from '../src/integration/report';

/** The newest replay file in a results folder. */
const newestReplay = (dir: string) => newest(dir, (f) => f.endsWith('.replay.json'));
/** The newest JSON report in a results folder. */
const newestReport = (dir: string) => newest(dir, (f) => f.endsWith('.json') && !f.endsWith('.replay.json'));
function newest(dir: string, pick: (f: string) => boolean): string | undefined {
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir)
    .filter(pick)
    .map((f) => join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

const [cmd, ...rest] = process.argv.slice(2);
const args: Record<string, string> = {};
const positional: string[] = [];
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (!a.startsWith('--')) {
    positional.push(a);
    continue;
  }
  const next = rest[i + 1];
  if (next === undefined || next.startsWith('--')) args[a.slice(2)] = 'true';
  else {
    args[a.slice(2)] = next;
    i++;
  }
}

const HELP = `town-tester: test any web app with a town of simulated people.

  town-tester init     [--url http://localhost:3000] [--app .] [--name "My app"] [--force] [--no-probe]
                       [--browser | --no-browser]
                       Finds your app's API (OpenAPI document or the code) and writes a
                       first test to town-test/adapter.ts. Start your app first: when the
                       API has no document, it tries common request bodies on the running
                       app (one test account, a few test items), so use a dev copy.
                       No API, or --browser: it visits the site in a real browser instead,
                       maps its pages and forms, and writes a browser test (residents
                       click and type like people). Needs Playwright:
                       npm i -D playwright && npx playwright install chromium
  town-tester run      [town-test/adapter.ts] [--days 3] [--url ...] [--profile generic]
                       [--scenario rush|holiday|exam-week|load-10x|bad-internet] [--seed 42]
                       [--headed]  (browser tests: show the browser window)
                       [--browser-concurrency 4] (browser tests: tabs at once)
                       [--watch]   (afterwards, open the 2.5D town and play the run back)
                       Runs the town against your app and writes an HTML report with a score.
                       Runs are headless (no window) by default, so they work on servers and CI.
                       [--markdown summary.md] (a short summary for a pull request comment)
                       [--min-score 70] (exit with an error below this score, to fail CI)
                       [--compare-to before.json] (show the score change in the summary)
                       [--ideas ai] (a few residents also think the app through with Claude and
                       give ideas in their own voice; needs ANTHROPIC_API_KEY. Without it the
                       ideas come free from the residents' notes.) [--ideas off]
  town-tester watch    [town-test/results/<run>.replay.json] [--port 4173] [--no-open]
                       Opens the 2.5D town in your browser and plays a finished run back.
                       With no file, plays the newest run.
  town-tester detect   [--url ...] [--app .] [--browser]
                                                    Shows what init would find, writes nothing.
  town-tester ci       [--start "npm start"] [--url ...] [--test town-test/adapter.ts] [--force]
                       Writes ${WORKFLOW_FILE}: every pull request gets a town test
                       and a comment with the score (GitHub Actions).
  town-tester comment  summary.md               Post or update the summary on the pull request
                                                (inside GitHub Actions, with GITHUB_TOKEN).
  town-tester ideas    [report.json]              What residents wished the app did, ranked by how
                                                many asked, as a brief for your AI assistant.
  town-tester bugs     [report.json] [--n 1]       List the bugs of a run, or print one as an issue
                                                (steps to reproduce, the failing request, a curl
                                                command). Every run also writes <name>.bugs.md.
  town-tester compare  before.json after.json      What got better or worse between two runs.
  town-tester new-profile --name "Lagos, Nigeria"  Make the town like your own country or city.
  town-tester mcp                                   Start the MCP server (for Claude, ChatGPT,
                                                    Gemini, Cursor and other AI tools).

Docs: https://github.com/Abdullah-Ismail/town-simulator`;

/** Run one of the other scripts in this process, with its own arguments. */
const script = async (name: string, argv: string[]) => {
  const file = resolve(ROOT, 'scripts', name);
  process.argv = [process.argv[0], file, ...argv];
  await import(pathToFileURL(file).href);
};

async function main() {
  switch (cmd) {
    case 'detect': {
      const d = await detect({ url: args.url, app: args.app ?? '.', browser: args.browser === 'true' ? true : undefined, signUp: false });
      console.log(d.summary.join('\n'));
      if (args.json) console.log(JSON.stringify(d, null, 2));
      return;
    }
    case 'init': {
      const r = await init({ url: args.url, app: args.app, name: args.name, out: args.out, force: args.force === 'true', probe: args['no-probe'] !== 'true', browser: args.browser === 'true' ? true : args['no-browser'] === 'true' ? false : undefined });
      console.log(r.summary.join('\n'));
      if (!r.written) {
        console.log(`\n${r.file} already exists, so it was left alone. Pass --force to write a fresh one.`);
        return;
      }
      console.log(`\nWrote ${r.file}`);
      console.log(`Next: start your app, then run:\n  ${r.runCommand}`);
      return;
    }
    case 'run': {
      const r = await run({
        file: positional[0] ?? args.file,
        url: args.url,
        days: args.days ? Number(args.days) : undefined,
        seed: args.seed ? Number(args.seed) : undefined,
        profile: args.profile,
        scenario: args.scenario,
        out: args.out,
        start: args.start,
        strictOrder: args['strict-order'] === 'true',
        headed: args.headed === 'true',
        // Browser tabs at once (documented in AGENTS.md; it used to be ignored here).
        options: args['browser-concurrency'] ? { 'browser-concurrency': args['browser-concurrency'] } : undefined,
        ideas: args.ideas === 'ai' || args.ideas === 'off' ? args.ideas : undefined,
        ideasModel: args['ideas-model'],
        ideasResidents: args['ideas-residents'] ? Number(args['ideas-residents']) : undefined,
      });
      console.log('\n' + r.summary.join('\n'));
      // Markdown for a pull request comment; on GitHub Actions also the job summary and outputs.
      const before = args['compare-to'] ? (JSON.parse(readFileSync(args['compare-to'], 'utf8')) as RunReport) : undefined;
      const md = reportMarkdown(r.report, { before, reportUrl: process.env.TOWN_TESTER_REPORT_URL });
      if (args.markdown) {
        writeFileSync(args.markdown, md);
        console.log(`Summary for a pull request: ${args.markdown}`);
      }
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
      if (process.env.GITHUB_OUTPUT)
        appendFileSync(process.env.GITHUB_OUTPUT, `score=${r.report.score.score}\ngrade=${r.report.score.grade}\nreport=${r.files.html}\njson=${r.files.json}\n`);
      const min = args['min-score'] ? Number(args['min-score']) : 0;
      if (min && r.report.score.score < min) {
        console.error(`\nScore ${r.report.score.score} is below the minimum of ${min}.`);
        process.exitCode = 1;
      }
      if (args.watch === 'true' && r.files.replay) await watch(r.files.replay, { port: args.port ? Number(args.port) : undefined, open: args['no-open'] !== 'true' });
      else if (r.files.replay) console.log(`Watch it in the town: npx town-tester watch "${r.files.replay.replace(/\\/g, '/')}"`);
      return;
    }
    case 'watch': {
      const file = positional[0] ?? args.file ?? newestReplay(resolve(args.out ?? 'town-test/results'));
      if (!file) throw new Error('No replay file found. Run a test first (npx town-tester run), or pass the path to a .replay.json file.');
      await watch(file, { port: args.port ? Number(args.port) : undefined, open: args['no-open'] !== 'true' });
      return;
    }
    case 'comment': {
      const file = positional[0] ?? args.file;
      if (!file) throw new Error('Pass the Markdown file to post, for example: town-tester comment town-test.md (made by run --markdown town-test.md).');
      const target = prFromEnv();
      if (!target) {
        console.log('Not on a pull request (or no GITHUB_TOKEN), so no comment was posted.');
        return;
      }
      const c = await upsertComment(readFileSync(file, 'utf8'), target);
      console.log(`${c.updated ? 'Updated' : 'Posted'} the town test comment: ${c.url}`);
      return;
    }
    case 'ci': {
      const w = writeWorkflow({ app: args.app, start: args.start, url: args.url, test: args.test, force: args.force === 'true' });
      if (!w.written) console.log(`${w.file} already exists, so it was left alone. Pass --force to write a fresh one.`);
      else console.log(`Wrote ${w.file}\nCheck the "start" and "url" lines (and add a database service if your app needs one), then commit it. Every pull request will get a town test and a score comment.`);
      return;
    }
    case 'ideas': {
      const file = positional[0] ?? args.file ?? newestReport(resolve(args.out ?? 'town-test/results'));
      if (!file) throw new Error('No report found. Run a test first (npx town-tester run), or pass the path to its .json report.');
      const report = JSON.parse(readFileSync(file, 'utf8')) as RunReport;
      console.log(ideasMarkdown(report));
      return;
    }
    case 'bugs': {
      const file = positional[0] ?? args.file ?? newestReport(resolve(args.out ?? 'town-test/results'));
      if (!file) throw new Error('No report found. Run a test first (npx town-tester run), or pass the path to its .json report.');
      const report = JSON.parse(readFileSync(file, 'utf8')) as RunReport;
      const bugs = report.adapter.bugs ?? [];
      if (!bugs.length) {
        console.log(`No bugs in ${file}: every journey worked.`);
        return;
      }
      if (args.n) {
        const b = bugs[Number(args.n) - 1];
        if (!b) throw new Error(`There are ${bugs.length} bugs; pick --n 1 to ${bugs.length}.`);
        console.log(bugMarkdown(b, report));
        return;
      }
      console.log(`${bugs.length} bug${bugs.length === 1 ? '' : 's'} in ${file}:`);
      bugs.forEach((b, i) => console.log(`  ${i + 1}. ${b.title} (${b.count} of ${b.tries} tries)`));
      console.log('\nShow one as an issue: town-tester bugs --n 1   (all of them, with screenshots, are in the .bugs.md file next to the report)');
      return;
    }
    case 'compare':
      return script('compare.ts', rest);
    case 'new-profile':
      return script('new-profile.ts', rest);
    case 'mcp': {
      const { startMcp } = await import('../src/cli/mcp');
      await startMcp();
      return;
    }
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return;
    default:
      console.error(`Unknown command "${cmd}".\n\n${HELP}`);
      process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
