/**
 * Write a starter town profile for your own country or city, ready to edit.
 *
 *   npm run new-profile -- --name "Lagos, Nigeria" [--id lagos] [--out profiles/lagos.ts]
 *
 * Refuses to overwrite an existing file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1] ?? 'true';
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const name = args.name ?? 'My town';
const id = (args.id ?? name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'my-town';
const file = resolve(args.out ?? `profiles/${id}.ts`);
if (existsSync(file)) {
  console.error(`${file} already exists; edit it instead, or pass --out <other file>.`);
  process.exit(1);
}
let kit = relative(dirname(file), resolve(root, 'src/sim/profileKit')).replace(/\\/g, '/');
if (!kit.startsWith('.')) kit = './' + kit;
const shown = relative(process.cwd(), file).replace(/\\/g, '/');
const text = readFileSync(resolve(root, 'templates/profile.ts.txt'), 'utf8')
  .replaceAll('__NAME__', name)
  .replaceAll('__ID__', id)
  .replaceAll('__KIT__', kit)
  .replaceAll('__FILE__', shown);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, text);
console.log(`Wrote ${shown}. Fill in the TODOs, then try it:\n  npm run sim -- --profile "${shown}" --days 7\n  npm run calibrate -- --profile "${shown}"`);
