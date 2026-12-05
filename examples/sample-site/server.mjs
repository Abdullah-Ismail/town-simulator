/**
 * Riverside Skills Centre: a tiny sample *website* (no API) for trying the
 * town tester's browser residents.
 *
 *   node examples/sample-site/server.mjs        # http://localhost:4200
 *
 * Plain HTML pages and forms with a login cookie, the way many small sites
 * are built: sign up, log in, browse and search courses, enrol, take a quiz,
 * send a message. In-memory, no dependencies. It has deliberate problems so a
 * town run has something to find:
 *   - the contact form crashes (HTTP 500) when the message has an apostrophe
 *     ("I'd like...") because the text is pasted into a query unescaped;
 *   - on a phone-sized screen the "Enrol" button is hidden by the layout;
 *   - enrolling in a weekend course crashes (HTTP 500);
 *   - the menu links to a timetable page that does not exist (404);
 *   - the course pages throw a JavaScript error and load a missing logo.
 *
 * FIXED=all starts "version 2" with every problem fixed (for before/after).
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const FIXED = process.env.FIXED === 'all';
const COURSES = [
  { id: 1, title: 'First aid basics', day: 'Monday', seats: 40, about: 'Help someone who is hurt until a doctor arrives.' },
  { id: 2, title: 'Spreadsheets for beginners', day: 'Tuesday', seats: 40, about: 'Lists, sums and charts in a spreadsheet.' },
  { id: 3, title: 'English conversation', day: 'Wednesday', seats: 40, about: 'Practise everyday English with others.' },
  { id: 4, title: 'Cooking on a budget', day: 'Saturday', seats: 40, about: 'Healthy meals that cost little.' },
  { id: 5, title: 'Phone safety for seniors', day: 'Thursday', seats: 40, about: 'Avoid scams and keep your phone safe.' },
  { id: 6, title: 'Bike repair', day: 'Sunday', seats: 40, about: 'Fix a flat tyre and adjust brakes.' },
];
const QUIZ = [
  { q: 'Did you enjoy the first lesson?', a: ['Yes', 'Somewhat', 'No'] },
  { q: 'How hard was it?', a: ['Easy', 'Just right', 'Hard'] },
];

const users = new Map(); // email -> { name, email, password, courses: Set<id> }
const sessions = new Map(); // sid -> email
const messages = [];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(res, user, title, body, { status = 200, script = '' } = {}) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Riverside Skills Centre</title>
<style>
 body{font-family:system-ui,sans-serif;max-width:820px;margin:0 auto;padding:12px;color:#222}
 nav a{margin-inline-end:12px} label{display:block;margin:8px 0 2px} input,textarea,select{padding:6px;width:100%;max-width:360px;box-sizing:border-box}
 button{padding:8px 14px;margin-top:10px} .course{border:1px solid #ddd;border-radius:6px;padding:10px;margin:8px 0} .err{color:#b00}
 ${FIXED ? '' : '@media (max-width: 480px){ .enrol-btn{display:none} }'}
</style></head><body>
<header>${FIXED ? '' : '<img src="/img/logo.png" alt="" width="1" height="1">'}<b>Riverside Skills Centre</b>
<nav><a href="/">Home</a><a href="/courses">Courses</a>${FIXED ? '' : '<a href="/timetable">Timetable</a>'}<a href="/contact">Contact</a>
${user ? `<a href="/my">My courses</a><a href="/logout">Log out</a>` : `<a href="/signup">Sign up</a><a href="/login">Log in</a>`}</nav></header>
<main><h1>${esc(title)}</h1>${body}</main>${script}</body></html>`);
}

const redirect = (res, to, cookie) => {
  res.writeHead(303, { location: to, ...(cookie ? { 'set-cookie': cookie } : {}) });
  res.end();
};

async function form(req) {
  let raw = '';
  for await (const c of req) raw += c;
  return Object.fromEntries(new URLSearchParams(raw));
}

function who(req) {
  const sid = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
  const email = sid && sessions.get(sid);
  return email ? users.get(email) : undefined;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  const user = who(req);
  const post = req.method === 'POST';
  const body = post ? await form(req) : {};

  if (path === '/') return page(res, user, 'Welcome', `<p>Evening and weekend courses for everyone in town. ${user ? `Hello, ${esc(user.name)}!` : ''}</p><p><a href="/courses">See all courses</a></p>`);

  if (path === '/signup' && !post)
    return page(res, user, 'Sign up', `<form method="post"><label for="n">Full name</label><input id="n" name="name" required><label for="e">Email</label><input id="e" name="email" type="email" required>
<label for="p">Password</label><input id="p" name="password" type="password" required><label for="p2">Confirm password</label><input id="p2" name="password2" type="password" required>
<button>Create account</button></form>`);
  if (path === '/signup' && post) {
    const err = !body.name || !body.email || !body.password ? 'Please fill in every field.' : users.has(body.email) ? 'That email already has an account.' : body.password.length < 8 ? 'Password must be at least 8 characters.' : body.password !== body.password2 ? 'The passwords do not match.' : '';
    if (err) return page(res, user, 'Sign up', `<p class="err">${esc(err)}</p><p><a href="/signup">Try again</a></p>`, { status: 400 });
    users.set(body.email, { name: body.name, email: body.email, password: body.password, courses: new Set() });
    const sid = randomUUID();
    sessions.set(sid, body.email);
    return redirect(res, '/my', `sid=${sid}; Path=/; HttpOnly`);
  }

  if (path === '/login' && !post)
    return page(res, user, 'Log in', `<form method="post"><label for="e">Email</label><input id="e" name="email" type="email"><label for="p">Password</label><input id="p" name="password" type="password"><button>Log in</button></form>`);
  if (path === '/login' && post) {
    const u = users.get(body.email);
    if (!u || u.password !== body.password) return page(res, user, 'Log in', '<p class="err">Wrong email or password.</p><p><a href="/login">Try again</a></p>', { status: 401 });
    const sid = randomUUID();
    sessions.set(sid, u.email);
    return redirect(res, url.searchParams.get('next') ?? '/my', `sid=${sid}; Path=/; HttpOnly`);
  }
  if (path === '/logout') return redirect(res, '/', 'sid=; Path=/; Max-Age=0');

  if (path === '/courses') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const list = COURSES.filter((c) => c.title.toLowerCase().includes(q) || c.about.toLowerCase().includes(q));
    return page(
      res,
      user,
      'Courses',
      `<form method="get" role="search"><label for="q">Search courses</label><input id="q" name="q" type="search" value="${esc(q)}"><button>Search</button></form>
${q && !list.length ? `<p>No courses match "${esc(q)}".</p>` : ''}${list.map((c) => `<div class="course"><a href="/courses/${c.id}">${esc(c.title)}</a> · ${c.day}s<br>${esc(c.about)}</div>`).join('')}`,
    );
  }

  const m = /^\/courses\/(\d+)(\/enrol|\/quiz)?$/.exec(path);
  if (m) {
    const c = COURSES.find((x) => x.id === Number(m[1]));
    if (!c) return page(res, user, 'Not found', '<p>No such course.</p>', { status: 404 });
    if (!m[2]) {
      const enrolled = user?.courses.has(c.id);
      const action = !user
        ? `<p><a href="/login?next=/courses/${c.id}">Log in to enrol</a></p>`
        : enrolled
          ? `<p>You are enrolled. <a href="/courses/${c.id}/quiz">Take the quiz</a></p>`
          : `<form method="post" action="/courses/${c.id}/enrol"><button class="enrol-btn">Enrol</button></form>`;
      // Deliberate bug: the page script reads a price that courses do not have.
      const script = FIXED ? '' : `<script>document.addEventListener('DOMContentLoaded', () => { const p = window.course.price.toFixed(2); });</script>`;
      return page(res, user, c.title, `<p>${esc(c.about)}</p><p>Every ${c.day}, 6 pm. ${c.seats} seats left.</p>${action}`, { script });
    }
    if (!user) return redirect(res, `/login?next=${path}`);
    if (m[2] === '/enrol' && post) {
      // Deliberate bug: weekend courses have no evening slot, and the code assumes one.
      if (!FIXED && (c.day === 'Saturday' || c.day === 'Sunday')) return page(res, user, 'Error', '<p>Internal server error: slot is undefined</p>', { status: 500 });
      if (!user.courses.has(c.id)) c.seats--;
      user.courses.add(c.id);
      return redirect(res, '/my');
    }
    if (m[2] === '/quiz' && !post) {
      if (!user.courses.has(c.id)) return redirect(res, `/courses/${c.id}`);
      return page(res, user, `Quiz: ${c.title}`, `<form method="post">${QUIZ.map((x, i) => `<fieldset><legend>${esc(x.q)}</legend>${x.a.map((a) => `<label><input type="radio" name="q${i}" value="${esc(a)}" required> ${esc(a)}</label>`).join('')}</fieldset>`).join('')}<button>Send answers</button></form>`);
    }
    if (m[2] === '/quiz' && post) return page(res, user, 'Thank you', `<p>Your answers were saved.</p><p><a href="/my">Back to my courses</a></p>`);
  }

  if (path === '/my') {
    if (!user) return redirect(res, '/login?next=/my');
    const mine = COURSES.filter((c) => user.courses.has(c.id));
    return page(res, user, 'My courses', mine.length ? `<ul>${mine.map((c) => `<li><a href="/courses/${c.id}">${esc(c.title)}</a> · <a href="/courses/${c.id}/quiz">Take the quiz</a></li>`).join('')}</ul>` : '<p>You have not enrolled in anything yet. <a href="/courses">Find a course</a></p>');
  }

  if (path === '/contact' && !post)
    return page(res, user, 'Contact us', `<form method="post"><label for="n">Your name</label><input id="n" name="name" value="${esc(user?.name ?? '')}" required><label for="e">Email</label><input id="e" name="email" type="email" value="${esc(user?.email ?? '')}" required>
<label for="t">Topic</label><select id="t" name="topic"><option value="">Choose one</option><option>A course</option><option>My account</option><option>Something else</option></select>
<label for="msg">Message</label><textarea id="msg" name="message" required></textarea><button>Send message</button></form>`);
  if (path === '/contact' && post) {
    // Deliberate bug: the message is pasted into a query without escaping, so an apostrophe breaks it.
    if (!FIXED && String(body.message ?? '').includes("'")) return page(res, user, 'Error', '<p>Internal server error: syntax error near "\'"</p>', { status: 500 });
    messages.push(body);
    return page(res, user, 'Thank you', '<p>Your message was sent. We reply within two days.</p>');
  }

  return page(res, user, 'Not found', '<p>That page does not exist.</p>', { status: 404 });
});

const port = Number(process.env.PORT ?? 4200);
server.listen(port, () => console.log(`Riverside Skills Centre running at http://localhost:${port}${FIXED ? ' (version 2, problems fixed)' : ''}`));
export default server;
