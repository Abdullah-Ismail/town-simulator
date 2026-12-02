import type { AdapterReport } from '../../integration/adapter';
import { countBy, htmlTable, quantile } from '../../integration/report';
import type { CareNeed, EHealthMetrics } from './plugin';

/** Totals from the app's GET /api/town/overview. */
export interface TownTotals {
  visits: number;
  cross_facility_patients: number;
  diagnoses: number;
  active_medications: number;
}

export interface EHealthSummary {
  triage: {
    /** Who did the triage: the stand-in rules, or the app's real AI checker. */
    engine: 'stand-in' | 'app-ai';
    checks: number;
    accuracy: number;
    underTriage: number;
    overTriage: number;
    /** matrix[trueNeed][recommend] */
    matrix: Record<CareNeed, Record<CareNeed, number>>;
    missedHospital: number;
  };
  access: {
    attempts: number;
    booked: number;
    failed: Record<string, number>;
    byVia: Record<string, { attempts: number; booked: number }>;
    waitHours: { median: number; p90: number; max: number } | null;
    byFacility: Record<string, { booked: number; medianWait: number }>;
    cancellations: EHealthMetrics['cancellations'];
  };
  doctorSide: { clinicVisits: number; emergencyCheckIns: number; completed: number; diagnoses: number; prescriptions: number; errors: Record<string, number> };
  chronic: EHealthMetrics['vitals'] & { refills: EHealthMetrics['refills'] };
  notifications: EHealthMetrics['notifications'];
  dataTrail: { before: TownTotals | null; after: TownTotals | null };
  unlinkedCareEvents: number;
}

const NEEDS: CareNeed[] = ['rest', 'clinic', 'hospital'];
const RANK: Record<CareNeed, number> = { rest: 0, clinic: 1, hospital: 2 };

export function summarize(m: EHealthMetrics, before: TownTotals | null, after: TownTotals | null): EHealthSummary {
  const matrix = Object.fromEntries(NEEDS.map((t) => [t, Object.fromEntries(NEEDS.map((r) => [r, 0]))])) as EHealthSummary['triage']['matrix'];
  let correct = 0;
  let under = 0;
  let over = 0;
  for (const t of m.triage) {
    matrix[t.trueNeed][t.recommend]++;
    if (t.recommend === t.trueNeed) correct++;
    else if (RANK[t.recommend] < RANK[t.trueNeed]) under++;
    else over++;
  }
  const booked = m.bookings.filter((b) => b.ok);
  const waits = booked.map((b) => b.waitHours ?? 0).sort((a, b) => a - b);
  const byFacility: EHealthSummary['access']['byFacility'] = {};
  for (const f of new Set(booked.map((b) => b.facility))) {
    const w = booked.filter((b) => b.facility === f).map((b) => b.waitHours ?? 0).sort((a, b) => a - b);
    byFacility[f] = { booked: w.length, medianWait: quantile(w, 0.5) };
  }
  const byVia: EHealthSummary['access']['byVia'] = {};
  for (const b of m.bookings) {
    byVia[b.via] ??= { attempts: 0, booked: 0 };
    byVia[b.via].attempts++;
    if (b.ok) byVia[b.via].booked++;
  }
  return {
    triage: {
      engine: 'stand-in',
      checks: m.triage.length,
      accuracy: m.triage.length ? correct / m.triage.length : 0,
      underTriage: under,
      overTriage: over,
      matrix,
      missedHospital: matrix.hospital.rest + matrix.hospital.clinic,
    },
    access: {
      attempts: m.bookings.length,
      booked: booked.length,
      failed: countBy(m.bookings.filter((b) => !b.ok), (b) => b.error ?? 'unknown'),
      byVia,
      waitHours: waits.length ? { median: quantile(waits, 0.5), p90: quantile(waits, 0.9), max: waits[waits.length - 1] } : null,
      byFacility,
      cancellations: m.cancellations,
    },
    doctorSide: {
      clinicVisits: m.visits.filter((v) => v.kind === 'clinic').length,
      emergencyCheckIns: m.visits.filter((v) => v.kind === 'emergency' && v.checkedIn).length,
      completed: m.visits.filter((v) => v.completed).length,
      diagnoses: m.visits.filter((v) => v.diagnosis).length,
      prescriptions: m.visits.filter((v) => v.prescription).length,
      errors: countBy(m.visits.flatMap((v) => v.errors), (e) => e),
    },
    chronic: { ...m.vitals, refills: m.refills },
    notifications: m.notifications,
    dataTrail: { before, after },
    unlinkedCareEvents: m.unlinkedCareEvents,
  };
}

