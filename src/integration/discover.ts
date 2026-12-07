/**
 * Find out what an app's API looks like, without asking anyone:
 *   1. an OpenAPI / Swagger document served by the running app or kept in its folder;
 *   2. otherwise, routes found in the app's source code (Next.js, Express, Fastify,
 *      Koa, Hono, NestJS, FastAPI, Flask, Django REST).
 * Then sort the endpoints into sign-up, log-in, browse, open-one and create, which
 * is what `generateAdapter` turns into a first test.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface Field {
  name: string;
  type: string;
  required: boolean;
  enum?: unknown[];
  /** Nested fields for objects. */
  fields?: Field[];
  /** Item shape for arrays. */
  items?: Field;
  format?: string;
  example?: unknown;
  /** Set by the app, never sent (OpenAPI readOnly). */
  readOnly?: boolean;
}

export interface Endpoint {
  method: Method;
  /** Path with parameters written as {name}. */
  path: string;
  summary?: string;
  /** Needs a logged-in user (from OpenAPI security, or guessed). */
  secured?: boolean;
  /** Request body fields, when known (OpenAPI). */
  body?: Field[];
  /** Where it was found: 'openapi' or a source file. */
  from: string;
  /** Needs a query parameter to answer (e.g. ?url=...), so it is not a list to browse. */
  needsQuery?: boolean;
  /** The body is sent as a form (application/x-www-form-urlencoded), e.g. OAuth2 password login. */
  form?: boolean;
}

export interface Discovery {
  /** How the API was found. */
  source: 'openapi' | 'source' | 'none';
  /** The OpenAPI URL or file, or the folder scanned. */
  where?: string;
  title?: string;
  /** Prefix every path needs (OpenAPI `servers`, e.g. /api). */
  basePath: string;
  endpoints: Endpoint[];
  auth: { scheme: 'bearer' | 'cookie'; prefix: string; /** The login takes the name and password as HTTP Basic auth. */ basicLogin?: boolean };
  /** Plain-language notes on what was guessed or could not be found. */
  notes: string[];
  /** Prefixes seen in the code, to try against the running app. */
  prefixes?: string[];
}

export interface Plan {
  signup?: Endpoint;
  login?: Endpoint;
  /** GET lists with no path parameters (things to browse). */
  browse: Endpoint[];
  /** GET one item, with the list that gives its id. */
  open: { detail: Endpoint; list: Endpoint; param: string }[];
  /** POSTs that create something (not auth). */
  create: Endpoint[];
  /** Endpoints left out of the first test, so the user knows what is not covered. */
  skipped: Endpoint[];
}

