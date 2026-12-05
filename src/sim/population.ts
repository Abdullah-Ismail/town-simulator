import { hm } from './clock';
import type { TownMap } from './map';
import type { Member, TownProfile } from './profile';
import type { Rng } from './rng';
import type { AgeGroup, Resident } from './types';

export function ageGroupOf(age: number, elderlyAge = 67): AgeGroup {
  if (age < 5) return 'toddler';
  if (age < 13) return 'child';
  if (age < 18) return 'teen';
  if (age < elderlyAge) return 'adult';
  return 'elderly';
}

export function generatePopulation(map: TownMap, rng: Rng, size: number, profile: TownProfile): Resident[] {
  const homes = rng.shuffle([...map.byKind('home')]);
  const members: { m: Member; homeId: number; last: string }[] = [];
  for (const home of homes) {
    if (members.length >= size) break;
    const last = rng.pick(profile.names.family);
    for (const m of profile.household(rng)) {
      if (members.length >= size) break;
      members.push({ m, homeId: home.id, last });
    }
  }
  // If every home is taken, top up existing homes with lodgers/relatives.
  while (members.length < size) {
    members.push({ m: { age: rng.int(19, 40), sex: rng.chance(0.5) ? 'F' : 'M' }, homeId: rng.pick(homes).id, last: rng.pick(profile.names.family) });
  }

  const residents: Resident[] = members.map(({ m, homeId, last }, id) => makeResident(id, m, homeId, last, map, rng, profile));
  profile.assignJobs(residents, {
    rng,
    slot: (s) => map.slot(s).id,
    byKind: (k) => map.byKind(k),
    restDays: profile.restDays,
  });
  for (const r of residents) setSleep(r, rng, profile);
  return residents;
}

function makeResident(id: number, m: Member, homeId: number, lastName: string, map: TownMap, rng: Rng, profile: TownProfile): Resident {
  const ageGroup = ageGroupOf(m.age, profile.elderlyAge);
  const home = map.get(homeId);
  const chronic = profile.chronic(m.age, m.sex, rng);
  const activeness = rng.normal(profile.activeness(m.age, m.sex), 0.2, 0, 1);
  const fitnessBase = ageGroup === 'elderly' ? 35 : ageGroup === 'adult' ? 50 : 65;
  return {
    id,
    firstName: rng.pick(m.sex === 'F' ? profile.names.female : profile.names.male),
    lastName,
    age: m.age,
    ageGroup,
    sex: m.sex,
    occupation: ageGroup === 'elderly' ? 'retired' : ageGroup === 'adult' ? 'none' : ageGroup === 'toddler' ? 'none' : 'student',
    homeId,
    workId: null,
    shift: null,
    secondJob: null,
    wake: hm(7),
    bedtime: hm(23),
    traits: {
      activeness,
      healthConsciousness: rng.normal(ageGroup === 'elderly' ? 0.6 : 0.5, 0.2, 0, 1),
      sociability: rng.normal(0.5, 0.2, 0, 1),
      techSavvy: rng.normal(ageGroup === 'elderly' ? 0.25 : ageGroup === 'adult' ? 0.6 : 0.7, 0.2, 0, 1),
      online: true,
    },
    chronic,
    apps: [],
    needs: {
      health: rng.range(85, 100),
      energy: rng.range(70, 100),
      satiety: rng.range(60, 90),
      fitness: rng.normal(fitnessBase + (activeness - 0.5) * 30, 10, 5, 95),
    },
    illness: null,
    immunity: {},
    plan: [],
    planDay: -1,
    care: { pendingClinic: false, clinicId: null, atClinicUntil: null, hospitalBound: false, admitted: false },
    activity: 'home',
    locationId: homeId,
    targetId: null,
    targetActivity: 'home',
    pos: map.center(home),
    path: [],
    pathIndex: 0,
    speed: ageGroup === 'elderly' ? 2.8 : ageGroup === 'toddler' ? 3 : 4,
    stats: { clinicVisits: 0, hospitalStays: 0, illnesses: 0, appUses: 0 },
  };
}

function setSleep(r: Resident, rng: Rng, profile: TownProfile): void {
  const jitter = () => rng.int(-2, 2) * 10;
  const sh = r.shift;
  const { adultBedtime, adultWake } = profile.routine;
  if (r.ageGroup === 'toddler') {
    r.wake = hm(7) + jitter();
    r.bedtime = hm(19, 30) + jitter();
  } else if (r.ageGroup === 'child') {
    r.wake = hm(7) + jitter();
    r.bedtime = hm(20, 30) + jitter();
  } else if (r.ageGroup === 'teen') {
    r.wake = hm(7) + jitter();
    r.bedtime = hm(22, 30) + jitter();
  } else if (!sh) {
    r.wake = (r.ageGroup === 'elderly' ? adultWake - 60 : adultWake) + jitter();
    r.bedtime = (r.ageGroup === 'elderly' ? adultBedtime - 60 : adultBedtime) + jitter();
  } else if (sh.end < sh.start) {
    // Night shift: sleep during the day after the shift.
    r.bedtime = sh.end + 45;
    r.wake = r.bedtime + 450;
  } else if (sh.start >= hm(13)) {
    // Evening shift.
    r.wake = hm(9) + jitter();
    r.bedtime = (sh.end + 75) % 1440;
  } else {
    r.wake = sh.start - 75 + jitter();
    r.bedtime = (r.wake - 480 + 1440) % 1440;
  }
  r.wake = ((r.wake % 1440) + 1440) % 1440;
  r.bedtime = ((r.bedtime % 1440) + 1440) % 1440;
}
