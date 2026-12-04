/**
 * Write a starter adapter for an app, ready to edit.
 *
 *   npm run new-test -- --app ../my-app --name "My app" [--id myapp] [--url http://localhost:3000] [--out town-test/adapter.ts]
 *
 * Creates <app>/town-test/adapter.ts (journeys to fill in) and prints the
 * command that runs it. Refuses to overwrite an existing file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

if (!args.app) {
  console.error('Usage: npm run new-test -- --app <path to the app> --name "App name" [--id id] [--url http://localhost:3000] [--out town-test/adapter.ts]');
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = resolve(args.app);
const name = args.name ?? 'My app';
const id = (args.id ?? name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app';
const file = resolve(appDir, args.out ?? 'town-test/adapter.ts');
if (existsSync(file)) {
  console.error(`${file} already exists; edit it instead, or pass --out <other file>.`);
  process.exit(1);
}
let kitPath = relative(dirname(file), resolve(root, 'src/integration/journeys')).replace(/\\/g, '/');
if (!kitPath.startsWith('.')) kitPath = './' + kitPath;
const text = readFileSync(resolve(root, 'templates/adapter.ts.txt'), 'utf8')
  .replaceAll('__NAME__', name)
  .replaceAll('__ID__', id)
  .replaceAll('__URL__', args.url ?? 'http://localhost:3000')
  .replaceAll('__KIT__', kitPath)
  .replaceAll('__FILE__', relative(root, file).replace(/\\/g, '/'));
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, text);
console.log(`Wrote ${file}`);
console.log(`Run it: npm run bridge -- --adapter-file "${relative(root, file).replace(/\\/g, '/')}" --days 7`);
