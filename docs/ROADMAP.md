# Roadmap: making the town a tester for any app

The town simulator tests **any** web app: a shop, a training app, a booking system, e-health. These are the planned upgrades, most important first. Each one is built and merged on its own, then ticked here.

## Making it more reliable

- [x] **1. Repeatable runs.** Same settings, same result, so a bug can be checked again after it is fixed. `--start` fixes the calendar, `--strict-order` fixes the order requests reach the app, and every report ends with a *result fingerprint* and the exact command to repeat it. See [repeatable-runs.md](repeatable-runs.md).
- [x] **2. A clear report with a score.** Every report opens with a 0-100 score (tasks done 60%, no errors 25%, speed 15%), a grade in plain words, a "Fix these first" list and a task table. A task that often fails holds the score down. See [report-score.md](report-score.md).
- [x] **3. Before/after reports.** `--compare-to <before.json>` on the bridge, or `npm run compare -- a.json b.json`: scores, tasks, problems and routes side by side, marked better or worse, with a warning when the runs are not comparable. See [before-after.md](before-after.md).
- [x] **4. Residents who act like real users.** Four kinds of user (everyday, impatient, not good with technology, patient and careful) with their own patience, retries, double taps, slips and giving up; languages they read (Arabic in the Iraq town); a star rating, complaints and success per kind of user in every journey report. See [realistic-users.md](realistic-users.md).
- [x] **5. Resident types for each kind of app.** Ready-made user groups (shoppers with budgets, students, learners, patients, parents, drivers, customers, staff) with seeded details, journeys aimed at groups with `for`, and a per-group table in the report. See [user-groups.md](user-groups.md).
- [x] **6. Stress scenarios.** `--scenario rush | holiday | exam-week | load-10x | bad-internet` (combinable, `--stress-day N`); the report compares the stress window with the rest of the run. See [stress-scenarios.md](stress-scenarios.md).

## Making it look better

- [x] **7. A 2.5D isometric town.** Now the default view (`src/render/IsoScene.ts`): buildings with height, lit and shaded walls, pitched roofs on homes, windows that light up at night where people are awake, trees, residents walking in front of and behind buildings, and head counts on public buildings. `?view=flat` or "Show flat map" for the old view.
- [x] **8. Follow a resident.** Click anyone: a speech bubble says what they are doing in their own words ("Heading to FreshMart", "Using symptom-checker: recommends clinic"), and the inspector shows "Today so far", their day as a story, next to the plan. Bubbles also pop up over anyone doing something notable (toggle "Speech bubbles"). Works in both views.
- [x] **9. A live dashboard beside the map.** A Dashboard section in the side panel: what everyone is doing now, the last 24 hours, app uses and app problems per hour, a day-by-hour heatmap of app use (all with hover details), and a "where people spend time" heat overlay on the map. Journey tests now record failures as `app.failed` events, so problems show up wherever the town is shown.
- [x] **10. Replay.** Every bridge run writes a `.replay.json`; open it in the browser town (`?replay=` or "Open a replay…") to play, pause and scrub, with red marks for app problems and buttons that jump to each one and follow the resident it happened to. See [replay.md](replay.md).
- [x] **11. Day, night and weather.** Orange sunrises and sunsets, blue nights with lit windows, clouds, rain and dust storms, plus the weather and temperature under the clock. Weather follows each town profile's climate (the Iraqi town gets spring dust storms and dry summers) and the seed, so replays match. Looks only: it does not change what residents do or any test result. See [weather.md](weather.md).

## Wider reach

- [x] **12. More country and city profiles.** Two new places, `erbil` (Kurdistan Region of Iraq: Kurdish names and language, smaller families) and `turkey` (a central Turkish town: Mon-Fri week, family health centres, lira), each calibrated to official figures with sources. Every profile can now say how many people use the internet; offline residents never use an app and the report counts them. See [profiles.md](profiles.md).

## Ready for developers

- [x] **13. Headless by default, the town on request.** `run` never opens a window, so it works on servers and CI; `--watch` (or `town-tester watch`) opens the 2.5D town in the browser and plays the run back from a small local server. The town viewer ships prebuilt in the npm package. See [replay.md](replay.md).
- [x] **14. GitHub Actions.** `uses: Abdullah-Ismail/town-simulator@main` starts the app, runs the town and posts the score as a pull request comment (updated on every push), with the report as an artifact and an optional `min-score` gate. `town-tester ci` writes the workflow; `run --markdown` and `--min-score` work on any CI. See [github-actions.md](github-actions.md).
- [x] **15. Bug reports you can act on.** Each problem gets the exact steps one resident took (with the requests, bodies and answers, or the clicks, typing and pages in a browser), a screenshot in browser tests, a curl command for the failing request and the command that repeats the run. Shown in the report with a "Copy as an issue" button, written to `<run>.bugs.md` (screenshots as files next to it), listed by `town-tester bugs`, in the pull request comment and in the MCP `read_report` tool.
- [x] **16. A demo GIF in the README.** `docs/demo.gif`: the command and its score, the run played back in the town jumping to a resident stuck at "Pay", and the bug report. `npm run record-demo` records it again (Playwright and ffmpeg).
- [x] **17. Resident ideas.** Every resident keeps a diary; where they got stuck, waited, could not find something or gave up becomes ranked ideas with votes, their words and evidence (`<run>.ideas.md`, the report, the PR comment, `town-tester ideas`, MCP `resident_ideas`), with a brief so the developer's own AI turns each into a plan. Free. `--ideas ai` (Claude API key) lets a few residents think it through in their own voice and back or add ideas. See [resident-ideas.md](resident-ideas.md).

## Parked

- **Full 3D** (rotating camera, 3D buildings and people). Looks best but costs the most; revisit after the isometric town.
