import { kindLabel, rank, type Idea, type ResidentVoice } from './ideas';

/**
 * Smart mode for resident ideas (`--ideas ai`): a few residents think about
 * the app in their own voice with Claude, shaped by their age, job, user style
 * and device, and say what they would change. They can back ideas others
 * already raised (which adds their vote) or bring new ones; new ideas from
 * different residents are then grouped so the ranking counts people, not
 * phrasings. Needs a Claude API key (ANTHROPIC_API_KEY, or `ant auth login`);
 * without one the free ideas from the residents' notes are kept as they are.
 */

export const DEFAULT_IDEAS_MODEL = 'claude-opus-5-5';

/** The one call this file makes: a prompt in, JSON text out. Swappable for tests. */
export type Think = (req: { system: string; prompt: string; schema: Record<string, unknown> }) => Promise<string>;

export interface ThinkOptions {
  /** How many residents think it through (default 6). */
  residents?: number;
  model?: string;
  think?: Think;
  app: { name: string; description?: string; journeys: string[] };
}

/** Claude through the official SDK, with server-side fallback on a refusal. */
export async function claudeThink(model = DEFAULT_IDEAS_MODEL): Promise<Think> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  return async ({ system, prompt, schema }) => {
    const res = await client.beta.messages.create({
      model,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      system,
      messages: [{ role: 'user', content: prompt }],
    });
    if (res.stop_reason === 'refusal') throw new Error('Claude declined to answer');
    return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  };
}

/** Pick residents worth hearing: people who struggled first, a mix of user styles and devices, and a couple who had no trouble. */
export function pickResidents(voices: ResidentVoice[], n: number): ResidentVoice[] {
  const used = voices.filter((v) => v.tries > 0);
  const struggled = used.filter((v) => v.failed > 0).sort((a, b) => b.failed - a.failed || a.id - b.id);
  const fine = used.filter((v) => v.failed === 0).sort((a, b) => a.id - b.id);
  const out: ResidentVoice[] = [];
  const key = (v: ResidentVoice) => `${v.style}|${v.device ?? ''}`;
  const take = (pool: ResidentVoice[], limit: number) => {
    for (const pass of [0, 1])
      for (const v of pool) {
        if (out.length >= limit) return;
        if (out.includes(v)) continue;
        if (pass === 0 && out.some((o) => key(o) === key(v))) continue;
        out.push(v);
      }
  };
  take(struggled, Math.max(1, n - Math.min(2, fine.length)));
  take(fine, n);
  take(struggled, n);
  return out.slice(0, n);
}

const RESIDENT_SCHEMA = {
  type: 'object',
  properties: {
    quote: { type: 'string', description: 'One or two sentences in your own voice about using the app.' },
    agree: { type: 'array', items: { type: 'integer' }, description: 'Numbers of the existing ideas you also want.' },
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, why: { type: 'string' } },
        required: ['title', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['quote', 'agree', 'ideas'],
  additionalProperties: false,
};

const GROUP_SCHEMA = {
  type: 'object',
  properties: {
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, members: { type: 'array', items: { type: 'integer' } } },
        required: ['title', 'members'],
        additionalProperties: false,
      },
    },
  },
  required: ['groups'],
  additionalProperties: false,
};

function residentPrompt(v: ResidentVoice, app: ThinkOptions['app'], ideas: Idea[]): string {
  const diary = v.diary.map((d) => `- ${d.when}: ${d.journey}: ${d.ok ? 'worked' : `stuck at "${d.step}" (${d.error})`}`).join('\n');
  const list = ideas.map((i, n) => `${n + 1}. ${i.title}`).join('\n');
  return [
    `You are ${v.name}, ${v.age} years old, job: ${v.job}. As a user you are: ${v.style}${v.device ? `, using a ${v.device}` : ''}.${v.types.length ? ` You use it as: ${v.types.join(', ')}.` : ''}${v.reads.length ? ` You read ${v.reads.join(' and ')}.` : ''}`,
    '',
    `You have been using "${app.name}"${app.description ? ` (${app.description})` : ''}. What people do with it: ${app.journeys.join(', ')}.`,
    '',
    `Your diary of using it:\n${diary || '- (nothing yet)'}`,
    v.gaveUp ? '\nYou stopped using it after too many failures.' : '',
    '',
    `Other residents already asked for:\n${list || '(nothing yet)'}`,
    '',
    'Think about the app as the person you are. Which of the ideas above do you also want (give their numbers)? Then give at most two new ideas of your own that would make the app better for someone like you: concrete changes, not "fix bugs". Keep each title under 12 words and each "why" to one sentence in your own voice. Only say what this person would really notice.',
  ].join('\n');
}

/**
 * Let a few residents think it through and merge what they say into the
 * free ideas. Returns the new ranked list and a note for the report.
 */
