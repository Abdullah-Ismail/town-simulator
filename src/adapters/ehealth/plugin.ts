import { SessionPool, type ApiClient, type Session } from '../../integration/http';
import { TaskQueue } from '../../integration/queue';
import type { KeyMoment } from '../../sim/behavior/brain';
import { MINUTES_PER_DAY } from '../../sim/clock';
import type { TimedEvent } from '../../sim/events';
import { DISEASES, HOSPITAL, SICK_LEAVE } from '../../sim/health';
import type { TownMap } from '../../sim/map';
import type { AppAdvice, AppPlugin, PluginAPI } from '../../sim/plugins/plugin';
import { Rng } from '../../sim/rng';
import type { DiseaseId, Illness, Resident } from '../../sim/types';
import type { FacilityLink, RosterDoctor, RosterPatient } from './roster';

export type Urgency = 'low' | 'medium' | 'high' | 'emergency';
export type CareNeed = 'rest' | 'clinic' | 'hospital';
/** Who triages: the rule-based stand-in, or the app's own AI checker over its API. */
export type TriageEngine = 'stand-in' | 'app-ai';

/** One use of the symptom checker, with the sim's ground truth beside it. */
export interface TriageRecord {
  engine: TriageEngine;
  /** The stand-in's verdict on the same report, kept for side-by-side comparison. */
  standIn: { urgency: Urgency; recommend: CareNeed };
  /** Set when the app's AI checker failed; the stand-in verdict was used instead. */
  aiError?: string;
  ai?: { shouldSeekCare: boolean; recommendation: string; conditions: string[]; specialist: string };
  residentId: number;
  simMinute: number;
  moment: KeyMoment['kind'];
  disease: DiseaseId;
  severityNow: number;
  peak: number;
  /** What the resident needed at the moment of the check (from their severity then). */
  trueNeed: CareNeed;
  /** What the illness eventually needed (from where it peaks); unknowable at onset. */
  eventualNeed: CareNeed;
  urgency: Urgency;
  recommend: CareNeed;
  /** The symptom report the app's checker takes as input. */
  report: SymptomReport;
}

/** Same fields as the app's POST /api/assistant/symptom-check body. */
export interface SymptomReport {
  location: string;
  duration: string;
  severity: number;
  associatedSymptoms: string[];
  history: string;
}

export interface BookingRecord {
  residentId: number;
  via: 'app' | 'front-desk';
  facility: string;
  ok: boolean;
  /** Hours from the moment care was wanted to the slot the app offered. */
  waitHours?: number;
  error?: string;
}

export interface VisitRecord {
  residentId: number;
  kind: 'clinic' | 'emergency';
  facility: string;
  checkedIn: boolean;
  completed: boolean;
  diagnosis: boolean;
  prescription: boolean;
  errors: string[];
}

export interface EHealthMetrics {
  triage: TriageRecord[];
  bookings: BookingRecord[];
  visits: VisitRecord[];
  cancellations: { ok: number; failed: number; errors: string[] };
  vitals: { ok: number; failed: number };
  refills: {
    requested: number;
    alreadyPending: number;
    noMedication: number;
    failed: number;
    /** Decisions made by sim doctors through GET/PATCH /api/doctor/refills. */
    approved: number;
    rejected: number;
    /** Sim hours from the patient's request to the doctor's decision. */
    turnaroundHours: number[];
    decisionErrors: number;
    /** The app has no doctor refill endpoint (404): older app version. */
    unsupported: boolean;
  };
  notifications: { checks: number; received: number };
  /** Sim events for residents with no e-health account (children under 13). */
  unlinkedCareEvents: number;
}

export interface EHealthPluginOptions {
  client: ApiClient;
  map: TownMap;
  /** Sim resident id -> paired e-health patient. */
  pairs: Map<number, RosterPatient>;
  /** Sim building id -> e-health facility. */
  facilities: Map<number, FacilityLink>;
  /** Real-world time of sim minute 0. Sim time maps 1:1 onto the real calendar from here. */
  baseDate: Date;
  password?: string;
  seed?: number;
  /** Parallel HTTP calls. */
  concurrency?: number;
  /** Every doctor in the app; they review their refill queue during PHC hours. */
  doctors?: RosterDoctor[];
  /** 'app-ai' calls the app's POST /api/assistant/symptom-check (needs ANTHROPIC_API_KEY in the app). */
  triage?: TriageEngine;
}

