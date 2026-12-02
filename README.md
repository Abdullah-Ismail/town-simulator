# Town Simulator

A top-down 2D, agent-based town that runs in the browser. About 100 residents live, work, study, exercise, get sick and visit the clinic or hospital, all moving around the map on a sim clock. It is meant as a **test lab for apps**: later, residents will "use" real apps (for example an e-health app) so you can see how a town of people would interact with them.

![Town screenshot](docs/screenshot.png)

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
| `npm run sim -- --days 30 --seed 7` | Run the town without graphics and print a daily health summary |
| `npm run build` | Type check and build a static site into `dist/` |

URL options: `?seed=123` (different town/people), `?pop=150` (population), `?speed=60`, `?apps=none` (turn off the example app).

## What's in phase 1

- **Town**: homes, St. Mercy Hospital, two clinics, police station, school, offices, supermarket, cafés, gym and two parks, connected by roads.
- **Residents**: toddlers, children, teens, adults and elderly in households, with jobs (doctors, nurses, police, teachers, office, shop, café and gym staff, retirees, homemakers, students).
- **Daily routines**: sleep, breakfast, commute, work or school (including night and evening shifts), lunch, dinner, sports at the gym or park, shopping, socializing. Weekends differ from weekdays.
- **Health**: health, energy, hunger and fitness needs; chronic conditions; colds, flu and stomach bugs that spread between people in the same building; food poisoning, sports injuries and chronic flare-ups. Sick residents stay home, decide whether to see a doctor, get treated at a clinic (better when a doctor or nurse is on duty), and are admitted to hospital when severe.
- **UI**: sim clock with pause and 1× to 240× speed, live stats, a 7-day sickness chart, a resident/building inspector with each resident's plan for today, a filterable event log, and JSON export of all events and stats.
- **Reproducible**: everything is driven by a seeded random generator, so the same seed gives the same town and the same story.

## How the code is organised

```
src/
  sim/                 Pure simulation, no rendering (runs in tests and Node too)
    world.ts           The main loop: time, movement, needs, illness, care
    map.ts             Town layout, buildings, road pathfinding
    population.ts      Households, jobs, shifts, sleep times
    health.ts          Diseases, contagion and recovery
    events.ts          Event bus: every notable thing is a typed SimEvent
    behavior/
      brain.ts         Brain interface: planDay() + decide() at key moments
      ruleBrain.ts     Phase 1 rule-based brain
      plan.ts          Day-plan builder
    plugins/
      plugin.ts        AppPlugin interface for external apps
      examples/symptomChecker.ts   Example e-health app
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

## Simplifications (for now)

Toddlers stay home or go to the park (no daycare), nobody dies, and children travel on their own. These are easy to change later.
