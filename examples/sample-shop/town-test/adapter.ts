/**
 * Town tester adapter for Corner Shop (examples/sample-shop/server.mjs).
 *
 * Written the way the town-tester skill writes one: read the app's routes,
 * list what real people would do with it, and turn each into a journey.
 *
 *   node examples/sample-shop/server.mjs
 *   npm run bridge -- --adapter-file "examples/sample-shop/town-test/adapter.ts" --days 7
 */
import type { TownTesterKit } from '../../../src/integration/journeys';

interface Product {
  id: number;
  name: string;
  price: number;
  stock: number;
}

export default function ({ defineAppTest }: TownTesterKit) {
  return defineAppTest({
    id: 'corner-shop',
    name: 'Corner Shop',
    description: 'A small online grocery: sign up, browse, add to basket, check out, ask for help.',
    defaultUrl: 'http://localhost:4100',
    healthPath: '/',
    http: { loginPath: '/api/login', auth: 'bearer' },
    // Adults shop; teens 16+ sometimes do.
    eligible: (r) => r.age >= 16,
    // The shop is English only. In an Arabic-speaking town (--profile iraq) the report counts who that leaves out.
    languages: ['en'],

    journeys: [
      {
        name: 'Sign up',
        description: 'Create an account and log in for the first time.',
        once: true,
        async run(a) {
          await a.step('Create account', () => a.anon.post('/api/signup', '/api/signup', { name: a.name, email: a.email, password: a.password }));
          await a.step('Log in', async () => ({ ok: await a.session.login(), status: 200, error: a.session.lastLoginError }));
          await a.step('See my profile', () => a.session.get<{ email: string }>('/api/me', '/api/me'), (me) => me.email === a.email || 'profile shows someone else');
        },
      },
      {
        name: 'Weekly shop',
        description: 'Browse, put a few things in the basket and pay. Busy people and big households buy more.',
        after: 'Sign up',
        perDay: 0.3,
        hours: [9, 21],
        async run(a) {
          const products = await a.step('Browse products', () => a.anon.get<Product[]>('/api/products', '/api/products'), (ps) => ps.length > 0 || 'no products listed');
          const lines = a.rng.int(1, a.resident.occupation === 'homemaker' ? 6 : 4);
          for (let i = 0; i < lines; i++) {
            const p = a.rng.pick(products);
            await a.step('Add to basket', () => a.session.post('/api/cart', '/api/cart', { productId: p.id, qty: a.rng.int(1, 3) }));
          }
          const cart = await a.step('Open basket', () => a.session.get<{ total: number }>('/api/cart', '/api/cart'));
          a.check('Basket has a total', cart.total > 0, 'basket total is zero');
          // Impatient and low-tech users sometimes tap Pay twice.
          const order = await a.step('Pay', () => a.session.post<{ id: string }>('/api/checkout', '/api/checkout', {}), undefined, { doubleTap: true });
          a.memory.lastOrder = order.id;
          await a.step('See order in history', () => a.session.get<{ id: string }[]>('/api/orders', '/api/orders'), (os) => os.some((o) => o.id === order.id) || 'new order missing from history');
        },
      },
      {
        name: 'Quick bread run',
        description: 'Morning: search for bread and buy one loaf.',
        after: 'Sign up',
        perDay: 0.25,
        hours: [7, 11],
        async run(a) {
          // Some users mistype; does search still find it?
          const typo = a.mistake();
          const found = await a.step('Search "bread"', () => a.anon.get<Product[]>('/api/products?q=', `/api/products?q=${typo ? 'braed' : 'bread'}`));
          if (!found.length && typo) a.check('Find bread despite a typo', false, 'search finds nothing for "braed"');
          if (!found.length) a.skip('bread not listed');
          await a.step('Add to basket', () => a.session.post('/api/cart', '/api/cart', { productId: found[0].id, qty: 1 }));
          await a.step('Pay', () => a.session.post('/api/checkout', '/api/checkout', {}), undefined, { doubleTap: true });
        },
      },
      {
        name: 'Ask for help',
        description: 'Residents who feel sick ask the shop to deliver instead.',
        after: 'Sign up',
        onSick: true,
        async run(a) {
          await a.step('Send support message', () => a.session.post('/api/support', '/api/support', { message: `I'm unwell (${a.resident.illness?.disease ?? 'ill'}). Can you deliver to my home?` }));
        },
      },
    ],
  });
}
