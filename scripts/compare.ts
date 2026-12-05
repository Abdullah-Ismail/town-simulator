/**
 * Before/after: compare two run reports (the .json files the bridge writes).
 *
 *   npm run compare -- results/shop-old.json results/shop-new.json [--labels "v1.2,v1.3"] [--out results]
 *
 * Writes <out>/compare-<time>.html and prints what got better or worse.
 * For a fair comparison both runs should use the same --seed, --days,
 * --start and --profile, and --strict-order (the bridge prints the command).
 * Shortcut: `npm run bridge -- ... --compare-to <before.json>` runs and compares in one go.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareHtml, compareReports } from '../src/integration/compare';
import type { RunReport } from '../src/integration/report';

const files: string[] = [];
const args: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[++i] ?? '';
  else files.push(a);
}
if (files.length !== 2) {
  console.log('Usage: npm run compare -- <before.json> <after.json> [--labels "Before,After"] [--out results]');
  process.exit(1);
}
const load = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as RunReport;
const labels = (args.labels?.split(',').map((s) => s.trim()) ?? ['Before', 'After']) as [string, string];
try {
  const before = load(files[0]);
  const c = compareReports(before, load(files[1]), labels);
  const outDir = args.out ?? 'results';
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `compare-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.html`);
  writeFileSync(file, compareHtml(c, before.run.adapterName));
  console.log('What changed:');
  for (const s of c.summary) console.log(`  - ${s}`);
  console.log(`\nComparison: ${file}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