/** The app's SymptomCheckResult. */
interface AppSymptomResult {
  possibleConditions: { name: string; probability: number; description: string }[];
  urgencyLevel: Urgency;
  recommendation: string;
  suggestedSpecialist: string;
  shouldSeekCare: boolean;
}

/** How a resident acts on the app's urgency level (same mapping as the stand-in). */
export function careFromUrgency(u: Urgency): CareNeed {
  return u === 'emergency' ? 'hospital' : u === 'low' ? 'rest' : 'clinic';
}

/** Iraqi public PHCs work Sunday to Thursday; doctors clear refills late morning and before closing. */
const REFILL_REVIEW_HOURS = [11, 13];
const WORK_DAYS = new Set([0, 1, 2, 3, 4]);
/** Share of otherwise-fine refills a doctor still sends back for a routine review. */
const ROUTINE_REVIEW_RATE = 0.05;

interface PendingRefill {
  id: string;
  patient_id: string;
  medication_id: string;
  medication_name: string;
}

interface Booking {
  appointmentId: string;
  doctor: RosterDoctor;
  facility: string;
  slot: string;
}

interface CareSpec {
  icd: string;
  description: string;
  rx?: { name: string; dosage: string; frequency: string; duration: string };
}

const CARE: Record<Exclude<DiseaseId, 'chronicFlare'>, CareSpec> = {
  cold: { icd: 'J00', description: 'Acute nasopharyngitis (common cold)' },
  flu: {
    icd: 'J11.1',
    description: 'Influenza with other respiratory manifestations',
    rx: { name: 'Oseltamivir', dosage: '75 mg', frequency: 'Twice daily', duration: '5 days' },
  },
  gastro: {
    icd: 'A08.4',
    description: 'Viral intestinal infection',
    rx: { name: 'Oral rehydration salts', dosage: '1 sachet', frequency: 'After each loose stool', duration: '3 days' },
  },
  foodPoisoning: {
    icd: 'A05.9',
    description: 'Bacterial foodborne intoxication',
    rx: { name: 'Oral rehydration salts', dosage: '1 sachet', frequency: 'After each loose stool', duration: '3 days' },
  },
  sprain: {
    icd: 'S93.4',
    description: 'Sprain of ankle',
    rx: { name: 'Ibuprofen', dosage: '400 mg', frequency: 'Three times daily with food', duration: '5 days' },
  },
};

const FLARE: Record<string, CareSpec> = {
  hypertension: {
    icd: 'I16.9',
    description: 'Hypertensive crisis',
    rx: { name: 'Amlodipine', dosage: '5 mg', frequency: 'Once daily', duration: '30 days' },
  },
  diabetes: {
    icd: 'E11.65',
    description: 'Type 2 diabetes mellitus with hyperglycaemia',
    rx: { name: 'Metformin', dosage: '500 mg', frequency: 'Twice daily', duration: '30 days' },
  },
  asthma: {
    icd: 'J45.901',
    description: 'Asthma with acute exacerbation',
    rx: { name: 'Salbutamol inhaler', dosage: '2 puffs', frequency: 'As needed', duration: '14 days' },
  },
};

const SYMPTOMS: Record<DiseaseId, { location: string; associated: string[] }> = {
  cold: { location: 'Nose and throat', associated: ['runny nose', 'sneezing', 'sore throat'] },
  flu: { location: 'Whole body', associated: ['fever', 'muscle aches', 'cough', 'fatigue'] },
  gastro: { location: 'Abdomen', associated: ['diarrhoea', 'nausea', 'stomach cramps'] },
  foodPoisoning: { location: 'Abdomen', associated: ['vomiting', 'diarrhoea', 'stomach cramps'] },
  sprain: { location: 'Ankle', associated: ['swelling', 'pain when walking', 'bruising'] },
  chronicFlare: { location: 'Chest', associated: ['headache', 'dizziness', 'shortness of breath'] },
};

export function careSpec(disease: DiseaseId, r: Readonly<Resident>): CareSpec {
  if (disease !== 'chronicFlare') return CARE[disease];
  return FLARE[r.chronic[0] ?? ''] ?? { icd: 'R69', description: 'Flare-up of a chronic condition' };
}

