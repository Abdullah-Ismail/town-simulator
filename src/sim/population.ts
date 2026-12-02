import { hm } from './clock';
import type { TownMap } from './map';
import type { Rng } from './rng';
import type { AgeGroup, ChronicCondition, Occupation, Resident, Shift } from './types';

const FIRST_F = [
  'Amira', 'Sofia', 'Mei', 'Fatima', 'Olivia', 'Priya', 'Zara', 'Hana', 'Leila', 'Grace', 'Aisha', 'Elena',
  'Yuki', 'Nadia', 'Chloe', 'Ines', 'Maya', 'Noor', 'Isabella', 'Ama', 'Sara', 'Lina', 'Rosa', 'Emma',
  'Ananya', 'Mariam', 'Julia', 'Kemi', 'Lucia', 'Freya',
];
const FIRST_M = [
  'Omar', 'Liam', 'Kenji', 'Yusuf', 'Noah', 'Arjun', 'Mateo', 'Ali', 'Ethan', 'Kwame', 'Hassan', 'Lucas',
  'Ravi', 'Diego', 'Samir', 'Leo', 'Ibrahim', 'Daniel', 'Tariq', 'Jonas', 'Wei', 'Adam', 'Karim', 'Felix',
  'Musa', 'Theo', 'Rami', 'Hugo', 'Kofi', 'Elias',
];
const LAST = [
  'Khan', 'Garcia', 'Chen', 'Haddad', 'Smith', 'Patel', 'Rossi', 'Nakamura', 'Okafor', 'Ibrahim', 'Novak',
  'Silva', 'Kowalski', 'Mensah', 'Rahman', 'Müller', 'Dubois', 'Ali', 'Kim', 'Johansson', 'Mahmoud', 'Lopez',
  'Nguyen', 'Osei', 'Fischer', 'Hussain', 'Moreau', 'Yilmaz', 'Brown', 'Sato',
];

export function ageGroupOf(age: number): AgeGroup {
  if (age < 5) return 'toddler';
  if (age < 13) return 'child';
  if (age < 18) return 'teen';
  if (age < 67) return 'adult';
  return 'elderly';
}

type Member = { age: number; sex: 'F' | 'M' };

function household(rng: Rng): Member[] {
  const sex = (): 'F' | 'M' => (rng.chance(0.5) ? 'F' : 'M');
  const kid = (parentAge: number): Member => ({ age: rng.int(0, Math.min(17, parentAge - 20)), sex: sex() });
  const roll = rng.next();
  if (roll < 0.3) {
    const a = rng.int(28, 50);
    const kids = rng.int(1, 3);
    return [{ age: a, sex: 'F' }, { age: a + rng.int(-4, 4), sex: 'M' }, ...Array.from({ length: kids }, () => kid(a))];
  }
  if (roll < 0.38) {
    const a = rng.int(26, 48);
    return [{ age: a, sex: sex() }, ...Array.from({ length: rng.int(1, 2) }, () => kid(a))];
  }
  if (roll < 0.56) {
    const a = rng.int(22, 64);
    return [{ age: a, sex: 'F' }, { age: Math.max(20, a + rng.int(-5, 5)), sex: rng.chance(0.9) ? 'M' : 'F' }];
  }
  if (roll < 0.76) return [{ age: rng.int(20, 65), sex: sex() }];
  if (roll < 0.86) {
    const a = rng.int(67, 86);
    return [{ age: a, sex: 'F' }, { age: a + rng.int(-3, 4), sex: 'M' }];
  }
  if (roll < 0.94) return [{ age: rng.int(67, 92), sex: sex() }];
  const a = rng.int(32, 48);
  return [
    { age: a, sex: 'F' },
    { age: a + rng.int(-3, 3), sex: 'M' },
    ...Array.from({ length: rng.int(1, 2) }, () => kid(a)),
    { age: rng.int(68, 88), sex: sex() },
  ];
}

const allDays = (pred: (d: number) => boolean) => Array.from({ length: 7 }, (_, d) => pred(d));
const weekdays = () => allDays((d) => d < 5);
/** Works `n` days a week with a staggered day off pattern. */
const rota = (n: number, offset: number) => allDays((d) => (d + offset) % 7 < n);

interface Slot {
  occupation: Occupation;
  workId: number;
  shift: (i: number) => Shift;
  minAge?: number;
}

export function generatePopulation(map: TownMap, rng: Rng, size = 100): Resident[] {
  const homes = rng.shuffle([...map.byKind('home')]);
  const members: { m: Member; homeId: number; last: string }[] = [];
  for (const home of homes) {
    if (members.length >= size) break;
    const last = rng.pick(LAST);
    for (const m of household(rng)) {
      if (members.length >= size) break;
      members.push({ m, homeId: home.id, last });
    }
  }
  // If every home is taken, top up existing homes with lodgers/relatives.
  while (members.length < size) {
    members.push({ m: { age: rng.int(19, 40), sex: rng.chance(0.5) ? 'F' : 'M' }, homeId: rng.pick(homes).id, last: rng.pick(LAST) });
  }

  const residents: Resident[] = members.map(({ m, homeId, last }, id) => makeResident(id, m, homeId, last, map, rng));
  assignJobs(residents, map, rng);
  for (const r of residents) setSleep(r, rng);
  return residents;
}

