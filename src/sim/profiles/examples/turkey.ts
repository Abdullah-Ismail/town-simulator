import { hm } from '../../clock';
import { hire, shift, week, type Member, type TownProfile } from '../../profile';
import type { Rng } from '../../rng';
import type { ChronicCondition, Occupation, Resident, Shift } from '../../types';

/**
 * A neighbourhood in a mid-sized town in central Turkey (Türkiye). Calibrated
 * to TurkStat (household size and types 2025, children and elderly 2024,
 * labour force 2023-24, ICT use 2024), TURDEP-II (diabetes, hypertension) and
 * the 2025 minimum wage. Every figure is listed with its source, or marked as
 * an assumption, in docs/calibration.md under "Turkey".
 *
 * Weekday indices: 0 Mon, 1 Tue, 2 Wed, 3 Thu, 4 Fri, 5 Sat, 6 Sun.
 */

const SAT = 5;
const SUN = 6;
/** Weekend: Saturday and Sunday. Government, schools and family health centres work Monday to Friday. */
const REST_DAYS = [SAT, SUN];
const MON_FRI = week.working(REST_DAYS);
/** Shops and private businesses commonly open Monday to Saturday. */
const MON_SAT = week.except(SUN);

type Job = [Occupation, number, Shift, ((r: Resident) => boolean)?];
const sexOf = (rng: Rng): 'F' | 'M' => (rng.chance(0.51) ? 'M' : 'F');

/** Children at home for a mother of this age: mostly one or two (TFR 1.48 in 2024). */
function childrenFor(motherAge: number, rng: Rng): Member[] {
  const n = rng.weighted([
    [1, 0.3],
    [2, 0.44],
    [3, 0.18],
    [4, 0.08],
  ]);
  const kids: Member[] = [];
  // First child when the mother is 24-31 (mean age at first birth is about 27);
  // children over 24 have mostly left home.
  let age = Math.min(24, motherAge - rng.int(24, 31));
  for (let i = 0; i < n && age >= 0; i++) {
    kids.push({ age, sex: sexOf(rng) });
    age -= rng.int(2, 5);
  }
  return kids;
}

export function turkeyOnline(age: number, sex: 'F' | 'M'): number {
  // TurkStat ICT survey 2024: 88.8% of ages 16-74 use the internet (men 92.2%,
  // women 85.4%), 46.9% of ages 65-74. Other ages are an assumption.
  const byAge = age < 6 ? 0.35 : age < 16 ? 0.85 : age < 25 ? 0.98 : age < 45 ? 0.97 : age < 55 ? 0.9 : age < 65 ? 0.76 : age < 75 ? 0.47 : 0.2;
  return age >= 16 ? byAge * (sex === 'M' ? 1.03 : 0.96) : byAge;
}

