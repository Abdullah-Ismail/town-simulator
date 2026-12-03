import { hm } from '../clock';
import { hire, shift, week, type Member, type TownProfile } from '../profile';
import type { ChronicCondition, Occupation, Resident, Shift } from '../types';

type Job = [Occupation, number, Shift, number?];

/**
 * The original phase 1 town: a mixed, Western-style town with a Monday to
 * Friday week. Not calibrated to any country; useful as a neutral baseline.
 */
export const genericProfile: TownProfile = {
  id: 'generic',
  name: 'Generic town',
  description: 'Neutral baseline town (Mon-Fri week, not calibrated to a country).',
  restDays: [5, 6],
  elderlyAge: 67,
  names: {
    female: [
      'Amira', 'Sofia', 'Mei', 'Fatima', 'Olivia', 'Priya', 'Zara', 'Hana', 'Leila', 'Grace', 'Aisha', 'Elena',
      'Yuki', 'Nadia', 'Chloe', 'Ines', 'Maya', 'Noor', 'Isabella', 'Ama', 'Sara', 'Lina', 'Rosa', 'Emma',
      'Ananya', 'Mariam', 'Julia', 'Kemi', 'Lucia', 'Freya',
    ],
    male: [
      'Omar', 'Liam', 'Kenji', 'Yusuf', 'Noah', 'Arjun', 'Mateo', 'Ali', 'Ethan', 'Kwame', 'Hassan', 'Lucas',
      'Ravi', 'Diego', 'Samir', 'Leo', 'Ibrahim', 'Daniel', 'Tariq', 'Jonas', 'Wei', 'Adam', 'Karim', 'Felix',
      'Musa', 'Theo', 'Rami', 'Hugo', 'Kofi', 'Elias',
    ],
    family: [
      'Khan', 'Garcia', 'Chen', 'Haddad', 'Smith', 'Patel', 'Rossi', 'Nakamura', 'Okafor', 'Ibrahim', 'Novak',
      'Silva', 'Kowalski', 'Mensah', 'Rahman', 'Müller', 'Dubois', 'Ali', 'Kim', 'Johansson', 'Mahmoud', 'Lopez',
      'Nguyen', 'Osei', 'Fischer', 'Hussain', 'Moreau', 'Yilmaz', 'Brown', 'Sato',
    ],
  },

  household(rng) {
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
  },

  chronic(age, _sex, rng) {
    const out: ChronicCondition[] = [];
    if (age >= 67) {
      if (rng.chance(0.5)) out.push('hypertension');
      if (rng.chance(0.25)) out.push('diabetes');
    } else if (age >= 40) {
      if (rng.chance(0.15)) out.push('hypertension');
      if (rng.chance(0.08)) out.push('diabetes');
    }
    if (rng.chance(0.07)) out.push('asthma');
    return out;
  },

  activeness: (age) => (age >= 67 ? 0.35 : age >= 18 ? 0.5 : 0.7),

  buildings: {
    parkNorth: { name: 'Central Park' },
    gym: { name: 'Pulse Gym', hours: { start: hm(6), end: hm(22) } },
    school: { name: 'Maple School', hours: { start: hm(7, 30), end: hm(16, 30) } },
    officesNorth: { name: 'Northgate Offices', hours: { start: hm(7), end: hm(19) } },
    hospital: { name: 'St. Mercy Hospital' },
    clinicEast: { name: 'Eastside Clinic', hours: { start: hm(8), end: hm(20) } },
    supermarket: { name: 'FreshMart', hours: { start: hm(8), end: hm(21) } },
    police: { name: 'Police Station' },
    officesCentral: { name: 'Central Tower', hours: { start: hm(7), end: hm(19) } },
    officesEast: { name: 'Tech Hub', hours: { start: hm(7), end: hm(19) } },
    cafeCorner: { name: 'Corner Café', hours: { start: hm(7), end: hm(19) } },
    cafeWest: { name: 'Bean There Café', hours: { start: hm(7), end: hm(19) } },
    clinicWest: { name: 'Westside Clinic', hours: { start: hm(8), end: hm(20) } },
    parkSouth: { name: 'Lakeside Park' },
  },

  assignJobs(residents, ctx) {
    const { rng, slot } = ctx;
    const weekdays = week.working(ctx.restDays);
    const { rota } = week;
    const s = shift;
    const hospital = slot('hospital');
    const clinics = [slot('clinicEast'), slot('clinicWest')];
    const cafes = [slot('cafeCorner'), slot('cafeWest')];
    const offices = ctx.byKind('office').map((b) => b.id);
    const adults = rng.shuffle(residents.filter((r) => r.ageGroup === 'adult'));
    const older = (age: number) => (r: Resident) => r.age >= age;

    const jobs: Job[] = [
      ...[0, 1, 2].map((i): Job => ['doctor', hospital, i === 2 ? s(hm(19), hm(7), rota(4, i * 2)) : s(hm(7), hm(19), rota(4, i * 3)), 27]),
      ...[0, 1, 2, 3, 4].map((i): Job => ['nurse', hospital, i % 3 === 2 ? s(hm(19), hm(7), rota(4, i)) : s(hm(7), hm(19), rota(4, i * 2))]),
      ...clinics.flatMap((id, i): Job[] => [
        ['doctor', id, s(hm(8), hm(16, 30), rota(6, i)), 27],
        ['nurse', id, s(hm(11, 30), hm(20), rota(6, i + 3))],
      ]),
      ...[0, 1, 2, 3, 4].map((i): Job => {
        const shifts = [s(hm(6), hm(14), rota(5, i)), s(hm(14), hm(22), rota(5, i + 2)), s(hm(22), hm(6), rota(5, i + 4))];
        return ['police', slot('police'), shifts[i % 3]];
      }),
      ...[0, 1, 2, 3].map((): Job => ['teacher', slot('school'), s(hm(7, 45), hm(15, 45), weekdays), 23]),
      ...[0, 1, 2].map((i): Job => ['shop', slot('supermarket'), i % 2 ? s(hm(13), hm(21), rota(5, i)) : s(hm(8), hm(16), rota(5, i + 3))]),
      ...cafes.map((id, i): Job => ['barista', id, i % 2 ? s(hm(11), hm(19), rota(5, i)) : s(hm(6, 45), hm(14, 45), rota(5, i + 2))]),
      ...[0, 1].map((i): Job => ['trainer', slot('gym'), i ? s(hm(14), hm(22), rota(5, 2)) : s(hm(6), hm(14), rota(5, 5))]),
    ];
    for (const [occ, workId, sh, minAge] of jobs) hire(adults, occ, workId, sh, older(minAge ?? 20));

    for (const r of adults) {
      if (r.occupation !== 'none') continue;
      if (rng.chance(0.85)) {
        r.occupation = 'office';
        r.workId = rng.pick(offices);
        const start = hm(8, 30) + rng.int(0, 4) * 15;
        r.shift = { start, end: start + 510, days: weekdays };
      } else {
        r.occupation = 'homemaker';
      }
    }
    for (const r of residents) {
      if (r.occupation === 'student') {
        r.workId = slot('school');
        r.shift = { start: hm(8), end: hm(15), days: weekdays };
      }
    }
  },

  routine: {
    lunch: [hm(12, 30), hm(13), hm(14)],
    dinner: [hm(18, 30), hm(19, 30), hm(17, 30), hm(20, 30)],
    adultBedtime: hm(23),
    adultWake: hm(7, 30),
  },
  season: {},
  defaultStartMonth: 0,
};
