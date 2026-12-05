/**
 * Run the town without graphics and print a daily summary.
 *   npm run sim -- --days 30 --seed 7 [--profile generic|iraq|./my-town.ts] [--month 8]
 * --month is the calendar month of day 1 (1 = January), for the seasons.
 */
import { symptomChecker } from '../src/sim/plugins/examples/symptomChecker';
import { World } from '../src/sim/world';
import { loadProfile } from '../src/integration/loadProfile';

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
};
const days = arg('days', 14);
const pi = process.argv.indexOf('--profile');
const profile = await loadProfile(pi >= 0 ? process.argv[pi + 1] : undefined);
const month = process.argv.includes('--month') ? arg('month', 1) - 1 : undefined;
const w = new World({ seed: arg('seed', 42), population: arg('pop', 100), profile, startMonth: month, plugins: [symptomChecker] });
console.log(`${w.profile.name} · starts ${w.clock.label()}\n`);

for (let d = 0; d < days; d++) {
  const date = w.clock.label().split(' · ')[1].slice(0, 10);
  w.advance(1440);
  const h = w.history[w.history.length - 1];
  console.log(
    `day ${String(d + 1).padStart(3)} ${date.padEnd(10)}  ill ${String(h.ill).padStart(3)}  symptomatic ${String(h.symptomatic).padStart(3)}  ` +
      `hospital ${h.hospitalized}  avg health ${h.avgHealth.toFixed(1)}  avg fitness ${h.avgFitness.toFixed(1)}`,
  );
}
console.log('\ntotals', w.counters);
