import { hm } from '../../clock';
import { hire, shift, week, type JobContext, type Member, type TownProfile } from '../../profile';
import type { Rng } from '../../rng';
import type { ChronicCondition, Occupation, Resident, Shift } from '../../types';

/**
 * A neighbourhood in an Iraqi city, calibrated to public data from the 2024
 * census, the 2015 Iraq STEPS survey (MoH/WHO), the 2021 Labour Force Survey
 * (CSO/ILO) and WHO workforce figures. Every number below is listed with its
 * source, or marked as an assumption, in docs/calibration.md.
 *
 * Weekday indices: 0 Mon, 1 Tue, 2 Wed, 3 Thu, 4 Fri, 5 Sat, 6 Sun.
 */

const FRI = 4;
const SAT = 5;
/** Official weekend: Friday and Saturday. Government works Sunday to Thursday. */
const REST_DAYS = [FRI, SAT];
/** Government offices, public clinics and schools: Sunday to Thursday. */
const SUN_THU = week.working(REST_DAYS);
/** Private businesses and private clinics: six days, Friday off. */
const SAT_THU = week.except(FRI);

/**
 * Children living with a mother of this age. Draws 2-7 births (mean 4.5) one to
 * four years apart; children who would be over 25 have married and left, and
 * births before the mother was 19 are dropped. Tuned so towns match the 2024
 * census: 36.1% under 15 and 5.3 people per household (TFR 3.2 in 2024).
 */
const IRAQ_KIDS: [number, number][] = [
  [2, 0.1],
  [3, 0.17],
  [4, 0.24],
  [5, 0.22],
  [6, 0.16],
  [7, 0.11],
];

function childrenFor(motherAge: number, rng: Rng, weights: [number, number][] = IRAQ_KIDS): Member[] {
  const n = rng.weighted(weights);
  const kids: Member[] = [];
  // Eldest child at home: born when the mother was 19-26, and at most 25 now
  // (older children usually marry and leave).
  let age = Math.min(25, motherAge - rng.int(19, 26));
  for (let i = 0; i < n && age >= 0; i++) {
    kids.push({ age, sex: rng.chance(0.51) ? 'M' : 'F' });
    age -= rng.int(1, 4);
  }
  return kids;
}

type Job = [Occupation, number, Shift, ((r: Resident) => boolean)?];

/**
 * Internet use by age. DataReportal (Digital 2025: Iraq): 81.7% of the whole
 * population is online. The split by age and sex is an assumption, tuned so
 * towns land near that figure (see docs/calibration.md).
 */
export function iraqOnline(age: number, sex: 'F' | 'M'): number {
  const byAge = age < 6 ? 0.4 : age < 13 ? 0.85 : age < 18 ? 0.95 : age < 40 ? 0.96 : age < 60 ? 0.88 : 0.55;
  return age >= 18 && sex === 'F' ? byAge * 0.95 : byAge;
}

/**
 * What differs between Iraqi towns. The Iraq profile below is the base; other
 * Iraqi places (such as Erbil) change only these and keep the rest.
 */
export interface IraqiTownOptions {
  /** Children per mother, as [count, weight] pairs. */
  kids: [number, number][];
  /** Share of households headed by a woman. */
  femaleHeaded: number;
  /** Chance that a family home also houses a grandparent. */
  grandparent: number;
  /** Residual chances (after facility staff) of being in the labour force, and of being unemployed when in it. */
  labour: { inForce: { M: number; F: number }; unemployed: { M: number; F: number }; publicShare: number };
}

export const IRAQ_OPTIONS: IraqiTownOptions = {
  kids: IRAQ_KIDS,
  // 11.33% of households are headed by women (census 2024).
  femaleHeaded: 0.11,
  grandparent: 0.3,
  // LFS 2021: labour force participation 68% of men and 10.6% of women;
  // unemployment 14.7% (men), 28.2% (women). Residual rates, tuned so the whole
  // town (staff included) lands near those. Public share is an assumption.
  labour: { inForce: { M: 0.65, F: 0.02 }, unemployed: { M: 0.55, F: 0.282 }, publicShare: 0.6 },
};

/** Build the household and jobs parts of an Iraqi town from its options. */
export function iraqiTown(o: IraqiTownOptions): Pick<TownProfile, 'household' | 'assignJobs'> {
  return { household: (rng) => iraqHousehold(rng, o), assignJobs: (residents, ctx) => iraqJobs(residents, ctx, o) };
}

