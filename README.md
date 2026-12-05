# Town Simulator

A top-down 2D, agent-based town that runs in the browser. About 100 residents live, work, study, exercise, get sick and visit the clinic or hospital, all moving around the map on a sim clock. It is meant as a **test lab for apps**: later, residents will "use" real apps (for example an e-health app) so you can see how a town of people would interact with them.

![The town in 2.5D](docs/screenshot-iso.png)

Click anyone to follow them: a speech bubble says what they are doing ("Heading to FreshMart", "Using symptom-checker: recommends clinic") and the side panel tells their day so far. The side panel has a live dashboard (what everyone is doing, the last 24 hours, app use and problems per hour, a day-by-hour heatmap) and can colour the map by where people spend their time. The town is drawn in 2.5D (isometric) by default; add `?view=flat` (or click "Show flat map") for the original top-down map.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev        # open the printed http://localhost:5173 link
```

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | Headless tests for the simulation |
| `npm run sim -- --days 30 --seed 7` | Run the town without graphics and print a daily health summary (add `--profile iraq --month 9`) |
| `npm run calibrate -- --profile iraq` | Compare a profile's generated towns with its real-world targets |
| `npm run bridge -- --adapter ehealth --days 14` | Run the town against a real app through its adapter and write a results report (see below) |
| `npm run bridge -- ... --scenario rush` | Stress test: sale rush, holiday, exam week, 10x users or bad internet ([docs/stress-scenarios.md](docs/stress-scenarios.md)) |
| `?replay=results/<run>.replay.json` | Play back a finished bridge run in the browser town and jump to each app problem ([docs/replay.md](docs/replay.md)) |
| `npm run compare -- before.json after.json` | Compare two runs (e.g. two app versions): what got better or worse ([docs/before-after.md](docs/before-after.md)) |
| `npm run new-test -- --app ../my-app --name "My app"` | Write a starter test (journeys) for any web app, see below |
| `npm run build` | Type check and build a static site into `dist/` |

URL options: `?view=flat` (top-down map instead of 2.5D), `?seed=123` (different town/people), `?pop=150` (population), `?speed=60`, `?apps=none` (turn off the example app), `?profile=iraq` (Iraqi town; also `erbil` and `turkey`, see [docs/profiles.md](docs/profiles.md)), `?month=9` (start in September, for the seasons and the weather: try `?profile=iraq&month=4` for spring dust storms).

## Test your own app (town tester)

Any web app with an HTTP API can be tested by the town: residents sign up, log in and use it over days, and the report says what worked, where people got stuck and which calls failed. Describe what people do as **journeys** in one file kept in the app's repo:

```bash
npm run new-test -- --app ../my-app --name "My app" --url http://localhost:3000
# edit ../my-app/town-test/adapter.ts, start the app with a test database, then
npm run bridge -- --adapter-file ../my-app/town-test/adapter.ts --days 7
```

Try it on the sample: `node examples/sample-shop/server.mjs`, then `npm run bridge -- --adapter-file examples/sample-shop/town-test/adapter.ts --days 7`. It finds the shop's two planted bugs. Residents act like real users: some are impatient, some are not good with technology, some only read Arabic (in the Iraq town), and some give up ([docs/realistic-users.md](docs/realistic-users.md)).

This is also packaged as a Claude skill, [skills/town-tester/SKILL.md](skills/town-tester/SKILL.md): ask Claude to "test my app with the town tester" and it reads the app, writes the journeys, runs the town and reports back.

## Town profiles

The same engine can stand in for different real places. A **profile** (`src/sim/profiles/`) sets who lives in the town, the working week, opening hours, staffing, chronic disease rates and seasonal illness:

| Profile | What it is |
| --- | --- |
| `generic` (default) | The original neutral town, Monday to Friday week. |
| `iraq` | A neighbourhood in an Iraqi city, calibrated to the 2024 census, the MoH/WHO STEPS 2015 survey, the 2021 Labour Force Survey and WHO workforce data: Friday-Saturday weekend, public PHC centre on government hours, doctors' private evening clinics, double-shift school, winter flu and late-summer diarrhoea. Every figure and its source is in [docs/calibration.md](docs/calibration.md). |

To add your own country or city: `npm run new-profile -- --name "Your place"` ([docs/add-your-place.md](docs/add-your-place.md)). Iraq, Erbil and Turkey are optional worked examples in `src/sim/profiles/examples/`. Adapters can pick a default profile; the e-health adapter uses `iraq`.

## What's in phase 1

- **Town**: homes, St. Mercy Hospital, two clinics, police station, school, offices, supermarket, cafés, gym and two parks, connected by roads.
- **Residents**: toddlers, children, teens, adults and elderly in households, with jobs (doctors, nurses, police, teachers, office, shop, café and gym staff, retirees, homemakers, students).
- **Daily routines**: sleep, breakfast, commute, work or school (including night and evening shifts), lunch, dinner, sports at the gym or park, shopping, socializing. Weekends differ from weekdays.
- **Health**: health, energy, hunger and fitness needs; chronic conditions; colds, flu and stomach bugs that spread between people in the same building; food poisoning, sports injuries and chronic flare-ups. Sick residents stay home, decide whether to see a doctor, get treated at a clinic (better when a doctor or nurse is on duty), and are admitted to hospital when severe.
- **UI**: sim clock with pause and 1× to 240× speed, live stats, a 7-day sickness chart, a resident/building inspector with each resident's plan for today, a filterable event log, and JSON export of all events and stats.
- **Reproducible**: everything is driven by a seeded random generator, so the same seed gives the same town and the same story. App runs also take `--start YYYY-MM-DD` and `--strict-order`, and every report ends with a result fingerprint and the command that repeats it ([docs/repeatable-runs.md](docs/repeatable-runs.md)).

## How the code is organised

```
src/
  sim/                 Pure simulation, no rendering (runs in tests and Node too)
    world.ts           The main loop: time, movement, needs, illness, care
    map.ts             Town layout, buildings, road pathfinding
    population.ts      Builds residents from a profile; sleep times
    profile.ts         TownProfile interface and helpers
    profiles/          generic.ts, iraq.ts (one file per place)
    health.ts          Diseases, contagion and recovery
    events.ts          Event bus: every notable thing is a typed SimEvent
    behavior/
      brain.ts         Brain interface: planDay() + decide() at key moments
      ruleBrain.ts     Phase 1 rule-based brain
      plan.ts          Day-plan builder
    plugins/
      plugin.ts        AppPlugin interface for external apps
      examples/symptomChecker.ts   Example e-health app
  integration/         Generic layer for testing real apps (Node only)
    adapter.ts         AppAdapter interface: connect, plugin, flush, report
    http.ts            JSON API client with per-account login sessions and a call log
    queue.ts           Runs plug-in network work in order, per resident
    runner.ts          Runs the town in lockstep with the app and writes the report
    report.ts          Report sections every app gets (outcomes, API health)
  adapters/            One folder per app under test
    index.ts           List of adapters
    ehealth/           The e-health app (Abdullah-Ismail/E-health-)
  render/TownScene.ts  Phaser scene that draws the World
  ui/                  HTML side panel (stats, inspector, log)
