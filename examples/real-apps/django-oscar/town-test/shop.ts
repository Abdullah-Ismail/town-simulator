/**
 * Town tester browser test for the Django Oscar sandbox shop.
 * Started from `town-tester init` (sign-up, search, add to basket, wish list, reviews),
 * then made real: residents buy books end to end, from the catalogue to "Place order".
 *
 * Run:  npx town-tester run town-test/shop.ts --url http://localhost:8001 --days 3
 */
import type { Actor, TownTesterKit } from '../../../../src/integration/journeys';

const BOOKS = [
  '/en-gb/catalogue/snow-crash_12/',
  '/en-gb/catalogue/neuromancer_13/',
  '/en-gb/catalogue/cryptonomicon_14/',
  '/en-gb/catalogue/the-hitchhikers-guide-to-the-galaxy_15/',
  '/en-gb/catalogue/i-robot_16/',
  '/en-gb/catalogue/the-moon-is-a-harsh-mistress_17/',
  '/en-gb/catalogue/daemon_18/',
  '/en-gb/catalogue/player-piano_21/',
];
const SEARCHES = ['robot', 'galaxy', 'crash', 'programming', 'hacking', 'moon'];
const CITIES = ['Leeds', 'Bristol', 'York', 'Bath', 'Derby'];

async function logIn(a: Actor) {
  await a.ui.open('/en-gb/accounts/login/');
  if (!(await a.ui.has('Log In'))) return; // already logged in
  await a.ui.form({ 'Email address': a.email, Password: a.password }, 'Fill in the log-in form');
  await a.ui.click('Log In');
}

export default function ({ defineAppTest, USER_TYPES }: TownTesterKit) {
  return defineAppTest({
    id: 'django-oscar',
    name: 'Django Oscar shop',
    description: 'A bookshop built with Django Oscar (its sandbox): people sign up, search, buy books, write reviews and keep wish lists.',
    defaultUrl: 'http://localhost:8001',
    browser: true,
    users: [USER_TYPES.shopper],

    journeys: [
      {
        name: 'Sign up',
        description: 'Create an account with the Register form on the log-in page.',
        once: true,
        async run(a) {
          await a.ui.open('/en-gb/accounts/login/');
          await a.ui.form({ 'Email address': a.email, Password: a.password, 'Confirm password': a.password }, 'Fill in the Register form');
          await a.ui.click('Register');
          a.check('Account created', a.ui.path() !== '/en-gb/accounts/login/', 'still on the log-in or register page after sending it');
        },
      },
      {
        name: 'Search for a book',
        description: 'Search the catalogue; some people make a typo.',
        after: 'Sign up',
        perDay: 0.5,
        async run(a) {
          await a.ui.open('/en-gb/catalogue/');
          const w = a.rng.pick(SEARCHES);
          await a.ui.fill('Search', a.mistake() ? a.ui.typo(w) : w, 'Type what to look for');
          await a.ui.click('Search');
          if (await a.ui.sees(/no products|found 0|0 results/i)) a.skip('nothing matched');
          await a.ui.see(/result|found/i, 'See the results');
        },
      },
      {
        name: 'Buy a book',
        description: 'Add a book to the basket, check out with a delivery address and place the order.',
        for: ['shopper'],
        after: 'Sign up',
        perDay: 0.35,
        hours: [9, 22],
        async run(a) {
          await logIn(a);
          await a.ui.open(a.rng.pick(BOOKS), 'Open a book');
          if (!(await a.ui.has('Add to basket'))) a.skip('out of stock');
          await a.ui.click('Add to basket');
          await a.ui.open('/en-gb/basket/', 'Open the basket');
          await a.ui.click('Proceed to checkout');
          if (await a.ui.sees('First name')) {
            await a.ui.form(
              {
                'First name': a.firstName,
                'Last name': a.lastName,
                'First line of address': `${a.rng.int(1, 99)} Market Street`,
                City: a.rng.pick(CITIES),
                'Post/Zip-code': 'LS1 4AP',
              },
              'Fill in the delivery address',
            );
            // The country list starts at Afghanistan; now and then someone forgets to change it.
            if (!a.mistake()) await a.ui.select('Country', 'United Kingdom');
            await a.ui.click('Continue', 'Continue to payment');
          } else if (await a.ui.has('Ship to this address')) await a.ui.click('Ship to this address');
          if (await a.ui.has('Continue')) await a.ui.click('Continue', 'Continue past payment');
          await a.ui.click('Place order', undefined, { submit: true });
          await a.ui.see(/order has been placed|thank you/i, 'See the order confirmation');
        },
      },
      {
        name: 'Write a review',
        description: 'Leave a star rating and a few words on a book.',
        after: 'Sign up',
        perDay: 0.1,
        async run(a) {
          await logIn(a);
          const book = a.rng.pick(BOOKS);
          await a.ui.open(book + 'reviews/add/', 'Open "Write a review"');
          // The score is a row of stars (the real drop-down is hidden): click the 3rd, 4th or 5th star.
          await a.ui.click(`.star-rating i:nth-child(${a.rng.int(3, 5)})`, 'Pick a star rating');
          await a.ui.form({ Title: a.rng.pick(['Great read', 'Loved it', 'Not bad']), Body: a.rng.pick(['Could not put it down.', 'A classic, worth it.', 'Slow start but good.']) }, 'Write the review');
          await a.ui.click('Save review');
          await a.ui.see(/thank you|review/i, 'See the review was saved');
        },
      },
      {
        name: 'Save to wish list',
        description: 'Add a book to the wish list for later.',
        after: 'Sign up',
        perDay: 0.2,
        async run(a) {
          await logIn(a);
          await a.ui.open(a.rng.pick(BOOKS), 'Open a book');
          if (!(await a.ui.has('Add to wish list'))) a.skip('no wish list button');
          await a.ui.click('Add to wish list');
        },
      },
    ],
  });
}
