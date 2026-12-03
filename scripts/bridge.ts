/**
 * Run the town against a live app through one of its adapters.
 *
 *   npm run bridge -- --adapter ehealth --days 7 --seed 42 [--url http://localhost:3000] [--profile iraq]
 *   npm run bridge -- --list
 *
 * Any other `--name value` pairs are passed to the adapter.
 * Writes results/<adapter>-<time>.html and .json.
 */
import { ADAPTERS } from '../src/adapters';
import { runAdapter } from '../src/integration/runner';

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

if (args.list || !args.adapter) {
  console.log('Adapters:');
  for (const [id, make] of Object.entries(ADAPTERS)) {
    const a = make();
    console.log(`  ${id.padEnd(10)} ${a.name}: ${a.description} (default ${a.defaultUrl})`);
  }
  console.log('\nUsage: npm run bridge -- --adapter <id> [--days 7] [--seed 42] [--url <base url>] [--profile generic|iraq]');
  process.exit(args.adapter ? 0 : args.list ? 0 : 1);
}

const make = ADAPTERS[args.adapter];
if (!make) {
  console.error(`Unknown adapter "${args.adapter}". Try --list.`);
  process.exit(1);
}

const { adapter: _a, days, seed, url, out, profile, ...rest } = args;
runAdapter(make(), { days: Number(days ?? 7), seed: Number(seed ?? 42), profile, url, outDir: out, options: rest })
  .then(({ report, files }) => {
    console.log('\nWhat stood out:');
    for (const f of report.findings) console.log(`  - ${f}`);
    console.log(`\nReport: ${files[0]}`);
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
