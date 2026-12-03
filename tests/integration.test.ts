import { describe, expect, it } from 'vitest';
import { careSpec, EHealthPlugin, eventualNeed, needNow, standInTriage } from '../src/adapters/ehealth/plugin';
import { linkFacilities, pairResidents, type RosterDoctor, type RosterPatient } from '../src/adapters/ehealth/roster';
import type { AppAdapter } from '../src/integration/adapter';
import { ApiClient, type FetchLike } from '../src/integration/http';
import { TaskQueue } from '../src/integration/queue';
import { runAdapter } from '../src/integration/runner';
import { Rng } from '../src/sim/rng';
import type { Illness } from '../src/sim/types';
import { World } from '../src/sim/world';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('TaskQueue', () => {
  it('keeps per-key order, caps concurrency and flushes nested work', async () => {
    const q = new TaskQueue(2);
    const log: string[] = [];
    let running = 0;
    let peak = 0;
    const task = (name: string, ms: number) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, ms));
      log.push(name);
      running--;
    };
    q.push('a', task('a1', 15));
    q.push('a', task('a2', 1));
    q.push('b', task('b1', 5));
    q.push('c', async () => {
      await task('c1', 1)();
      q.push('c', task('c2', 1));
    });
    await q.flush();
    expect(log.indexOf('a1')).toBeLessThan(log.indexOf('a2'));
    expect(log).toContain('c2');
    expect(peak).toBeLessThanOrEqual(2);
  });
});

describe('ApiClient / Session', () => {
  it('logs in once, sends the cookie, re-logs in after a 401 and records calls', async () => {
    let logins = 0;
    let expired = true;
    const fetchImpl: FetchLike = async (url, init) => {
      if (url.endsWith('/login')) {
        logins++;
        return json(200, { success: true, data: {} }, { 'set-cookie': `tok=abc${logins}; Path=/; HttpOnly` });
      }
      const cookie = (init.headers as Record<string, string>).cookie;
      if (expired && cookie === 'tok=abc1') {
        expired = false;
        return json(401, { success: false, error: 'Unauthorized' });
      }
      return json(200, { success: true, data: { cookie } });
    };
    const client = new ApiClient({ baseUrl: 'http://app/', fetch: fetchImpl, sessionCookie: 'tok', loginPath: '/login' });
    const s = client.session('u@x', 'pw');
    const r = await s.get<{ cookie: string }>('/thing', '/thing');
    expect(r.ok).toBe(true);
    expect(r.data?.cookie).toBe('tok=abc2');
    expect(logins).toBe(2);
    expect(client.calls.map((c) => `${c.route} ${c.status}`)).toEqual(['POST /login 200', 'GET /thing 401', 'POST /login 200', 'GET /thing 200']);
  });

  it('reports network failures as failed calls instead of throwing', async () => {
    const client = new ApiClient({ baseUrl: 'http://app', fetch: async () => Promise.reject(new Error('ECONNREFUSED')) });
    const r = await client.request('/x', 'GET', '/x');
    expect(r.ok).toBe(false);
    expect(client.calls[0].error).toBe('ECONNREFUSED');
  });
});

describe('generic runner', () => {
  it('runs any adapter in lockstep and writes a report', async () => {
    let flushes = 0;
    let used = 0;
    const toy: AppAdapter = {
      id: 'toy',
      name: 'Toy app',
      description: 'No network, counts key moments.',
      defaultUrl: 'http://unused',
      async connect() {},
      plugin: () => ({
        id: 'toy',
        name: 'Toy',
        adoption: () => true,
        onKeyMoment: () => {
          used++;
        },
      }),
      flush: async () => {
        flushes++;
      },
      report: () => ({ findings: [`${used} key moments`], sections: [{ title: 'Toy', html: '<p>ok</p>' }], data: { used } }),
    };
    const outDir = mkdtempSync(join(tmpdir(), 'town-'));
    const { report, files } = await runAdapter(toy, { days: 3, seed: 5, outDir, log: () => {} });
    expect(flushes).toBe(72);
    expect(report.run.appUsers).toBe(100);
    expect(report.findings[0]).toBe(`${used} key moments`);
    expect(files.every((f) => existsSync(f))).toBe(true);
  });
});

// ---------------------------------------------------------------- e-health

function patient(i: number, gender: 'male' | 'female', dob: string, icd: string[] = []): RosterPatient {
  return { id: `p${i}`, email: `p${i}@town`, nationalId: String(100000000000 + i), firstName: 'P', lastName: String(i), dateOfBirth: dob, gender, district: null, activeIcdCodes: icd };
}