export const iraqProfile: TownProfile = {
  id: 'iraq',
  name: 'Iraqi neighbourhood',
  description: 'Calibrated to Iraq: 2024 census, MoH/WHO STEPS 2015, CSO/ILO LFS 2021, WHO workforce data.',
  restDays: REST_DAYS,
  ...iraqiTown(IRAQ_OPTIONS),
  // Iraq's population is young (65+ is 3.7%). "Elderly" here means 60+, which is
  // also the usual retirement age (assumption, see docs/calibration.md).
  elderlyAge: 60,
  names: {
    female: [
      'Zainab', 'Fatima', 'Maryam', 'Noor', 'Huda', 'Sara', 'Rusul', 'Ayat', 'Shahad', 'Hawra', 'Zahraa', 'Rana',
      'Iman', 'Duaa', 'Asma', 'Layla', 'Suha', 'Wafaa', 'Khadija', 'Aseel', 'Ruqaya', 'Hanan', 'Shirin', 'Nazdar',
      'Avin', 'Bushra', 'Samar', 'Hiba', 'Tabarak', 'Ban',
    ],
    male: [
      'Ali', 'Mohammed', 'Hussein', 'Ahmed', 'Abbas', 'Hassan', 'Mustafa', 'Omar', 'Haider', 'Karrar', 'Ammar', 'Yasir',
      'Murtadha', 'Zaid', 'Mahmoud', 'Saif', 'Bilal', 'Kadhim', 'Jassim', 'Salam', 'Raad', 'Firas', 'Hamid', 'Kawa',
      'Aras', 'Dilshad', 'Yousif', 'Sajjad', 'Qasim', 'Waleed',
    ],
    family: [
      'Al-Jubouri', 'Al-Obaidi', 'Al-Tamimi', 'Al-Saadi', 'Al-Rubaie', 'Al-Khafaji', 'Al-Dulaimi', 'Al-Shammari',
      'Al-Zubaidi', 'Al-Hashimi', 'Al-Moussawi', 'Al-Bayati', 'Al-Azzawi', 'Al-Janabi', 'Al-Karkhi', 'Al-Lami',
      'Al-Maliki', 'Al-Ameri', 'Al-Kubaisi', 'Al-Hilli', 'Al-Basri', 'Al-Musawi', 'Al-Rikabi', 'Al-Sudani',
      'Salih', 'Karim', 'Rashid', 'Aziz', 'Hamad', 'Mahmood',
    ],
  },

  chronic(age, sex, rng) {
    const out: ChronicCondition[] = [];
    if (age >= 18) {
      // Age bands are an assumption; they are tuned so that adults 18+ match
      // STEPS 2015: hypertension 36.2%, type 2 diabetes 14.0%.
      const band = age < 30 ? 0 : age < 45 ? 1 : age < 60 ? 2 : 3;
      if (rng.chance([0.16, 0.41, 0.67, 0.79][band])) out.push('hypertension');
      if (rng.chance([0.05, 0.13, 0.3, 0.38][band] * (sex === 'F' ? 1.05 : 0.95))) out.push('diabetes');
    }
    // No national asthma prevalence found; 5% is an assumption.
    if (rng.chance(0.05)) out.push('asthma');
    return out;
  },

  // WHO 2016: 50% of adults physically inactive (men 37%, women 64%).
  activeness(age, sex) {
    if (age >= 60) return 0.3;
    if (age < 18) return 0.65;
    return sex === 'F' ? 0.33 : 0.5;
  },

  // Iraqi addresses go by mahalla (district block), zuqaq (lane) and house number.
  homeName: (no, street) => `House ${no}, Lane ${street + 1}`,

  buildings: {
    parkNorth: { name: 'Al-Nakheel Park' },
    gym: { name: 'Al-Abtal Sports Club', hours: { start: hm(9), end: hm(23) } },
    // Two school shifts share one building (see assignJobs).
    school: { name: 'Al-Mustaqbal School', hours: { start: hm(7, 30), end: hm(17, 30) }, days: SUN_THU },
    officesNorth: { name: 'Government Directorate', hours: { start: hm(7, 30), end: hm(15, 30) }, days: SUN_THU },
    hospital: { name: 'Al-Salam General Hospital' },
    // Public primary health care centre: government hours, Sunday to Thursday.
    clinicEast: { name: 'Al-Noor PHC Centre', hours: { start: hm(8), end: hm(15) }, days: SUN_THU, waitMinutes: [30, 120] },
    supermarket: { name: 'Al-Khair Market', hours: { start: hm(9), end: hm(23) } },
    police: { name: 'Police Station' },
    officesCentral: { name: 'Municipality Offices', hours: { start: hm(7, 30), end: hm(15, 30) }, days: SUN_THU },
    officesEast: { name: 'Private Business Centre', hours: { start: hm(8, 30), end: hm(17, 30) }, days: SAT_THU },
    cafeCorner: { name: 'Abu Ali Tea House', hours: { start: hm(8), end: hm(24) - 1 } },
    cafeWest: { name: 'Al-Bait Restaurant', hours: { start: hm(11), end: hm(24) - 1 } },
    // Private doctors' clinics (iyadat): evenings, Saturday to Thursday. The
    // same public doctors staff them after their government shift (dual practice).
    clinicWest: { name: "Doctors' Private Clinics", hours: { start: hm(16), end: hm(21, 30) }, days: SAT_THU, waitMinutes: [20, 90] },
    parkSouth: { name: 'Al-Furat Park' },
  },

  routine: {
    // Main meal after the government day ends at 15:00; late dinner. Assumption
    // based on common practice, not a survey.
    lunch: [hm(15, 15), hm(14, 30), hm(13, 30)],
    dinner: [hm(20, 30), hm(21), hm(19, 30)],
    adultBedtime: hm(23, 30),
    adultWake: hm(6, 30),
  },

  season: {
    // Influenza: winter, peaks Nov-Dec and March (Radhi et al. 2023, sentinel data 2021-22).
    flu: [2.0, 1.6, 1.8, 0.6, 0.3, 0.2, 0.2, 0.2, 0.3, 0.7, 1.8, 2.3],
    // Common colds: assumption, milder version of the flu curve.
    cold: [1.6, 1.4, 1.3, 0.9, 0.7, 0.6, 0.6, 0.6, 0.7, 1.0, 1.4, 1.6],
    // Acute diarrhoea: rises from July, peaks in September (Health/WASH cluster, cholera plan).
    gastro: [0.5, 0.5, 0.6, 0.7, 0.9, 1.2, 1.8, 2.2, 2.6, 1.6, 0.8, 0.6],
    // Food poisoning: assumption, higher in the summer heat.
    foodPoisoning: [0.6, 0.6, 0.7, 0.9, 1.1, 1.4, 1.6, 1.7, 1.5, 1.1, 0.8, 0.6],
  },
  defaultStartMonth: 0,
  // Central Iraq (Babil / Hillah), looks only: rain from November to April and
  // none in summer, dust storms mostly March to July, very hot summers.
  // Chances per 6-hour block (assumption, see docs/calibration.md "Weather").
  climate: {
    cloudy: [0.3, 0.28, 0.25, 0.2, 0.1, 0.03, 0.02, 0.02, 0.04, 0.12, 0.22, 0.3],
    rain: [0.12, 0.1, 0.1, 0.07, 0.02, 0, 0, 0, 0, 0.03, 0.08, 0.12],
    dust: [0.02, 0.04, 0.08, 0.1, 0.1, 0.12, 0.1, 0.06, 0.04, 0.03, 0.02, 0.02],
    temperature: [10, 13, 17, 23, 29, 33, 35, 35, 31, 25, 17, 12],
  },
  // Assumption, not a measured figure (see docs/calibration.md): a Babil town is
  // Arabic-speaking; English reading is commoner among younger, tech-savvy
  // residents; a small Kurdish-speaking minority.
  // Assumption anchored to an average monthly wage of about $567 (≈740,000 IQD,
  // Shafaq News 2025) and the 350,000 IQD minimum wage; see docs/calibration.md.
  money: {
    currency: 'IQD',
    monthlyIncome: (occupation) =>
      ({ doctor: 2_000_000, nurse: 800_000, police: 900_000, teacher: 750_000, office: 750_000, shop: 500_000, barista: 400_000, trainer: 500_000, retired: 500_000, homemaker: 0, unemployed: 0, student: 0, none: 0 })[occupation],
  },
  online: iraqOnline,
  languages: (age, techSavvy) => {
    const english = age < 18 ? 0.25 : age < 40 ? 0.35 * (0.5 + techSavvy) : age < 60 ? 0.2 * (0.5 + techSavvy) : 0.05;
    return [
      [['ar'], 0.97 - english],
      [['ar', 'en'], english],
      [['ku', 'ar'], 0.03],
    ];
  },
};

