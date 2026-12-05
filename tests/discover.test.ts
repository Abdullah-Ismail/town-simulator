import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fromOpenApi, fromSource, plan } from '../src/integration/discover';
import { generateAdapter } from '../src/integration/generate';
import { init, run } from '../src/cli/tester';

const tmp = () => mkdtempSync(join(tmpdir(), 'town-discover-'));

describe('finding an API from its OpenAPI document', () => {
  const doc = {
    openapi: '3.1.0',
    info: { title: 'Notes' },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: { oauth: { type: 'oauth2', flows: {} } },
      schemas: {
        SignUp: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string' }, is_superuser: { type: 'boolean' }, id: { type: 'integer', readOnly: true } } },
        Note: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, body: { type: 'string' } } },
      },
    },
    paths: {
      '/users/signup': { post: { requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/SignUp' } } } } } },
      '/login/access-token': { post: { requestBody: { content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', properties: { username: { type: 'string' }, password: { type: 'string' } } } } } } } },
      '/notes/': { get: { security: [{ oauth: [] }] }, post: { security: [{ oauth: [] }], requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Note' } } } } } },
      '/notes/{id}': { get: {}, delete: {} },
      '/users/': { post: { requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/SignUp' } } } } } },
    },
  };

  it('sorts endpoints into sign-up, log-in, browse, open one and create', () => {
    const d = fromOpenApi(doc, 'test');
    expect(d.basePath).toBe('/api/v1');
    expect(d.auth.scheme).toBe('bearer');
    const p = plan(d);
    expect(p.signup?.path).toBe('/users/signup');
    expect(p.login?.path).toBe('/login/access-token');
    expect(p.login?.form).toBe(true);
    expect(p.browse.map((e) => e.path)).toEqual(['/notes/']);
    expect(p.open[0].detail.path).toBe('/notes/{id}');
    expect(p.create.map((e) => e.path)).toEqual(['/notes/']);
    // Admins creating accounts and deletes are left for later.
    expect(p.skipped.map((e) => `${e.method} ${e.path}`)).toEqual(expect.arrayContaining(['POST /users/', 'DELETE /notes/{id}']));
  });

  it('writes a test that logs in with a form and never asks for extra powers', () => {
    const d = fromOpenApi(doc, 'test');
    const text = generateAdapter(d, plan(d), { id: 'notes', name: 'Notes', url: 'http://localhost:9', kit: 'town-tester', runCommand: 'x' });
    expect(text).toContain("loginPath: '/api/v1/login/access-token'");
    expect(text).toContain('new URLSearchParams({ username, password })');
    expect(text).toContain("a.anon.post('/api/v1/users/signup', '/api/v1/users/signup', { email: a.email, password: a.password })");
    expect(text).not.toContain('is_superuser');
    expect(text).toContain("name: 'Open one note'");
  });
});

describe('finding an API from code', () => {
  it('reads Express, FastAPI, Next.js and plain Node routes', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src/routes.ts'), "router.post('/users/login', h);\nrouter.post('/users', h);\nrouter.get('/articles', h);\nrouter.get('/articles/:slug', h);\n");
    writeFileSync(join(dir, 'src/api.py'), 'router = APIRouter(prefix="/items")\n@router.get("/")\ndef list(): pass\n@router.post("/token")\ndef login(form: OAuth2PasswordRequestForm = Depends()): pass\n');
    mkdirSync(join(dir, 'app/api/orders'), { recursive: true });
    writeFileSync(join(dir, 'app/api/orders/route.ts'), 'export async function GET() {}\nexport async function POST() {}\n');
    writeFileSync(join(dir, 'server.mjs'), "if (req.method === 'GET' && path === '/api/health') {}\n");
    const d = fromSource(dir);
    const all = d.endpoints.map((e) => `${e.method} ${e.path}`);
    expect(all).toEqual(expect.arrayContaining(['POST /users/login', 'POST /users', 'GET /articles', 'GET /articles/{slug}', 'GET /items', 'POST /items/token', 'GET /api/orders', 'POST /api/orders', 'GET /api/health']));
    expect(d.endpoints.find((e) => e.path === '/items/token')?.form).toBe(true);
    const p = plan(d);
    expect(p.login?.path).toBe('/users/login');
    expect(p.signup?.path).toBe('/users');
  });
});

describe('first run on a real app (the sample shop)', () => {
  let server: ChildProcess | undefined;
  afterEach(() => server?.kill());

  it('finds the API, checks bodies on the running app, and the test runs', async () => {
    const port = 4195;
    server = spawn(process.execPath, ['examples/sample-shop/server.mjs'], { env: { ...process.env, PORT: String(port) }, stdio: 'pipe' });
    await new Promise<void>((resolve) => server!.stdout!.on('data', (d) => String(d).includes('running') && resolve()));
    const out = join(tmp(), 'adapter.ts');
    const r = await init({ url: `http://127.0.0.1:${port}`, app: 'examples/sample-shop', out, name: 'Corner Shop' });
    expect(r.written).toBe(true);
    expect(r.summary.join('\n')).toMatch(/Signing up works/);
    expect(readFileSync(out, 'utf8')).toContain("auth: 'auto'");
    const res = await run({ file: out, days: 1, start: '2027-01-04', strictOrder: true, quiet: true, out: tmp() });
    const signup = res.report.adapter.tasks?.find((t) => t.name === 'Sign up');
    expect(signup?.tried).toBeGreaterThan(0);
    expect(signup?.finished).toBe(signup?.tried);
  }, 60_000);

  it('explains what to do when nothing is running', async () => {
    const out = join(tmp(), 'adapter.ts');
    await init({ url: 'http://127.0.0.1:4196', app: 'examples/sample-shop', out, probe: false });
    await expect(run({ file: out, days: 1, quiet: true, out: tmp() })).rejects.toThrow(/Nothing is answering at http:\/\/127.0.0.1:4196\. Start your app first/);
  });
});
