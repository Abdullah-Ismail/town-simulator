# Before/after: did the new version get better?

Run the same test against two versions of an app and compare them. This shows what a fix really changed, including things it broke elsewhere.

## Quick way

```bash
# 1. Old version of the app running. Keep the .json it writes.
npm run bridge -- --adapter-file my-app/town-test/adapter.ts --days 7 --start 2027-01-04 --strict-order
# 2. Reset the app's data, start the new version, run the same command plus --compare-to:
npm run bridge -- --adapter-file my-app/town-test/adapter.ts --days 7 --start 2027-01-04 --strict-order --compare-to results/my-app-<time>.json
```

Or compare any two saved reports: `npm run compare -- before.json after.json --labels "v1.2,v1.3"`.

## What you get

An HTML page (and a summary in the terminal) with:

- both **scores** and the change (for example 74 → 49);
- **What changed**: tasks that got better or worse, new and missing tasks, problems that went away and new ones, routes that got slower;
- the score parts, every task and every API route side by side, each marked better, worse, same, new or gone.

A change of under 2 percentage points in a task's success counts as "same". A route counts as slower when its 95th-percentile time grows by more than 25% and 100 ms.

The page warns when the two runs are not a fair comparison: different seed, days, town, start date, or a run without `--strict-order`. If both runs have the same result fingerprint, the app behaved exactly the same.

## Try it on the sample shop

```bash
node examples/sample-shop/server.mjs                     # version 1: two bugs
npm run bridge -- --adapter-file examples/sample-shop/town-test/adapter.ts --days 3 --start 2027-01-04 --strict-order
# stop it, then version 2, with the checkout bug fixed:
FIXED=checkout node examples/sample-shop/server.mjs
npm run bridge -- --adapter-file examples/sample-shop/town-test/adapter.ts --days 3 --start 2027-01-04 --strict-order --compare-to results/corner-shop-<time>.json
```

The checkout fix works ("Weekly shop" 71% → 82%), but the score does not move (74 → 74). Now that big baskets go through, bread sells out sooner, and "Quick bread run" falls from 86% to 52%. That is the shop's second bug (bread is never restocked) getting worse. A comparison is how you catch a fix that moves the problem somewhere else. (Exact numbers depend on the simulator version.)
