import type { AppAdapter } from '../../integration/adapter';
import type { Session } from '../../integration/http';
import type { Resident } from '../../sim/types';
import { EHealthPlugin } from './plugin';
import { ehealthReport, type TownTotals } from './report';
import { linkFacilities, pairResidents, type FacilityLink, type Roster, type RosterPatient } from './roster';

/** Residents need their own account, so children under 13 can't use the app. */
const MIN_AGE = 13;

/**
 * Adapter for the e-health app (Abdullah-Ismail/E-health-).
 * Needs the app running with SIM_MODE=true and `npm run db:seed-town` applied.
 */
export function createEHealthAdapter(): AppAdapter {
  let roster: Roster;
  let pairs = new Map<number, RosterPatient>();
  let facilities = new Map<number, FacilityLink>();
  let plugin: EHealthPlugin | null = null;
  let overview: Session | null = null;
  let before: TownTotals | null = null;
  let after: TownTotals | null = null;

  const totals = async () => (await overview?.get<{ totals: TownTotals }>('/api/town/overview', '/api/town/overview'))?.data?.totals ?? null;

  return {
    id: 'ehealth',
    name: 'e-Health',
    description: 'Patient portal and doctor dashboard (Next.js + Postgres), used through its HTTP API by residents paired with Al-Rafidain accounts.',
    defaultUrl: process.env.EHEALTH_URL ?? 'http://localhost:3000',
    http: { sessionCookie: 'ehealth_token' },
    // The app is built for Iraq's Ministry of Health, so test it in an Iraqi town.
    defaultProfile: 'iraq',
    // Bookings must fit in the app's 30-day slot window.
    maxDays: 25,

    async connect(ctx) {
      const res = await ctx.client.request<Roster>('/api/sim/roster', 'GET', '/api/sim/roster');
      if (!res.ok || !res.data) {
        throw new Error(
          res.status === 404
            ? `${ctx.client.baseUrl}/api/sim/roster answered 404. Set SIM_MODE=true in the e-health app's .env and restart it.`
            : `Could not reach the e-health app at ${ctx.client.baseUrl} (${res.error}). Is it running?`,
        );
      }
      roster = res.data;
      if (roster.patients.length === 0) throw new Error('No Al-Rafidain residents found. Run `npm run db:seed-town` in the e-health app first.');
      pairs = pairResidents(ctx.world.residents, roster.patients, ctx.baseDate, MIN_AGE);
      facilities = linkFacilities(ctx.world.map.buildings, roster.doctors);
      ctx.log(`e-health roster: ${roster.patients.length} patients, ${roster.doctors.length} doctors; ${pairs.size} residents paired with accounts`);
      for (const l of facilities.values()) ctx.log(`  ${l.buildingName} -> ${l.facilityName} (${l.doctors.length} bookable doctors)`);
      const hospital = [...facilities.values()].find((l) => l.erDoctors.length > 0);
      const password = ctx.options.password ?? process.env.EHEALTH_PASSWORD ?? 'password123';
      if (hospital) overview = ctx.client.session(hospital.erDoctors[0].email, password);
    },

    plugin(ctx) {
      plugin = new EHealthPlugin({
        client: ctx.client,
        map: ctx.world.map,
        pairs,
        facilities,
        doctors: roster.doctors,
        baseDate: ctx.baseDate,
        password: ctx.options.password ?? process.env.EHEALTH_PASSWORD ?? 'password123',
        seed: ctx.world.seed,
        ...(ctx.strictOrder ? { concurrency: 1 } : {}),
        // --triage ai uses the app's own Claude-powered checker (costs API credits).
        triage: ctx.options.triage === 'ai' || ctx.options.triage === 'app-ai' ? 'app-ai' : 'stand-in',
      });
      if (plugin.triageEngine === 'app-ai') ctx.log("Symptom checks go to the app's AI checker (POST /api/assistant/symptom-check).");
      return plugin;
    },

    isEligible: (r: Readonly<Resident>) => pairs.has(r.id),

    flush: () => plugin?.flush() ?? Promise.resolve(),

    dailyStatus() {
      const m = plugin!.metrics;
      return `checks ${m.triage.length}  booked ${m.bookings.filter((b) => b.ok).length}/${m.bookings.length}  visits ${m.visits.length}`;
    },

    async beforeRun() {
      before = await totals();
    },
    async afterRun() {
      after = await totals();
    },

    report: () => ehealthReport(plugin!.metrics, before, after),
  };
}