const METHODS: Method[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

// ------------------------------------------------------------------ OpenAPI

export const OPENAPI_PATHS = [
  '/openapi.json',
  '/swagger.json',
  '/api/openapi.json',
  '/api/swagger.json',
  '/api-docs',
  '/api-docs.json',
  '/v3/api-docs',
  '/v2/api-docs',
  '/docs/openapi.json',
  '/api/docs/openapi.json',
  '/swagger/v1/swagger.json',
  '/api/v1/openapi.json',
  '/openapi',
  '/apispec.json', // Flask (APIFairy)
  '/apispec_1.json', // Flask (Flasgger)
  '/api-json', // NestJS Swagger
  '/docs/json', // Fastify Swagger
  '/documentation/json', // Fastify Swagger
  '/api/schema/?format=json', // Django REST (drf-spectacular)
  '/swagger/?format=openapi', // Django REST (drf-yasg)
  '/swagger.json?format=openapi',
  '/openapi.yaml',
  '/api/openapi.yaml',
  '/swagger.yaml',
];

/** An OpenAPI document as JSON or YAML text. */
export function parseOpenApi(text: string): Json | undefined {
  try {
    const t = text.trimStart();
    const doc = (t.startsWith('{') ? JSON.parse(t) : parseYaml(t, { maxAliasCount: 1000 })) as Json;
    return doc && typeof doc === 'object' && doc.paths && (doc.openapi || doc.swagger) ? doc : undefined;
  } catch {
    return undefined;
  }
}

type Json = Record<string, unknown>;

/** Read an OpenAPI 3 or Swagger 2 document into endpoints. */
export function fromOpenApi(doc: Json, where: string): Discovery {
  const notes: string[] = [];
  const resolve = (x: unknown, depth = 0): Json => {
    let o = (x ?? {}) as Json;
    for (let i = 0; i < 10 && typeof o.$ref === 'string'; i++) {
      const parts = (o.$ref as string).replace(/^#\//, '').split('/');
      o = parts.reduce<unknown>((a, k) => (a as Json | undefined)?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc) as Json ?? {};
    }
    if (depth > 6) return {};
    return o;
  };
  const toFields = (schema: unknown, depth = 0): Field[] | undefined => {
    const s = resolve(schema, depth);
    const all = (s.allOf as unknown[] | undefined)?.flatMap((x) => toFields(x, depth + 1) ?? []);
    if (all?.length) return all;
    const props = s.properties as Json | undefined;
    if (!props) return undefined;
    const required = new Set((s.required as string[] | undefined) ?? []);
    return Object.entries(props).map(([name, p]) => toField(name, p, required.has(name), depth + 1));
  };
  const toField = (name: string, p: unknown, required: boolean, depth: number): Field => {
    const s = resolve(p, depth);
    const type = (Array.isArray(s.type) ? s.type[0] : s.type) as string | undefined;
    const f: Field = { name, type: type ?? (s.properties || s.allOf ? 'object' : 'string'), required, format: s.format as string | undefined, enum: s.enum as unknown[] | undefined, example: s.example, readOnly: s.readOnly === true || undefined };
    if (f.type === 'object' && depth < 6) f.fields = toFields(s, depth + 1);
    if (f.type === 'array' && depth < 6) f.items = toField('item', s.items, true, depth + 1);
    return f;
  };

  const swagger2 = typeof doc.swagger === 'string';
  let basePath = '';
  if (swagger2) basePath = ((doc.basePath as string) ?? '').replace(/\/$/, '');
  else {
    const url = ((doc.servers as Json[] | undefined)?.[0]?.url as string | undefined) ?? '';
    const m = url.match(/^(?:https?:\/\/[^/]+)?(\/[^?#]*)?/);
    basePath = (m?.[1] ?? '').replace(/\/$/, '');
    if (/\{/.test(basePath)) basePath = '';
  }

  const globalSecurity = Array.isArray(doc.security) && (doc.security as unknown[]).length > 0;
  const documented = Array.isArray(doc.security) || !!(doc.components as Json | undefined)?.securitySchemes || !!doc.securityDefinitions || JSON.stringify(doc.paths ?? {}).includes('"security"');
  const endpoints: Endpoint[] = [];
  for (const [path, item] of Object.entries((doc.paths ?? {}) as Json)) {
    const ops = resolve(item);
    for (const m of METHODS) {
      const op = ops[m.toLowerCase()] as Json | undefined;
      if (!op) continue;
      let body: Field[] | undefined;
      let form = false;
      if (swagger2) {
        const bp = ((op.parameters as Json[] | undefined) ?? []).map((x) => resolve(x)).find((x) => x.in === 'body');
        if (bp) body = toFields(bp.schema);
        const form = ((op.parameters as Json[] | undefined) ?? []).map((x) => resolve(x)).filter((x) => x.in === 'formData');
        if (!body && form.length) body = form.map((x) => toField(x.name as string, x, x.required === true, 1));
      } else {
        const content = resolve(op.requestBody).content as Json | undefined;
        const media = content && ((content['application/json'] ?? Object.values(content)[0]) as Json | undefined);
        if (media) body = toFields(media.schema);
        if (content && !content['application/json'] && (content['application/x-www-form-urlencoded'] || content['multipart/form-data'])) form = true;
      }
      const security = op.security as unknown[] | undefined;
      const needsQuery = [...((ops.parameters as Json[] | undefined) ?? []), ...((op.parameters as Json[] | undefined) ?? [])].map((x) => resolve(x)).some((x) => x.in === 'query' && x.required === true);
      endpoints.push({
        needsQuery: needsQuery || undefined,
        method: m,
        path: path.replace(/:(\w+)/g, '{$1}'),
        summary: (op.summary ?? op.operationId) as string | undefined,
        // No security anywhere in the document says nothing either way (many generators leave it out): undefined, not "open to all".
        secured: security ? security.length > 0 && !security.every((x) => Object.keys(x as Json).length === 0) : documented ? globalSecurity : undefined,
        body,
        from: 'openapi',
        form: form || undefined,
      });
    }
  }

  // How a logged-in user proves who they are.
  const schemes = Object.values(((doc.components as Json | undefined)?.securitySchemes ?? doc.securityDefinitions ?? {}) as Json).map((x) => resolve(x));
  let auth: Discovery['auth'] = { scheme: 'cookie', prefix: 'Bearer' };
  const http = schemes.find((s) => s.type === 'http' && String(s.scheme).toLowerCase() === 'bearer');
  const header = schemes.find((s) => s.type === 'apiKey' && s.in === 'header' && String(s.name).toLowerCase() === 'authorization');
  const cookie = schemes.find((s) => s.type === 'apiKey' && s.in === 'cookie');
  if (http || header || schemes.some((s) => s.type === 'oauth2')) {
    auth = { scheme: 'bearer', prefix: 'Bearer' };
    const text = JSON.stringify(header ?? {});
    if (header && /\bToken\s/.test(text)) auth.prefix = 'Token';
  } else if (cookie) auth = { scheme: 'cookie', prefix: 'Bearer' };
  if (schemes.some((s) => (s.type === 'http' && String(s.scheme).toLowerCase() === 'basic') || s.type === 'basic')) auth.basicLogin = true;
  else notes.push('The API document does not say how users stay logged in; the test assumes a session cookie, or a token if the login answer has one.');

  return { source: 'openapi', where, title: (doc.info as Json | undefined)?.title as string | undefined, basePath, endpoints, auth, notes };
}

/** Look for an OpenAPI document on the running app. */
export async function probeOpenApi(baseUrl: string, fetchFn: typeof fetch = fetch): Promise<{ doc: Json; url: string } | undefined> {
  const base = baseUrl.replace(/\/$/, '');
  for (const p of OPENAPI_PATHS) {
    try {
      const res = await fetchFn(base + p, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      if (/text\/html/i.test(res.headers.get('content-type') ?? '')) continue; // an app page (single-page apps answer every address)
      const doc = parseOpenApi(await res.text());
      if (doc) return { doc, url: base + p };
    } catch {
      // not there, or not JSON
    }
  }
  return undefined;
}

// ------------------------------------------------------------------ source code

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage', '.venv', 'venv', '__pycache__', 'vendor', '.turbo', 'town-test']);
const CODE = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py']);

function* walk(dir: string, depth = 0): Generator<string> {
  if (depth > 12) return;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (SKIP_DIRS.has(n) || n.startsWith('.')) continue;
    const p = join(dir, n);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) yield* walk(p, depth + 1);
    else if (st.size < 400_000) yield p;
  }
}

/** An OpenAPI file kept in the app's folder (openapi.json, swagger.json...). */
export function findOpenApiFile(dir: string): { doc: Json; file: string } | undefined {
  for (const f of walk(dir)) {
    if (!/(openapi|swagger)[^/\\]*\.(json|ya?ml)$/i.test(f)) continue;
    let text = '';
    try {
      text = readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    const doc = parseOpenApi(text);
    if (doc) return { doc, file: f };
  }
  return undefined;
}

const clean = (p: string) => ('/' + p.replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
const toBraces = (p: string) => p.replace(/:(\w+)\??/g, '{$1}').replace(/<(?:\w+:)?(\w+)>/g, '{$1}').replace(/\[\[?\.{3}(\w+)\]?\]/g, '{$1}').replace(/\[(\w+)\]/g, '{$1}');

/** Routes found by reading the app's code. */
export function fromSource(dir: string): Discovery {
  const endpoints: Endpoint[] = [];
  const seen = new Set<string>();
  const add = (method: string, path: string, from: string, secured?: boolean, form?: boolean) => {
    const m = method.toUpperCase() as Method;
    if (!METHODS.includes(m)) return;
    const p = toBraces(clean(path));
    const key = `${m} ${p}`;
    if (seen.has(key)) return;
    seen.add(key);
    endpoints.push({ method: m, path: p, from: relative(dir, from), secured, form });
  };
  const frameworks = new Set<string>();
  /** Path prefixes seen in the code (mounts, router prefixes), tried against the running app. */
  const prefixes = new Set<string>();

  for (const f of walk(dir)) {
    const ext = extname(f);
    if (!CODE.has(ext)) continue;
    const rel = relative(dir, f).split(sep).join('/');
    // Test files mock routes and patch functions (@mock.patch), they are not the app.
    if (/(^|\/)(tests?|__tests__|spec|e2e|cypress|playwright)\/|(^|\/)(test_[^/]*\.py|[^/]*_test\.py|[^/]*\.(test|spec)\.[jt]sx?)$/.test(rel)) continue;
    for (const m of (readFileSafe(f) ?? '').matchAll(/(?:\.use\(|prefix\s*[=:]\s*|API_V\d_STR[^=\n]*=\s*)['"`](\/[\w\-/]+)['"`]/g)) prefixes.add(m[1].replace(/\/$/, ''));
    let text: string;
    try {
      text = readFileSync(f, 'utf8');
    } catch {
      continue;
    }

    // Next.js App Router: app/**/route.ts exporting GET/POST...
    const appRoute = rel.match(/(?:^|\/)app\/(.*)\/route\.(?:ts|js|tsx|jsx|mjs)$/);
    if (appRoute) {
      frameworks.add('Next.js');
      const path = '/' + appRoute[1].split('/').filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith('@')).join('/');
      for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) add(m[1], path, f);
      continue;
    }
    // Next.js Pages Router: pages/api/**
    const pagesApi = rel.match(/(?:^|\/)pages\/(api\/.*)\.(?:ts|js|tsx|jsx)$/);
    if (pagesApi) {
      frameworks.add('Next.js');
      const path = '/' + pagesApi[1].replace(/\/index$/, '');
      const methods = [...new Set([...text.matchAll(/method\s*===?\s*['"](GET|POST|PUT|PATCH|DELETE)['"]/g)].map((m) => m[1]))];
      for (const m of methods.length ? methods : ['GET']) add(m, path, f);
      continue;
    }

    if (ext === '.py') {
      // FastAPI / Flask-style decorators.
      const prefix = text.match(/APIRouter\([^)]*prefix\s*=\s*['"]([^'"]*)['"]/)?.[1] ?? '';
      for (const m of text.matchAll(/@(?!mock\b|patch\b)\w+\.(get|post|put|patch|delete)\(\s*['"](\/[^'"]*|)['"]/g)) {
        frameworks.add('FastAPI');
        // Does this handler take a form (OAuth2 password login)?
        const next = text.slice(m.index ?? 0, (m.index ?? 0) + 600);
        add(m[1], prefix + m[2], f, undefined, /OAuth2PasswordRequestForm|Form\(/.test(next.split(/\n@/)[0]));
      }
      for (const m of text.matchAll(/@\w+\.route\(\s*['"]([^'"]+)['"](?:[^)]*methods\s*=\s*\[([^\]]*)\])?/g)) {
        frameworks.add('Flask');
        const methods = m[2] ? [...m[2].matchAll(/['"](\w+)['"]/g)].map((x) => x[1]) : ['GET'];
        for (const meth of methods) add(meth, m[1], f);
      }
      continue;
    }

    // NestJS: @Controller('prefix') + @Get('path')
    const ctrl = text.match(/@Controller\(\s*['"`]?([^'"`)]*)['"`]?\s*\)/);
    if (ctrl) {
      frameworks.add('NestJS');
      for (const m of text.matchAll(/@(Get|Post|Put|Patch|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g)) add(m[1], `${ctrl[1]}/${m[2] ?? ''}`, f);
      continue;
    }

    // Express, Fastify, Koa router, Hono: app.get('/path', ...), router.post("/x", ...)
    const mount = text.match(/\.use\(\s*['"`](\/[^'"`]*)['"`]\s*,/);
    for (const m of text.matchAll(/\b(?:app|router|server|api|routes|r|fastify|hono)\s*\.\s*(get|post|put|patch|delete)\s*\(\s*['"`](\/[^'"`]*)['"`]/gi)) {
      frameworks.add('Express-style');
      add(m[1], m[2], f, /auth|protect|requireUser|isAuthenticated|verifyToken|jwt/i.test(text.slice(m.index ?? 0, (m.index ?? 0) + 200)));
    }
    void mount;
    // Plain Node http servers: if (req.method === 'POST' && path === '/api/x')
    for (const m of text.matchAll(/method\s*===?\s*['"](GET|POST|PUT|PATCH|DELETE)['"]\s*&&\s*[\w.]+\s*===?\s*['"`](\/[^'"`]*)['"`]/g)) {
      frameworks.add('Node http');
      add(m[1], m[2], f);
    }
    for (const m of text.matchAll(/[\w.]+\s*===?\s*['"`](\/[^'"`]*)['"`]\s*&&\s*[\w.]*method\s*===?\s*['"](GET|POST|PUT|PATCH|DELETE)['"]/g)) {
      frameworks.add('Node http');
      add(m[2], m[1], f);
    }
  }

  const notes: string[] = [];
  if (frameworks.size) notes.push(`Read the routes from the code (${[...frameworks].join(', ')}). No API document was found, so request bodies are guesses; check the generated steps.`);
  if (endpoints.some((e) => /^\/api\//.test(e.path)) === false && frameworks.has('Express-style'))
    notes.push('Routers mounted under a prefix (app.use("/api", router)) may need that prefix added to their paths.');
  return { source: endpoints.length ? 'source' : 'none', where: dir, basePath: '', endpoints, auth: { scheme: 'cookie', prefix: 'Bearer' }, notes, prefixes: [...prefixes] };
}

function readFileSafe(f: string): string | undefined {
  if (!CODE.has(extname(f))) return undefined;
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Routes read from code often miss a prefix the app adds when it mounts them
 * (app.use('/api', router), include_router(prefix=...)). Ask the running app:
 * try each candidate prefix on a few routes and keep the one it recognises.
 */
export async function probePrefix(url: string, d: Discovery, fetchFn: typeof fetch = fetch): Promise<string | undefined> {
  const gets = d.endpoints.filter((e) => e.method === 'GET' && !e.path.includes('{') && e.path !== '/').slice(0, 5);
  const posts = d.endpoints.filter((e) => e.method === 'POST' && !e.path.includes('{')).slice(0, 3);
  if (!gets.length && !posts.length) return undefined;
  const candidates = ['', '/api', '/api/v1', '/v1', '/api/v2', ...(d.prefixes ?? [])].filter((x, i, a) => a.indexOf(x) === i);
  let best: { prefix: string; hits: number } | undefined;
  for (const prefix of candidates) {
    let hits = 0;
    for (const e of [...gets, ...posts]) {
      try {
        const res = await fetchFn(url.replace(/\/$/, '') + prefix + e.path, {
          method: e.method,
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: e.method === 'POST' ? '{}' : undefined,
          redirect: 'manual',
          signal: AbortSignal.timeout(4000),
        });
        const type = res.headers.get('content-type') ?? '';
        // Anything but "not found" (or a web page standing in for one) means the route exists.
        if (res.status !== 404 && res.status !== 405 && !(res.ok && type.includes('text/html'))) hits++;
        await res.body?.cancel();
      } catch {
        // app not reachable: nothing to learn
      }
    }
    if (hits && (!best || hits > best.hits)) best = { prefix, hits };
  }
  return best?.prefix;
}

/** Everything we can find: the running app's OpenAPI, an OpenAPI file, then the code. */
export async function discover(opts: { url?: string; dir?: string; fetchFn?: typeof fetch }): Promise<Discovery> {
  if (opts.url) {
    const found = await probeOpenApi(opts.url, opts.fetchFn);
    if (found) return fromOpenApi(found.doc, found.url);
  }
  if (opts.dir && existsSync(opts.dir)) {
    const file = findOpenApiFile(opts.dir);
    if (file) return fromOpenApi(file.doc, file.file);
    const src = fromSource(opts.dir);
    if (src.endpoints.length) {
      if (opts.url) {
        const prefix = await probePrefix(opts.url, src, opts.fetchFn);
        if (prefix) {
          src.basePath = prefix;
          src.notes.push(`The running app answers these routes under "${prefix}", so that prefix is added to every path.`);
        } else if (prefix === undefined) src.notes.push(`Could not confirm the routes on ${opts.url} (is the app running?). If requests come back "not found", add the prefix the app mounts them under (often /api).`);
      }
      src.notes = src.notes.filter((n) => !(src.basePath && n.startsWith('Routers mounted')));
      return src;
    }
  }
  return {
    source: 'none',
    basePath: '',
    endpoints: [],
    auth: { scheme: 'cookie', prefix: 'Bearer' },
    notes: ['No API document and no routes were found. Point --app at the app\'s source folder, or write the journeys by hand.'],
  };
}

// ------------------------------------------------------------------ plan

export const isPasswordField = (n: string) => /pass(word)?$|^pwd$|passwd/i.test(n) && !/^(has|is)_?/i.test(n);
const hasPassword = (fs?: Field[]): boolean => !!fs?.some((f) => (!f.readOnly && isPasswordField(f.name)) || hasPassword(f.fields));
const params = (p: string) => [...p.matchAll(/\{([^}/]+)\}/g)].map((m) => m[1]);
const isAuthPath = (p: string) => /(log-?in|sign-?in|sign-?up|register|session|token|auth|logout|password|verify|otp|refresh)/i.test(p);

/** Sort endpoints into what a first test can do with them. */
export function plan(d: Discovery): Plan {
  const out: Plan = { browse: [], open: [], create: [], skipped: [] };
  const posts = d.endpoints.filter((e) => e.method === 'POST');
  const postOrder = new Map(posts.map((e, i) => [e, i]));
  const known = d.source === 'openapi';
  const loginLike = (e: Endpoint) => /(log-?in|sign-?in|sessions?|tokens?|authenticate)(\/|$|\b)/i.test(e.path) && !/refresh|logout|verify|reset/i.test(e.path);
  const signupLike = (e: Endpoint) => /(sign-?up|register|users\/?$|accounts\/?$|auth\/?$)/i.test(e.path) && !loginLike(e);
  // Prefer routes that say "log in" over token or session routes.
  posts.sort((a, b) => Number(/log-?in|sign-?in/i.test(b.path)) - Number(/log-?in|sign-?in/i.test(a.path)));
  out.login =
    posts.find((e) => loginLike(e) && (!known || hasPassword(e.body))) ??
    (d.auth.basicLogin ? posts.find((e) => loginLike(e) && !e.body?.length) : undefined) ??
    posts.find(loginLike);
  const explicit = (e: Endpoint) => /(sign-?up|register)/i.test(e.path);
  const internal = (e: Endpoint) => /\/(private|internal|test|debug|utils?)\b/i.test(e.path);
  out.signup =
    posts.find((e) => e !== out.login && explicit(e) && !internal(e)) ??
    posts.find((e) => e !== out.login && signupLike(e) && !internal(e) && (!known || hasPassword(e.body))) ??
    posts.find((e) => e !== out.login && hasPassword(e.body) && !loginLike(e) && !internal(e));

  const gets = d.endpoints.filter((e) => e.method === 'GET');
  for (const e of gets) {
    if (e.path === '/' || /\/(private|internal|test|debug|utils?)\b/i.test(e.path) || isAuthPath(e.path) || /health|metrics|docs|swagger|openapi|admin|\.(js|css|png|ico|svg)$/i.test(e.path)) {
      out.skipped.push(e);
      continue;
    }
    const ps = params(e.path);
    if (!ps.length && !e.needsQuery) out.browse.push(e);
    else if (!ps.length) out.skipped.push(e);
    else if (ps.length === 1 && /\/\{[^}/]+\}$/.test(e.path)) {
      const parent = e.path.slice(0, e.path.lastIndexOf('/{'));
      const list = gets.find((g) => g.path.replace(/\/$/, '') === parent);
      if (list) out.open.push({ detail: e, list, param: ps[0] });
      else out.skipped.push(e);
    } else out.skipped.push(e);
  }
  // With a public sign-up, POST /users is usually an admin creating accounts.
  const signupCollection = out.signup ? out.signup.path.replace(/\/(sign-?up|register)\/?$/i, '').replace(/\/$/, '') : undefined;
  posts.sort((a, b) => postOrder.get(a)! - postOrder.get(b)!);
  for (const e of posts) {
    if (e === out.login || e === out.signup) continue;
    if (out.signup && (e.path.replace(/\/$/, '') === signupCollection || /\/users\/?$/i.test(e.path))) {
      out.skipped.push(e);
      continue;
    }
    if (isAuthPath(e.path) || params(e.path).length || /admin|webhook|upload|import|\/(private|internal|test|debug|utils?)\b/i.test(e.path) || (known && !e.body)) out.skipped.push(e);
    else out.create.push(e);
  }
  out.skipped.push(...d.endpoints.filter((e) => e.method === 'PUT' || e.method === 'PATCH' || e.method === 'DELETE'));
  out.browse = out.browse.slice(0, 6);
  out.open = out.open.slice(0, 3);
  out.create = out.create.slice(0, 3);
  return out;
}