describe('e-health pairing', () => {
  const world = new World({ seed: 3 });
  const today = new Date('2026-12-02T12:00:00');

  it('pairs one-to-one, only residents 13+, preferring sex and chronic match', () => {
    const patients: RosterPatient[] = [];
    let i = 0;
    for (const r of world.residents) {
      const year = 2026 - r.age;
      const icd = r.chronic.map((c) => ({ hypertension: 'I10', diabetes: 'E11.9', asthma: 'J45.909' })[c]);
      patients.push(patient(i++, r.sex === 'F' ? 'female' : 'male', `${year}-01-01`, icd));
    }
    const pairs = pairResidents(world.residents, patients, today);
    const ids = [...pairs.values()].map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [rid, p] of pairs) {
      const r = world.residents[rid];
      expect(r.age).toBeGreaterThanOrEqual(13);
      expect(p.gender === 'female').toBe(r.sex === 'F');
    }
    expect(pairs.size).toBe(world.residents.filter((r) => r.age >= 13).length);
  });

  it('maps sim clinics to primary care centres and the hospital to the general hospital', () => {
    const doc = (n: string, facilityName: string, facilityType: string, specialization = 'Family Medicine'): RosterDoctor => ({
      userId: n, doctorId: n, email: `${n}@x`, firstName: n, lastName: n, specialization, facilityId: facilityName, facilityName, facilityType, hasSchedule: true,
    });
    const links = linkFacilities(world.map.buildings, [
      doc('a', 'North PHC', 'primary_care'),
      doc('b', 'South PHC', 'primary_care'),
      doc('c', 'City General Hospital', 'hospital', 'Emergency Medicine'),
      doc('d', 'Kids Hospital', 'hospital'),
    ]);
    const clinics = world.map.byKind('clinic').map((b) => links.get(b.id)!.facilityName);
    expect(new Set(clinics)).toEqual(new Set(['North PHC', 'South PHC']));
    const hosp = links.get(world.map.byKind('hospital')[0].id)!;
    expect(hosp.facilityName).toBe('City General Hospital');
    expect(hosp.erDoctors.map((d) => d.email)).toEqual(['c@x']);
  });
});

describe('e-health triage', () => {
  const r = new World({ seed: 1 }).residents.find((x) => x.age >= 20 && x.age < 60 && x.chronic.length === 0)!;
  const ill = (disease: Illness['disease'], severity: number, peak: number): Illness => ({
    disease, stage: 'symptomatic', incubationLeft: 0, progress: 10, duration: 100, peak, severity, treated: false, reportedLevel: 0,
  });

  it('derives the true need from where the illness peaks', () => {
    expect(eventualNeed(ill('cold', 0.1, 0.2))).toBe('rest');
    expect(eventualNeed(ill('flu', 0.2, 0.5))).toBe('clinic');
    expect(eventualNeed(ill('sprain', 0.2, 0.3))).toBe('clinic');
    expect(eventualNeed(ill('flu', 0.3, 0.85))).toBe('hospital');
  });

  it('scores each check against the need at that moment', () => {
    expect(needNow(ill('flu', 0.1, 0.9))).toBe('rest');
    expect(needNow(ill('flu', 0.5, 0.9))).toBe('clinic');
    expect(needNow(ill('flu', 0.75, 0.9))).toBe('hospital');
    expect(needNow(ill('sprain', 0.1, 0.3))).toBe('clinic');
  });

  it('stand-in fills the same fields as the app\'s symptom-check API and scales with severity', () => {
    const rng = new Rng(1);
    const mild = standInTriage(r, ill('cold', 0.1, 0.2), rng);
    const severe = standInTriage(r, ill('flu', 0.95, 0.95), rng);
    expect(mild.recommend).toBe('rest');
    expect(severe.recommend).toBe('hospital');
    expect(severe.report.severity).toBeGreaterThanOrEqual(8);
    expect(Object.keys(mild.report).sort()).toEqual(['associatedSymptoms', 'duration', 'history', 'location', 'severity']);
  });

  it('has a diagnosis for every disease', () => {
    for (const d of ['cold', 'flu', 'gastro', 'foodPoisoning', 'sprain', 'chronicFlare'] as const) expect(careSpec(d, r).icd).toMatch(/^[A-Z]\d/);
  });
});

