# AGENTS.md: Town tester

Instructions for AI coding assistants (Claude, ChatGPT/Codex, Gemini, Cursor, Copilot, Windsurf, Aider and others). The first part is how to **test someone's app** with the town tester. The second part is how to **work on this repository**.

The town tester is a seeded simulation of a town of about 100 residents with homes, jobs, daily routines and illnesses. It makes those residents use a web app over its HTTP API for several simulated days, and writes a report: a score out of 100, what to fix first, where people got stuck, which API calls failed, and how users felt. It works for any app with an HTTP/JSON API: shops, booking, learning, health, social, internal tools.

## Part 1: Test an app

### Ground rules

- **Never point it at production or real user data.** It creates dozens of accounts and records. Use a local or staging copy with a throwaway database. If only production exists, stop and tell the user.
- `init` tries a few request bodies on the running app to learn what it accepts (one test account, a few test items). Same rule: development copies only. `--no-probe` turns this off.
- If the app itself calls paid services (AI, SMS, payments), say so before running and prefer its test or console mode.
- Never commit secrets. Keys stay in the app's git-ignored `.env`.
- Talk to the user in plain language. They read the report, not the test file.

### 1. Start the app, then write a first test

```bash
# in the app's folder, with the app running (for example on port 3000)
npx town-tester init --url http://localhost:3000
```

Until the package is published on npm, use `npx github:Abdullah-Ismail/town-simulator` in place of `npx town-tester`, or clone the repo and run `node bin/town-tester.mjs`.

`init` finds the API by itself, in this order:

1. An OpenAPI or Swagger document served by the app (`/openapi.json`, `/api/v1/openapi.json`, `/swagger.json`, `/apispec.json`, `/api-json`, `/docs/json` and others) or kept in its folder.
2. Otherwise, routes in the code: Next.js (`app/**/route.ts`, `pages/api`), Express, Fastify, Koa, Hono, NestJS, FastAPI, Flask, plain Node `http`. It asks the running app which prefix the routes live under (`/api`, `/api/v1`...).
3. With the app running, it tries common sign-up, log-in and create bodies until one works, and leaves out lists a normal user may not open (admin-only).

It writes `town-test/adapter.ts`: sign up, log in, browse the main lists, open one item, create something. Anything it could not confirm is marked `Guessed`. Read the summary it prints and tell the user what was found.

To see what it finds without writing anything: `npx town-tester detect --url ... --app .`

### 2. Run it

```bash
npx town-tester run --days 2          # smoke test
npx town-tester run --days 7 --seed 42
```

