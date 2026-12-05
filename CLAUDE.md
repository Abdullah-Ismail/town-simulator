# CLAUDE.md: Town Simulator

Read this first, then [docs/STATUS.md](docs/STATUS.md) for where the work stands today and [docs/ROADMAP.md](docs/ROADMAP.md) for the ordered upgrade checklist.

## What this project is for

The bigger goal is an **Iraqi national health passport**: one health record per citizen that follows them between public hospitals, primary health care (PHC) centres, private clinics, labs and pharmacies. It is modelled on Turkey's **e-Nabız** and is meant for the Iraqi **Ministry of Health (MoH)**. It has **not been presented to the government yet**; the current phase is building a convincing, tested prototype and a pitch.

Two repositories work together:

| Repo | What it is |
| --- | --- |
| [Abdullah-Ismail/E-health-](https://github.com/Abdullah-Ismail/E-health-) | The app itself: Next.js 14 + PostgreSQL patient portal, doctor dashboard, hospital view, pharmacy view, FHIR API. |
| **this repo** (Abdullah-Ismail/town-simulator) | A **generic test bed**: a browser/headless agent-based town of ~100 residents who live, get sick and use apps. Any app can plug in through an *adapter*; the e-health app is the first one (`src/adapters/ehealth/`). |

The simulator must stay app-agnostic and world-neutral: `generic` is the default town, real places are optional examples. Everything e-health specific lives in `src/adapters/ehealth/`; the shared machinery is `src/integration/`.

## Run it

Node.js 20+.

```bash
npm install
npm run dev                                  # browser town at http://localhost:5173 (?profile=iraq)
npm test                                     # vitest, headless
npm run sim -- --days 30 --profile iraq      # headless daily summary
npm run calibrate -- --profile iraq          # profile vs real-world targets
npm run bridge -- --adapter ehealth --days 14 --seed 42             # drive the real e-health app
npm run bridge -- --adapter ehealth --days 14 --triage ai           # use the app's real AI symptom checker
npm run bridge -- --adapter-file examples/sample-shop/town-test/adapter.ts --days 7   # any app, via journeys (start the sample shop first)
```

The bridge needs the e-health app running at http://localhost:3000 with `SIM_MODE=true` and the town seed loaded (`npm run db:migrate && npm run db:seed && npm run db:seed-town` in that repo). Reports go to `results/` (git-ignored). `--triage ai` sends symptom checks to the app's `/api/assistant/symptom-check`, which uses Claude, or Gemini when the app has `AI_PROVIDER=gemini`; it costs API credits.

## Code map

- `src/sim/` pure simulation (no DOM/Phaser): `world.ts` main loop, `health.ts` illness, `behavior/` brains, `profiles/` (`generic` is the default everywhere; `examples/` holds `iraq`, `erbil`, `turkey` as optional calibrated examples, see [docs/profiles.md](docs/profiles.md); anyone adds their own place with `npm run new-profile`, see [docs/add-your-place.md](docs/add-your-place.md)).
- `src/integration/` generic app-testing layer: adapter interface, HTTP client with per-resident sessions, lockstep runner, shared report sections.
- `src/adapters/ehealth/` the e-health adapter (roster pairing, plugin behaviour, report).
- `src/render/`, `src/ui/` Phaser scenes (`IsoScene` 2.5D default, `TownScene` flat via `?view=flat`) and side panel.
- `src/integration/journeys.ts` `defineAppTest`: the quick way to test any web app with journeys; `templates/adapter.ts.txt` + `scripts/new-test.ts` scaffold one; `examples/sample-shop/` is a worked example.
- `src/integration/discover.ts` (find an app's API: OpenAPI, source scan, prefix probe), `probe.ts` (learn working sign-up/login/create bodies from the running app), `generate.ts` (write a starter adapter).
- `src/cli/` the public `town-tester` command (`tester.ts`: init/run/detect with plain-English errors; `mcp.ts`: MCP server) behind `scripts/cli.ts` and `bin/town-tester.mjs`. The npm package is `town-tester` (not published yet; ask the owner before publishing). [AGENTS.md](AGENTS.md) is the guide for any AI assistant.
- `skills/town-tester/SKILL.md` the Claude skill that uses all of the above to test someone else's app.
- `src/integration/browser.ts` browser residents (`a.ui`, Playwright, optional) and `crawl.ts` (explore a site with no API, write a browser test); [docs/browser-testing.md](docs/browser-testing.md); `examples/sample-site/` is the worked example.
- How to add an adapter: [docs/adapters.md](docs/adapters.md).

## Rules for working here

- Never commit `.env`, API keys or tokens. `results/` is git-ignored on purpose.
- Keep it seeded and reproducible: all randomness goes through the world's RNG.
- Work on a branch and open a PR into `main`; `main` is what the cloud collaborator uses.
- Write user-facing text in plain English; the owner reads reports, not code.
