/**
 * Turn what `discover` found into a first test file (an adapter with journeys)
 * that runs as it is and is easy to edit: sign up, log in, browse, open one
 * thing, create something. Everything guessed is marked with a comment.
 */
import type { Discovery, Endpoint, Field, Plan } from './discover';
import type { ProbeResult } from './probe';

export interface GenerateOptions {
  id: string;
  name: string;
  url: string;
  /** Import path of the kit, for editor types only. */
  kit: string;
  /** How the user runs it, shown in the header. */
  runCommand: string;
  /** Bodies that were tried on the running app and worked. */
  probe?: ProbeResult;
}

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const ind = (text: string, n: number) => text.replace(/\n/g, '\n' + ' '.repeat(n));

/** A sample value for a field, as code. `who` maps login-ish field names to actor expressions. */
function value(f: Field, who: Record<string, string>, depth = 0): string {
  const n = f.name.toLowerCase();
  if (who[n]) return who[n];
  if (/^e-?mail$|_email$|email$/i.test(f.name) || f.format === 'email') return who.email ?? 'a.email';
  if (/pass(word)?$|passwd|^pwd$/i.test(f.name) && !/^(has|is)_?/i.test(f.name)) return who.password ?? 'a.password';
  if (/^(user_?name|login|handle|nick(name)?)$/i.test(f.name)) return who.username ?? 'username(a)';
  if (f.enum?.length) return JSON.stringify(f.enum[0]);
  if (f.example !== undefined && typeof f.example !== 'object') return JSON.stringify(f.example);
  switch (f.type) {
    case 'integer':
    case 'number':
      return /price|amount|total|cost/i.test(n) ? 'a.rng.int(1, 50)' : /qty|quantity|count/i.test(n) ? 'a.rng.int(1, 3)' : '1';
    case 'boolean':
      return 'true';
    case 'array':
      if (f.items?.type === 'object' && f.items.fields) return `[${value(f.items, {}, depth + 1)}]`;
      return /tag/i.test(n) ? `['town']` : '[]';
    case 'object':
      return objectCode(f.fields ?? [], who, depth + 1);
  }
  if (f.format === 'date-time') return 'a.now.toISOString()';
  if (f.format === 'date') return 'a.now.toISOString().slice(0, 10)';
  if (f.format === 'uri' || /url|link|website|image|avatar/i.test(n)) return `'https://example.com/town.png'`;
  if (/^(full_?)?name$|first_?name|display_?name/i.test(f.name)) return 'a.name';
  if (/last_?name|surname/i.test(f.name)) return 'a.resident.lastName';
  if (/phone|mobile/i.test(n)) return `'0700' + String(a.resident.id).padStart(7, '0')`;
  if (/title|subject|headline/i.test(n)) return '`Town test ${a.rng.int(1, 9999)}`';
  if (/body|content|text|message|description|comment|note/i.test(n)) return `'Written by a simulated resident.'`;
  return `'town ${f.name}'`;
}

function objectCode(fields: Field[], who: Record<string, string>, depth = 0): string {
  // Fill required fields, and optional ones that are simple and useful.
  // Never ask for extra powers (is_superuser, role...) unless the app requires the field.
  const use = fields.filter((f) => !f.readOnly).filter((f) => f.required || (/name|title|email|password|body|description|user/i.test(f.name) && !/admin|superuser|staff|role|permission|is_/i.test(f.name)));
  if (!use.length) return '{}';
  if (depth > 4) return '{}';
  const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k));
  return `{ ${use.map((f) => `${key(f.name)}: ${value(f, who, depth)}`).join(', ')} }`;
}

/** Request body code for an endpoint; guessed when the API document did not give one. */
function bodyFor(e: Endpoint | undefined, who: Record<string, string>, guess: string): { code: string; guessed: boolean } {
  if (e?.body?.length) return { code: objectCode(e.body, who), guessed: false };
  return { code: guess, guessed: true };
}

/** Path with {params} filled from a variable, as a template literal. */
const fill = (path: string, param: string, expr: string) => '`' + path.replace(`{${param}}`, '${' + expr + '}') + '`';

