// A small site with the traps real apps set (seen in Flaskr and Django Oscar):
// - the menu has a "Register" link with the same words as the sign-up button;
// - log-in and sign-up forms sit side by side with the same labels;
// - after signing up you are sent to log in;
// - on a phone the search box is tucked behind a menu (☰) button.
import { createServer } from 'node:http';

const users = new Map();
const sessions = new Map();
const notes = [];
const page = (title, body, who) => `<!doctype html><html><head><title>${title} | Notebook</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>.collapse{display:block} .toggler{display:none} @media (max-width:600px){.collapse{display:none}.collapse.show{display:block}.toggler{display:inline}}</style></head>
<body><nav><h1>Notebook</h1><button class="toggler" aria-label="Toggle navigation" aria-expanded="false" onclick="document.querySelector('.collapse').classList.toggle('show')">☰</button>
<div class="collapse"><a href="/">Home</a> ${who ? `<a href="/notes">My notes</a> <a href="/logout">Log out</a>` : `<a href="/login">Register</a> <a href="/login">Log in</a>`}
<form action="/search"><label for="q">Search</label><input id="q" name="q"><button>Go</button></form></div></nav>
<main><h1>${title}</h1>${body}</main></body></html>`;
const form = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => ok(Object.fromEntries(new URLSearchParams(b)))); });
const who = (req) => sessions.get(/sid=(\w+)/.exec(req.headers.cookie ?? '')?.[1]);

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const me = who(req);
  const send = (html, status = 200, headers = {}) => { res.writeHead(status, { 'content-type': 'text/html', ...headers }); res.end(html); };
  const go = (to, headers = {}) => { res.writeHead(303, { location: to, ...headers }); res.end(); };
  if (url.pathname === '/') return send(page('Welcome', '<p>Keep notes.</p>', me));
  if (url.pathname === '/search') return send(page('Search results', `<p>${notes.filter((n) => n.includes(url.searchParams.get('q') ?? '')).length} found</p>`, me));
  if (url.pathname === '/login' && req.method === 'GET')
    return send(page('Log in or register', `
<form method="post" action="/login"><h2>Log in</h2><label for="le">Email address</label><input id="le" name="email" type="email" required><label for="lp">Password</label><input id="lp" name="password" type="password" required><button type="submit">Log in</button></form>
<form method="post" action="/register"><h2>Register</h2><label for="re">Email address</label><input id="re" name="email" type="email" required><label for="rp">Password</label><input id="rp" name="password" type="password" required><label for="rp2">Confirm password</label><input id="rp2" name="password2" type="password" required><button type="submit">Register</button></form>`, me));
  if (url.pathname === '/register' && req.method === 'POST') {
    const f = await form(req);
    if (!f.email || users.has(f.email) || f.password !== f.password2) return send(page('Log in or register', '<p class="error">Could not register.</p>'), 400);
    users.set(f.email, f.password);
    return go('/login'); // new users must log in
  }
  if (url.pathname === '/login' && req.method === 'POST') {
    const f = await form(req);
    if (users.get(f.email) !== f.password) return send(page('Log in or register', '<p class="error">Wrong email or password.</p>'), 400);
    const sid = Math.random().toString(36).slice(2);
    sessions.set(sid, f.email);
    return go('/notes', { 'set-cookie': `sid=${sid}; Path=/` });
  }
  if (url.pathname === '/notes') {
    if (!me) return go('/login');
    if (req.method === 'POST') { notes.push((await form(req)).text ?? ''); return go('/notes'); }
    return send(page('My notes', `<form method="post"><label for="t">New note</label><textarea id="t" name="text" required></textarea><button type="submit">Save note</button></form>`, me));
  }
  send(page('Not found', ''), 404);
}).listen(Number(process.env.PORT ?? 4310), '127.0.0.1');