function needAt(severity: number, disease: DiseaseId): CareNeed {
  if (severity >= HOSPITAL) return 'hospital';
  if (severity >= SICK_LEAVE || disease === 'sprain' || disease === 'chronicFlare') return 'clinic';
  return 'rest';
}

/** What the resident needs right now, judged from their current severity. */
export function needNow(ill: Pick<Illness, 'severity' | 'disease'>): CareNeed {
  return needAt(ill.severity, ill.disease);
}

/** What the illness will eventually need, judged from where it peaks. */
export function eventualNeed(ill: Pick<Illness, 'peak' | 'disease'>): CareNeed {
  return needAt(ill.peak, ill.disease);
}

/** Symptoms a patient would add once an illness turns serious (red flags). */
const SEVERE_SYMPTOMS: Record<DiseaseId, string[]> = {
  cold: ['high fever'],
  flu: ['high fever over 39.5 C', 'shortness of breath', 'chest pain when breathing'],
  gastro: ['unable to keep fluids down', 'dizziness when standing', 'very little urine'],
  foodPoisoning: ['unable to keep fluids down', 'blood in stool', 'dizziness when standing'],
  sprain: ['cannot put any weight on it', 'foot looks deformed'],
  chronicFlare: [],
};
const FLARE_SEVERE: Record<string, string[]> = {
  hypertension: ['severe headache', 'blurred vision', 'chest tightness'],
  diabetes: ['extreme thirst', 'confusion', 'vomiting'],
  asthma: ['wheezing at rest', 'cannot speak in full sentences', 'reliever inhaler not helping'],
};

function reportedSymptoms(r: Readonly<Resident>, ill: Pick<Illness, 'severity' | 'disease'>): string[] {
  const base = SYMPTOMS[ill.disease].associated;
  if (ill.severity < 0.6) return base;
  const extra = ill.disease === 'chronicFlare' ? FLARE_SEVERE[r.chronic[0] ?? ''] ?? [] : SEVERE_SYMPTOMS[ill.disease];
  return [...base, ...extra];
}

/**
 * Rule-based stand-in for the app's AI symptom checker (the real one needs an
 * Anthropic key). It sees only what a patient would type: a 1-10 severity they
 * feel (with noise), their symptoms and history, never the hidden peak.
 */
export function standInTriage(r: Readonly<Resident>, ill: Illness, rng: Rng): { report: SymptomReport; urgency: Urgency; recommend: CareNeed } {
  const felt = Math.min(1, Math.max(0.05, ill.severity + rng.normal(0, 0.08)));
  const score = Math.max(1, Math.min(10, Math.round(felt * 10)));
  const s = SYMPTOMS[ill.disease];
  const history = [r.age >= 65 ? `age ${r.age}` : '', ...r.chronic].filter(Boolean).join(', ');
  const hours = Math.max(1, Math.round(ill.progress));
  const report: SymptomReport = {
    location: s.location,
    duration: hours < 24 ? `${hours} hours` : `${Math.round(hours / 24)} days`,
    severity: score,
    associatedSymptoms: reportedSymptoms(r, ill),
    history,
  };
  let urgency: Urgency = score >= 8 ? 'emergency' : score >= 6 ? 'high' : score >= 4 ? 'medium' : 'low';
  const risky = r.age >= 65 || r.chronic.length > 0 || ill.disease === 'sprain' || ill.disease === 'chronicFlare';
  if (risky && urgency === 'low') urgency = 'medium';
  const recommend: CareNeed = urgency === 'emergency' ? 'hospital' : urgency === 'low' ? 'rest' : 'clinic';
  return { report, urgency, recommend };
}

function severityWord(sev: number): 'mild' | 'moderate' | 'severe' {
  return sev < 0.35 ? 'mild' : sev < 0.65 ? 'moderate' : 'severe';
}

/**
 * The real e-health app as a town plug-in. Residents paired with an Al-Rafidain
 * account use it through its HTTP API: symptom check, booking, cancelling,
 * logging vitals, refills and notifications. Sim doctors complete visits,
 * check emergencies in, and add diagnoses and prescriptions.
 *
 * Plug-in hooks are synchronous, so API work is queued per resident (keeping
 * each resident's calls in order) and the bridge awaits `flush()` every sim hour.
 */
