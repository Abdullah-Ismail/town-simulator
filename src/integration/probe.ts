/**
 * Ask the running app what it accepts. When routes come from code (no API
 * document), request bodies are unknown, so `init` tries a few common shapes
 * on the real app and keeps the first one that works: sign up with one test
 * account, log in with it, then try creating one thing per create route.
 * This writes a little test data (one account, a few items) to the app, so
 * only point it at a development or test copy.
 */
import type { Endpoint, Field, Plan } from './discover';

/** A body shape: code for the generated file, plus how to build it for the probe. */
export interface Shape {
  /** Code using the variables a (actor) or username/password (login). */
  code: string;
  make: (v: Vars) => unknown;
}

interface Vars {
  email: string;
  password: string;
  username: string;
  name: string;
  first: string;
  last: string;
  title: string;
}

const sh = (code: string, make: (v: Vars) => unknown): Shape => ({ code, make });

export const SIGNUP_SHAPES: Shape[] = [
  sh('{ name: a.name, email: a.email, password: a.password }', (v) => ({ name: v.name, email: v.email, password: v.password })),
  sh('{ email: a.email, password: a.password }', (v) => ({ email: v.email, password: v.password })),
  sh('{ username: username(a), email: a.email, password: a.password }', (v) => ({ username: v.username, email: v.email, password: v.password })),
  sh('{ user: { username: username(a), email: a.email, password: a.password } }', (v) => ({ user: { username: v.username, email: v.email, password: v.password } })),
  sh('{ full_name: a.name, email: a.email, password: a.password }', (v) => ({ full_name: v.name, email: v.email, password: v.password })),
  sh('{ firstName: a.resident.firstName, lastName: a.resident.lastName, email: a.email, password: a.password }', (v) => ({ firstName: v.first, lastName: v.last, email: v.email, password: v.password })),
  sh('{ first_name: a.resident.firstName, last_name: a.resident.lastName, email: a.email, password: a.password }', (v) => ({ first_name: v.first, last_name: v.last, email: v.email, password: v.password })),
  sh('{ name: a.name, email: a.email, password: a.password, password_confirmation: a.password }', (v) => ({ name: v.name, email: v.email, password: v.password, password_confirmation: v.password })),
  sh('{ name: a.name, email: a.email, password: a.password, confirmPassword: a.password }', (v) => ({ name: v.name, email: v.email, password: v.password, confirmPassword: v.password })),
  sh('{ username: username(a), password: a.password }', (v) => ({ username: v.username, password: v.password })),
];

/** Login shapes; `username` here is what the resident logs in with (email by default). */
export const LOGIN_SHAPES: (Shape & { byUsername?: boolean; form?: boolean })[] = [
  { ...sh('{ email: username, password }', (v) => ({ email: v.email, password: v.password })) },
  { ...sh('{ user: { email: username, password } }', (v) => ({ user: { email: v.email, password: v.password } })) },
  { ...sh('{ username, password }', (v) => ({ username: v.email, password: v.password })) },
  { ...sh('new URLSearchParams({ username, password })', (v) => new URLSearchParams({ username: v.email, password: v.password })), form: true },
  { ...sh('{ username, password }', (v) => ({ username: v.username, password: v.password })), byUsername: true },
  { ...sh('{ identifier: username, password }', (v) => ({ identifier: v.email, password: v.password })) },
];

const createShapes = (resource: string): Shape[] => [
  sh('{ title: `Town test ${a.rng.int(1, 9999)}`, description: \'Made by a simulated resident.\', body: \'Written by a simulated resident.\' }', (v) => ({ title: v.title, description: 'Made by a simulated resident.', body: 'Written by a simulated resident.' })),
  sh(`{ ${resource}: { title: \`Town test \${a.rng.int(1, 9999)}\`, description: 'Made by a simulated resident.', body: 'Written by a simulated resident.' } }`, (v) => ({ [resource]: { title: v.title, description: 'Made by a simulated resident.', body: 'Written by a simulated resident.' } })),
  sh('{ name: `Town test ${a.rng.int(1, 9999)}` }', (v) => ({ name: v.title })),
  sh('{ title: `Town test ${a.rng.int(1, 9999)}` }', (v) => ({ title: v.title })),
  sh('{ text: \'Written by a simulated resident.\' }', () => ({ text: 'Written by a simulated resident.' })),
  sh('{ content: \'Written by a simulated resident.\' }', () => ({ content: 'Written by a simulated resident.' })),
  sh('{ message: \'Written by a simulated resident.\' }', () => ({ message: 'Written by a simulated resident.' })),
];

