/**
 * Town tester browser test for flaskr-src: written automatically by `town-tester init`
 * from the app's pages (4 pages and 3 forms found at http://localhost:5001).
 * Residents use the site in a real browser: they click links and buttons by
 * their text and fill fields by their label, about half on a phone.
 *
 * Run:  npx town-tester run --url http://localhost:5001
 * Needs Playwright:  npm i -D playwright && npx playwright install chromium
 *
 * Edit freely: add the journeys real people do with your site, using
 * a.ui.open / click / fill / form / select / check / see (see AGENTS.md).
 * Note: Signed up a test account (town.tester.mxdov5o4@example.com) to look at the pages only members see.
 */
import type { Actor, TownTesterKit } from '../../../../src/integration/journeys';

const username = (a: Actor) => `${a.firstName}${a.lastName}${a.id}`.toLowerCase().replace(/[^a-z0-9]/g, '');

const MESSAGES = ['Hello, I have a question about my account.', "I'd like to know more, please.", 'Can someone call me back?', "What's the best time to visit?"];

/** Open a members' page; log in first if the site asks. */
async function openLoggedIn(a: Actor, path: string) {
  await a.ui.open(path);
  if (a.ui.path() === '/auth/login' && path !== '/auth/login') {
    await a.ui.form({ Username: username(a), Password: a.password }, 'Log in');
    await a.ui.click('Log In');
    if (a.ui.path() !== path) await a.ui.open(path, 'Back to the page');
  }
}

export default function ({ defineAppTest }: TownTesterKit) {
  return defineAppTest({
    id: 'flaskr-src',
    name: 'flaskr-src',
    description: 'Residents use the website in a real browser.',
    defaultUrl: 'http://localhost:5001',
    browser: true,

    journeys: [
      {
        name: 'Sign up',
        description: 'Create an account with the sign-up form on /auth/register.',
        once: true,
        async run(a) {
          await a.ui.open('/auth/register');
          await a.ui.form({ Username: username(a), Password: a.password }, 'Fill in the sign-up form');
          await a.ui.click('Register');
          // Still on the sign-up page with the form showing usually means the app said no.
          a.check('Account created', !(a.ui.path() === '/auth/register' && (await a.ui.sees('Register'))), 'still on the sign-up form after sending it');
          // The site asks new users to log in after signing up.
          if (a.ui.path() === '/auth/login') {
            await a.ui.form({ Username: username(a), Password: a.password }, 'Fill in the log-in form');
            await a.ui.click('Log In');
            a.check('Logged in', !(a.ui.path() === '/auth/login' && (await a.ui.sees('Log In'))), 'still on the log-in form after sending it');
          }
        },
      },
      {
        name: 'Look around',
        description: 'Open the home page and click through a few links, like someone browsing.',
        after: 'Sign up',
        perDay: 0.6,
        async run(a) {
          await a.ui.open('/');
          for (let i = a.rng.int(2, 4); i > 0; i--) await a.ui.clickLink();
        },
      },
      {
        name: 'Use the New Post form',
        description: 'Fill in and send the form on /create (logged in).',
        after: 'Sign up',
        perDay: 0.2,
        async run(a) {
          await openLoggedIn(a, '/create');
          await a.ui.form({ Title: `Question from ${a.firstName}`, Body: a.rng.pick(MESSAGES) }, 'Fill in the form');
          await a.ui.click('Save');
        },
      },
    ],
  });
}
