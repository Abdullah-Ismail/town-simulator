# Roadmap: making the town a tester for any app

The town simulator tests **any** web app: a shop, a training app, a booking system, e-health. These are the planned upgrades, most important first. Each one is built and merged on its own, then ticked here.

## Making it more reliable

- [x] **1. Repeatable runs.** Same settings, same result, so a bug can be checked again after it is fixed. `--start` fixes the calendar, `--strict-order` fixes the order requests reach the app, and every report ends with a *result fingerprint* and the exact command to repeat it. See [repeatable-runs.md](repeatable-runs.md).
- [ ] **2. A clear report with a score.** One 0-100 score per run, plus where users got stuck, which errors happened and how many finished each task.
- [ ] **3. Before/after reports.** Test two versions of an app with the same run and see what got better or worse.
- [ ] **4. Residents who act like real users.** Some are impatient, some are not good with technology, some read only Arabic, some retry, some give up and leave bad reviews.
- [ ] **5. Resident types for each kind of app.** Shoppers with budgets, students, patients, drivers, customers and staff, chosen to fit what the app does.
- [ ] **6. Stress scenarios.** A sale rush, a holiday, exam week, bad internet, or 10 times the usual users.

## Making it look better

- [ ] **7. A 2.5D isometric town.** Buildings with height, shadows and depth, like a city-builder game.
- [ ] **8. Follow a resident.** Click anyone to see their day and what they are doing in the app, with speech bubbles.
- [ ] **9. A live dashboard beside the map.** Charts and heatmaps of activity and errors.
- [ ] **10. Replay.** Scrub back through a finished run like a video and jump to the moment something failed.
- [ ] **11. Day, night and weather.** Smooth sunsets, lights in windows, rain and dust storms.

## Wider reach

- [ ] **12. More country and city profiles.** Towns built from real population, income and phone-use data for other places (today: `generic` and `iraq`).

## Parked

- **Full 3D** (rotating camera, 3D buildings and people). Looks best but costs the most; revisit after the isometric town.
