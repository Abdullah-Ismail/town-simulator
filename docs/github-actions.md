# Town test on every pull request (GitHub Actions)

Every pull request gets a town test: your app starts inside the job, about 100 simulated people use it for two days, and the score is posted as a comment on the pull request. The comment is updated on every push, so there is only ever one.

No API key is needed: residents are rule-based.

## Set it up

From your app's folder, after `npx town-tester init` has written `town-test/adapter.ts`:

```bash
npx town-tester ci
```

That writes `.github/workflows/town-test.yml`. Check two lines (`start`, how your app starts, and `url`, where it answers), add a database service if your app needs one, and commit it. Or write it by hand:

```yaml
name: Town test
on: pull_request
permissions:
  contents: read
  pull-requests: write   # to post the score comment
jobs:
  town-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm ci
      - uses: Abdullah-Ismail/town-simulator@main
        with:
          start: npm start
          url: http://localhost:3000
          days: 2
```

`@main` follows the latest version; pin a commit (`@<sha>`) if you want the check never to change under you.

## What you get

- A comment on the pull request: the score and grade, "Fix these first", a table of each task (how often it worked and where it failed), what stood out, and the command that repeats the run on your computer.
- The same summary on the job's summary page.
- The full HTML report, the JSON and the replay as a downloadable artifact (`town-test-report`). Download it and run `npx town-tester watch <file>.replay.json` to watch the run in the 2.5D town.
- Outputs `score`, `grade` and `report` for later steps.

## Options

| Input | Default | What it does |
| --- | --- | --- |
| `test` | `town-test/adapter.ts` | The test file |
| `url` | `http://localhost:3000` | Where the app answers |
| `start` | (none) | Command that starts the app in the background; leave empty if an earlier step started it |
| `wait` | `120` | Seconds to wait for the app to answer |
| `days` | `2` | Simulated days (browser tests take about a minute per day) |
| `seed` | `42` | Same seed and same app give the same story |
| `profile` | `generic` | Town profile, or a path to your own |
| `scenario` | (none) | Stress scenario: `rush`, `holiday`, `exam-week`, `load-10x`, `bad-internet` |
| `min-score` | `0` | Fail the check below this score (0 never fails on the score) |
| `comment` | `true` | Post the comment on pull requests |
| `browser` | `false` | Install Playwright and Chromium for tests that use your web pages |
| `working-directory` | `.` | Your app's folder, for monorepos |

The check fails when the test cannot run at all (the app never answered, or the test file has an error); the comment then shows the error. It fails on a low score only when you set `min-score`.

## Good to know

- **Use test data.** The job signs up test accounts and creates items. If your app needs a database, start one as a service and load your test data before the town step.
- **Forks.** Pull requests from forks get a read-only token, so GitHub refuses the comment; the summary is still on the job page.
- **Other CI systems.** The action is a thin wrapper. Anywhere else, start your app and run `npx town-tester run --days 2 --markdown summary.md --min-score 70`; the Markdown file is ready to post wherever you like. On GitHub Actions `town-tester run` also writes the job summary and outputs by itself, and `npx town-tester comment summary.md` posts or updates the comment.