function iraqHousehold(rng: Rng, o: IraqiTownOptions): Member[] {
  const roll = rng.next();
  if (roll < o.femaleHeaded) {
    const mother = rng.int(30, 62);
    return [{ age: mother, sex: 'F' }, ...childrenFor(mother, rng, o.kids)];
  }
  // Older couple whose children have left, sometimes with one unmarried adult child.
  if (roll < o.femaleHeaded + 0.04) {
    const husband = rng.int(56, 80);
    const out: Member[] = [{ age: husband, sex: 'M' }, { age: husband - rng.int(2, 8), sex: 'F' }];
    if (rng.chance(0.5)) out.push({ age: rng.int(18, 30), sex: rng.chance(0.5) ? 'M' : 'F' });
    return out;
  }
  // Newly married couple, no children yet.
  if (roll < o.femaleHeaded + 0.07) {
    const husband = rng.int(22, 32);
    return [{ age: husband, sex: 'M' }, { age: Math.max(18, husband - rng.int(1, 7)), sex: 'F' }];
  }
  // Married couple with children; about three in ten also house a grandparent.
  // Young population: most parents are in their 20s and 30s.
  const husband = rng.chance(0.75) ? rng.int(24, 44) : rng.int(45, 62);
  const wife = Math.max(18, husband - rng.int(2, 8));
  const out: Member[] = [{ age: husband, sex: 'M' }, { age: wife, sex: 'F' }, ...childrenFor(wife, rng, o.kids)];
  // Extended family: an unmarried brother or sister of a parent in some homes.
  if (rng.chance(0.2)) out.push({ age: rng.int(18, 35), sex: rng.chance(0.5) ? 'M' : 'F' });
  if (husband < 50 && rng.chance(o.grandparent)) {
    out.push({ age: Math.min(92, husband + rng.int(26, 36)), sex: rng.chance(0.65) ? 'F' : 'M' });
    if (rng.chance(0.3)) out.push({ age: Math.min(92, husband + rng.int(28, 38)), sex: out[out.length - 1].sex === 'F' ? 'M' : 'F' });
  }
  return out;
}

