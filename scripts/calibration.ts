/**
 * Compare a town profile's generated population and seasons with its real-world targets.
 *   npm run calibrate -- --profile iraq --towns 200
 * Averages over many seeds so the numbers are stable.
 */
import { MONTHS } from '../src/sim/clock';
import { loadProfile } from '../src/integration/loadProfile';
import { World } from '../src/sim/world';

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const profile = await loadProfile(arg('profile', 'generic'));
const towns = Number(arg('towns', '200'));
const seasonDays = Number(arg('season-days', '0'));

let people = 0;
let homes = 0;
let under15 = 0;
let over65 = 0;
let adults = 0;
let htn = 0;
let dm = 0;
let fullHomePeople = 0;
let online = 0;
let online1674 = 0;
let people1674 = 0;
const lf = { F: { pop: 0, lf: 0, unemployed: 0 }, M: { pop: 0, lf: 0, unemployed: 0 } };
const jobs: Record<string, number> = {};

for (let seed = 1; seed <= towns; seed++) {
  const w = new World({ seed, profile });
  const byHome = new Map<number, typeof w.residents>();
  for (const r of w.residents) {
    people++;
    if (r.traits.online) online++;
    if (r.age >= 16 && r.age <= 74) {
      people1674++;
      if (r.traits.online) online1674++;
    }
    if (r.age < 15) under15++;
    if (r.age >= 65) over65++;
    if (r.age >= 18) {
      adults++;
      if (r.chronic.includes('hypertension')) htn++;
      if (r.chronic.includes('diabetes')) dm++;
    }
    if (r.age >= 15) {
      const g = lf[r.sex];
      g.pop++;
      const working = r.workId !== null && r.occupation !== 'student';
      if (working || r.occupation === 'unemployed') g.lf++;
      if (r.occupation === 'unemployed') g.unemployed++;
    }
    jobs[r.occupation] = (jobs[r.occupation] ?? 0) + 1;
    const list = byHome.get(r.homeId) ?? [];
    list.push(r);
    byHome.set(r.homeId, list);
  }
  // The last household is usually cut short when the town fills up; leave it out.
  const sizes = [...byHome.values()].map((m) => m.length);
  homes += sizes.length - 1;
  fullHomePeople += sizes.reduce((a, b) => a + b, 0) - sizes[sizes.length - 1];
}

const pct = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;
console.log(`Profile: ${profile.name} (${towns} towns of ${people / towns} residents)\n`);
const rows: [string, string][] = [
  ['Average household size', (fullHomePeople / homes).toFixed(2)],
  ['Aged under 15', pct(under15, people)],
  ['Aged 65+', pct(over65, people)],
  ['Hypertension, adults 18+', pct(htn, adults)],
  ['Diabetes, adults 18+', pct(dm, adults)],
  ['Labour force participation, men 15+', pct(lf.M.lf, lf.M.pop)],
  ['Labour force participation, women 15+', pct(lf.F.lf, lf.F.pop)],
  ['Unemployment, men', pct(lf.M.unemployed, lf.M.lf)],
  ['Unemployment, women', pct(lf.F.unemployed, lf.F.lf)],
  ['Use the internet, everyone', pct(online, people)],
  ['Use the internet, ages 16-74', pct(online1674, people1674)],
];
for (const [k, v] of rows) console.log(`${k.padEnd(48)} ${v}`);
console.log('\nOccupations per 100 residents:');
for (const [k, v] of Object.entries(jobs).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(12)} ${((100 * v) / people).toFixed(1)}`);

if (seasonDays > 0) {
  console.log(`\nIllness onsets by start month (${seasonDays}-day runs, 10 seeds each):`);
  for (let m = 0; m < 12; m++) {
    const counts: Record<string, number> = {};
    for (let seed = 1; seed <= 10; seed++) {
      const w = new World({ seed, profile, startMonth: m });
      w.advance(seasonDays * 1440);
      for (const e of w.bus.history) if (e.type === 'illness.contracted') counts[e.disease] = (counts[e.disease] ?? 0) + 1;
    }
    const f = (d: string) => String(counts[d] ?? 0).padStart(4);
    console.log(`  ${MONTHS[m]}  flu ${f('flu')}  cold ${f('cold')}  gastro ${f('gastro')}  food ${f('foodPoisoning')}`);
  }
}