export class EHealthPlugin implements AppPlugin {
  readonly id = 'ehealth';
  readonly name = 'e-Health (Al-Rafidain)';
  readonly description = 'The real e-health app, used over its HTTP API by residents paired with Al-Rafidain accounts.';

  readonly metrics: EHealthMetrics = {
    triage: [],
    bookings: [],
    visits: [],
    cancellations: { ok: 0, failed: 0, errors: [] },
    vitals: { ok: 0, failed: 0 },
    refills: { requested: 0, alreadyPending: 0, noMedication: 0, failed: 0, approved: 0, rejected: 0, turnaroundHours: [], decisionErrors: 0, unsupported: false },
    notifications: { checks: 0, received: 0 },
    unlinkedCareEvents: 0,
  };

  private readonly opts: Required<Omit<EHealthPluginOptions, 'seed'>>;
  private readonly rng: Rng;
  private readonly sessions: SessionPool;
  private readonly queue: TaskQueue;
  private readonly bookings = new Map<number, Booking>();
  private readonly refilled = new Set<number>();
  /** medication id -> sim minute the refill was requested. */
  private readonly refillRequestedAt = new Map<string, number>();
  /** e-health patient id -> sim resident id. */
  private readonly residentByPatient = new Map<string, number>();
  private readonly touchedToday = new Set<number>();
  private doctorTurn = 0;

  constructor(options: EHealthPluginOptions) {
    this.opts = { password: 'password123', concurrency: 6, doctors: [], triage: 'stand-in', ...options };
    for (const [rid, p] of options.pairs) this.residentByPatient.set(p.id, rid);
    this.rng = new Rng(options.seed ?? 7);
    this.sessions = new SessionPool(options.client, () => this.opts.password);
    this.queue = new TaskQueue(this.opts.concurrency);
  }

  get triageEngine(): TriageEngine {
    return this.opts.triage;
  }

  /** Real-world time for a sim minute. */
  realAt(simMinute: number): Date {
    return new Date(this.opts.baseDate.getTime() + simMinute * 60_000);
  }

  // ------------------------------------------------------------------ hooks

  adoption(r: Readonly<Resident>, rng: Rng): boolean {
    return this.opts.pairs.has(r.id) && rng.chance(Math.min(1, r.traits.techSavvy * 1.1));
  }

  onKeyMoment(r: Readonly<Resident>, moment: KeyMoment, api: PluginAPI): AppAdvice | void {
    const ill = moment.illness;
    const t = standInTriage(r, ill, this.rng);
    const record: TriageRecord = {
      engine: this.opts.triage,
      standIn: { urgency: t.urgency, recommend: t.recommend },
      residentId: r.id,
      simMinute: api.now,
      moment: moment.kind,
      disease: ill.disease,
      severityNow: ill.severity,
      peak: ill.peak,
      trueNeed: needNow(ill),
      eventualNeed: eventualNeed(ill),
      urgency: t.urgency,
      recommend: t.recommend,
      report: t.report,
    };
    this.metrics.triage.push(record);
    const label = DISEASES[ill.disease].label;

    if (this.opts.triage === 'app-ai') {
      // The hook is synchronous and the AI answers over the network, so the
      // resident decides this moment on their own; the app's answer drives the booking.
      const now = api.now;
      this.enqueue(r.id, () => this.aiTriage(r, record, now, label, api));
      return;
    }

    api.emit({ type: 'app.used', residentId: r.id, appId: this.id, detail: `${label}: urgency ${t.urgency}, recommends ${t.recommend}` });

    if (t.recommend === 'clinic' && !this.bookings.has(r.id)) {
      const clinic = this.nearestClinic(r);
      const now = api.now;
      if (clinic) this.enqueue(r.id, () => this.book(r, clinic, now, 'app').then(() => undefined));
    }
    return { appId: this.id, recommend: t.recommend, message: `e-Health checker: ${label}, ${t.urgency} urgency, ${t.recommend}` };
  }