export const turkeyProfile: TownProfile = {
  id: 'turkey',
  name: 'Turkish town',
  description: 'Calibrated to Turkey: TurkStat 2023-25 (households, ages, labour, ICT use), TURDEP-II, 2025 minimum wage.',
  restDays: REST_DAYS,
  // 65+ is the usual "elderly" line in TurkStat statistics (10.6% in 2024).
  elderlyAge: 65,
  names: {
    female: [
      'Zeynep', 'Elif', 'Ayşe', 'Fatma', 'Emine', 'Hatice', 'Merve', 'Esra', 'Büşra', 'Defne', 'Ecrin', 'Asel',
      'Zehra', 'Elif Naz', 'Hülya', 'Özlem', 'Gül', 'Sevgi', 'Derya', 'Selin', 'Melek', 'Nur', 'Leyla', 'Sibel',
      'Yasemin', 'Kübra', 'Ebru', 'Canan', 'Meryem', 'Aylin',
    ],
    male: [
      'Mehmet', 'Mustafa', 'Ahmet', 'Ali', 'Hüseyin', 'Hasan', 'İbrahim', 'Yusuf', 'Emre', 'Murat', 'Ömer', 'Burak',
      'Eymen', 'Alparslan', 'Mert', 'Kerem', 'Serkan', 'Osman', 'Halil', 'Kemal', 'Can', 'Oğuz', 'Volkan', 'Ramazan',
      'Recep', 'Cem', 'Furkan', 'Selim', 'Tolga', 'Erkan',
    ],
    family: [
      'Yılmaz', 'Kaya', 'Demir', 'Şahin', 'Çelik', 'Yıldız', 'Yıldırım', 'Öztürk', 'Aydın', 'Özdemir', 'Arslan',
      'Doğan', 'Kılıç', 'Aslan', 'Çetin', 'Kara', 'Koç', 'Kurt', 'Özkan', 'Şimşek', 'Polat', 'Korkmaz', 'Erdem',
      'Güneş', 'Aksoy', 'Tekin', 'Bulut', 'Acar', 'Ünal', 'Avcı',
    ],
  },

  // TurkStat 2025: 3.08 people per household; 20.5% one person (a third of
  // them elderly, 73.5% of those women); 62.7% nuclear families; 13.5% extended.
  household(rng) {
    const roll = rng.next();
    if (roll < 0.205) {
      if (rng.chance(0.33)) return [{ age: rng.int(65, 90), sex: rng.chance(0.735) ? 'F' : 'M' }];
      return [{ age: rng.int(20, 64), sex: sexOf(rng) }];
    }
    // Nuclear families (62.7%): couples without children at home, couples with
    // children, and single parents. The split inside is an assumption.
    if (roll < 0.205 + 0.17) {
      const husband = rng.chance(0.6) ? rng.int(55, 84) : rng.int(24, 40);
      return [{ age: husband, sex: 'M' }, { age: Math.max(20, husband - rng.int(1, 5)), sex: 'F' }];
    }
    if (roll < 0.205 + 0.17 + 0.075) {
      const parent = rng.int(28, 55);
      return [{ age: parent, sex: rng.chance(0.8) ? 'F' : 'M' }, ...childrenFor(parent, rng)];
    }
    const extended = roll >= 0.205 + 0.627 && roll < 0.205 + 0.627 + 0.135;
    if (roll >= 0.205 + 0.627 + 0.135) {
      // Other homes: unrelated adults or siblings sharing (students, workers).
      return Array.from({ length: rng.int(2, 4) }, () => ({ age: rng.int(19, 35), sex: sexOf(rng) }));
    }
    const husband = rng.int(28, 56);
    const wife = Math.max(20, husband - rng.int(1, 5));
    const out: Member[] = [{ age: husband, sex: 'M' }, { age: wife, sex: 'F' }, ...childrenFor(wife, rng)];
    if (extended) {
      // Extended family: a widowed grandparent, sometimes both grandparents.
      out.push({ age: Math.min(92, husband + rng.int(25, 33)), sex: rng.chance(0.65) ? 'F' : 'M' });
      if (rng.chance(0.5)) out.push({ age: Math.min(92, husband + rng.int(27, 35)), sex: out[out.length - 1].sex === 'F' ? 'M' : 'F' });
    }
    return out;
  },

  chronic(age, sex, rng) {
    const out: ChronicCondition[] = [];
    if (age >= 18) {
      // Age bands are an assumption, tuned so adults match TURDEP-II (2010,
      // ages 20+): hypertension 31.4%, diabetes 16.5% (half undiagnosed).
      const band = age < 30 ? 0 : age < 45 ? 1 : age < 60 ? 2 : 3;
      if (rng.chance([0.06, 0.2, 0.45, 0.68][band])) out.push('hypertension');
      if (rng.chance([0.03, 0.1, 0.25, 0.37][band] * (sex === 'F' ? 1.05 : 0.95))) out.push('diabetes');
    }
    // Assumption: about 6% asthma.
    if (rng.chance(0.06)) out.push('asthma');
    return out;
  },

  // Assumption: women somewhat less active than men, as in most surveys.
  activeness(age, sex) {
    if (age >= 65) return 0.35;
    if (age < 18) return 0.65;
    return sex === 'F' ? 0.4 : 0.5;
  },

  homeName: (no, street) => `${street + 1}. Sokak No: ${no}`,

  buildings: {
    parkNorth: { name: 'Millet Bahçesi' },
    gym: { name: 'Gençlik Spor Salonu', hours: { start: hm(7), end: hm(23) } },
    school: { name: 'Atatürk Ortaokulu', hours: { start: hm(8), end: hm(16) }, days: MON_FRI },
    officesNorth: { name: 'Kaymakamlık (District Office)', hours: { start: hm(8), end: hm(17) }, days: MON_FRI },
    hospital: { name: 'Devlet Hastanesi (State Hospital)' },
    // Family health centre (Aile Sağlığı Merkezi): the family doctor, by appointment.
    clinicEast: { name: 'Aile Sağlığı Merkezi', hours: { start: hm(8), end: hm(17) }, days: MON_FRI, waitMinutes: [10, 45] },
    supermarket: { name: 'Çarşı Market', hours: { start: hm(9), end: hm(22) } },
    police: { name: 'Polis Merkezi' },
    officesCentral: { name: 'Belediye (Town Hall)', hours: { start: hm(8), end: hm(17) }, days: MON_FRI },
    officesEast: { name: 'İş Merkezi (Business Centre)', hours: { start: hm(9), end: hm(18) }, days: MON_SAT },
    cafeCorner: { name: 'Kahvehane', hours: { start: hm(7), end: hm(23) } },
    cafeWest: { name: 'Lokanta', hours: { start: hm(11), end: hm(22) } },
    // Private polyclinic: longer hours and Saturdays.
    clinicWest: { name: 'Özel Poliklinik', hours: { start: hm(9), end: hm(20) }, days: MON_SAT, waitMinutes: [10, 40] },
    parkSouth: { name: 'Cumhuriyet Parkı' },
  },

  assignJobs(residents, ctx) {
    const { rng, slot } = ctx;
    const s = shift;
    const { rota } = week;
    const hospital = slot('hospital');
    const fhc = slot('clinicEast');
    const poly = slot('clinicWest');
    const school = slot('school');
    const doctorAge = (r: Resident) => r.age >= 26;
    const female = (r: Resident) => r.sex === 'F';
    const male = (r: Resident) => r.sex === 'M';
    // Working age 18 to 60 (retirement age varies; 60 is an assumption).
    const pool = rng.shuffle(residents.filter((r) => r.age >= 18 && r.age < 60));

    const jobs: Job[] = [
      // State hospital: day and night rotas.
      ['doctor', hospital, s(hm(8), hm(17), MON_FRI), doctorAge],
      ['doctor', hospital, s(hm(8), hm(20), rota(4, 1)), doctorAge],
      ['doctor', hospital, s(hm(20), hm(8), rota(4, 4)), doctorAge],
      ['nurse', hospital, s(hm(8), hm(16), rota(5, 0)), female],
      ['nurse', hospital, s(hm(16), hm(24) - 1, rota(5, 2)), female],
      ['nurse', hospital, s(hm(0), hm(8), rota(5, 4))],
      // Family health centre: a family doctor and a family health worker.
      ['doctor', fhc, s(hm(8), hm(17), MON_FRI), doctorAge],
      ['nurse', fhc, s(hm(8), hm(17), MON_FRI), female],
      // Private polyclinic.
      ['doctor', poly, s(hm(9), hm(18), MON_SAT), doctorAge],
      // Police: three 8-hour shifts.
      ['police', slot('police'), s(hm(8), hm(16), rota(5, 0)), male],
      ['police', slot('police'), s(hm(16), hm(24) - 1, rota(5, 2)), male],
      ['police', slot('police'), s(hm(0), hm(8), rota(5, 4)), male],
      // School: teachers on a single day shift (assumption).
      ['teacher', school, s(hm(8), hm(15, 30), MON_FRI), female],
      ['teacher', school, s(hm(8), hm(15, 30), MON_FRI), female],
      ['teacher', school, s(hm(8), hm(15, 30), MON_FRI)],
      ['shop', slot('supermarket'), s(hm(9), hm(16), rota(6, 0))],
      ['shop', slot('supermarket'), s(hm(15), hm(22), rota(6, 3)), female],
      ['barista', slot('cafeCorner'), s(hm(7), hm(15), rota(6, 1)), male],
      ['barista', slot('cafeWest'), s(hm(11), hm(19), rota(6, 4))],
      ['trainer', slot('gym'), s(hm(14), hm(22), MON_SAT)],
    ];
    for (const [occ, workId, sh, fits] of jobs) hire(pool, occ, workId, sh, fits) ?? hire(pool, occ, workId, sh, occ === 'doctor' ? doctorAge : undefined);

    // Everyone else of working age. Labour force participation (TurkStat 2023,
    // ages 15+): men 71.2%, women 35.8%; unemployment 2024: men 7.1%, women
    // 11.8%. Residual rates tuned so the whole town lands near these.
    const publicOffices = [slot('officesNorth'), slot('officesCentral')];
    for (const r of pool) {
      if (r.occupation !== 'none') continue;
      if (!rng.chance(r.sex === 'M' ? 0.86 : 0.25)) {
        r.occupation = r.sex === 'F' ? 'homemaker' : r.age < 25 ? 'student' : 'none';
        continue;
      }
      if (rng.chance(r.sex === 'M' ? 0.11 : 0.3)) {
        r.occupation = 'unemployed';
        continue;
      }
      r.occupation = 'office';
      // Assumption: about a quarter of the remaining office jobs are public.
      if (rng.chance(0.25)) {
        r.workId = rng.pick(publicOffices);
        r.shift = s(hm(8), hm(17), MON_FRI);
      } else {
        r.workId = slot('officesEast');
        r.shift = s(hm(9), hm(18), rng.chance(0.5) ? MON_SAT : MON_FRI);
      }
    }

    for (const r of residents) {
      if (r.age >= 60) {
        r.occupation = 'retired';
        r.workId = null;
        r.shift = null;
      }
      // Compulsory school from 6 to 17 (12 years), single shift, Monday to Friday.
      if (r.age < 18 && r.occupation === 'student') {
        if (r.age < 6) {
          r.occupation = 'none';
          r.workId = null;
          r.shift = null;
          continue;
        }
        r.workId = school;
        r.shift = s(hm(8, 30), hm(15), MON_FRI);
      }
    }
  },

  routine: {
    // Assumption: lunch around noon to 13:00, dinner around 19:00.
    lunch: [hm(12, 30), hm(12), hm(13)],
    dinner: [hm(19), hm(19, 30), hm(18, 30)],
    adultBedtime: hm(23, 30),
    adultWake: hm(7),
  },

  // Assumption: a typical northern-hemisphere pattern (flu peaks in January and
  // February, stomach bugs and food poisoning in summer); no Turkish monthly
  // incidence series was used.
  season: {
    flu: [2.4, 2.0, 1.2, 0.5, 0.3, 0.2, 0.2, 0.2, 0.3, 0.6, 1.3, 2.0],
    cold: [1.6, 1.5, 1.3, 1.0, 0.7, 0.6, 0.6, 0.6, 0.8, 1.1, 1.4, 1.6],
    gastro: [0.7, 0.7, 0.8, 0.9, 1.1, 1.3, 1.5, 1.5, 1.2, 0.9, 0.8, 0.7],
    foodPoisoning: [0.6, 0.6, 0.7, 0.9, 1.1, 1.4, 1.6, 1.7, 1.4, 1.0, 0.8, 0.6],
  },
  defaultStartMonth: 0,
  // Central Anatolia (Ankara-like), looks only: cold winters, rain and snow in
  // winter and spring, dry hot summers, rare dust. Assumption.
  climate: {
    cloudy: [0.38, 0.35, 0.32, 0.3, 0.25, 0.15, 0.06, 0.06, 0.1, 0.22, 0.3, 0.38],
    rain: [0.18, 0.16, 0.16, 0.16, 0.15, 0.1, 0.03, 0.03, 0.05, 0.1, 0.12, 0.18],
    dust: [0, 0, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0, 0, 0, 0],
    temperature: [0, 2, 6, 11, 16, 20, 24, 24, 19, 13, 7, 2],
  },
  // Monthly take-home pay in Turkish lira, 2025. The net minimum wage is
  // 22,104 TL (Ministry of Labour); the rest are assumptions around it.
  money: {
    currency: 'TRY',
    monthlyIncome: (occupation) =>
      ({ doctor: 110_000, nurse: 50_000, police: 55_000, teacher: 50_000, office: 35_000, shop: 24_000, barista: 22_104, trainer: 26_000, retired: 17_000, homemaker: 0, unemployed: 0, student: 0, none: 0 })[occupation],
  },
  online: turkeyOnline,
  // Assumption: everyone reads Turkish; English is commoner among the young and
  // tech-savvy; a small Arabic-reading group (Syrian families under temporary
  // protection, about 3% of the population).
  languages: (age, techSavvy) => {
    const english = age < 18 ? 0.35 : age < 40 ? 0.45 * (0.5 + techSavvy) : age < 60 ? 0.2 * (0.5 + techSavvy) : 0.05;
    return [
      [['tr'], 0.97 - english],
      [['tr', 'en'], english],
      [['ar', 'tr'], 0.03],
    ];
  },
};