Options: `--days N` (default 3), `--seed N` (same seed and same app give the same story), `--start YYYY-MM-DD` (day 1 on the app's calendar; pass it to repeat a run exactly), `--strict-order` (one request at a time, fully repeatable), `--scenario rush|holiday|exam-week|load-10x|bad-internet` (stress test; comma-separate several), `--profile generic|iraq|erbil|turkey|./my-town.ts` (where the residents live; `generic` is the default), `--url` (another address), `--out <folder>` (default `town-test/results`).

It prints the score, "Fix these first", what stood out and **hints** for common setup problems, and writes an HTML report (for people) and a JSON report (all numbers).

### 3. Fix the test before blaming the app

A first test is a starting point. After the smoke test, fix the **test file**, not the app, when you see:

- A failure at a step marked `Guessed`: the request body is wrong. Read the app's handler for that route and match the fields.
- Everyone stuck at sign-up or log-in: wrong `loginPath`, `loginBody`, password rules, or how the app keeps users logged in (`http.auth`: `'auto'` handles both a token in the login answer and cookies; `'bearer'` with `authPrefix: 'Token'` for apps that want `Token ...`; `loginWith: 'basic'` for HTTP Basic logins).
- 404 on every route: a missing prefix such as `/api`.
- "Nobody did ...": that journey's `hours`, `during`, `who`, `for` or `after` never match.
- "The test code itself threw errors": a bug in the journeys.

Then make the test real: replace the generic journeys with the 3 to 6 things real people do with this app, end to end, including the main money or value path (checkout, booking, lesson completed, record shared). Tell the user the list in a sentence or two and carry on unless they object.

### Journey cheat sheet

```ts
import type { TownTesterKit } from 'town-tester';

export default function ({ defineAppTest, USER_TYPES, staff }: TownTesterKit) {
  return defineAppTest({
    id: 'shop', name: 'Shop', description: 'One line.',
    defaultUrl: 'http://localhost:3000',
    healthPath: '/api/products',                       // any HTTP answer = app is up
    http: { loginPath: '/api/login', loginBody: (email, password) => ({ email, password }), auth: 'auto' },
    eligible: (r) => r.age >= 16,                      // who could use it (default 16+)
    languages: ['en'],                                 // languages the app offers; residents who read none are counted as left out
    users: [USER_TYPES.shopper, staff('shop')],        // shopper, student, learner, patient, parent, driver, customer, staff(...)
    journeys: [
      { name: 'Sign up', once: true, async run(a) {
          await a.step('Create account', () => a.anon.post('/api/signup', '/api/signup', { name: a.name, email: a.email, password: a.password }));
          await a.step('Log in', async () => ({ ok: await a.session.login(), status: 200, error: a.session.lastLoginError }));
      } },
      { name: 'Buy', after: 'Sign up', for: ['shopper'], perDay: 0.3, hours: [9, 21], async run(a) {
          const items = await a.step('Browse', () => a.anon.get<Item[]>('/api/items', '/api/items'), (xs) => xs.length > 0 || 'nothing listed');
          const it = a.rng.pick(items);
          if (it.price > Number(a.details.budget)) a.skip('too expensive today');
          await a.step('Add to basket', () => a.session.post('/api/cart', '/api/cart', { id: it.id }));
          await a.step('Pay', () => a.session.post('/api/checkout', '/api/checkout', {}), undefined, { doubleTap: true });
      } },
    ],
  });
}
```

- **When a journey runs**: `once`, `perDay` (average per day, spread over `hours`, default 8 to 22), `during: ['shopping' | 'working' | 'home' | ...]`, `onSick` (when the resident starts feeling ill), `after: '<journey>'`, `who: (r) => ...`, `for: ['<user group>']`. Residents never act while asleep or in hospital.
- **Steps**: `a.step(name, () => call, expect?)` fails on an HTTP error or when `expect` returns false or a reason; the first failed step ends the journey and is "where people got stuck". `a.check(name, ok, reason)` checks without a call. `a.skip(reason)` ends early without counting as stuck.
- **Calls**: `a.session.get/post/put/patch/delete(route, path, body)` as the logged-in resident; `a.anon.*` without logging in. `route` groups calls in the report (use the pattern, `/api/orders/:id`), `path` is the real one. A `URLSearchParams` body is sent as a form.
- **The resident**: `a.name`, `a.email`, `a.password`, `a.resident.age`, `.occupation`, `.traits.techSavvy`, `.illness`; `a.memory` (kept between that resident's journeys); `a.shared` (everyone, filled in `setup`); `a.now` (the app's calendar). Use `a.rng` for every choice, never `Math.random`, so runs repeat exactly.
- **Real users, not scripts** (default; `--behaviour simple` turns it off): each resident has a persona (everyday, impatient, low-tech, careful) that decides patience, retries, double taps on steps marked `{ doubleTap: true }`, and when they give up. `a.mistake()` marks where a real person might slip (a typo) to test error handling.
- **Answer shapes**: plain JSON and `{ success, data, error }` both work. For others add `unwrap: (json, res) => ({ ok: res.ok, data: json, error: res.ok ? undefined : String(res.status) })` to `http`.
- **Staff accounts**: seed them in the app's test data and log in with `ctx.client.session(user, pass)` in `setup`, or set `email`/`password`.

### 4. Report back

Tell the user, briefly and in plain words:

1. **The score** and grade, its "held down because" reason, and the "Fix these first" list.
2. **What worked**: journeys with a high success rate.
3. **Where people got stuck**: for each failing journey, the step, how often, and the error. Open the app's code for that route and say what the likely cause is (file and line). Separate real bugs from realistic outcomes (out of stock, wrong password).
4. **API health**: routes with errors, and slow ones.
5. **Next step**: offer to fix the bugs and rerun with the "Repeat this run" command plus `--compare-to <first run's .json>`, which shows what got better and anything that got worse.

Give them the HTML report. Keep `town-test/adapter.ts` in their project; don't commit `town-test/results/`.

### MCP server

For AI tools that use MCP, the same steps are tools: `detect_api`, `create_test`, `run_test`, `read_report`, `list_town_profiles`, `guide`. Add this server to the tool's MCP settings:

```json
{ "mcpServers": { "town-tester": { "command": "npx", "args": ["-y", "town-tester", "mcp"] } } }
```

### Make the town like a real place

The town is generic by default. `npx town-tester new-profile --name "Lagos, Nigeria"` writes a profile file (weekend, opening hours, income, languages, internet use, family sizes, illness) to fill in with sourced figures, then pass `--profile ./profiles/lagos-nigeria.ts`. Iraq, Erbil and Turkey are complete worked examples. See `docs/add-your-place.md`.

## Part 2: Work on this repository

- Stack: TypeScript, Node 20+, Phaser 3 (browser town), Vite, Vitest. Run TypeScript with `tsx`; there is no build step for the CLI.
- `npm test` (Vitest, headless), `npm run typecheck`, `npm run dev` (browser town at http://localhost:5173).
- Layout: `src/sim/` pure simulation, no DOM (`world.ts`, `profiles/`); `src/integration/` the generic app-testing layer (`journeys.ts`, `discover.ts`, `generate.ts`, `probe.ts`, `http.ts`, `runner.ts`, `report.ts`); `src/cli/` the CLI and MCP server; `src/adapters/` app-specific adapters; `src/render/`, `src/ui/` the browser town; `bin/town-tester.mjs` the npx entry point.
- Rules: keep the simulator app-agnostic and world-neutral (`generic` is the default town); all randomness goes through the seeded RNG; never commit `.env`, keys or `results/`; user-facing text in plain English; work on a branch and open a pull request into `main`.
- Read `docs/STATUS.md` for where things stand.
