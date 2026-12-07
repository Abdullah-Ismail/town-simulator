# The town tester on real open-source apps

Three well-known open-source apps, each started locally with a fresh test database and tested with `town-tester`. Each folder has the test file, the HTML report and notes on what was found. Everything here is free: no API key was used.

| App | What it is | How it was tested | Score | What the town found |
| --- | --- | --- | --- | --- |
| [Flaskr](https://github.com/pallets/flask/tree/main/examples/tutorial) | The official Flask tutorial blog (Python, server-rendered pages) | Browser. `init` wrote the test by itself; not edited | **100/100** | Everything works: 47 sign-ups, 31 new posts, 612 page loads, no errors. |
| [Django Oscar](https://github.com/django-oscar/django-oscar) | A Django shop framework; its sandbox bookshop | Browser. `init` wrote a first test, then a full "buy a book" journey was added by hand | **49/100** with 4 shoppers at once, **100/100** one at a time | The sandbox's SQLite database locks up when several people act at once: 28 of 47 sign-ups crashed (HTTP 500, "database is locked"), plus "Add to basket" and "Add to wish list". The delivery form starts on Afghanistan, so a UK postcode is refused when someone forgets to change the country. The catalogue is slow under load (up to 3.2 s). |
| [Memos](https://github.com/usememos/memos) | Self-hosted notes (Go API + React) | API. `init` read the app's `openapi.yaml` and checked sign-up and log-in on the running app; the journeys were then made real | **100/100** | Everything works with the rate limit off: 160 memos, tag search, edits, 59 comments and reactions, nobody could read anyone else's private memo, and a double-tapped reaction did not make a duplicate. With the default rate limit, 38 of 47 sign-ups were turned away (HTTP 429), because the whole town comes from one computer. |

## What broke in the tester, and is now fixed

Running on real apps found about twenty problems in the tester itself. All are fixed, with tests in `tests/real-apps.test.ts`:

- **Flaskr** (server-rendered Flask): `init` took its HTML routes for an API; it now sees that they answer with web pages and writes a browser test. Residents clicked the "Register" link in the menu instead of the Register button; buttons now win over links with the same words. New users are sent to the log-in page after signing up; the explorer and the written test now log in, so the members-only "New Post" form is found and tested. Form names come from the page heading, not the site name.
- **Django Oscar** (two forms on one page, phone menu): `@mock.patch` in its test files was read as a PATCH route; test files are now skipped. Log-in and sign-up sit side by side with the same labels, so fields were filled in the wrong form; residents now fill the form that has every field. On a phone the search box is behind the menu button (☰); residents now open the menu, like people do, instead of reporting it hidden. A page first seen while logged in was called members-only even when anyone could open it. Error messages now show the message next to the field ("The postcode is not valid for Afghanistan"), not only the general banner. `--browser-concurrency` was documented but ignored by the command line.
- **Memos** (Google-style API): OpenAPI documents in YAML are now read. Parameter names with hyphens, routes that need a query parameter, and documents with no security section are handled. The first account in Memos becomes the admin, so the probe now checks with a second, ordinary account and tries the documented log-in body first. New hints explain a 429 (a rate limit sees the whole town as one user) and a 403 on admin-only routes. A journey whose tries were all skipped now says so instead of "0 of 0 (100%)".

## Run them yourself

Flaskr (Python 3):

```bash
git clone https://github.com/pallets/flask && cd flask/examples/tutorial
python -m venv venv && venv/bin/pip install -e . && venv/bin/flask --app flaskr init-db
venv/bin/flask --app flaskr run --port 5001
# in another terminal, in the same folder:
npm i -D playwright && npx playwright install chromium
npx town-tester init --url http://localhost:5001      # writes town-test/adapter.ts (as in flaskr/town-test)
npx town-tester run --days 3
```

Django Oscar (its sandbox, see the project's Makefile `sandbox` target):

```bash
git clone https://github.com/django-oscar/django-oscar && cd django-oscar
make sandbox                                  # installs, builds the CSS and JS, loads the sample books
sandbox/manage.py runserver 8001
npx town-tester run django-oscar/town-test/shop.ts --url http://localhost:8001 --days 3
npx town-tester run django-oscar/town-test/shop.ts --url http://localhost:8001 --days 1 --browser-concurrency 1   # one shopper at a time
```

Memos (Go and Node, built from source; a release download works too):

```bash
git clone https://github.com/usememos/memos && cd memos
(cd web && pnpm install && pnpm release) && go build -o memos ./cmd/memos
./memos --port 5230 --data ./test-data --rate-limit=false
npx town-tester run memos/town-test/notes.ts --url http://localhost:5230 --days 3
```

Reset the app's data between runs: the same seed makes the same residents, so their accounts already exist on a second run.

## Notes on the Oscar result

The crashes come from the sandbox setup (SQLite and Django's development server), not from Oscar's shop logic: run one shopper at a time and every journey works ([report-one-at-a-time.html](django-oscar/report-one-at-a-time.html)). It is still worth knowing: anyone who demos or pilots a shop on its default SQLite set-up will see these errors as soon as a few people use it at the same moment. A production database (PostgreSQL) would be the fix. The bug reports, with the exact steps and a screenshot for each, are in [bug-reports.md](django-oscar/bug-reports.md), and the residents' ranked wishes in [resident-ideas.md](django-oscar/resident-ideas.md).

The Afghanistan default is a real usability problem in the sandbox data: the country list holds every country and none is chosen, so the first one shows. The test makes a few residents forget to change it (`a.mistake()`), like real people do.
