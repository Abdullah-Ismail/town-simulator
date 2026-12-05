/**
 * Town tester browser test for Riverside Skills Centre (examples/sample-site/server.mjs),
 * a website with no API. Residents use its pages in a real browser: they
 * click links and buttons by their text and fill fields by their label.
 *
 *   node examples/sample-site/server.mjs
 *   npm run bridge -- --adapter-file "examples/sample-site/town-test/adapter.ts" --days 3
 *
 * Needs Playwright (npm i -D playwright && npx playwright install chromium).
 */
import type { TownTesterKit } from '../../../src/integration/journeys';

const MESSAGES = [
  'Hello, is there parking near the centre?',
  "I'd like to know if the first aid course gives a certificate.",
  'Can I bring my daughter to the cooking class?',
  'Please call me back about the spreadsheet course.',
  "What's the price of the bike repair course?",
];

export default function ({ defineAppTest, USER_TYPES }: TownTesterKit) {
  return defineAppTest({
    id: 'skills-centre',
    name: 'Riverside Skills Centre',
    description: 'A training website: sign up, find a course, enrol, take the quiz, send a message.',
    defaultUrl: 'http://localhost:4200',
    languages: ['en'],
    users: [USER_TYPES.learner],
    // Residents use the pages in a real browser (about half on a phone).
    browser: true,

    journeys: [
      {
        name: 'Sign up',
        description: 'Open the site, create an account with the sign-up form.',
        once: true,
        async run(a) {
          await a.ui.open('/');
          await a.ui.click('Sign up');
          await a.ui.form({ 'Full name': a.name, Email: a.email, Password: a.password, 'Confirm password': a.password }, 'Fill in the sign-up form');
          await a.ui.click('Create account');
          await a.ui.see('My courses', 'Arrive logged in');
        },
      },
      {
        name: 'Find and enrol in a course',
        description: 'Browse or search the courses, open one and press Enrol.',
        after: 'Sign up',
        perDay: 0.4,
        hours: [9, 22],
        async run(a) {
          await a.ui.open('/courses');
          if (a.rng.chance(0.4)) {
            const word = a.rng.pick(['first aid', 'english', 'cooking', 'bike', 'phone', 'spreadsheet']);
            await a.ui.fill('Search courses', a.mistake() ? a.ui.typo(word) : word);
            await a.ui.click('Search');
            if (await a.ui.sees(/No courses match/)) a.skip('search found nothing');
          }
          const course = await a.ui.clickAny('.course a', 'Open a course');
          if (await a.ui.sees('You are enrolled')) a.skip(`already enrolled in ${course}`);
          await a.ui.click('Enrol');
          await a.ui.see('My courses', 'See the course in My courses');
        },
      },
      {
        name: 'Take a quiz',
        description: 'From My courses, open a quiz and answer it.',
        after: 'Find and enrol in a course',
        perDay: 0.2,
        hours: [17, 23],
        async run(a) {
          await a.ui.open('/my');
          if (!(await a.ui.sees('Take the quiz'))) a.skip('no course to take a quiz in');
          await a.ui.clickAny('Take the quiz', 'Open a quiz');
          await a.ui.check(a.rng.pick(['Yes', 'Somewhat', 'No']));
          await a.ui.check(a.rng.pick(['Easy', 'Just right', 'Hard']));
          await a.ui.click('Send answers');
          await a.ui.see('Your answers were saved');
        },
      },
      {
        name: 'Send a message',
        description: 'Ask the centre a question through the contact form.',
        perDay: 0.1,
        async run(a) {
          await a.ui.open('/');
          await a.ui.click('Contact');
          await a.ui.form({ 'Your name': a.name, Email: a.email, Message: a.rng.pick(MESSAGES) }, 'Write the message');
          await a.ui.select('Topic');
          await a.ui.click('Send message');
          await a.ui.see('Your message was sent');
        },
      },
      {
        name: 'Look around',
        description: 'Click through a few pages, like someone browsing.',
        perDay: 0.5,
        async run(a) {
          await a.ui.open('/');
          for (let i = a.rng.int(2, 4); i > 0; i--) await a.ui.clickLink();
        },
      },
    ],
  });
}