  onEvent(e: TimedEvent, api: PluginAPI): void {
    if (e.type !== 'clinic.visit' && e.type !== 'hospital.admitted' && e.type !== 'illness.recovered') return;
    const r = api.resident(e.residentId);
    if (!r) return;
    if (!this.opts.pairs.has(r.id)) {
      if (e.type !== 'illness.recovered') this.metrics.unlinkedCareEvents++;
      return;
    }
    const illness = r.illness ? { disease: r.illness.disease, severity: r.illness.severity } : null;
    const now = api.now;
    if (e.type === 'clinic.visit') {
      const link = this.opts.facilities.get(e.clinicId);
      if (link) this.enqueue(r.id, () => this.clinicVisit(r, link, now, illness));
    } else if (e.type === 'hospital.admitted') {
      const link = this.opts.facilities.get(this.opts.map.byKind('hospital')[0].id);
      if (link) this.enqueue(r.id, () => this.emergency(r, link, { disease: e.disease, severity: e.severity }));
    } else {
      this.enqueue(r.id, () => this.cancelIfBooked(r, 'recovered before the visit'));
    }
  }

  onHour(api: PluginAPI): void {
    const mod = api.now % MINUTES_PER_DAY;
    const day = Math.floor(api.now / MINUTES_PER_DAY);
    for (const r of api.residents()) {
      if (!r.apps.includes(this.id)) continue;
      const myDay = r.id % 7 === day % 7;
      if (mod === 8 * 60 && myDay && r.chronic.length > 0) this.enqueue(r.id, () => this.logVitals(r));
      if (mod === 9 * 60 && myDay && r.chronic.length > 0 && !this.refilled.has(r.id)) {
        this.refilled.add(r.id);
        const now = api.now;
        this.enqueue(r.id, () => this.requestRefill(r, now));
      }
      if (mod === 20 * 60 && this.touchedToday.has(r.id)) this.enqueue(r.id, () => this.checkNotifications(r));
    }
    if (mod === 20 * 60) this.touchedToday.clear();

    const workDay = WORK_DAYS.has(this.realAt(api.now).getDay());
    if (workDay && REFILL_REVIEW_HOURS.some((h) => mod === h * 60) && !this.metrics.refills.unsupported && this.refillRequestedAt.size > 0) {
      const now = api.now;
      this.opts.doctors.forEach((d) => this.queue.push(`doctor:${d.userId}`, () => this.reviewRefills(d, now, api)));
    }
  }

  /** Wait until every queued API call has finished. */
  flush(): Promise<void> {
    return this.queue.flush();
  }

  // ------------------------------------------------------------- app flows

  /** Run the app's real AI symptom checker on the resident's report, then act on it. */
  private async aiTriage(r: Readonly<Resident>, record: TriageRecord, simMinute: number, label: string, api: PluginAPI): Promise<void> {
    const res = await this.patient(r).post<AppSymptomResult>('/api/assistant/symptom-check', '/api/assistant/symptom-check', record.report);
    if (res.ok && res.data?.urgencyLevel) {
      const d = res.data;
      record.urgency = d.urgencyLevel;
      record.recommend = careFromUrgency(d.urgencyLevel);
      record.ai = {
        shouldSeekCare: d.shouldSeekCare,
        recommendation: d.recommendation,
        conditions: d.possibleConditions.map((c) => `${c.name} (${Math.round(c.probability * 100)}%)`),
        specialist: d.suggestedSpecialist,
      };
    } else {
      record.aiError = `${res.status}: ${res.error ?? 'no result'}`;
    }
    api.emit({ type: 'app.used', residentId: r.id, appId: this.id, detail: `${label}: AI urgency ${record.urgency}, recommends ${record.recommend}${record.aiError ? ' (AI failed, stand-in used)' : ''}` });
    if (record.recommend === 'clinic' && !this.bookings.has(r.id)) {
      const clinic = this.nearestClinic(r);
      if (clinic) await this.book(r, clinic, simMinute, 'app');
    }
  }