export async function thinkIdeas(voices: ResidentVoice[], ideas: Idea[], opts: ThinkOptions): Promise<{ ideas: Idea[]; note: string }> {
  const model = opts.model ?? DEFAULT_IDEAS_MODEL;
  const think = opts.think ?? (await claudeThink(model));
  const chosen = pickResidents(voices, opts.residents ?? 6);
  const shown = ideas.slice(0, 12);
  const system = 'You play one resident of a simulated town who uses a web app. Stay in character, be specific and brief, and answer only with the JSON asked for.';
  const answers = await Promise.all(
    chosen.map(async (v) => {
      try {
        const text = await think({ system, prompt: residentPrompt(v, opts.app, shown), schema: RESIDENT_SCHEMA });
        return { v, a: JSON.parse(text) as { quote: string; agree: number[]; ideas: { title: string; why: string }[] } };
      } catch (e) {
        return { v, error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  const ok = answers.filter((x): x is { v: ResidentVoice; a: { quote: string; agree: number[]; ideas: { title: string; why: string }[] } } => 'a' in x && !!x.a);
  if (!ok.length) {
    const why = (answers.find((x) => 'error' in x) as { error?: string } | undefined)?.error ?? 'no answer';
    throw new Error(`No resident could think it through with Claude: ${why}`);
  }
  const out = ideas.map((i) => ({ ...i, names: [...i.names], residentIds: [...i.residentIds] }));
  // Backing an idea someone else raised adds a vote (once per resident).
  for (const { v, a } of ok)
    for (const n of a.agree ?? []) {
      const idea = out.find((i) => i.key === shown[n - 1]?.key);
      if (!idea || idea.residentIds.includes(v.id)) continue;
      idea.residentIds.push(v.id);
      idea.votes++;
      if (idea.names.length < 4) idea.names.push(v.name);
    }
  // A resident who hit a problem gives that idea their own words.
  const clean = (t: string) => t.trim().replace(/^"|"$/g, '');
  const voiced = new Set<string>();
  for (const { v, a } of ok) {
    if (!a.quote) continue;
    const idea = out.find((i) => i.source === 'notes' && !voiced.has(i.key) && ideas.find((o) => o.key === i.key)?.residentIds.includes(v.id));
    if (!idea) continue;
    idea.wish = `"${clean(a.quote)}"`;
    idea.names = [v.name, ...idea.names.filter((n) => n !== v.name)].slice(0, 4);
    voiced.add(idea.key);
  }
  // New ideas: group the same wish in different words, then count people.
  const fresh = ok.flatMap(({ v, a }) => (a.ideas ?? []).slice(0, 2).map((i) => ({ v, title: i.title, why: i.why })));
  let groups: { title: string; members: number[] }[] = fresh.map((_, i) => ({ title: fresh[i].title, members: [i + 1] }));
  if (fresh.length > 1) {
    try {
      const text = await think({
        system: 'You group product ideas that ask for the same change. Answer only with the JSON asked for.',
        prompt: `Group these ideas from users of "${opts.app.name}" so that ideas asking for the same change are together. Give each group a short title (under 12 words) saying what to build. Every idea number must be in exactly one group.\n\n${fresh.map((f, i) => `${i + 1}. ${f.title}: ${f.why}`).join('\n')}`,
        schema: GROUP_SCHEMA,
      });
      const g = (JSON.parse(text) as { groups: { title: string; members: number[] }[] }).groups;
      const seen = new Set(g.flatMap((x) => x.members));
      if (g.length && fresh.every((_, i) => seen.has(i + 1))) groups = g;
    } catch {
      // keep them one by one
    }
  }
  for (const g of groups) {
    const members = [...new Set(g.members)].map((m) => fresh[m - 1]).filter(Boolean);
    if (!members.length) continue;
    const ids = [...new Set(members.map((m) => m.v.id))];
    const first = members[0];
    out.push({
      key: `ai|${g.title.toLowerCase()}`,
      kind: 'feature',
      title: g.title,
      wish: `"${clean(first.why)}"`,
      votes: ids.length,
      names: [...new Set(members.map((m) => m.v.name))].slice(0, 4),
      who: [...new Set(members.map((m) => `${m.v.style.toLowerCase()}${m.v.device ? ` on a ${m.v.device}` : ''}`))].slice(0, 3).join('; '),
      evidence: members.length > 1 ? `Also asked: ${members.slice(1, 3).map((m) => `"${m.title}" (${m.v.name})`).join('; ')}` : '',
      source: 'ai',
      residentIds: ids,
    });
  }
  const failed = answers.length - ok.length;
  const note = `${ok.length} resident${ok.length === 1 ? '' : 's'} also thought the app through with Claude (${model}) and gave ideas in their own voice${failed ? `; ${failed} could not answer` : ''}.`;
  return { ideas: rank(out), note };
}

export { kindLabel };
