import type { BuildingSlot, TownProfile } from '../../profile';
import { IRAQ_OPTIONS, iraqOnline, iraqProfile, iraqiTown } from './iraq';

/**
 * A neighbourhood in Erbil (Hawler), capital of the Kurdistan Region of Iraq.
 * It shares the Iraqi base (week, opening hours, staffing, seasons, chronic
 * disease rates from the national STEPS survey) and changes what is known to
 * differ: smaller families and an older population (2024 census, Kurdistan
 * Region), work (KRSO Labour Force Survey 2021, Erbil), Kurdish names and
 * language, and a wetter, cooler climate. Figures and assumptions are listed
 * in docs/calibration.md under "Erbil".
 */

const NAMES: Record<BuildingSlot, string> = {
  parkNorth: 'Minara Park',
  gym: 'Hawler Sports Club',
  school: 'Nishtiman Basic School',
  officesNorth: 'Governorate Directorate',
  hospital: 'Shar General Hospital',
  clinicEast: 'Ankawa Road PHC Centre',
  supermarket: 'Bazar Market',
  police: 'Police Station',
  officesCentral: 'Municipality Offices',
  officesEast: 'Private Business Centre',
  cafeCorner: 'Qalat Tea House',
  cafeWest: 'Kurdistan Restaurant',
  clinicWest: "Doctors' Private Clinics",
  parkSouth: 'Shanadar Garden',
};

export const erbilProfile: TownProfile = {
  ...iraqProfile,
  id: 'erbil',
  name: 'Erbil neighbourhood (Kurdistan Region)',
  description: 'Iraqi base adjusted to Erbil: 2024 census (Kurdistan Region), KRSO LFS 2021, Kurdish names and language.',
  names: {
    female: [
      'Shilan', 'Nazdar', 'Avin', 'Shirin', 'Dilan', 'Sozan', 'Bahar', 'Hero', 'Rezan', 'Shno', 'Rozhin', 'Lana',
      'Zhyan', 'Kani', 'Chra', 'Nasik', 'Awaz', 'Bayan', 'Sharmin', 'Gulala', 'Hana', 'Sara', 'Shadan', 'Narin',
      'Shene', 'Rozh', 'Banaz', 'Tara', 'Jwan', 'Kazhal',
    ],
    male: [
      'Karwan', 'Aras', 'Dilshad', 'Rebwar', 'Hawre', 'Shvan', 'Kawa', 'Soran', 'Zana', 'Hemin', 'Baran', 'Hiwa',
      'Azad', 'Sherzad', 'Bakhtiar', 'Nawzad', 'Rekan', 'Dara', 'Shakhawan', 'Ari', 'Mohammed', 'Ahmed', 'Omar',
      'Ali', 'Yousif', 'Sirwan', 'Goran', 'Barzan', 'Hardi', 'Peshawa',
    ],
    family: [
      'Ahmed', 'Mohammed', 'Hassan', 'Aziz', 'Rasul', 'Mustafa', 'Abdullah', 'Kareem', 'Qadir', 'Salih', 'Hamad',
      'Ismail', 'Othman', 'Faraj', 'Jalal', 'Rashid', 'Saeed', 'Mahmood', 'Taha', 'Amin', 'Khalid', 'Sharif',
      'Hawrami', 'Barzinji', 'Shwani', 'Hamawandi', 'Dizayee', 'Zebari', 'Talabani', 'Jaff',
    ],
  },
  ...iraqiTown({
    // Census 2024, Kurdistan Region: 4.3 people per household, 31.9% under 15,
    // 4.4% aged 65+. Fewer children per mother than the Iraqi base (tuned).
    kids: [
      [1, 0.08],
      [2, 0.24],
      [3, 0.3],
      [4, 0.22],
      [5, 0.11],
      [6, 0.05],
    ],
    femaleHeaded: IRAQ_OPTIONS.femaleHeaded,
    grandparent: 0.22,
    // KRSO LFS 2021, Erbil: participation 75.4% (men), 18.6% (women);
    // unemployment 14.7% (men), 30.1% (women). Public sector 38.4% of jobs
    // in the Region (residual share tuned below that, as staff jobs are public).
    labour: { inForce: { M: 0.74, F: 0.1 }, unemployed: { M: 0.43, F: 0.65 }, publicShare: 0.35 },
  }),
  buildings: Object.fromEntries(
    Object.entries(iraqProfile.buildings).map(([slot, spec]) => [slot, { ...spec, name: NAMES[slot as BuildingSlot] }]),
  ) as TownProfile['buildings'],
  homeName: (no, street) => `House ${no}, Street ${street + 1}`,
  // Erbil is wetter and cooler than central Iraq: winter rain (about three
  // times Hillah's), fewer dust storms. Assumption, looks only.
  climate: {
    cloudy: [0.35, 0.32, 0.3, 0.25, 0.12, 0.03, 0.02, 0.02, 0.04, 0.14, 0.26, 0.34],
    rain: [0.2, 0.18, 0.18, 0.12, 0.04, 0, 0, 0, 0, 0.05, 0.14, 0.2],
    dust: [0.01, 0.02, 0.04, 0.05, 0.05, 0.06, 0.05, 0.03, 0.02, 0.02, 0.01, 0.01],
    temperature: [7, 9, 13, 18, 25, 31, 35, 34, 29, 22, 14, 9],
  },
  // National figure (DataReportal 2025); no Kurdistan-only survey was found.
  online: iraqOnline,
  // Assumption: Kurdish (Sorani) is the main written language. Older Kurds
  // mostly also read Arabic, younger ones less so; a minority of Arabic-only
  // readers (Arab residents and displaced families); English as in Iraq.
  languages: (age, techSavvy) => {
    const english = age < 18 ? 0.25 : age < 40 ? 0.35 * (0.5 + techSavvy) : age < 60 ? 0.2 * (0.5 + techSavvy) : 0.05;
    const arabic = age < 30 ? 0.35 : age < 50 ? 0.65 : 0.75;
    const kurds = 0.92;
    return [
      [['ku'], kurds * (1 - arabic) * (1 - english)],
      [['ku', 'ar'], kurds * arabic * (1 - english)],
      [['ku', 'en'], kurds * (1 - arabic) * english],
      [['ku', 'ar', 'en'], kurds * arabic * english],
      [['ar'], 1 - kurds],
    ];
  },
};