function iraqJobs(residents: Resident[], ctx: JobContext, o: IraqiTownOptions): void {
  const { rng, slot } = ctx;
  const s = shift;
  const { rota } = week;
  const hospital = slot('hospital');
  const phc = slot('clinicEast');
  const privateClinic = slot('clinicWest');
  const school = slot('school');
  const male = (r: Resident) => r.sex === 'M';
  const female = (r: Resident) => r.sex === 'F';
  const doctorAge = (r: Resident) => r.age >= 27;
  // Working age: 18 up to retirement at 60.
  const pool = rng.shuffle(residents.filter((r) => r.age >= 18 && r.age < 60));
  // Women make up a minority of the labour force, so women are picked first
  // only for the jobs where they are common in Iraq (nursing, teaching).
  const pref = (want: (r: Resident) => boolean, also: (r: Resident) => boolean = () => true) => (r: Resident) => want(r) && also(r);

  const jobs: Job[] = [
    // Hospital: a morning specialist on government hours, plus 12-hour day and night rotas.
    ['doctor', hospital, s(hm(8), hm(15), SUN_THU), pref(doctorAge, male)],
    ['doctor', hospital, s(hm(8), hm(20), rota(4, 0)), pref(doctorAge, male)],
    ['doctor', hospital, s(hm(20), hm(8), rota(4, 3)), pref(doctorAge, male)],
    ['nurse', hospital, s(hm(8), hm(20), rota(4, 1)), female],
    ['nurse', hospital, s(hm(8), hm(20), rota(4, 5)), male],
    ['nurse', hospital, s(hm(20), hm(8), rota(4, 2)), male],
    // Public PHC centre: one doctor and one nurse on government hours.
    ['doctor', phc, s(hm(8), hm(15), SUN_THU), pref(doctorAge)],
    ['nurse', phc, s(hm(8), hm(15), SUN_THU), female],
    // Police: three 8-hour shifts.
    ['police', slot('police'), s(hm(6), hm(14), rota(6, 0)), male],
    ['police', slot('police'), s(hm(14), hm(22), rota(6, 2)), male],
    ['police', slot('police'), s(hm(22), hm(6), rota(6, 4)), male],
    // Double-shift school: morning and afternoon teachers.
    ['teacher', school, s(hm(7, 45), hm(12, 45), SUN_THU), female],
    ['teacher', school, s(hm(7, 45), hm(12, 45), SUN_THU), male],
    ['teacher', school, s(hm(12, 15), hm(17, 15), SUN_THU), male],
    ['teacher', school, s(hm(12, 15), hm(17, 15), SUN_THU), male],
    // Market, tea house, restaurant and sports club: private, six or seven days.
    ['shop', slot('supermarket'), s(hm(9), hm(16), rota(6, 1)), male],
    ['shop', slot('supermarket'), s(hm(16), hm(23), rota(6, 4)), male],
    ['barista', slot('cafeCorner'), s(hm(15), hm(23, 30), rota(6, 0)), male],
    ['barista', slot('cafeWest'), s(hm(11), hm(19), rota(6, 3)), male],
    ['trainer', slot('gym'), s(hm(15), hm(23), SAT_THU), male],
  ];
  for (const [occ, workId, sh, fits] of jobs) {
    // Fall back to anyone of working age if nobody matches the preference.
    hire(pool, occ, workId, sh, fits) ?? hire(pool, occ, workId, sh, occ === 'doctor' ? doctorAge : undefined);
  }

  // Dual practice: the PHC doctor and the hospital's morning specialist see
  // private patients in the evening clinic.
  const morningDoctors = residents.filter((r) => r.occupation === 'doctor' && r.shift && r.shift.end === hm(15));
  for (const d of morningDoctors) d.secondJob = { workId: privateClinic, shift: s(hm(16), hm(21), SAT_THU) };

  // Everyone else of working age. LFS 2021: labour force participation 68% of
  // men and 10.6% of women; unemployment 14.7% (men), 28.2% (women).
  const publicOffices = [slot('officesNorth'), slot('officesCentral')];
  for (const r of pool) {
    if (r.occupation !== 'none') continue;
    // Residual rates, tuned so the whole town (staff included) lands near the LFS figures.
    const inLabourForce = rng.chance(o.labour.inForce[r.sex]);
    if (!inLabourForce) {
      // Outside the labour force: women mostly run the home; young men are mostly
      // still studying; older men are not working or seeking work.
      r.occupation = r.sex === 'F' ? 'homemaker' : r.age < 25 ? 'student' : 'none';
      // Young men not working are mostly still studying. The town has no
      // university, so they have no fixed place to be during the day.
      continue;
    }
    // Facility jobs are always filled, so the town's unemployment has to sit in
    // the remaining labour force: 55% here gives about 14-15% of all working-age
    // men in the labour force (LFS 2021: 14.7%).
    if (rng.chance(o.labour.unemployed[r.sex])) {
      r.occupation = 'unemployed';
      continue;
    }
    r.occupation = 'office';
    // Public sector share of jobs: assumption (about 60% of the remaining office jobs).
    if (rng.chance(o.labour.publicShare)) {
      r.workId = rng.pick(publicOffices);
      r.shift = s(hm(8), hm(15), SUN_THU);
    } else {
      r.workId = slot('officesEast');
      const start = hm(8, 30) + rng.int(0, 2) * 30;
      r.shift = s(start, start + 480, SAT_THU);
    }
  }

  // Retirement at 60.
  for (const r of residents) {
    if (r.age >= 60) {
      r.occupation = 'retired';
      r.workId = null;
      r.shift = null;
    }
  }

  // School from age 6 to 17, Sunday to Thursday. About 40% of pupils are on
  // the afternoon shift of a shared building (Jummar 2025: 26,000 schools in
  // 16,600 buildings). Shift times are an assumption.
  for (const r of residents) {
    if (r.age < 18 && r.occupation === 'student') {
      if (r.age < 6) {
        r.occupation = 'none';
        r.workId = null;
        r.shift = null;
        continue;
      }
      r.workId = school;
      r.shift = rng.chance(0.4) ? s(hm(12, 30), hm(17), SUN_THU) : s(hm(8), hm(12, 30), SUN_THU);
    }
  }
}
