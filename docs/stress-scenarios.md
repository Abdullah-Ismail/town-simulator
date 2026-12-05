# Stress scenarios

The same town on a hard day. Add `--scenario` to any bridge run:

```bash
npm run bridge -- --adapter-file my-app/town-test/adapter.ts --days 5 --start 2027-01-04 --strict-order --scenario rush
npm run bridge -- ... --scenario rush,bad-internet --stress-day 3     # several at once, on day 3
```

| Scenario | What happens |
| --- | --- |
| `rush` | A big sale on the stress day: from 17:00 to 23:00 everyone uses the app six times as often. |
| `holiday` | Two days off from the stress day: twice as much use or more, mostly late morning to night. |
| `exam-week` | Five days from the stress day: students and learners use the app four times as often, most of all in the evening. |
| `load-10x` | Ten times the usual traffic for the whole run, as if the town were ten times bigger. |
| `bad-internet` | A weak mobile network for the whole run: answers take 0.3 to 8 s longer (mostly under a second, with a long tail), 4% of requests never arrive, and 2% of answers are lost after the app did the work. |

The stress day defaults to day 2 (day 1 for a one-day run).

## In the report

- A **Stress test** section says which scenarios were on, and compares the stress window with the rest of the run: tries, success, API calls, failed calls and response times. Scenarios that last the whole run (`load-10x`, `bad-internet`) show one row for the whole run. Run without the scenario, or use `--compare-to`, to compare with a normal run.
- The first finding gives the headline, for example: "During the stress (Sale rush): 76% of tries worked against 84% otherwise".
- Bad internet interacts with [realistic users](realistic-users.md). Impatient users give up when answers are slow, and users retry when a request is lost. When an answer is lost after the app did the work, a retry can create a duplicate.

## Notes

- Network delay is added to the recorded times, not actually waited out, so a bad-internet run is as fast as a normal one.
- Changes to how often people use the app apply to journey tests (`defineAppTest`). Bad internet applies to every adapter, including e-health, because it lives in the shared HTTP client.
- Everything is seeded, so with `--strict-order` a stress run repeats exactly. The repeat command includes the scenario.
- A test can add its own scenarios with `scenarios: [...]` on the adapter (see `Scenario` in `src/integration/scenarios.ts`), for example "payday" or "Ramadan evenings".
