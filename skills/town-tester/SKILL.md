---
name: town-tester
description: Test a web app or website by letting a simulated town of ~100 residents use it for days (over its API or clicking through its pages in a real browser), then report what worked, where people got stuck and what failed. Use when someone asks to test their app with the town tester or with simulated users.
---

# Town tester

The town simulator (https://github.com/Abdullah-Ismail/town-simulator) is a seeded, agent-based town of about 100 residents with homes, jobs, daily routines and illnesses. This skill makes those residents use **the user's app** over its HTTP API, or through its web pages in a real browser, hour by hour, for a number of simulated days, and turns what happened into a plain-language report.

What you write is one file in the user's project, `town-test/adapter.ts`: a list of **journeys** (things a person does with the app, as named steps). The simulator does the rest: accounts, logins, timing, lockstep with the app, and the report.

Works for: web apps and backends with an HTTP/JSON API, and websites with no API (residents then click and type in a real browser, about half on a phone), that you can run locally. Not for: mobile or desktop apps, or anything you can only reach in production.

## Ground rules

- **Never point the town at production or real user data.** It creates dozens of accounts, orders, messages and so on. Use a local or staging copy with a throwaway database. If only production exists, stop and tell the user.
- Residents are rule-based: a run costs nothing beyond the app's own costs. If the app itself calls a paid API (AI, SMS, payments), say so before running and prefer the app's test/console mode.
- Don't commit secrets. If the app needs keys, they stay in its git-ignored `.env`.
- Talk to the user in plain language; they read the report, not the adapter.

## 1. Get the tester

Nothing to install: the `town-tester` command runs through `npx` (Node 20+). Browser testing is new in 0.3.0: until that version is on npm, use `npx github:Abdullah-Ismail/town-simulator` wherever this guide says `npx town-tester`. If an MCP server called `town-tester` is connected, you can use its tools (`detect_api`, `create_test`, `run_test`, `read_report`) instead of the commands.

## 2. Understand the app

Read the app before writing anything:

- **How to run it locally**, and its port. Prefer a dev/test mode with a fresh database and any seed script.
- **Its API**: route files (`app/api/**`, `routes/`, controllers), an OpenAPI/Swagger file, or tests that call the API. Note method, path, body and what a success looks like.
- **Login**: cookie session (`Set-Cookie` on a login route) or a token in the login answer (`{ token }`, `{ accessToken }`)? Sign-up route and its rules (password length, required fields)?
- **Answer shape**: plain JSON, or wrapped like `{ success, data, error }`? (Both work by default; see the cheat sheet.)
- **Who the users are**: customers vs. staff/admins. Staff need seeded accounts; customers can usually sign up.
- **No API?** (server-rendered pages, a site builder, forms that post HTML) Then test through the pages: note the page addresses, the labels of the fields people fill in and the text on the buttons they press.

Then list 3 to 6 journeys real people would do, with who does them and when. Example for a shop: Sign up (once), Weekly shop (0.3 a day, 9 to 21), Quick morning purchase (7 to 11), Ask for help (when sick). Include the main money/value path end to end. Tell the user the list in one or two sentences and carry on unless they object.

## 3. Write the adapter

Start the app first (test database), then from the app's folder:

```bash
npx town-tester init --url http://localhost:<port>
```

This finds the API (OpenAPI, source scan, then a gentle probe of the running app) and writes `town-test/adapter.ts` with sign-up, login, browse, open and create journeys. Steps marked "Guessed body" could not be confirmed. Add `--no-probe` to skip touching the running app. Add or replace journeys with the ones you listed, using the app's real routes. Don't import the app's code.

When no API is found, or with `--browser`, `init` explores the running site in a real browser instead (it signs up one test account to see the members-only pages) and writes a **browser test**: sign up, look around, search, use each form, press each repeated button. It needs Playwright in the app's folder: `npm i -D playwright && npx playwright install chromium`. Browser journeys use `a.ui`:

```ts
// in defineAppTest({ ..., browser: true, journeys: [...] })
{ name: 'Enrol', after: 'Sign up', perDay: 0.3, async run(a) {
    await a.ui.open('/courses');
    await a.ui.fill('Search courses', a.mistake() ? a.ui.typo('first aid') : 'first aid');
    await a.ui.click('Search');
    await a.ui.clickAny('.course a', 'Open a course');          // one of several, at random
    if (!(await a.ui.has('Enrol'))) a.skip('already enrolled');  // on the page at all, even hidden
    await a.ui.click('Enrol');                                   // some users press submit-like buttons twice
    await a.ui.see('My courses');
} },
```

Also `form({ Label: value, ... })`, `select(label, option?)`, `check(label)`, `submit()`, `clickLink()` (random link, for browsing), `sees(text)`, `text()`, `path()`, and `await a.ui.page()` for the raw Playwright page. Targets are what a person sees: button or link text, field labels or placeholders (or a CSS selector). Each resident keeps their own cookies, so one login lasts. API steps and browser steps can be mixed in one test.

### Cheat sheet

```ts
export default function ({ defineAppTest, USER_TYPES, staff }: TownTesterKit) {
  return defineAppTest({
    id: 'shop', name: 'Shop', description: 'One line.',
    defaultUrl: 'http://localhost:4100',
    healthPath: '/',                                   // any HTTP answer = app is up
    http: {
      loginPath: '/api/login',
      auth: 'bearer',                                  // or omit + sessionCookie: 'sid' for cookie logins
      loginBody: (email, password) => ({ email, password }),
      // headers: { 'x-api-key': process.env.APP_KEY ?? '' },
    },
    eligible: (r) => r.age >= 16,                      // who could use it (default 16+)
    languages: ['en'],                                 // languages the app offers; residents who read none are counted as left out
    users: [USER_TYPES.shopper, staff('shop')],        // who it is for (shopper, student, learner, patient, parent, driver, customer, staff(...)); see docs/user-groups.md
    // adoption: (r, rng) => rng.chance(0.3 + 0.5 * r.traits.techSavvy),
    // email: (r) => ..., password: (r) => ...,        // defaults: first.last.<id>@example.com / Town-<id>-pass1!
    // setup: async (ctx, shared) => { ... },          // once before the run, e.g. load reference data
    journeys: [
      { name: 'Sign up', once: true, async run(a) {
          await a.step('Create account', () => a.anon.post('/api/signup', '/api/signup', { name: a.name, email: a.email, password: a.password }));
          await a.step('Log in', async () => ({ ok: await a.session.login(), status: 200, error: a.session.lastLoginError }));
      } },
      { name: 'Buy', after: 'Sign up', perDay: 0.3, hours: [9, 21], async run(a) {
          const items = await a.step('Browse', () => a.anon.get<Item[]>('/api/items', '/api/items'), (xs) => xs.length > 0 || 'nothing listed');
          const it = a.rng.pick(items);
          await a.step('Add to basket', () => a.session.post('/api/cart', '/api/cart', { id: it.id }));
          await a.step('Pay', () => a.session.post('/api/checkout', '/api/checkout', {}), undefined, { doubleTap: true });
      } },
    ],
  });
}
```

- **When a journey runs**: `once` (as early as possible), `perDay` (average per day, spread over `hours`, default 8 to 22), `during: ['shopping' | 'working' | 'home' | ...]` (only while doing that), `onSick` (when the resident starts feeling ill), `after: '<journey>'` (only once that one has worked for this resident), `who: (r) => ...` (e.g. `r.occupation === 'doctor'`). Residents never act while asleep or in hospital.
- **Steps**: `a.step(name, () => call, expect?)` fails on an HTTP error or when `expect` returns false/a reason string; the first failed step ends the journey and becomes "where people got stuck". `a.check(name, ok, reason)` checks something without a call. `a.skip(reason)` ends early without counting as stuck (nothing to do today).
- **Calls**: `a.session.get/post/put/patch/delete(route, path, body)` as the logged-in resident; `a.anon.*` without logging in. `route` groups calls in the report, so use the pattern (`/api/orders/:id`), and the real `path`.
- **The resident**: `a.name`, `a.email`, `a.resident.age`, `.occupation`, `.sex`, `.traits.techSavvy`, `.illness`, `.activity`; `a.memory` (kept between that resident's journeys, e.g. their order ids); `a.shared` (everyone, filled in `setup`); `a.now` (time on the app's calendar). Use `a.rng` (seeded) for choices, never `Math.random`.
- **User groups**: pick the groups that fit the app (`users`), aim journeys at them with `for: ['driver']`, and read their details in the journey: `a.details.budget` and `.currency` (shoppers), `.level` (students, learners), `.childrenAges` (parents), `.conditions` (patients), `.vehicle` (drivers), `.role` (staff). `a.is('parent')` checks a group.
- **Real users, not scripts** (on by default; `--behaviour simple` turns it off): each resident has a style, `a.style` (`persona`: everyday, impatient, low-tech or careful; `reads`: languages). Styles decide how long they wait for an answer, whether they retry after a 5xx or no answer, whether they tap a step marked `{ doubleTap: true }` twice (use it on pay/send/book, then check for duplicates), and after how many failed journeys they give up on the app. Use `a.mistake()` where a real person might slip (a typo in a search, a wrong date) to test the app's error handling. The report adds "How users felt": star rating, who gave up, success per kind of user, complaints, and residents left out by language.
- **Answer shapes**: `{ success, data, error }` envelopes and plain JSON both work. For anything else add `unwrap: (json, res) => ({ ok: res.ok, data: json, error: res.ok ? undefined : String((json as any)?.message ?? res.status) })` to `http`.
- **Staff accounts** (doctors, admins, shop staff): seed them in the app's test data and use `email`/`password` or a `who` filter, or log in with `ctx.client.session(user, pass)` in `setup`.

## 4. Run it

Start the app with a fresh test database, then from the app's folder:

```bash
npx town-tester run --days 1               # smoke test
npx town-tester run --days 7 --seed 42
```

Options: `--days N` (default 7), `--seed N` (same seed + same app = same story), `--start YYYY-MM-DD` (day 1 on the app's calendar; default tomorrow, so pass it to repeat a run exactly), `--strict-order` (send requests one at a time in a fixed order: slower, fully repeatable), `--scenario rush|holiday|exam-week|load-10x|bad-internet` (stress test, comma-separate several; `--stress-day N`), `--url` (another address), `--profile generic|iraq` (which town; generic is a neutral Western-style week, iraq has a Friday-Saturday weekend and Iraqi hours), `--out <folder>` (default `town-test/results/`), `--headed` (browser tests: show the browser). Browser tests take about a minute per simulated day.

After the smoke test, fix the **adapter**, not the app, if you see:
- "The test code itself threw errors": a bug in your journeys.
- Every journey stuck at login/sign-up: wrong `loginPath`, `auth`, body fields or password rules; check `lastLoginError` and the app's logs.
- "Nobody did ...": its `hours`, `during`, `who` or `after` never match.
- 404s on routes you guessed: re-read the app's routes.
- Browser tests: `could not find "X" on /page` means the text or label differs from what you wrote: look at the page and use the words on screen. `"X" is on /page but hidden on a phone screen` is a real layout bug to report, not a test problem.

Restart the app with a clean database before each full run, so accounts from the last run don't collide.

## 5. Report back

The run prints the key findings and writes `results/<id>-<time>.html` (for people) and `.json` (all numbers). Read them, then tell the user, briefly and in plain words:

0. **The replay**: the run also wrote a `.replay.json`; tell the user they can watch it in the 2.5D town with `npx town-tester watch` (or add `--watch` to the next run; runs are headless by default), and jump straight to each failure.
0. **The score**: the 0-100 score and grade at the top of the report (and its "held down because..." reason, if any). Then walk through its "Fix these first" list.
1. **What worked**: journeys with a high success rate.
2. **Where people got stuck**: for each failing journey, the step, how often, and the error. Then open the app's code for that route and say what the likely cause is (file and line). Separate real bugs from realistic outcomes (out of stock, wrong password). The `.bugs.md` file next to the report has each bug with the exact steps one resident took, the failing request (with a curl command) or the page and a screenshot, and the command that repeats the run: use it to reproduce the bug, and offer it as ready-made issues (`npx town-tester bugs --n 1` prints one).
3. **API health**: routes with errors, and slow ones (the report flags any route whose 95th percentile is over 1 s). For browser tests also: phone vs computer success, JavaScript errors, broken links and missing files, and the screenshots of what people saw when they got stuck.
4. **What residents wished for**: `<run>.ideas.md` (or the MCP tool `resident_ideas`) ranks improvement ideas by how many residents raised them. Read the app's code and turn the top three into short plans (files to change, steps, how to test, size), then offer to build the best one. `--ideas ai` (needs a Claude API key, costs credits) lets a few residents also think it through in their own voice.
5. **Next step**: offer to fix the bugs found and rerun with the "Repeat this run" command from the end of the report plus `--compare-to <the first run's .json>` (reset the app's data first). The comparison shows what got better and anything the fix made worse elsewhere.

Give them the HTML report file. Keep `town-test/adapter.ts` in their project so they can rerun it after changes; `results/` should not be committed.

## Example

The repo's `examples/sample-site/` is a small training website with no API and five planted problems, tested in the browser: `node examples/sample-site/server.mjs` then `npx town-tester run examples/sample-site/town-test/adapter.ts --days 2` finds a contact form that crashes on an apostrophe, an Enrol button hidden on phones, enrolment crashing for weekend courses, a broken Timetable link, and a JavaScript error on the course pages.

The repo's `examples/sample-shop/` is a tiny shop app with two planted bugs and its finished adapter. `node examples/sample-shop/server.mjs` then `npx town-tester run examples/sample-shop/town-test/adapter.ts --days 7` (from a clone of the repo) finds both: checkout crashes for baskets over 40.00 ("Pay", HTTP 500) and bread runs out and is never restocked ("Add to basket", out of stock).
