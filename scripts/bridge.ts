/**
 * Run the town against a live app through one of its adapters.
 *
 *   npm run bridge -- --adapter ehealth --days 7 --seed 42 [--url http://localhost:3000] [--profile iraq]
 *   npm run bridge -- --adapter-file ../my-app/town-test/adapter.ts --days 7
 *   npm run bridge -- --list
 *
 * Repeatable runs: the same --seed and --start (day 1 on the app's calendar,
 * default tomorrow) give the same town. --strict-order also sends requests one
 * at a time so the app sees them in exactly the same order. The report ends
 * with a result fingerprint and the command that repeats the run.
 *
 * --adapter-file loads an adapter kept outside this repo (for example in the
 * app's own folder). Its default export is an AppAdapter, or a function that
 * receives the tester kit ({ defineAppTest, htmlTable, ... }) and returns one.
 *
 * Any other `--name value` pairs are passed to the adapter.
 * Writes results/<adapter>-<time>.html and .json.
 */
import { loadProfile } from '../src/integration/loadProfile';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compareHtml, compareReports } from '../src/integration/compare';
import { pathToFileURL } from 'node:url';
import { ADAPTERS } from '../src/adapters';
import type { AppAdapter } from '../src/integration/adapter';
import { kit } from '../src/integration/journeys';
import { runAdapter } from '../src/integration/runner';
import { watch } from '../src/cli/watch';

const args: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith('--')) args[a.slice(2)] = 'true';
  else {
    args[a.slice(2)] = next;
    i++;
  }
}

if (args.list || (!args.adapter && !args['adapter-file'])) {
  console.log('Adapters:');
  for (const [id, make] of Object.entries(ADAPTERS)) {
    const a = make();
    console.log(`  ${id.padEnd(10)} ${a.name}: ${a.description} (default ${a.defaultUrl})`);
  }
  console.log('\nUsage: npm run bridge -- --adapter <id> | --adapter-file <path> [--days 7] [--seed 42] [--url <base url>] [--profile generic|iraq|erbil|turkey|./my-town.ts] [--start YYYY-MM-DD] [--strict-order] [--compare-to <before.json>] [--scenario rush|holiday|exam-week|load-10x|bad-internet[,...]] [--stress-day N] [--out <folder>] [--watch]');
  process.exit(args.list ? 0 : 1);
}

async function loadAdapter(): Promise<AppAdapter> {
  if (args['adapter-file']) {
    const mod = await import(pathToFileURL(resolve(args['adapter-file'])).href);
    const exp = mod.default?.default ?? mod.default ?? mod.adapter;
    const adapter = typeof exp === 'function' ? await exp(kit) : exp;
    if (!adapter || typeof adapter.plugin !== 'function') throw new Error(`${args['adapter-file']} must export default an adapter, or a function (kit) => adapter.`);
    return adapter;
  }
  const make = ADAPTERS[args.adapter];
  if (!make) throw new Error(`Unknown adapter "${args.adapter}". Try --list.`);
  return make();
}

const { adapter: _a, 'adapter-file': adapterFile, days, seed, url, out, profile, start, 'strict-order': strict, 'compare-to': compareTo, scenario, 'stress-day': stressDay, watch: watchFlag, port, 'no-open': noOpen, ideas, 'ideas-model': ideasModel, 'ideas-residents': ideasResidents, ...rest } = args;
Promise.all([loadAdapter(), profile ? loadProfile(profile) : undefined])
  .then(([adapter, p]) => runAdapter(adapter, { days: Number(days ?? 7), seed: Number(seed ?? 42), profile: p?.id, url, start, strictOrder: strict === 'true', scenario, stressDay: stressDay ? Number(stressDay) : undefined, adapterFile, outDir: out, ideas: ideas === 'ai' || ideas === 'off' ? ideas : undefined, ideasModel, ideasResidents: ideasResidents ? Number(ideasResidents) : undefined, options: rest }))
  .then(async ({ report, files }) => {
    console.log(`\nScore: ${report.score.score}/100 (${report.score.grade})${report.score.cappedBy ? `, held down because ${report.score.cappedBy}` : ''}\n  ` + report.score.parts.map((p) => `${p.name} ${p.score}`).join(', '));
    if (report.score.problems.length) {
      console.log('Fix these first:');
      report.score.problems.forEach((p, i) => console.log(`  ${i + 1}. ${p.what}`));
    }
    console.log('\nWhat stood out:');
    for (const f of report.findings) console.log(`  - ${f}`);
    console.log(`\nResult fingerprint: ${report.fingerprint}`);
    console.log(`Repeat this run:    ${report.run.repeatCommand}`);
    console.log(`\nReport: ${files[0]}`);
    if (watchFlag !== 'true') console.log(`Watch it in the town: add --watch next time, or npx town-tester watch "${files[2].replace(/\\/g, '/')}"`);
    if (compareTo) {
      const before = JSON.parse(readFileSync(compareTo, 'utf8'));
      const c = compareReports(before, report);
      const file = files[0].replace(/\.html$/, '-compare.html');
      writeFileSync(file, compareHtml(c, report.run.adapterName));
      console.log(`\nCompared with ${compareTo}:`);
      for (const s of c.summary) console.log(`  - ${s}`);
      console.log(`Comparison: ${file}`);
    }
    if (watchFlag === 'true') await watch(files[2], { port: port ? Number(port) : undefined, open: noOpen !== 'true' });
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
