# Replay a finished run

Every bridge run now also writes `results/<app>-<time>.replay.json`. Open it in the browser town to watch the run like a video: the same town and the same people, moving the way they did, with speech bubbles, the dashboard and the event log filling in as you go.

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