  private async book(r: Readonly<Resident>, clinic: FacilityLink, simMinute: number, via: 'app' | 'front-desk'): Promise<Booking | null> {
    const patient = this.patient(r);
    const from = this.realAt(simMinute).getTime();
    const record = (ok: boolean, extra: Partial<BookingRecord>) =>
      this.metrics.bookings.push({ residentId: r.id, via, facility: clinic.facilityName, ok, ...extra });
    if (clinic.doctors.length === 0) {
      record(false, { error: 'no bookable doctors at facility' });
      return null;
    }
    const tried = new Set<string>();
    for (let attempt = 0; attempt < 3; attempt++) {
      const offers: { doctor: RosterDoctor; iso: string }[] = [];
      for (const doctor of clinic.doctors) {
        const res = await patient.get<{ date: string; slots: { iso: string }[] }[]>(
          '/api/doctors/:id/slots',
          `/api/doctors/${doctor.doctorId}/slots?days=30`,
        );
        const iso = res.data?.flatMap((d) => d.slots.map((s) => s.iso)).find((s) => new Date(s).getTime() >= from && !tried.has(doctor.doctorId + s));
        if (iso) offers.push({ doctor, iso });
      }
      offers.sort((a, b) => a.iso.localeCompare(b.iso));
      const pick = offers[0];
      if (!pick) {
        record(false, { error: 'no free slot in the next 30 days' });
        return null;
      }
      tried.add(pick.doctor.doctorId + pick.iso);
      const reason = r.illness ? `${DISEASES[r.illness.disease].label} (booked ${via === 'app' ? 'after the symptom checker' : 'at the front desk'})` : 'Check-up';
      const res = await patient.post<{ id: string }>('/api/appointments', '/api/appointments', {
        doctorId: pick.doctor.doctorId,
        type: 'in-person',
        scheduledAt: pick.iso,
        reason,
      });
      if (res.ok && res.data) {
        const booking: Booking = { appointmentId: res.data.id, doctor: pick.doctor, facility: clinic.facilityName, slot: pick.iso };
        this.bookings.set(r.id, booking);
        this.touchedToday.add(r.id);
        record(true, { waitHours: (new Date(pick.iso).getTime() - from) / 3_600_000 });
        return booking;
      }
      if (res.status !== 409) {
        record(false, { error: res.error });
        return null;
      }
    }
    record(false, { error: 'slot taken three times in a row' });
    return null;
  }

  private async clinicVisit(r: Readonly<Resident>, link: FacilityLink, simMinute: number, illness: { disease: DiseaseId; severity: number } | null): Promise<void> {
    const visit: VisitRecord = { residentId: r.id, kind: 'clinic', facility: link.facilityName, checkedIn: false, completed: false, diagnosis: false, prescription: false, errors: [] };
    this.metrics.visits.push(visit);
    // App users arrive with a booking. Everyone else gets one at the front desk.
    let booking = this.bookings.get(r.id) ?? null;
    if (booking && booking.facility !== link.facilityName) {
      await this.cancelIfBooked(r, 'went to a different clinic');
      booking = null;
    }
    booking ??= await this.book(r, link, simMinute, 'front-desk');
    if (!booking) {
      visit.errors.push('no appointment could be made');
      return;
    }
    this.bookings.delete(r.id);
    const doctor = this.doctorSession(booking.doctor);
    const label = illness ? `${DISEASES[illness.disease].label}, severity ${illness.severity.toFixed(2)}` : 'recovered by the time of the visit';
    const done = await doctor.patch('/api/doctor/appointments/:id', `/api/doctor/appointments/${booking.appointmentId}`, {
      status: 'completed',
      notes: `Seen in the town simulator: ${label}.`,
    });
    visit.completed = done.ok;
    visit.checkedIn = done.ok;
    if (!done.ok) visit.errors.push(`complete: ${done.error}`);
    if (illness) await this.chart(r, doctor, booking.appointmentId, illness, visit);
  }