function makeResident(id: number, m: Member, homeId: number, lastName: string, map: TownMap, rng: Rng): Resident {
  const ageGroup = ageGroupOf(m.age);
  const home = map.get(homeId);
  const chronic: ChronicCondition[] = [];
  if (ageGroup === 'elderly') {
    if (rng.chance(0.5)) chronic.push('hypertension');
    if (rng.chance(0.25)) chronic.push('diabetes');
  } else if (m.age >= 40) {
    if (rng.chance(0.15)) chronic.push('hypertension');
    if (rng.chance(0.08)) chronic.push('diabetes');
  }
  if (rng.chance(0.07)) chronic.push('asthma');

  const activeBase = ageGroup === 'elderly' ? 0.35 : ageGroup === 'adult' ? 0.5 : 0.7;
  const activeness = rng.normal(activeBase, 0.2, 0, 1);
  const fitnessBase = ageGroup === 'elderly' ? 35 : ageGroup === 'adult' ? 50 : 65;
  return {
    id,
    firstName: rng.pick(m.sex === 'F' ? FIRST_F : FIRST_M),
    lastName,
    age: m.age,
    ageGroup,
    sex: m.sex,
    occupation: ageGroup === 'elderly' ? 'retired' : ageGroup === 'adult' ? 'none' : ageGroup === 'toddler' ? 'none' : 'student',
    homeId,
    workId: null,
    shift: null,
    wake: hm(7),
    bedtime: hm(23),
    traits: {
      activeness,
      healthConsciousness: rng.normal(ageGroup === 'elderly' ? 0.6 : 0.5, 0.2, 0, 1),
      sociability: rng.normal(0.5, 0.2, 0, 1),
      techSavvy: rng.normal(ageGroup === 'elderly' ? 0.25 : ageGroup === 'adult' ? 0.6 : 0.7, 0.2, 0, 1),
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

function assignJobs(residents: Resident[], map: TownMap, rng: Rng): void {
  const one = (kind: Parameters<TownMap['byKind']>[0]) => map.byKind(kind);
  const hospital = one('hospital')[0].id;
  const clinics = one('clinic').map((b) => b.id);
  const police = one('police')[0].id;
  const school = one('school')[0].id;
  const shop = one('supermarket')[0].id;
  const cafes = one('cafe').map((b) => b.id);
  const gym = one('gym')[0].id;
  const offices = one('office').map((b) => b.id);

  const s = (start: number, end: number, days: boolean[]): Shift => ({ start, end, days });
  const slots: Slot[] = [
    // Hospital: 12h day and night shifts, 4 days a week.
    ...[0, 1, 2].map((i): Slot => ({ occupation: 'doctor', workId: hospital, minAge: 27, shift: () => (i === 2 ? s(hm(19), hm(7), rota(4, i * 2)) : s(hm(7), hm(19), rota(4, i * 3))) })),
    ...[0, 1, 2, 3, 4].map((i): Slot => ({ occupation: 'nurse', workId: hospital, shift: () => (i % 3 === 2 ? s(hm(19), hm(7), rota(4, i)) : s(hm(7), hm(19), rota(4, i * 2))) })),
    // Clinics: doctor early, nurse late, Mon-Sat.
    ...clinics.flatMap((id, i): Slot[] => [
      { occupation: 'doctor', workId: id, minAge: 27, shift: () => s(hm(8), hm(16, 30), rota(6, i)) },
      { occupation: 'nurse', workId: id, shift: () => s(hm(11, 30), hm(20), rota(6, i + 3)) },
    ]),
    // Police: day, evening and night shifts.
    ...[0, 1, 2, 3, 4].map((i): Slot => {
      const shifts = [s(hm(6), hm(14), rota(5, i)), s(hm(14), hm(22), rota(5, i + 2)), s(hm(22), hm(6), rota(5, i + 4))];
      return { occupation: 'police', workId: police, shift: () => shifts[i % 3] };
    }),
    ...[0, 1, 2, 3].map((): Slot => ({ occupation: 'teacher', workId: school, minAge: 23, shift: () => s(hm(7, 45), hm(15, 45), weekdays()) })),
    ...[0, 1, 2].map((i): Slot => ({ occupation: 'shop', workId: shop, shift: () => (i % 2 ? s(hm(13), hm(21), rota(5, i)) : s(hm(8), hm(16), rota(5, i + 3))) })),
    ...cafes.flatMap((id, i): Slot[] => [{ occupation: 'barista', workId: id, shift: () => (i % 2 ? s(hm(11), hm(19), rota(5, i)) : s(hm(6, 45), hm(14, 45), rota(5, i + 2))) }]),
    ...[0, 1].map((i): Slot => ({ occupation: 'trainer', workId: gym, shift: () => (i ? s(hm(14), hm(22), rota(5, 2)) : s(hm(6), hm(14), rota(5, 5))) })),
  ];

  const adults = rng.shuffle(residents.filter((r) => r.ageGroup === 'adult'));
  slots.forEach((slot, i) => {
    const idx = adults.findIndex((r) => r.age >= (slot.minAge ?? 20) && r.occupation === 'none');
    if (idx < 0) return;
    const r = adults[idx];
    r.occupation = slot.occupation;
    r.workId = slot.workId;
    r.shift = slot.shift(i);
  });

  for (const r of adults) {
    if (r.occupation !== 'none') continue;
    if (rng.chance(0.85)) {
      r.occupation = 'office';
      r.workId = rng.pick(offices);
      const start = hm(8, 30) + rng.int(0, 4) * 15;
      r.shift = { start, end: start + 510, days: weekdays() };
    } else {
      r.occupation = 'homemaker';
    }
  }

  for (const r of residents) {
    if (r.occupation === 'student') {
      r.workId = school;
      r.shift = { start: hm(8), end: hm(15), days: weekdays() };
    }
  }
}

function setSleep(r: Resident, rng: Rng): void {
  const jitter = () => rng.int(-2, 2) * 10;
  const sh = r.shift;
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
    r.wake = (r.ageGroup === 'elderly' ? hm(6, 30) : hm(7, 30)) + jitter();
    r.bedtime = (r.ageGroup === 'elderly' ? hm(22) : hm(23)) + jitter();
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
}
