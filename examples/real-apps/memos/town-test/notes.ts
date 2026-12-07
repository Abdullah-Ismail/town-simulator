/**
 * Town tester API test for Memos (https://github.com/usememos/memos), a self-hosted notes app.
 * Started from `town-tester init`, which read the app's openapi.yaml and checked the
 * sign-up and log-in bodies on the running app; then made real: residents jot notes
 * with #tags, share some with everyone, read the shared feed, comment and react.
 *
 * Start Memos with a fresh data folder and the rate limit off (every resident comes from
 * the same computer, so the limit would see the whole town as one user):
 *   ./memos --port 5230 --data ./test-data --rate-limit=false
 * Run:  npx town-tester run town-test/notes.ts --url http://localhost:5230 --days 3
 */
import type { Actor, TownTesterKit } from '../../../../src/integration/journeys';

interface Memo {
  name: string;
  creator: string;
  content: string;
  visibility: string;
}

const TAGS = ['shopping', 'work', 'ideas', 'family', 'health', 'books'];
const LINES = ['Buy bread and milk', 'Call the plumber about the sink', 'Idea: a reading club on Fridays', "Mum's birthday on the 14th", 'Take the blue pills after dinner', 'Finish the report before Monday'];
const username = (a: Actor) => a.email.split('@')[0].replace(/[^a-z0-9]/gi, '').slice(0, 30);
const id = (m: Memo) => m.name.split('/')[1];

export default function ({ defineAppTest }: TownTesterKit) {
  return defineAppTest({
    id: 'memos',
    name: 'Memos',
    description: 'Self-hosted notes: residents write memos, share some, read the shared feed, comment and react.',
    defaultUrl: 'http://localhost:5230',
    healthPath: '/api/v1/instance/profile',
    // Memos logs in with a user name, so each resident's "email" is their user name.
    email: (r) => `${r.firstName}${r.lastName}${r.id}`.toLowerCase().replace(/[^a-z0-9]/g, ''),
    http: { loginPath: '/api/v1/auth/signin', loginBody: (username, password) => ({ passwordCredentials: { username, password } }), auth: 'auto' },

    journeys: [
      {
        name: 'Sign up',
        description: 'Create an account and log in for the first time.',
        once: true,
        async run(a) {
          await a.step('Create account', () => a.anon.post('/api/v1/users', '/api/v1/users', { username: username(a), email: `${a.email}@example.com`, password: a.password }));
          await a.step('Log in', async () => ({ ok: await a.session.login(), status: 200, error: a.session.lastLoginError }));
        },
      },
      {
        name: 'Write a memo',
        description: 'Jot something down with a #tag; about a third are shared with everyone signed in.',
        after: 'Sign up',
        perDay: 1.2,
        async run(a) {
          const tag = a.rng.pick(TAGS);
          const visibility = a.rng.chance(0.35) ? 'PROTECTED' : 'PRIVATE';
          const memo = await a.step('Save the memo', () => a.session.post<Memo>('/api/v1/memos', '/api/v1/memos', { content: `${a.rng.pick(LINES)} #${tag}`, visibility, state: 'NORMAL' }), (m) => (m.content ?? '').includes(`#${tag}`) || 'the saved memo lost its text');
          a.memory.mine = [...((a.memory.mine as string[]) ?? []), id(memo)].slice(-20);
        },
      },
      {
        name: 'Find a memo by tag',
        description: 'Look up their own memos with one #tag.',
        after: 'Write a memo',
        perDay: 0.5,
        async run(a) {
          const tag = a.rng.pick(TAGS);
          const filter = encodeURIComponent(`tag in ["${tag}"]`);
          const r = await a.step('Search by tag', () => a.session.get<{ memos: Memo[] }>('/api/v1/memos?filter', `/api/v1/memos?filter=${filter}`));
          a.check('Only memos with that tag', (r.memos ?? []).every((m) => m.content.includes(`#${tag}`)), `the search for #${tag} returned memos without it`);
        },
      },
      {
        name: 'Edit a memo',
        description: 'Change the text of one of their own memos and pin it.',
        after: 'Write a memo',
        perDay: 0.25,
        async run(a) {
          const mine = (a.memory.mine as string[] | undefined) ?? [];
          if (!mine.length) a.skip('no memo of their own yet');
          const m = a.rng.pick(mine);
          const text = `${a.rng.pick(LINES)} (edited) #${a.rng.pick(TAGS)}`;
          await a.step('Save the change', () => a.session.patch<Memo>('/api/v1/memos/:memo', `/api/v1/memos/${m}?updateMask=content,pinned`, { name: `memos/${m}`, content: text, pinned: true }));
          await a.step('Open it again', () => a.session.get<Memo>('/api/v1/memos/:memo', `/api/v1/memos/${m}`), (x) => x.content === text || 'the change did not stick');
        },
      },
      {
        name: 'Read the shared feed and comment',
        description: "Read what neighbours shared and comment on someone else's memo.",
        after: 'Sign up',
        perDay: 0.6,
        hours: [7, 23],
        async run(a) {
          const feed = await a.step('Open the feed', () => a.session.get<{ memos: Memo[] }>('/api/v1/memos', '/api/v1/memos?pageSize=30'));
          const others = (feed.memos ?? []).filter((m) => m.creator !== `users/${username(a)}`);
          if (!others.length) a.skip('nothing shared by others yet');
          const m = a.rng.pick(others);
          a.check('Shared memos only', m.visibility !== 'PRIVATE', `could read someone else's private memo ${m.name}`);
          await a.step('Comment', () => a.session.post('/api/v1/memos/:memo/comments', `/api/v1/memos/${id(m)}/comments`, { content: a.rng.pick(['Good idea!', 'Thanks for sharing', 'Same here', 'Count me in']), visibility: 'PROTECTED', state: 'NORMAL' }));
          if (a.rng.chance(0.5))
            await a.step('React', () => a.session.post('/api/v1/memos/:memo/reactions', `/api/v1/memos/${id(m)}/reactions`, { name: m.name, reaction: { contentId: m.name, reactionType: a.rng.pick(['👍', '❤️', '🎉']) } }), undefined, { doubleTap: true });
        },
      },
    ],
  });
}