describe('e-health plugin against a fake app', () => {
  it('books after a clinic recommendation, then the doctor completes the visit and charts it', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      const path = url.replace('http://app', '');
      calls.push(`${init.method} ${path}`);
      if (path === '/api/auth/login') return json(200, { success: true, data: {} }, { 'set-cookie': 'ehealth_token=t; Path=/' });
      if (path.includes('/slots')) return json(200, { success: true, data: [{ date: '2030-01-01', slots: [{ time: '09:00', iso: '2030-01-01T09:00:00.000Z' }] }] });
      if (path === '/api/appointments') return json(201, { success: true, data: { id: 'appt-1' } });
      return json(200, { success: true, data: {} });
    };
    const world = new World({ seed: 2 });
    const r = world.residents.find((x) => x.age >= 20)!;
    const p = patient(1, r.sex === 'F' ? 'female' : 'male', '1990-01-01');
    const clinic = world.map.byKind('clinic')[0];
    const doctor: RosterDoctor = { userId: 'du', doctorId: 'dd', email: 'doc@x', firstName: 'D', lastName: 'D', specialization: 'Family Medicine', facilityId: 'f', facilityName: 'PHC', facilityType: 'primary_care', hasSchedule: true };
    const facilities = new Map(world.map.byKind('clinic').map((b) => [b.id, { buildingId: b.id, buildingName: b.name, facilityName: 'PHC', doctors: [doctor], erDoctors: [] }]));
    const plugin = new EHealthPlugin({
      client: new ApiClient({ baseUrl: 'http://app', fetch: fetchImpl, sessionCookie: 'ehealth_token' }),
      map: world.map,
      pairs: new Map([[r.id, p]]),
      facilities,
      baseDate: new Date('2026-01-01T00:00:00Z'),
    });
    world.installPlugin(plugin);

    r.illness = { disease: 'sprain', stage: 'symptomatic', incubationLeft: 0, progress: 5, duration: 100, peak: 0.5, severity: 0.45, treated: false, reportedLevel: 0 };
    const advice = plugin.onKeyMoment(r, { kind: 'feltSick', illness: r.illness }, world.pluginApi);
    expect(advice && advice.recommend).toBe('clinic');
    await plugin.flush();
    expect(calls).toContain('POST /api/appointments');

    plugin.onEvent({ type: 'clinic.visit', residentId: r.id, clinicId: clinic.id, staffed: true, time: 0 }, world.pluginApi);
    await plugin.flush();
    expect(calls).toContain('PATCH /api/doctor/appointments/appt-1');
    expect(calls).toContain('POST /api/doctor/patients/p1/diagnoses');
    expect(calls).toContain('POST /api/doctor/patients/p1/prescriptions');
    const v = plugin.metrics.visits[0];
    expect(v).toMatchObject({ completed: true, diagnosis: true, prescription: true, errors: [] });
    expect(plugin.metrics.bookings[0]).toMatchObject({ ok: true, via: 'app' });
  });
});

