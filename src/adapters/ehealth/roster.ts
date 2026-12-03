import type { Building, ChronicCondition, Resident } from '../../sim/types';

/** Shapes returned by the e-health app's GET /api/sim/roster (SIM_MODE only). */
export interface RosterPatient {
  id: string;
  email: string;
  nationalId: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: 'male' | 'female' | 'other';
  district: string | null;
  activeIcdCodes: string[];
}

export interface RosterDoctor {
  userId: string;
  doctorId: string;
  email: string;
  firstName: string;
  lastName: string;
  specialization: string;
  facilityId: string;
  facilityName: string;
  facilityType: string;
  hasSchedule: boolean;
}

export interface Roster {
  patients: RosterPatient[];
  doctors: RosterDoctor[];
}

/** ICD-10 prefixes the seed uses for the sim's chronic conditions. */
const CHRONIC_ICD: Record<ChronicCondition, string> = { hypertension: 'I10', diabetes: 'E11', asthma: 'J45' };

export function ageOn(dateOfBirth: string, on: Date): number {
  const dob = new Date(dateOfBirth + 'T00:00:00');
  let age = on.getFullYear() - dob.getFullYear();
  const m = on.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && on.getDate() < dob.getDate())) age--;
  return age;
}

/**
 * Pair sim residents with e-health patient accounts, one-to-one.
 * Prefers the same sex, a close age and matching chronic conditions, so a
 * diabetic sim resident logs into an account that already has a diabetes record.
 * Residents are matched in order of how constrained they are (chronic first).
 */
export function pairResidents(residents: readonly Resident[], patients: readonly RosterPatient[], today: Date, minAge = 13): Map<number, RosterPatient> {
  const pairs = new Map<number, RosterPatient>();
  const free = new Set(patients.filter((p) => ageOn(p.dateOfBirth, today) >= minAge));
  const order = residents
    .filter((r) => r.age >= minAge)
    .slice()
    .sort((a, b) => b.chronic.length - a.chronic.length || b.age - a.age);

  for (const r of order) {
    let best: RosterPatient | null = null;
    let bestCost = Infinity;
    for (const p of free) {
      const cost = pairCost(r, p, today);
      if (cost < bestCost) {
        bestCost = cost;
        best = p;
      }
    }
    if (!best) break;
    pairs.set(r.id, best);
    free.delete(best);
  }
  return pairs;
}

function pairCost(r: Resident, p: RosterPatient, today: Date): number {
  const sex = (r.sex === 'F') === (p.gender === 'female') ? 0 : 25;
  const age = Math.abs(ageOn(p.dateOfBirth, today) - r.age);
  let chronic = 0;
  for (const c of r.chronic) if (!p.activeIcdCodes.some((code) => code.startsWith(CHRONIC_ICD[c]))) chronic += 12;
  return sex + age + chronic;
}

/** Which e-health facility stands in for each sim care building. */
export interface FacilityLink {
  buildingId: number;
  buildingName: string;
  facilityName: string;
  /** Doctors there with a booking schedule. */
  doctors: RosterDoctor[];
  /** Doctors who receive emergency check-ins (hospital only). */
  erDoctors: RosterDoctor[];
}

/**
 * Sim clinics map to the two public primary care centres, and the sim hospital
 * to the general teaching hospital. Falls back by facility type if names change.
 */
export function linkFacilities(buildings: readonly Building[], doctors: readonly RosterDoctor[]): Map<number, FacilityLink> {
  const byFacility = new Map<string, RosterDoctor[]>();
  for (const d of doctors) {
    const list = byFacility.get(d.facilityName) ?? [];
    list.push(d);
    byFacility.set(d.facilityName, list);
  }
  const names = [...byFacility.keys()];
  const ofType = (type: string) => names.filter((n) => byFacility.get(n)![0].facilityType === type);
  const primary = ofType('primary_care');
  const clinics = primary.length > 0 ? primary : ofType('clinic');
  const hospitals = ofType('hospital');
  const general = hospitals.find((n) => /general/i.test(n)) ?? hospitals[0];

  const links = new Map<number, FacilityLink>();
  let ci = 0;
  for (const b of buildings) {
    let facilityName: string | undefined;
    if (b.kind === 'clinic') facilityName = clinics[ci++ % Math.max(1, clinics.length)];
    else if (b.kind === 'hospital') facilityName = general;
    if (!facilityName) continue;
    const staff = byFacility.get(facilityName) ?? [];
    links.set(b.id, {
      buildingId: b.id,
      buildingName: b.name,
      facilityName,
      doctors: staff.filter((d) => d.hasSchedule),
      erDoctors: staff.filter((d) => /emergency/i.test(d.specialization)),
    });
  }
  return links;
}