  private async emergency(r: Readonly<Resident>, link: FacilityLink, illness: { disease: DiseaseId; severity: number }): Promise<void> {
    const visit: VisitRecord = { residentId: r.id, kind: 'emergency', facility: link.facilityName, checkedIn: false, completed: false, diagnosis: false, prescription: false, errors: [] };
    this.metrics.visits.push(visit);
    await this.cancelIfBooked(r, 'admitted to hospital');
    const pool = link.erDoctors.length > 0 ? link.erDoctors : link.doctors;
    if (pool.length === 0) {
      visit.errors.push('no emergency doctor');
      return;
    }
    const p = this.opts.pairs.get(r.id)!;
    const doctor = this.doctorSession(pool[this.doctorTurn++ % pool.length]);
    const res = await doctor.post<{ visitId: string }>('/api/doctor/check-in', '/api/doctor/check-in', {
      nationalId: p.nationalId,
      patientId: p.id,
      encounterType: 'emergency',
      reason: `Emergency: ${DISEASES[illness.disease].label} (severity ${illness.severity.toFixed(2)})`,
    });
    visit.checkedIn = res.ok;
    visit.completed = res.ok;
    if (!res.ok || !res.data) {
      visit.errors.push(`check-in: ${res.error}`);
      return;
    }
    this.touchedToday.add(r.id);
    await this.chart(r, doctor, res.data.visitId, illness, visit);
  }

  /** Doctor adds the diagnosis and, where it applies, a prescription. */
  private async chart(r: Readonly<Resident>, doctor: Session, appointmentId: string, illness: { disease: DiseaseId; severity: number }, visit: VisitRecord): Promise<void> {
    const p = this.opts.pairs.get(r.id)!;
    const spec = careSpec(illness.disease, r);
    const dx = await doctor.post('/api/doctor/patients/:id/diagnoses', `/api/doctor/patients/${p.id}/diagnoses`, {
      icdCode: spec.icd,
      description: spec.description,
      severity: severityWord(illness.severity),
      status: 'active',
      notes: 'Recorded by the town simulator.',
    });
    visit.diagnosis = dx.ok;
    if (!dx.ok) visit.errors.push(`diagnosis: ${dx.error}`);
    if (spec.rx) {
      const rx = await doctor.post('/api/doctor/patients/:id/prescriptions', `/api/doctor/patients/${p.id}/prescriptions`, {
        appointmentId,
        validDays: 30,
        medications: [{ ...spec.rx, instructions: 'Issued by the town simulator.' }],
      });
      visit.prescription = rx.ok;
      if (!rx.ok) visit.errors.push(`prescription: ${rx.error}`);
    }
    this.touchedToday.add(r.id);
  }

  private async cancelIfBooked(r: Readonly<Resident>, why: string): Promise<void> {
    const booking = this.bookings.get(r.id);
    if (!booking) return;
    this.bookings.delete(r.id);
    const res = await this.patient(r).patch('/api/appointments/:id', `/api/appointments/${booking.appointmentId}`, { status: 'cancelled' });
    if (res.ok) this.metrics.cancellations.ok++;
    else {
      this.metrics.cancellations.failed++;
      this.metrics.cancellations.errors.push(`${why}: ${res.error}`);
    }
  }

  private async logVitals(r: Readonly<Resident>): Promise<void> {
    const flare = r.illness?.disease === 'chronicFlare' ? r.illness.severity : 0;
    const body: Record<string, number> = { heartRate: Math.round(this.rng.normal(76 + flare * 25, 6, 50, 140)) };
    if (r.chronic.includes('hypertension')) {
      body.bloodPressureSystolic = Math.round(this.rng.normal(142 + flare * 45, 8, 100, 230));
      body.bloodPressureDiastolic = Math.round(this.rng.normal(90 + flare * 20, 6, 60, 140));
    }
    if (r.chronic.includes('diabetes')) body.bloodGlucose = Math.round(this.rng.normal(150 + flare * 150, 20, 70, 500));
    if (r.chronic.includes('asthma')) body.oxygenSaturation = Math.round(this.rng.normal(96 - flare * 8, 1, 82, 100));
    const res = await this.patient(r).post('/api/health-records/vitals', '/api/health-records/vitals', body);
    if (res.ok) this.metrics.vitals.ok++;
    else this.metrics.vitals.failed++;
  }

  private async requestRefill(r: Readonly<Resident>, simMinute: number): Promise<void> {
    const patient = this.patient(r);
    const meds = await patient.get<{ id: string; pending_refills: number }[]>('/api/health-records/medications', '/api/health-records/medications?status=active');
    const med = meds.data?.find((m) => !m.pending_refills);
    if (!med) {
      if (meds.data?.length) this.metrics.refills.alreadyPending++;
      else this.metrics.refills.noMedication++;
      return;
    }
    const res = await patient.post('/api/health-records/medications/refill', '/api/health-records/medications/refill', { medicationId: med.id });
    if (res.ok) {
      this.metrics.refills.requested++;
      this.refillRequestedAt.set(med.id, simMinute);
    } else if (res.status === 409) this.metrics.refills.alreadyPending++;
    else this.metrics.refills.failed++;
  }

