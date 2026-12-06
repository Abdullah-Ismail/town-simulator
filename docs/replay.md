# Replay a finished run

Every run writes `<app>-<time>.replay.json` next to its report. Open it in the browser town to watch the run like a video: the same town and the same people, moving the way they did, with speech bubbles, the dashboard and the event log filling in as you go.

Runs themselves are headless (no window). The quickest way to watch one:

```bash
npx town-tester run --days 3 --watch      # run, then open the town playing it back
npx town-tester watch                     # replay the newest run in town-test/results
npx town-tester watch path/to/run.replay.json --port 4173 --no-open
```

`--watch` starts a small web server on your computer (http://localhost:4173, or a free port) that serves the town viewer and the replay file, opens your browser, and keeps going until you press Ctrl+C. It is skipped on CI. The viewer ships prebuilt in the npm package; in a clone of this repo it is built into `viewer/` the first time (`npm run build:viewer`). A run that used your own `--profile ./my-town.ts` file plays back on the generic town map, because the viewer only has the built-in towns.

Inside this repo you can also use the dev server:

```bash
npm run bridge -- --adapter-file my-app/town-test/adapter.ts --days 3 --start 2027-01-04 --strict-order
npm run dev
# open the address the bridge printed, e.g.
# http://localhost:5173/?replay=results/my-app-2027-01-04T10-00-00.replay.json
```

Or click **Open a replay…** in the side panel (next to Export) and pick the file.

## The replay bar

- **▶ / ⏸** plays and pauses (the speed buttons set how fast it plays).
- **The scrubber** drags to any moment, backwards too.
- **Red marks** are app problems (a resident got stuck in a journey). **Violet marks** are hospital admissions. Hover over a mark to see what happened, and click it to jump there.
- **⏮ / ⏭** jump to the previous or next app problem. Jumping lands 10 minutes before the problem, selects the resident it happened to and follows them, so you see the moment play out in their speech bubble.

The bar also shows the run's score, scenarios and number of app problems.

## What is in the file

A frame every 10 sim minutes with where each resident is, what they are doing, where they are going and how ill they are, plus every event of the run (app use, app problems, illness, care) and the town's settings. A 3-day run is about 1 MB.

The browser rebuilds the town from the seed and profile, then moves everyone along the recording. Residents' plans are not saved, so "Today's plan" is empty in a replay, but "Today so far" works.