export interface ProbeResult {
  signup?: Shape;
  login?: Shape & { byUsername?: boolean; form?: boolean };
  /** The login body from the API document worked as it is. */
  loginFromDoc?: boolean;
  /** Login gave a token (sent as a header) rather than cookies. */
  token?: boolean;
  /** Create body that worked, by POST path. */
  create: Record<string, Shape>;
  /** GET routes a normal signed-up user may not open (401/403): probably for admins. */
  forbidden: string[];
  /** What happened, for the user. */
  notes: string[];
}

/** The documented login body filled with the probe account: the name or email goes in the user field, the password in the password field. */
function docLogin(fields: Field[], id: string, password: string): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  let hasPassword = false;
  for (const f of fields) {
    if (f.readOnly) continue;
    if (f.fields?.length) {
      const inner = docLogin(f.fields, id, password);
      if (inner) {
        out[f.name] = inner;
        hasPassword = true;
      }
    } else if (/pass/i.test(f.name)) {
      out[f.name] = password;
      hasPassword = true;
    } else if (/user|e-?mail|login|identifier|^name$/i.test(f.name)) out[f.name] = id;
  }
  return hasPassword ? out : undefined;
}

const TOKEN_KEYS = ['token', 'accessToken', 'access_token', 'jwt'];
function findToken(d: unknown, depth = 0): string | undefined {
  if (!d || typeof d !== 'object' || depth > 2) return undefined;
  for (const k of TOKEN_KEYS) if (typeof (d as Record<string, unknown>)[k] === 'string') return (d as Record<string, string>)[k];
  for (const v of Object.values(d)) {
    const t = findToken(v, depth + 1);
    if (t) return t;
  }
  return undefined;
}

