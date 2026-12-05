# Status (updated 5 December 2026)

See [CLAUDE.md](../CLAUDE.md) for the vision and how this repo relates to the e-health app.

## Done (on `main`)

- **Phase 1 town**: ~100 residents with households, jobs, routines, illness and contagion, clinics and hospital, UI, JSON export, seeded runs.
- **Generic app-testing layer** (`src/integration/`) and the **e-health adapter**: residents log into paired seeded accounts in the real app, run the symptom checker, book and cancel appointments, are checked in at the front desk or ER, log vitals and request refills; sim doctors complete visits, add diagnoses and prescriptions, and approve or reject refills.
- **Town profiles**: `generic` and `iraq` (Friday-Saturday weekend, PHC government hours, private evening clinics, double-shift schools, seasonal flu and diarrhoea), calibrated to the 2024 census, MoH/WHO STEPS 2015, LFS 2021 and WHO workforce data.
- **Town tester skill** (`skills/town-tester/`): any web app can be tested by writing *journeys* (named steps of what people do); `defineAppTest` turns them into an adapter, `npm run new-test` writes a starter file in the app's repo, and `npm run bridge -- --adapter-file` runs it. Proven on `examples/sample-shop`, where a 7-day run finds both planted bugs.
- **AI triage option**: `--triage ai` uses the app's real AI symptom checker instead of the rule-based stand-in, and the triage test scores the AI's verdict against what the patient needed at the time of the check.

- **Repeatable runs**: `--start` and `--strict-order`, a result fingerprint and a "repeat this run" command in every report. The e-health adapter now follows `--seed` (it always used 7 before) and pairs accounts by the run's start date.

- **Run score**: every report opens with a 0-100 score, a grade, "Fix these first" and a task table (journeys and the e-health adapter both report tasks).

- **Before/after**: `--compare-to` and `npm run compare` show what changed between two versions of an app.

- **Realistic users**: journey tests give residents a user style (impatient, low-tech, careful, everyday) and languages; reports show ratings, who gave up and who was left out by language. `--behaviour simple` turns it off.

- **User groups**: `users: [USER_TYPES.shopper, ...]` picks who an app is for; each resident gets details (budget, level, children, vehicle...), and reports compare groups. Income figures per profile (USD generic, IQD Iraq).

- **Stress scenarios**: `--scenario` for a sale rush, holiday, exam week, 10x users or bad internet, with a during/otherwise comparison in the report.

- **2.5D town**: the browser town is isometric by default (`?view=flat` for the top-down map).

- **Follow a resident**: speech bubbles and a "Today so far" story in the inspector (`src/ui/thoughts.ts`, `src/render/bubbles.ts`).

- **Live dashboard**: charts beside the map and a heat overlay (`src/ui/dashboard.ts`, `src/ui/heat.ts`); new `app.failed` event for failed journeys.

- **Replay**: bridge runs save a replay file; the browser town plays it back with a scrubber and jump-to-problem buttons.
- **Town profiles**: `generic` (default everywhere) plus optional examples `iraq`, `erbil` and `turkey`; `npm run new-profile` and `--profile ./file.ts` for your own place, each with internet use; offline residents never use an app ([profiles.md](profiles.md)).
- **Day, night and weather**: sunrise and sunset glow, night with lit windows, clouds, rain and dust storms from the profile's climate; looks only.
- **Ready for anyone**: `town-tester` command (`init`, `run`, `detect`, `compare`, `new-profile`, `mcp`) that finds an app's API by itself (OpenAPI, source scan, a gentle probe of the running app) and writes a working test; an MCP server for any AI assistant; [AGENTS.md](../AGENTS.md); a public README. Tried on three real open-source apps (RealWorld Express, FastAPI full-stack template, Flask microblog-api): each scored 100/100 with no hand edits. Packaged as `town-tester` on npm but **not published yet** (needs the owner's go-ahead and a licence choice).

**Upgrade plan**: [ROADMAP.md](ROADMAP.md) lists the planned upgrades, most important first, ticked as each is merged.

## Test results so far (e-health app, 14-day runs)

| Check | Result |
| --- | --- |
| Symptom checker advice matches what the illness really needed | **Gemini (app's AI checker): 76%** vs rule-based stand-in: 60% |
| Medication refills handled by sim doctors | **10 / 10** processed correctly |

Run reports are written to `results/` locally (not committed); rerun the bridge to regenerate them.

## Next steps

- Run longer and larger (30+ days, several seeds) and compare Claude vs Gemini triage on the same seed.
- Add scenarios that exercise the newer app features: hospital registration desk, pharmacy dispensing, family accounts, privacy settings and break-glass access, FHIR imports from a hospital system.
- Use the reports as evidence in the MoH presentation/pitch report.
- Further profiles (other Iraqi governorates, rural town).
- Town tester: pick a licence, make the repo public and publish `town-tester` to npm (owner's decision); until then only the owner can run `npx github:Abdullah-Ismail/town-simulator`. A short demo GIF for the README. Possible additions: AI-driven residents as an option, browser (UI) journeys for apps without an API.