  /**
   * A sim doctor works through their refill queue. Rule of thumb a PHC doctor
   * would follow: approve, unless the patient is in a chronic flare right now
   * (then ask them to come in), plus a small share sent back for routine review.
   */
  private async reviewRefills(d: RosterDoctor, simMinute: number, api: PluginAPI): Promise<void> {
    if (this.metrics.refills.unsupported) return;
    const doctor = this.doctorSession(d);
    const res = await doctor.get<PendingRefill[]>('/api/doctor/refills', '/api/doctor/refills?status=pending');
    if (res.status === 404) {
      this.metrics.refills.unsupported = true;
      return;
    }
    if (!res.ok || !res.data) return;
    for (const req of res.data) {
      const requestedAt = this.refillRequestedAt.get(req.medication_id);
      if (requestedAt === undefined) continue; // not raised by this run
      const rid = this.residentByPatient.get(req.patient_id);
      const r = rid !== undefined ? api.resident(rid) : undefined;
      const flare = r?.illness?.disease === 'chronicFlare' && r.illness.severity >= 0.5;
      const reject = flare || this.rng.chance(ROUTINE_REVIEW_RATE);
      const note = flare
        ? 'Your condition looks unstable. Please come to the health centre for a review before the next supply.'
        : reject
          ? 'Due for a routine review. Please book a visit before your next refill.'
          : 'Approved. Continue as before.';
      const out = await doctor.patch('/api/doctor/refills/:id', `/api/doctor/refills/${req.id}`, { decision: reject ? 'reject' : 'approve', note });
      if (out.ok) {
        if (reject) this.metrics.refills.rejected++;
        else this.metrics.refills.approved++;
        this.metrics.refills.turnaroundHours.push((simMinute - requestedAt) / 60);
        this.refillRequestedAt.delete(req.medication_id);
        if (rid !== undefined) {
          this.touchedToday.add(rid);
          api.emit({ type: 'app.used', residentId: rid, appId: this.id, detail: `Dr. ${d.lastName} ${reject ? 'declined' : 'approved'} refill of ${req.medication_name}` });
        }
      } else if (out.status !== 409) this.metrics.refills.decisionErrors++;
      else this.refillRequestedAt.delete(req.medication_id); // a colleague got there first
    }
  }

  private async checkNotifications(r: Readonly<Resident>): Promise<void> {
    const patient = this.patient(r);
    const res = await patient.get<unknown[] | { notifications?: unknown[]; unread?: number }>('/api/notifications', '/api/notifications');
    this.metrics.notifications.checks++;
    const list = Array.isArray(res.data) ? res.data : res.data?.notifications ?? [];
    this.metrics.notifications.received += list.filter((n) => !(n as { is_read?: boolean }).is_read).length;
    await patient.patch('/api/notifications/read-all', '/api/notifications/read-all');
  }

  // ---------------------------------------------------------------- helpers

  private nearestClinic(r: Readonly<Resident>): FacilityLink | undefined {
    const home = this.opts.map.center(this.opts.map.get(r.homeId));
    const clinics = this.opts.map.byKind('clinic').filter((b) => this.opts.facilities.has(b.id));
    clinics.sort((a, b) => {
      const ca = this.opts.map.center(a);
      const cb = this.opts.map.center(b);
      return Math.hypot(ca.x - home.x, ca.y - home.y) - Math.hypot(cb.x - home.x, cb.y - home.y);
    });
    return clinics[0] && this.opts.facilities.get(clinics[0].id);
  }

  private patient(r: Readonly<Resident>): Session {
    return this.sessions.get(this.opts.pairs.get(r.id)!.email);
  }

  private doctorSession(d: RosterDoctor): Session {
    return this.sessions.get(d.email);
  }

  /** Queue work for a resident, after their earlier queued work. */
  private enqueue(residentId: number, fn: () => Promise<void>): void {
    this.queue.push(residentId, fn);
  }
}
