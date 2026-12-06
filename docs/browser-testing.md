# Browser testing

Residents can use an app through its web pages in a real browser, the way people do: they open pages, click buttons and links by the words on them, fill in fields by their labels, and read what is on the screen. So apps with **no API** can be tested (server-rendered sites, site builders, learning portals, admin screens), and apps with an API can be tested through the screens their users really see.

## Start

```bash
npm i -D playwright && npx playwright install chromium   # once, in your app's folder
npx town-tester init --url http://localhost:3000 --browser
npx town-tester run --days 2                              # --headed to watch
```

Without `--browser`, `init` uses the browser by itself when it finds no API. It:

1. visits the home page and follows links on the same site (never "log out", "delete" or files), up to 25 pages;
2. reads each form: fields by their label (or placeholder or name), the button that sends it; sorts forms into sign-up, log-in, search and other;
3. follows forms that come in steps ("Continue") to see every step, without sending the last one;
4. signs up **one test account** when it finds a sign-up form, and looks around again to find the members-only pages;
5. writes `town-test/adapter.ts`: sign up, look around, search, use each form, press each button that does something (Enrol, Add to basket, Book...).

It also points out fields whose label is shown but not linked to the field: screen readers cannot name them.

Use a test copy of the app: exploring creates an account, and the run creates one per resident.

## Writing browser journeys

Set `browser: true` and use `a.ui` in a journey. Every action is one step in the report.

| Action | What it does |
| --- | --- |
| `open(path)` | Go to a page, like typing the address. Fails on an error page. |
| `click(text)` | Click a button, link, tab or menu item by its text (or a CSS selector). |
| `clickAny(text)` | Click one of several matches at random (one of many "Add to basket" buttons). |
| `clickLink()` | Click a random link on the site, for browsing. |
| `fill(label, value)` | Type into a field. |
| `form({ Label: value })` | Fill several fields as one step. |
| `select(label, option?)` | Pick in a drop-down (random when left out). |
| `check(label)` | Tick a checkbox or radio button. |
| `submit()` | Send the form being filled (or press Enter). |
| `see(text)` | Fail unless the text shows up. |
| `sees(text)`, `has(text)`, `text()`, `path()` | Questions, not steps: on screen now; on the page even if hidden; all text; the address. |
| `typo(text)` | The text with a slip in it, for `a.mistake()`. |
| `page()` | The Playwright page, for anything else. |

A step fails when:

- the page answers an HTTP error (404, 500...), or a request the page makes gets a server error;
- the button, link or field never appears (or is there but hidden: "hidden on a phone screen");
- after pressing a button that sends something (Save, Continue, Pay...), the page shows a new error message and stays where it was ("the page said: Password must be at least 8 characters").

## How the residents behave

- Each resident has their own browser profile, so they stay logged in between journeys.
- About half use a phone-sized screen (more of the young, fewer of the old); `browser: { phones: 0 }` puts everyone on a computer.
- The browser asks for the resident's own language first.
- Impatient users give up when the app is slow. This is judged on the app's own answer times, not on how fast the test machine is.
- Some press a submit button twice; after a server error some go back and try again.

## The report

On top of the usual score, journeys and "How users felt":

- **In the browser**: success on phones vs computers, and the problems the browser noticed: JavaScript errors, console errors, broken links (404 pages), missing images, styles or scripts.
- **What people saw when they got stuck**: a screenshot of the first time people got stuck at each step.
- **Bug reports**: each problem with the resident's exact clicks, typing and pages up to the failure, plus the screenshot, written to `<run>.bugs.md` (screenshots saved as `<run>-bug-N.jpg` next to it) and ready to paste into an issue.
- Every page and request the browser made is in the App health table.

## Settings

`browser: { phones: 0.5, concurrency: 4, screenshots: true, findTimeoutMs: 8000, headed: false }`, and on the command line `--headed` and `--browser-concurrency N`. Browser runs take about a minute per simulated day.

## Try it

`examples/sample-site` is a small training website with five planted problems: a contact form that crashes when a message has an apostrophe, an Enrol button hidden on phones, enrolment crashing for weekend courses, a broken Timetable link, and a JavaScript error on course pages.

```bash
node examples/sample-site/server.mjs
npm run bridge -- --adapter-file examples/sample-site/town-test/adapter.ts --days 2
```

`FIXED=all node examples/sample-site/server.mjs` starts a version with every problem fixed, for trying `--compare-to`.
