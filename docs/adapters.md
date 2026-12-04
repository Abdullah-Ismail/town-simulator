# Adding an app to test

The town can test any app that has an HTTP API. Each app gets an **adapter**: a small folder that says how residents use that app. Everything else (running the town in lockstep with the app, logging in, queuing calls, timing them, writing the report) is shared.

## The quick way: journeys

For most web apps you don't need the pieces below. Describe what people do with the app as **journeys** of named steps and `defineAppTest` (`src/integration/journeys.ts`) builds the adapter: accounts and logins per resident (cookie or bearer token), when each journey happens, which step people got stuck on, and the report.

```bash
npm run new-test -- --app ../my-app --name "My app" --url http://localhost:3000   # writes ../my-app/town-test/adapter.ts
npm run bridge -- --adapter-file ../my-app/town-test/adapter.ts --days 7
```

The adapter file can live in the app's own repo; its default export receives the tester kit. A worked example with a sample app is in `examples/sample-shop/`, and the full guide (written for Claude, as a skill) is [skills/town-tester/SKILL.md](../skills/town-tester/SKILL.md).

Use the lower-level pieces below when an app needs more control, as the e-health adapter does (paired seeded accounts, doctors acting on what patients did, ground-truth scoring).

## The pieces

| File | What it gives you |
| --- | --- |
| `src/sim/plugins/plugin.ts` | `AppPlugin`: who adopts the app, and what happens at key moments (feeling sick), on every event, and every hour. |
| `src/integration/adapter.ts` | `AppAdapter`: wraps a plug-in with `connect`, `flush`, `report` and a few optional hooks. |
| `src/integration/http.ts` | `ApiClient` and `Session`: JSON calls, one login per account, every call recorded. Login path, cookie name and response shape are options. |
| `src/integration/queue.ts` | `TaskQueue`: queue async work from synchronous hooks; per-resident order; `flush()` waits for it all. |
| `src/integration/runner.ts` | `runAdapter`: runs the town hour by hour, calling `flush()` after each hour, then writes the report. |
| `src/integration/report.ts` | Shared report sections (app users vs. non-users, API health) and `htmlTable` for your own sections. |

## Steps

1. Create `src/adapters/<id>/index.ts` exporting a factory that returns an `AppAdapter`.
2. In `connect`, check the app is reachable and load anything you need (accounts, places). Throw an `Error` with a helpful message if it is not ready.
3. In `plugin`, return an `AppPlugin`. In its hooks, push network work onto a `TaskQueue` keyed by resident id, and use a `Session` per account.
4. Return the queue's `flush()` from the adapter's `flush`.
5. Optionally set `defaultProfile` to the town profile the app should be tested in (for example `'iraq'`); `--profile` overrides it.
6. In `report`, return findings (plain sentences), HTML sections and raw data.
7. Add the factory to `ADAPTERS` in `src/adapters/index.ts`.
8. Run `npm run bridge -- --adapter <id> --days 7`.

## Skeleton

```ts
import type { AppAdapter } from '../../integration/adapter';
import { SessionPool } from '../../integration/http';
import { TaskQueue } from '../../integration/queue';

export function createMyAppAdapter(): AppAdapter {
  const queue = new TaskQueue(6);
  let logins = 0;
  return {
    id: 'myapp',
    name: 'My app',
    description: 'What it does, in one line.',
    defaultUrl: 'http://localhost:8080',
    http: { sessionCookie: 'sid', loginPath: '/api/login' },

    async connect(ctx) {
      const res = await ctx.client.request('/health', 'GET', '/health');
      if (!res.ok) throw new Error(`My app is not running at ${ctx.client.baseUrl}`);
    },

    plugin(ctx) {
      const sessions = new SessionPool(ctx.client, () => 'password');
      return {
        id: 'myapp',
        name: 'My app',
        adoption: (r, rng) => r.age >= 18 && rng.chance(r.traits.techSavvy),
        onKeyMoment(r, moment) {
          queue.push(r.id, async () => {
            await sessions.get(`resident${r.id}@example.com`).post('/api/report', '/api/report', { disease: moment.illness.disease });
            logins++;
          });
        },
      };
    },

    flush: () => queue.flush(),
    report: () => ({ findings: [`${logins} reports sent.`], sections: [], data: { logins } }),
  };
}
```

## Tips

- **Accounts.** Apps usually need real accounts. Either seed them in the app and expose a dev-only roster (the e-health app's `GET /api/sim/roster`, only when `SIM_MODE=true`), or register them through the app's own sign-up API in `connect`.
- **Time.** The town's clock maps onto the real calendar from `ctx.baseDate` (midnight tomorrow), one sim minute to one real minute. Use it for anything the app schedules.
- **Ground truth.** The town knows things the app can't see (true illness, where it peaks). Comparing the app's answers with that is often the most useful number in the report.
- **Order.** Calls queued for the same resident run in order, so "book, then complete the visit" stays correct even with many residents in parallel.
