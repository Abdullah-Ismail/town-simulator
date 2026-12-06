import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../src/integration/http';
import { classify, ideasFromNotes, ideasMarkdown, type ResidentVoice } from '../src/integration/ideas';
import { pickResidents, thinkIdeas, type Think } from '../src/integration/ideasAi';
import { defineAppTest } from '../src/integration/journeys';
import { runAdapter } from '../src/integration/runner';

const voice = (id: number, over: Partial<ResidentVoice> = {}): ResidentVoice => ({
  id, name: `Person ${id}`, age: 30 + id, job: 'teacher', style: 'Everyday user', types: ['shopper'], reads: ['English'], tries: 3, failed: 0, gaveUp: false, diary: [], ...over,
});
const stuck = (journey: string, step: string, error: string) => ({ journey, ok: false, step, error, when: 'day 1, 10:00' });

describe('resident ideas from notes (free)', () => {
  it('sorts what went wrong into ideas people would ask for', () => {
    expect(classify('Shop', 'Pay', 'gave up waiting (4.2 s)').kind).toBe('speed');
    expect(classify('Enrol', 'Click "Enrol"', '"Enrol" is on /courses/6 but hidden on a phone screen').title).toBe('Show "Enrol" on phone screens');
    expect(classify('Look', 'Open a page', 'page not found (404) at /timetable').title).toBe('Fix the broken page /timetable');
    expect(classify('Shop', 'Pay', 'HTTP 500').kind).toBe('fix');
    expect(classify('Join', 'Sign up', 'HTTP 422').kind).toBe('clarity');
    expect(classify('Find', 'Search', 'could not find "Search courses" on /').title).toBe('Make "Search courses" easy to find');
  });

  it('counts each resident once and ranks by how many asked', () => {
    const ideas = ideasFromNotes(
      [
        voice(1, { failed: 2, diary: [stuck('Shop', 'Pay', 'HTTP 500'), stuck('Shop', 'Pay', 'HTTP 500')] }),
        voice(2, { failed: 1, style: 'Impatient', diary: [stuck('Shop', 'Pay', 'HTTP 500')] }),
        voice(3, { failed: 1, gaveUp: true, diary: [stuck('Shop', 'Browse', 'gave up waiting (5.0 s)')] }),
      ],
      { languageLeftOut: [{ reads: 'Arabic', residents: 4 }], bugs: [{ journey: 'Shop', step: 'Pay' }] },
    );
    expect(ideas.map((i) => [i.title, i.votes])).toEqual([
      ['Offer the app in Arabic', 4],
      ['Make "Pay" work every time (in "Shop")', 2],
      ['Make "Browse" faster, or show that it is working', 1],
      ['Help people recover after something fails, so they do not give up on the app', 1],
    ]);
    expect(ideas[1].bug).toBe(1);
    expect(ideas[1].wish).toBe('"I tried to pay and it broke: HTTP 500."');
  });
});

describe('resident ideas with AI (smart mode)', () => {
  const voices = [
    voice(1, { failed: 2, diary: [stuck('Shop', 'Pay', 'HTTP 500')] }),
    voice(2, { failed: 0, style: 'Impatient', device: 'phone' }),
    voice(3, { failed: 0, style: 'Not good with technology' }),
  ];

  it('picks people who struggled first, with a mix of styles', () => {
    expect(pickResidents(voices, 2).map((v) => v.id)).toEqual([1, 2]);
  });

  it('adds residents\' votes and their own ideas, grouped by meaning', async () => {
    const prompts: string[] = [];
    const think: Think = async ({ prompt, schema }) => {
      prompts.push(prompt);
      if ('groups' in (schema.properties as object)) return JSON.stringify({ groups: [{ title: 'Save the basket between visits', members: [1, 2, 3] }] });
      if (prompt.includes('Person 1')) return JSON.stringify({ quote: 'Paying kept failing, so I left my basket.', agree: [1], ideas: [{ title: 'Keep my basket', why: 'I lost it twice.' }] });
      return JSON.stringify({ quote: 'Fine.', agree: [1], ideas: [{ title: 'Remember my basket', why: 'I shop in bits.' }] });
    };
    const free = ideasFromNotes(voices);
    const { ideas, note } = await thinkIdeas(voices, free, { think, residents: 3, app: { name: 'Shop', journeys: ['Shop'] } });
    expect(prompts[0]).toContain('You are Person 1');
    expect(prompts[0]).toContain('stuck at "Pay" (HTTP 500)');
    const pay = ideas.find((i) => i.title.startsWith('Make "Pay"'))!;
    expect(pay.votes).toBe(3); // Person 1 from the notes, 2 and 3 agreed
    expect(pay.wish).toBe('"Paying kept failing, so I left my basket."');
    const basket = ideas.find((i) => i.source === 'ai')!;
    expect(basket).toMatchObject({ title: 'Save the basket between visits', votes: 3 });
    expect(note).toContain('3 residents also thought the app through with Claude');
  });

  it('keeps the free ideas and says why when there is no API key', async () => {
    const fetchImpl: FetchLike = async (url) => (url.endsWith('/pay') ? new Response(JSON.stringify({ error: 'boom' }), { status: 500 }) : new Response('{}'));
    const adapter = defineAppTest({
      id: 'fake', name: 'Fake', description: 'test', defaultUrl: 'http://app', http: { fetch: fetchImpl },
      journeys: [{ name: 'Buy', perDay: 1, async run(a) { await a.step('Pay', () => a.anon.post('/pay', '/pay', {})); } }],
    });
    const think: Think = async () => {
      throw new Error('Could not resolve authentication method. Expected either apiKey or authToken to be set.');
    };
    const out = mkdtempSync(join(tmpdir(), 'ideas-'));
    const { report, files } = await runAdapter(adapter, { days: 1, seed: 2, outDir: out, ideas: 'ai', think, log: () => {} });
    expect(report.adapter.ideas![0].title).toBe('Make "Pay" work every time (in "Buy")');
    expect(report.adapter.ideasNote).toContain('no Claude API key');
    const md = readFileSync(files.find((f) => f.endsWith('.ideas.md'))!, 'utf8');
    expect(md).toContain('## For your AI assistant');
    expect(ideasMarkdown(report)).toContain('### 1. Make "Pay" work every time');
  });
});