export function findings(s: EHealthSummary): string[] {
  const out: string[] = [];
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  if (s.triage.checks) {
    out.push(
      `The symptom checker${s.triage.engine === 'stand-in' ? ' (rule-based stand-in; the app\'s AI checker is off)' : ''} matched the real need in ${pct(s.triage.accuracy)} of ${s.triage.checks} checks (${s.triage.underTriage} under-triaged, ${s.triage.overTriage} over-triaged).`,
    );
    if (s.triage.missedHospital) out.push(`${s.triage.missedHospital} checks rated an illness that was heading for hospital-level severity as rest or clinic.`);
  }
  if (s.access.waitHours) {
    out.push(`Median wait from wanting care to the first free slot was ${s.access.waitHours.median.toFixed(1)} h (90th percentile ${s.access.waitHours.p90.toFixed(1)} h, worst ${s.access.waitHours.max.toFixed(1)} h).`);
  }
  const noSlot = s.access.failed['no free slot in the next 30 days'];
  if (noSlot) out.push(`${noSlot} bookings found no free slot in the next 30 days.`);
  if (s.chronic.refills.requested) {
    out.push(`${s.chronic.refills.requested} refill requests were sent. The app has no doctor-side endpoint to approve or decline them, so none were handled.`);
  }
  if (s.unlinkedCareEvents) out.push(`${s.unlinkedCareEvents} clinic or hospital visits were by children under 13, who have no account of their own, so the app never saw them.`);
  return out;
}

export function ehealthReport(m: EHealthMetrics, before: TownTotals | null, after: TownTotals | null): AdapterReport {
  const s = summarize(m, before, after);
  const sections: AdapterReport['sections'] = [
    {
      title: 'Symptom checker vs. what residents really needed',
      // The app's AI checker needs an Anthropic key; until it is switched on, the rule-based stand-in triages.
      html: `<p>Triage by the rule-based stand-in (the app's AI checker is off). Rows are the real need (from where each illness peaked); columns are what the checker recommended.</p>${htmlTable(
        ['Real need ↓ / advice →', ...NEEDS],
        NEEDS.map((t) => [t, ...NEEDS.map((c) => s.triage.matrix[t][c])]),
      )}`,
    },
    {
      title: 'Booking and access',
      html:
        htmlTable(
          ['Measure', 'Value'],
          [
            ['Booking attempts', s.access.attempts],
            ['Booked', s.access.booked],
            ...Object.entries(s.access.byVia).map(([v, x]) => [`Booked via ${v}`, `${x.booked} of ${x.attempts}`]),
            ...Object.entries(s.access.failed).map(([k, v]) => [`Failed: ${k}`, v]),
            ['Median wait (h)', s.access.waitHours?.median ?? '–'],
            ['90th percentile wait (h)', s.access.waitHours?.p90 ?? '–'],
            ['Cancelled (recovered or admitted first)', s.access.cancellations.ok],
            ['Cancellations refused', s.access.cancellations.failed],
          ],
        ) + htmlTable(['Facility', 'Bookings', 'Median wait (h)'], Object.entries(s.access.byFacility).map(([f, x]) => [f, x.booked, x.medianWait])),
    },
    {
      title: 'Doctor side and chronic care',
      html:
        htmlTable(
          ['Measure', 'Value'],
          [
            ['Clinic visits sent to the app', s.doctorSide.clinicVisits],
            ['Emergency check-ins', s.doctorSide.emergencyCheckIns],
            ['Visits completed', s.doctorSide.completed],
            ['Diagnoses added', s.doctorSide.diagnoses],
            ['Prescriptions issued', s.doctorSide.prescriptions],
            ['Vitals logged', `${s.chronic.ok} (${s.chronic.failed} failed)`],
            ['Refill requests sent', s.chronic.refills.requested],
            ['Refill already pending', s.chronic.refills.alreadyPending],
            ['No active medication to refill', s.chronic.refills.noMedication],
            ['Notification checks', `${s.notifications.checks} (${s.notifications.received} unread received)`],
          ],
        ) + (Object.keys(s.doctorSide.errors).length ? htmlTable(['Doctor-side error', 'Count'], Object.entries(s.doctorSide.errors)) : ''),
    },
  ];
  if (before && after) {
    sections.push({
      title: 'Records in the app',
      html: htmlTable(
        ['Total', 'Before run', 'After run'],
        (['visits', 'diagnoses', 'active_medications', 'cross_facility_patients'] as const).map((k) => [k.replace(/_/g, ' '), before[k], after[k]]),
      ),
    });
  }
  return { findings: findings(s), sections, data: { summary: s, triage: m.triage, bookings: m.bookings, visits: m.visits } };
}