```

The simulation never imports Phaser or the DOM, so it can run headless for experiments and tests.

## Extension points for the next phases

**Claude-powered decisions.** A `Brain` has two methods: `planDay(resident)` and `decide(resident, keyMoment)`. `decide` may return a `Promise`, and the world already handles that: the resident keeps doing what they were doing until the answer arrives, and falls back to the rule brain if the call fails. A Claude brain can wrap `RuleBrain` and only call the API for key moments (feeling sick, worsening) to keep costs down. The API key must stay on a server or a local `.env` file (see `.env.example`); `.env` is git-ignored and should never be committed or shipped to the browser.

**Apps under test.** Implement `AppPlugin` (see `symptomChecker.ts`):

```ts
const myApp: AppPlugin = {
  id: 'my-ehealth-app',
  name: 'My e-health app',
  adoption: (resident, rng) => resident.age >= 18 && rng.chance(0.4), // who installs it
  onKeyMoment: (resident, moment, api) => ({ appId: 'my-ehealth-app', recommend: 'clinic', message: '...' }),
  onEvent: (event, api) => { /* observe the town, collect metrics */ },
  onHour: (api) => { /* periodic work */ },
};
new World({ plugins: [myApp] });
```

The brain takes app advice into account, and every use is logged as an `app.used` event.

**Results dashboard.** All activity goes through `world.bus` (full history in `world.bus.history`) and hourly snapshots in `world.history`. The Export button already downloads these as JSON, and a dashboard can subscribe to the same stream.

## Testing a real app

The town can drive a real, running app: residents log into their own accounts and use it over its API, and the run ends with a report. Each app has an **adapter** in `src/adapters/<id>/`; the runner, HTTP client, task queue and report shell in `src/integration/` are shared by all of them. To add a new app, see [docs/adapters.md](docs/adapters.md).

```bash
npm run bridge -- --list                                   # available adapters
npm run bridge -- --adapter ehealth --days 14 --seed 42    # writes results/ehealth-<time>.html and .json
```

Runs are headless and in lockstep: the town advances one sim hour, then waits until the app has answered everything residents asked. Sim day 1 is tomorrow on the app's calendar, so bookings land on real future dates.

### The e-health adapter

Start the e-health app first (in its own repo):

```bash
npm install
cp .env.example .env        # set DATABASE_URL, JWT_SECRET, and SIM_MODE=true
npm run db:migrate && npm run db:seed && npm run db:seed-town
npm run dev                 # http://localhost:3000
```

Then run the bridge here. What happens in a run:

- **Accounts**: each resident aged 13+ is paired with one of the 100 seeded Al-Rafidain residents (same sex, close age, matching chronic conditions). Children under 13 have no account.
- **Places**: the two sim clinics stand in for the two primary health care centres, and St. Mercy Hospital for Al-Rafidain General Teaching Hospital.
- **App users** (picked by tech-savviness) run the symptom checker when they feel sick or worse, and book the earliest free slot when it says to see a doctor. They cancel if they recover or end up in hospital first.
- **Everyone else** who goes to a clinic is booked at the front desk.
- **Doctors** complete the visit and add a diagnosis and, where it fits, a prescription. Hospital admissions are checked in as emergencies by an ER doctor.
- **Chronic patients** log vitals weekly and request one medication refill. Sim doctors clear their refill queue at 11:00 and 13:00 on PHC working days (Sunday to Thursday): they approve, unless the patient is in a chronic flare (then they ask for a review visit), and send about 5% back for routine review. App users check their notifications in the evening.
- **Report**: symptom checker advice vs. what each illness really needed (the town knows), waits for a slot, booking failures, app users vs. non-users, doctor-side results, and every API route's calls, errors and response times.

By default a rule-based stand-in triages from the same inputs the app's checker gets (felt severity 1-10, symptoms, history). Add `--triage ai` to send checks to the app's real AI symptom checker instead (Claude, or Gemini when the app runs with `AI_PROVIDER=gemini`; it uses API credits). The report says which one was used.

## Simplifications (for now)

Toddlers stay home or go to the park (no daycare), nobody dies, and children travel on their own. These are easy to change later.