export async function probeApp(url: string, base: string, p: Plan, fetchFn: typeof fetch = fetch, basicLogin = false): Promise<ProbeResult> {
  const out: ProbeResult = { create: {}, forbidden: [], notes: [] };
  const root = url.replace(/\/$/, '') + base;
  const tag = Math.random().toString(36).slice(2, 8);
  const v: Vars = { email: `town.probe.${tag}@example.com`, password: `Town-${tag}-Pass1!`, username: `townprobe${tag}`, name: 'Town Probe', first: 'Town', last: 'Probe', title: `Town test ${tag}` };
  const send = async (e: Endpoint, body: unknown, auth?: Record<string, string>) => {
    const form = body instanceof URLSearchParams;
    try {
      const res = await fetchFn(root + e.path, {
        method: e.method,
        headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }), ...auth },
        body: body === undefined ? undefined : form ? body.toString() : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
      });
      const cookies = (typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []).map((c) => c.split(';')[0]).filter((c) => c.includes('='));
      let data: unknown;
      try {
        data = await res.json();
      } catch {
        data = undefined;
      }
      return { ok: res.status >= 200 && res.status < 300, status: res.status, data, cookies };
    } catch {
      return { ok: false, status: 0, data: undefined, cookies: [] as string[] };
    }
  };

  let auth: Record<string, string> | undefined;
  if (p.signup) {
    for (const s of SIGNUP_SHAPES) {
      const r = await send(p.signup, s.make(v));
      if (r.status === 0) {
        out.notes.push('Could not reach the app to try request bodies, so they are guesses.');
        return out;
      }
      if (r.ok) {
        out.signup = s;
        // In some apps the very first account becomes the admin. Check with a second, ordinary one.
        const tag2 = Math.random().toString(36).slice(2, 8);
        const v2: Vars = { ...v, email: `town.probe.${tag2}@example.com`, username: `townprobe${tag2}`, title: `Town test ${tag2}` };
        const r2 = await send(p.signup, s.make(v2));
        if (r2.ok) Object.assign(v, v2);
        const t = findToken((r2.ok ? r2 : r).data);
        if (t) auth = { authorization: `Bearer ${t}` };
        break;
      }
    }
    out.notes.push(out.signup ? `Signing up works with ${out.signup.code.replace(/a\./g, '').replace(/username\(a\)/, 'username')} (checked with test accounts such as ${v.email}).` : 'None of the usual sign-up bodies worked; the sign-up step is a guess.');
  }
  if (p.login && (out.signup || !p.signup) && basicLogin) {
    // HTTP Basic login: name and password in a header, no body.
    const r = await send(p.login, undefined, { authorization: `Basic ${Buffer.from(`${v.email}:${v.password}`).toString('base64')}` });
    const t = r.ok ? findToken(r.data) : undefined;
    if (r.ok && (t || r.cookies.length)) {
      out.token = !!t;
      auth = t ? { authorization: `Bearer ${t}` } : { cookie: r.cookies.join('; ') };
      out.notes.push(`Logging in works with HTTP Basic auth and the app answers with ${t ? 'a token' : 'a session cookie'}.`);
    } else out.notes.push(`Could not log in with HTTP Basic auth (HTTP ${r.status}).`);
  } else if (p.login && (out.signup || !p.signup)) {
    // The body the API document describes comes first (e.g. { passwordCredentials: { username, password } }).
    const doc = p.login.body?.length && !p.login.form ? [v.email, v.username].map((id) => docLogin(p.login!.body!, id, v.password)).filter((b) => b && Object.keys(b).length) : [];
    for (const body of doc) {
      const r = await send(p.login, body);
      const t = r.ok ? findToken(r.data) : undefined;
      if (r.ok && (t || r.cookies.length)) {
        out.token = !!t;
        out.loginFromDoc = true;
        auth = t ? { authorization: `Bearer ${t}` } : { cookie: r.cookies.join('; ') };
        break;
      }
    }
    if (out.loginFromDoc) out.notes.push(`Logging in works with the body the API document describes, and the app answers with ${out.token ? 'a token' : 'a session cookie'}.`);
    else for (const s of LOGIN_SHAPES) {
      const r = await send(p.login, s.make(v));
      const t = r.ok ? findToken(r.data) : undefined;
      if (r.ok && (t || r.cookies.length)) {
        out.login = s;
        out.token = !!t;
        auth = t ? { authorization: `Bearer ${t}` } : { cookie: r.cookies.join('; ') };
        break;
      }
    }
    if (!out.loginFromDoc) out.notes.push(out.login ? `Logging in works with ${out.login.code} and the app answers with ${out.token ? 'a token' : 'a session cookie'}.` : 'Could not log in with the usual bodies; the login step is a guess.');
  }
  // Which lists can a normal user open? Leave out the ones for admins.
  if (auth) {
    for (const e of [...p.browse, ...p.open.map((o) => o.list)]) {
      if (out.forbidden.includes(e.path)) continue;
      const r = await send(e, undefined, auth);
      if (r.status === 401 || r.status === 403) out.forbidden.push(e.path);
    }
    if (out.forbidden.length) out.notes.push(`Left out ${out.forbidden.join(', ')}: a normal signed-up user is not allowed to open ${out.forbidden.length > 1 ? 'them' : 'it'} (probably for admins).`);
  }
  for (const e of p.create) {
    const resource = (e.path.split('/').filter((x) => x && !x.startsWith('{')).pop() ?? 'item').replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
    for (const s of createShapes(resource)) {
      const r = await send(e, s.make(v), auth);
      if (r.ok) {
        out.create[e.path] = s;
        break;
      }
      if (r.status === 401 || r.status === 403) break;
    }
  }
  const made = Object.keys(out.create).length;
  if (p.create.length) out.notes.push(`Found working bodies for ${made} of ${p.create.length} create routes${made < p.create.length ? '; the others are guesses' : ''}.`);
  return out;
}
