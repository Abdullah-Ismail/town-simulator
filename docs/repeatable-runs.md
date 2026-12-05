# Repeatable runs

A test is only useful if you can run it again after fixing a bug and see the difference. Three things make a run repeat exactly.

| Setting | What it fixes | Default |
| --- | --- | --- |
| `--seed N` | Who lives in the town, their routines, illnesses and every choice they make | 42 |
| `--start YYYY-MM-DD` | Day 1 on the app's calendar, and so the town's weekday, month and season | tomorrow |
| `--strict-order` | Residents' requests reach the app one at a time, in the same order every run (slower) | off |

Without `--start`, a run started on Saturday begins on a Sunday and one started on Monday begins on a Tuesday, so the same seed can tell a different story on different days. Without `--strict-order`, requests made in the same sim hour are sent in parallel, so two residents racing for the last item may finish in either order.

## The end of every report

Every report (and the terminal output) ends with:

- **Result fingerprint**, a short code like `e5c4-4547-2d91`. It summarises what happened: every town event and, for each API route, how many calls were made and how many failed. Response times are left out because they always vary. Two runs with the same fingerprint behaved the same.
- **Repeat this run**, the exact command, with the seed and start date filled in.

## Checking a fix

1. Run the test and keep the report:
   `npm run bridge -- --adapter-file my-app/town-test/adapter.ts --days 7 --start 2027-01-04 --strict-order`
2. Fix the bug in the app.
3. Put the app back in the same starting state (fresh test database, same seed data) and run the same command.
4. A new fingerprint means the app now behaves differently; the journeys and errors in the report show how.

The app must start from the same data each time. If accounts or orders from the last run are still there, residents' sign-ups fail and the run will differ. Reset or reseed the app's database between runs.