describe('e-health plugin: doctors process refills', () => {
  it('requests a refill, then the doctor approves it in PHC hours and the turnaround is recorded', async () => {
    const calls: string[] = [];
    let pending = false;
    const fetchImpl: FetchLike = async (url, init) => {
      const path = url.replace('http://app', '');
      calls.push(`${init.method} ${path}`);
      if (path === '/api/auth/login') return json(200, { success: true, data: {} }, { 'set-cookie': 'ehealth_token=t; Path=/' });
      if (path.startsWith('/api/health-records/medications?')) return json(200, { success: true, data: [{ id: 'med-1', pending_refills: pending ? 1 : 0 }] });
      if (path === '/api/health-records/medications/refill') {
        pending = true;
        return json(201, { success: true, data: { id: 'rf-1' } });
      }
      if (path === '/api/doctor/refills?status=pending')
        return json(200, { success: true, data: pending ? [{ id: 'rf-1', patient_id: 'p1', medication_id: 'med-1', medication_name: 'Metformin' }] : [] });
      if (path === '/api/doctor/refills/rf-1' && init.method === 'PATCH') {
        pending = false;
        return json(200, { success: true, data: {} });
      }
      return json(200, { success: true, data: [] });
    };
    const world = new World({ seed: 3 });
    const r = world.residents.find((x) => x.age >= 30)!;
    r.chronic = ['diabetes'];
    r.illness = null;
    if (!r.apps.includes('ehealth')) r.apps.push('ehealth');
    const doctor: RosterDoctor = { userId: 'du', doctorId: 'dd', email: 'doc@x', firstName: 'D', lastName: 'Rubaie', specialization: 'Family Medicine', facilityId: 'f', facilityName: 'PHC', facilityType: 'primary_care', hasSchedule: true };
    const day = r.id % 7; // the resident's refill day
    // Line that day up with Sunday 2026-01-04, a PHC working day in Iraq.
    const plugin = new EHealthPlugin({
      client: new ApiClient({ baseUrl: 'http://app', fetch: fetchImpl, sessionCookie: 'ehealth_token' }),
      map: world.map,
      pairs: new Map([[r.id, patient(1, r.sex === 'F' ? 'female' : 'male', '1980-01-01')]]),
      facilities: new Map(),
      doctors: [doctor],
      baseDate: new Date(2026, 0, 4 - day),
    });
    const at = (h: number) => ({ ...world.pluginApi, now: day * 1440 + h * 60 });
    plugin.onHour(at(9));
    await plugin.flush();
    expect(calls).toContain('POST /api/health-records/medications/refill');
    plugin.onHour(at(11));
    await plugin.flush();
    expect(calls).toContain('PATCH /api/doctor/refills/rf-1');
    expect(plugin.metrics.refills.approved + plugin.metrics.refills.rejected).toBe(1);
    expect(plugin.metrics.refills.turnaroundHours).toEqual([2]);
  });

  it('does not review refills on Friday or Saturday', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push(`${init.method} ${url.replace('http://app', '')}`);
      if (url.endsWith('/api/auth/login')) return json(200, { success: true, data: {} }, { 'set-cookie': 'ehealth_token=t; Path=/' });
      if (url.includes('/api/health-records/medications?')) return json(200, { success: true, data: [{ id: 'med-1', pending_refills: 0 }] });
      return json(201, { success: true, data: {} });
    };
    const world = new World({ seed: 3 });
    const r = world.residents.find((x) => x.age >= 30)!;
    r.chronic = ['hypertension'];
    if (!r.apps.includes('ehealth')) r.apps.push('ehealth');
    const doctor: RosterDoctor = { userId: 'du', doctorId: 'dd', email: 'doc@x', firstName: 'D', lastName: 'D', specialization: 'Family Medicine', facilityId: 'f', facilityName: 'PHC', facilityType: 'primary_care', hasSchedule: true };
    const day = r.id % 7;
    const plugin = new EHealthPlugin({
      client: new ApiClient({ baseUrl: 'http://app', fetch: fetchImpl, sessionCookie: 'ehealth_token' }),
      map: world.map,
      pairs: new Map([[r.id, patient(1, 'male', '1980-01-01')]]),
      facilities: new Map(),
      doctors: [doctor],
      baseDate: new Date(2026, 0, 2 - day), // 2026-01-02 is a Friday
    });
    plugin.onHour({ ...world.pluginApi, now: day * 1440 + 9 * 60 });
    await plugin.flush();
    plugin.onHour({ ...world.pluginApi, now: day * 1440 + 11 * 60 });
    await plugin.flush();
    expect(calls).toContain('POST /api/health-records/medications/refill');
    expect(calls.some((c) => c.includes('/api/doctor/refills'))).toBe(false);
  });

  it('marks refills unsupported when the app has no doctor refill endpoint', async () => {
    const fetchImpl: FetchLike = async (url) => {
      const path = url.replace('http://app', '');
      if (path === '/api/auth/login') return json(200, { success: true, data: {} }, { 'set-cookie': 'ehealth_token=t; Path=/' });
      if (path.startsWith('/api/doctor/refills')) return json(404, { success: false, error: 'Not found' });
      if (path.startsWith('/api/health-records/medications?')) return json(200, { success: true, data: [{ id: 'm', pending_refills: 0 }] });
      return json(201, { success: true, data: {} });
    };
    const world = new World({ seed: 3 });
    const r = world.residents.find((x) => x.age >= 30)!;
    r.chronic = ['asthma'];
    if (!r.apps.includes('ehealth')) r.apps.push('ehealth');
    const doctor: RosterDoctor = { userId: 'du', doctorId: 'dd', email: 'doc@x', firstName: 'D', lastName: 'D', specialization: 'Family Medicine', facilityId: 'f', facilityName: 'PHC', facilityType: 'primary_care', hasSchedule: true };
    const plugin = new EHealthPlugin({
      client: new ApiClient({ baseUrl: 'http://app', fetch: fetchImpl, sessionCookie: 'ehealth_token' }),
      map: world.map,
      pairs: new Map([[r.id, patient(1, 'male', '1980-01-01')]]),
      facilities: new Map(),
      doctors: [doctor],
      baseDate: new Date(2026, 0, 4 - (r.id % 7)), // resident's refill day lands on Sunday
    });
    const now = (r.id % 7) * 1440;
    plugin.onHour({ ...world.pluginApi, now: now + 9 * 60 });
    await plugin.flush();
    plugin.onHour({ ...world.pluginApi, now: now + 11 * 60 });
    await plugin.flush();
    expect(plugin.metrics.refills.unsupported).toBe(true);
  });
});
