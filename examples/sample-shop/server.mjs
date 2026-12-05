/**
 * Corner Shop: a tiny sample web app for trying the town tester.
 *
 *   node examples/sample-shop/server.mjs        # http://localhost:4100
 *
 * In-memory, no dependencies. It has two deliberate problems so a town run
 * has something to find:
 *   - checkout crashes (HTTP 500) when the basket is worth more than 40.00;
 *   - fresh bread runs out and is never restocked.
 *
 * FIXED=checkout starts "version 2", with the checkout bug fixed, for trying
 * before/after comparisons (npm run compare).
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const PRODUCTS = [
  { id: 1, name: 'Fresh bread', price: 1.5, stock: 40 },
  { id: 2, name: 'Milk', price: 1.2, stock: 1000 },
  { id: 3, name: 'Eggs (12)', price: 3.0, stock: 1000 },
  { id: 4, name: 'Rice 5 kg', price: 9.5, stock: 1000 },
  { id: 5, name: 'Olive oil', price: 12.0, stock: 1000 },
  { id: 6, name: 'Coffee', price: 7.25, stock: 1000 },
  { id: 7, name: 'Phone charger', price: 18.0, stock: 1000 },
];

const users = new Map(); // email -> { id, name, email, password }
const tokens = new Map(); // token -> email
const carts = new Map(); // email -> [{ productId, qty }]
const orders = new Map(); // email -> [order]
const tickets = [];

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function who(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  return m ? tokens.get(m[1]) : undefined;
}

const cartTotal = (cart) => cart.reduce((s, l) => s + PRODUCTS.find((p) => p.id === l.productId).price * l.qty, 0);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  const body = req.method === 'GET' ? {} : await readBody(req);
  if (body === null) return send(res, 400, { error: 'Body is not valid JSON' });

  if (req.method === 'GET' && path === '/') return send(res, 200, { app: 'Corner Shop', ok: true });

  if (req.method === 'POST' && path === '/api/signup') {
    const { name, email, password } = body;
    if (!name || !email || !password) return send(res, 400, { error: 'name, email and password are required' });
    if (users.has(email)) return send(res, 409, { error: 'Email already registered' });
    if (String(password).length < 8) return send(res, 400, { error: 'Password must be at least 8 characters' });
    users.set(email, { id: users.size + 1, name, email, password });
    return send(res, 201, { id: users.size, name, email });
  }

  if (req.method === 'POST' && path === '/api/login') {
    const u = users.get(body.email);
    if (!u || u.password !== body.password) return send(res, 401, { error: 'Wrong email or password' });
    const token = randomUUID();
    tokens.set(token, u.email);
    return send(res, 200, { token });
  }

  if (req.method === 'GET' && path === '/api/products') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    return send(res, 200, PRODUCTS.filter((p) => p.name.toLowerCase().includes(q)));
  }

  // Everything below needs a login.
  const email = who(req);
  if (!email) return send(res, 401, { error: 'Please log in' });
  const user = users.get(email);

  if (req.method === 'GET' && path === '/api/me') return send(res, 200, { id: user.id, name: user.name, email });

  if (req.method === 'GET' && path === '/api/cart') {
    const cart = carts.get(email) ?? [];
    return send(res, 200, { items: cart, total: cartTotal(cart) });
  }

  if (req.method === 'POST' && path === '/api/cart') {
    const p = PRODUCTS.find((x) => x.id === Number(body.productId));
    const qty = Math.max(1, Number(body.qty) || 1);
    if (!p) return send(res, 404, { error: 'No such product' });
    if (p.stock < qty) return send(res, 409, { error: `${p.name} is out of stock` });
    const cart = carts.get(email) ?? [];
    const line = cart.find((l) => l.productId === p.id);
    if (line) line.qty += qty;
    else cart.push({ productId: p.id, qty });
    carts.set(email, cart);
    return send(res, 200, { items: cart, total: cartTotal(cart) });
  }

  if (req.method === 'POST' && path === '/api/checkout') {
    const cart = carts.get(email) ?? [];
    if (!cart.length) return send(res, 400, { error: 'Your basket is empty' });
    const total = cartTotal(cart);
    // Deliberate bug: the "big basket discount" code divides by an unset value.
    if (total > 40 && process.env.FIXED !== 'checkout') return send(res, 500, { error: 'Internal error: discount rate undefined' });
    for (const l of cart) PRODUCTS.find((p) => p.id === l.productId).stock -= l.qty;
    const order = { id: randomUUID().slice(0, 8), items: cart, total, at: new Date().toISOString() };
    orders.set(email, [...(orders.get(email) ?? []), order]);
    carts.set(email, []);
    return send(res, 201, order);
  }

  if (req.method === 'GET' && path === '/api/orders') return send(res, 200, orders.get(email) ?? []);

  if (req.method === 'POST' && path === '/api/support') {
    if (!body.message) return send(res, 400, { error: 'message is required' });
    const t = { id: tickets.length + 1, email, message: body.message, status: 'open' };
    tickets.push(t);
    return send(res, 201, t);
  }

  return send(res, 404, { error: `No route ${req.method} ${path}` });
});

const port = Number(process.env.PORT ?? 4100);
server.listen(port, () => console.log(`Corner Shop running at http://localhost:${port}`));
export default server;