/** Write the adapter file text. */
export function generateAdapter(d: Discovery, p: Plan, o: GenerateOptions): string {
  const base = d.basePath;
  const full = (path: string) => base + path;
  const lines: string[] = [];
  const journeys: string[] = [];
  const pr = o.probe;
  // OAuth2 password forms call the field "username" but most apps put the email there.
  const loginByUsername = pr?.login ? !!pr.login.byUsername : !p.login?.form && !!p.login?.body && JSON.stringify(p.login.body).match(/"(user_?name|login)"/i) && !JSON.stringify(p.login.body).match(/"e-?mail"/i);

  // Sign up and log in.
  let http = '';
  if (p.login) {
    const basic = !!d.auth.basicLogin && !p.login.body?.length;
    const lb = basic
      ? { code: 'undefined', guessed: false }
      : pr?.login
      ? { code: pr.login.code, guessed: false }
      : p.login.form
      ? { code: 'new URLSearchParams({ username, password })', guessed: !p.login.body }
      : bodyFor(p.login, { email: 'username', username: 'username', password: 'password' }, '{ email: username, password }');
    // 'auto' keeps whatever the login gives back: a token (sent as a header) or cookies.
    const auth = d.source === 'openapi' && d.auth.scheme === 'bearer' ? `'bearer'${d.auth.prefix !== 'Bearer' ? `, authPrefix: ${q(d.auth.prefix)}` : ''}` : `'auto'`;
    http = basic
      ? `// The app logs in with HTTP Basic auth (name and password in a header).\nhttp: { loginPath: ${q(full(p.login.path))}, loginWith: 'basic', auth: ${auth} },`
      : `${lb.guessed ? '// Guessed login body: change it to what the app expects.\n' : ''}http: { loginPath: ${q(full(p.login.path))}, loginBody: (username, password) => (${lb.code}), auth: ${auth} },`;
  }
  if (p.signup || p.login) {
    const steps: string[] = [];
    if (p.signup) {
      const sb = pr?.signup
        ? { code: loginByUsername ? pr.signup.code.replace('email: a.email', 'email: `${a.email}@example.com`') : pr.signup.code, guessed: false }
        : bodyFor(p.signup, loginByUsername ? { username: 'a.email', email: "`${a.email}@example.com`" } : {}, '{ name: a.name, email: a.email, password: a.password }');
      steps.push(
        `${sb.guessed ? '// Guessed body: change it to what the app expects.\n' : ''}await a.step('Create account', () => a.anon.post(${q(full(p.signup.path))}, ${q(full(p.signup.path))}, ${sb.code}));`,
      );
    }
    if (p.login) steps.push(`await a.step('Log in', async () => ({ ok: await a.session.login(), status: 200, error: a.session.lastLoginError }));`);
    journeys.push(`{
  name: ${q(p.signup ? 'Sign up' : 'Log in')},
  description: ${q(p.signup ? 'Create an account and log in for the first time.' : 'Log in for the first time.')},
  once: true,
  async run(a) {
    ${ind(steps.join('\n'), 4)}
  },
}`);
  }
  const after = p.signup || p.login ? `after: ${q(p.signup ? 'Sign up' : 'Log in')},\n  ` : '';
  const who = (e: Endpoint) => (p.login && (e.secured ?? true) ? 'a.session' : 'a.anon');

  if (p.browse.length) {
    const steps = p.browse.map((e) => `await a.step(${q('Open ' + e.path)}, () => ${who(e)}.get(${q(full(e.path))}, ${q(full(e.path))}));`);
    journeys.push(`{
  name: 'Browse',
  description: 'Look around the main lists, the way people open the app most days.',
  ${after}perDay: 1,
  async run(a) {
    ${ind(steps.join('\n'), 4)}
  },
}`);
  }

  for (const o2 of p.open) {
    const name = o2.list.path.split('/').filter((s) => s && !s.startsWith('{')).pop() ?? 'item';
    journeys.push(`{
  name: ${q('Open one ' + singular(name))},
  description: ${q(`Pick one from ${o2.list.path} and open it.`)},
  ${after}perDay: 0.5,
  async run(a) {
    const list = await a.step(${q('List ' + name)}, () => ${who(o2.list)}.get<unknown>(${q(full(o2.list.path))}, ${q(full(o2.list.path))}));
    const id = pickId(list, ${q(o2.param)}, a.rng);
    if (id === undefined) a.skip(${q(`nothing listed at ${o2.list.path} yet`)});
    await a.step(${q('Open ' + singular(name))}, () => ${who(o2.detail)}.get(${q(full(o2.detail.path))}, ${fill(full(o2.detail.path), o2.param, 'encodeURIComponent(String(id))')}));
  },
}`);
  }

  for (const e of p.create) {
    const name = e.path.split('/').filter((s) => s && !s.startsWith('{')).pop() ?? 'item';
    const b = pr?.create[e.path] ? { code: pr.create[e.path].code, guessed: false } : bodyFor(e, {}, `{ name: \`Town test \${a.rng.int(1, 9999)}\` }`);
    journeys.push(`{
  name: ${q('Create ' + singular(name))},
  description: ${q(`Create something with POST ${e.path}.`)},
  ${after}perDay: 0.3,
  async run(a) {
    ${b.guessed ? '// Guessed body: change it to what the app expects.\n    ' : ''}await a.step(${q('POST ' + e.path)}, () => ${who(e)}.post(${q(full(e.path))}, ${q(full(e.path))}, ${b.code}));
  },
}`);
  }

  // Journey names must be unique.
  const seenNames = new Map<string, number>();
  for (let i = 0; i < journeys.length; i++) {
    const m = journeys[i].match(/name: '([^']*)'/);
    if (!m) continue;
    const n = (seenNames.get(m[1]) ?? 0) + 1;
    seenNames.set(m[1], n);
    if (n > 1) journeys[i] = journeys[i].replace(`name: '${m[1]}'`, `name: '${m[1]} (${n})'`);
  }

  if (!journeys.length) {
    journeys.push(`{
  name: 'Open the app',
  description: 'No API routes were found, so this only checks that the app answers. Add journeys below.',
  perDay: 1,
  async run(a) {
    await a.step('Open home page', () => a.anon.get('/', '/'));
  },
}`);
  }

  lines.push(`/**
 * Town tester: first test for ${o.name}, written automatically.
 *
 * Found the API from: ${d.source === 'openapi' ? `the API document at ${d.where}` : d.source === 'source' ? `the code in ${d.where}` : 'nothing (see notes)'}.
${d.notes.map((n) => ` * Note: ${n}`).join('\n')}${d.notes.length ? '\n' : ''} *
 * Run it:  ${o.runCommand}
 *
 * Each journey is one thing a person does with the app, as named steps. The
 * town's residents do them on their own schedule, and the report shows where
 * they got stuck. Edit freely: add journeys, fix guessed request bodies, and
 * use a.rng (not Math.random) so runs repeat exactly.${p.skipped.length ? `
 *
 * Not tested yet (add journeys for these when they matter):
${p.skipped.slice(0, 25).map((e) => ` *   ${e.method} ${e.path}`).join('\n')}${p.skipped.length > 25 ? `\n *   ...and ${p.skipped.length - 25} more` : ''}` : ''}
 */
import type { TownTesterKit } from ${q(o.kit)};
${journeys.join('\n').includes('username(a)') ? `
/** A login name without spaces or symbols. */
const username = (a: { email: string }) => a.email.split('@')[0].replace(/[^a-z0-9]/gi, '').slice(0, 30);
` : ''}
/** Pick an id (or the named field) from a list answer such as [...] or { items: [...] }. */
function pickId(answer: unknown, field: string, rng: { pick<T>(xs: readonly T[]): T }): string | number | undefined {
  const list = Array.isArray(answer) ? answer : Object.values((answer ?? {}) as Record<string, unknown>).find(Array.isArray);
  if (!list?.length) return undefined;
  const item = rng.pick(list as Record<string, unknown>[]);
  if (item === null || typeof item !== 'object') return item as string | number;
  // Google-style APIs name items like "memos/abc123": the id is the last part.
  const named = typeof item.name === 'string' && item.name.split('/').length === 2 ? item.name.split('/')[1] : undefined;
  return (item[field] ?? item.id ?? item._id ?? item.slug ?? item.uuid ?? named) as string | number | undefined;
}

export default function ({ defineAppTest }: TownTesterKit) {
  return defineAppTest({
    id: ${q(o.id)},
    name: ${q(o.name)},
    description: ${q(d.title ? `${d.title}, tested by simulated residents.` : `${o.name}, tested by simulated residents.`)},
    defaultUrl: ${q(o.url)},
    healthPath: ${q(p.browse[0] ? full(p.browse[0].path) : '/')},${loginByUsername ? `
    // The app logs in with a user name, so residents get one.
    email: (r) => \`\${r.firstName}\${r.lastName}\${r.id}\`.toLowerCase().replace(/[^a-z0-9]/g, ''),` : ''}
    ${ind(http, 4)}
    journeys: [
      ${ind(journeys.join(',\n'), 6)},
    ],
  });
}
`);
  return lines.join('\n').replace(/\n {4}\n/g, '\n').replace(/[ \t]+\n/g, '\n');
}

function singular(w: string): string {
  return w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
}
