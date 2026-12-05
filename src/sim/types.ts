export type BuildingKind =
  | 'home'
  | 'hospital'
  | 'clinic'
  | 'police'
  | 'school'
  | 'office'
  | 'park'
  | 'gym'
  | 'supermarket'
  | 'cafe';

export type Activity =
  | 'sleeping'
  | 'home'
  | 'eating'
  | 'working'
  | 'school'
  | 'exercising'
  | 'playing'
  | 'walking'
  | 'shopping'
  | 'socializing'
  | 'commuting'
  | 'resting'
  | 'clinic'
  | 'hospitalized';

export type AgeGroup = 'toddler' | 'child' | 'teen' | 'adult' | 'elderly';

export type Occupation =
  | 'none'
  | 'student'
  | 'doctor'
  | 'nurse'
  | 'police'
  | 'teacher'
  | 'office'
  | 'shop'
  | 'barista'
  | 'trainer'
  | 'retired'
  | 'homemaker'
  | 'unemployed';

export type ChronicCondition = 'hypertension' | 'diabetes' | 'asthma';

export interface Point {
  x: number;
  y: number;
}

/** Opening hours in minutes of day. start > end means it wraps past midnight. */
export interface Hours {
  start: number;
  end: number;
}

export interface Building {
  id: number;
  kind: BuildingKind;
  name: string;
  /** Tile rectangle. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Road tile people walk to/from when entering or leaving. */
  entrance: Point;
  hours: Hours | 'always';
  /** Days open, indexed by weekday (0 = Monday). Missing = every day. */
  days?: boolean[];
  /** Typical wait before a consultation, in minutes [min, max] (clinics only). */
  waitMinutes?: [number, number];
  /** Outdoor spaces spread disease much less. */
  outdoor: boolean;
}

export interface PlanBlock {
  start: number; // minute of day, inclusive
  end: number; // minute of day, exclusive
  activity: Activity;
  buildingId: number;
}

export interface Shift {
  start: number;
  end: number; // may be < start for night shifts
  /** days[d] = works a shift that starts on weekday d (0 = Monday). */
  days: boolean[];
}

export interface Traits {
  activeness: number;
  healthConsciousness: number;
  sociability: number;
  techSavvy: number;
  /**
   * Uses the internet (has a smartphone or other access). Residents offline
   * never adopt an app. From the profile's `online` shares; true by default.
   */
  online: boolean;
}

export interface Needs {
  health: number; // 0..100
  energy: number; // 0..100
  satiety: number; // 0..100
  fitness: number; // 0..100
}

export type DiseaseId = 'cold' | 'flu' | 'gastro' | 'foodPoisoning' | 'sprain' | 'chronicFlare';

export interface Illness {
  disease: DiseaseId;
  stage: 'incubating' | 'symptomatic';
  /** Hours left in incubation. */
  incubationLeft: number;
  /** Hours elapsed while symptomatic (advances faster when treated). */
  progress: number;
  duration: number;
  peak: number;
  severity: number; // 0..1
  treated: boolean;
  /** Highest severity threshold already reported as a key moment. */
  reportedLevel: number;
}

export interface CareState {
  /** Waiting to go to the clinic as soon as it opens. */
  pendingClinic: boolean;
  /** Clinic the resident is heading to / waiting in. */
  clinicId: number | null;
  /** Sim minute the consultation ends (set on arrival). */
  atClinicUntil: number | null;
  /** On the way to hospital. */
  hospitalBound: boolean;
  admitted: boolean;
}

export interface Resident {
  id: number;
  firstName: string;
  lastName: string;
  age: number;
  ageGroup: AgeGroup;
  sex: 'F' | 'M';
  occupation: Occupation;
  homeId: number;
  workId: number | null;
  shift: Shift | null;
  /** Optional second job, e.g. a public doctor's private evening clinic (dual practice). */
  secondJob?: { workId: number; shift: Shift } | null;
  wake: number;
  bedtime: number;
  traits: Traits;
  chronic: ChronicCondition[];
  /** Ids of app plugins this resident uses. */
  apps: string[];
  needs: Needs;
  illness: Illness | null;
  /** disease -> absolute sim minute until which the resident is immune. */
  immunity: Partial<Record<DiseaseId, number>>;
  plan: PlanBlock[];
  planDay: number;
  care: CareState;
  activity: Activity;
  /** Building the resident is in, null while walking. */
  locationId: number | null;
  targetId: number | null;
  targetActivity: Activity;
  pos: Point;
  path: Point[];
  pathIndex: number;
  speed: number; // tiles per sim minute
  stats: { clinicVisits: number; hospitalStays: number; illnesses: number; appUses: number };
}
