import type { RunReport } from './report';
import { esc } from './report';

/**
 * Resident ideas: what the town's residents wish the app did, ranked by how
 * many of them asked for it.
 *
 * Free mode (default, no API key): every resident keeps a diary of what they
 * tried and where they got stuck, confused, waited too long or gave up. Those
 * notes are grouped into ideas by plain rules, with a first-person wish and
 * the number of residents behind each one. The developer's own AI assistant
 * (through AGENTS.md or the MCP `resident_ideas` tool) then turns each idea
 * into a plan for the code.
 *
 * Smart mode (`--ideas ai`, needs a Claude API key): a few residents also
 * "think" about the app in their own voice, shaped by their age, job, user
 * style and device; see ideasAi.ts.
 */

export interface DiaryEntry {
  journey: string;
  ok: boolean;
  step?: string;
  error?: string;
  /** HTTP status, when the app answered with an error. */
  status?: number;
  /** "day 2, 10:20" */
  when: string;
}

/** One resident who used the app, as the ideas see them. */
export interface ResidentVoice {
  id: number;
  name: string;
  age: number;
  job: string;
  style: string;
  device?: string;
  types: string[];
  /** Languages they read. */
  reads: string[];
  tries: number;
  failed: number;
  gaveUp: boolean;
  diary: DiaryEntry[];
}

export type IdeaKind = 'fix' | 'speed' | 'phone' | 'find' | 'clarity' | 'language' | 'keep' | 'feature';

export interface Idea {
  /** Stable key, e.g. "fix|Pay". */
  key: string;
  kind: IdeaKind;
  /** What to build or change, as a short title. */
  title: string;
  /** What residents said, in their words (one representative quote). */
  wish: string;
  /** Residents who raised it. */
  votes: number;
  /** A few of their names. */
  names: string[];
  /** Who they were, e.g. "3 impatient, 2 on a phone". */
  who: string;
  /** What in the run shows it (journey, step, what happened). */
  evidence: string;
  /** Where the idea came from: the residents' notes, or a resident thinking with AI. */
  source: 'notes' | 'ai';
  /** Bug report number in the same run, when the idea comes from a bug. */
  bug?: number;
  /** Ids of the residents who raised it (each resident counts once). */
  residentIds: number[];
}

const KIND_LABEL: Record<IdeaKind, string> = {
  fix: 'Fix',
  speed: 'Faster',
  phone: 'Phones',
  find: 'Easier to find',
  clarity: 'Clearer',
  language: 'Language',
  keep: 'Keep people',
  feature: 'New idea',
};
export const kindLabel = (k: IdeaKind) => KIND_LABEL[k];

/** How each kind of user tends to say it. */
const VOICE: Record<string, string> = {
  Impatient: 'Honestly, ',
  'Not good with technology': "I'm not good with these things, but ",
  'Patient and careful': 'I tried carefully, and ',
};
const lower = (s: string) => (/^I\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const quoteOf = (style: string, text: string) => {
  const t = text.replace(/"/g, "'");
  return `"${VOICE[style] ? VOICE[style] + lower(t) : t}"`;
};

/** Sort an error from a resident's diary into an idea. */
export function classify(journey: string, rawStep: string, error: string, status?: number): { kind: IdeaKind; key: string; title: string; said: string } {
  // 'Click "Enrol"' reads better as 'Click 'Enrol'' inside a quoted title.
  const step = rawStep.replace(/"/g, "'");
  const quoted = error.match(/"([^"]+)"/)?.[1];
  if (/gave up waiting/i.test(error)) return { kind: 'speed', key: `speed|${step}`, title: `Make "${step}" faster, or show that it is working`, said: `I waited so long at "${step}" that I gave up.` };
  if (/hidden on a (phone|computer) screen/i.test(error)) {
    const device = /phone/i.test(error) ? 'phone' : 'computer';
    return { kind: 'phone', key: `phone|${quoted ?? step}`, title: `Show "${quoted ?? step}" on ${device} screens`, said: `On my ${device} I could not see "${quoted ?? step}" at all.` };
  }
  if (/could not find/i.test(error) && quoted) return { kind: 'find', key: `find|${quoted}`, title: `Make "${quoted}" easy to find`, said: `I looked for "${quoted}" and could not find it.` };
  const page = error.match(/(?:not found \(404\) at|404[^/]*)(\/\S*)/)?.[1];
  if (page || /\b404\b|not found/i.test(error)) return { kind: 'fix', key: `fix|404|${page ?? step}`, title: `Fix the broken page ${page ?? `behind "${step}"`}`, said: `I clicked through and got a "page not found".` };
  if (status === 401 || status === 403 || /\b40[13]\b|login failed|log in/i.test(error)) return { kind: 'fix', key: `fix|auth|${step}`, title: `Keep people logged in through "${step}"`, said: `It suddenly acted as if I was not logged in at "${step}".` };
  if (status === 400 || status === 422 || /\b(400|422)\b|invalid|required|must be|not allowed/i.test(error))
    return { kind: 'clarity', key: `clarity|${step}`, title: `Explain clearly what "${step}" needs`, said: `It said "${error}" and I did not know what to change.` };
  if ((status ?? 0) >= 500 || /\b5\d\d\b|internal|server error|no answer|did not load|no connection|exception|undefined/i.test(error))
    return { kind: 'fix', key: `fix|${journey}|${step}`, title: `Make "${step}" work every time (in "${journey}")`, said: `I tried to ${lower(step)} and it broke: ${error}.` };
  return { kind: 'clarity', key: `expect|${journey}|${step}`, title: `Make "${step}" do what people expect`, said: `I expected "${step}" to work, but ${error}.` };
}

/** "3 impatient, 2 on a phone, 2 parents" from the residents behind an idea. */
function whoOf(vs: ResidentVoice[]): string {
  const count = (xs: string[]) => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const parts: string[] = [];
  const [style] = count(vs.map((v) => v.style));
  if (style && style[1] > 1) parts.push(`${style[1]} ${lower(style[0])}${/user$/i.test(style[0]) ? 's' : ''}`);
  const phones = vs.filter((v) => v.device === 'phone').length;
  if (phones) parts.push(`${phones} on a phone`);
  const [type] = count(vs.flatMap((v) => v.types));
  if (type && type[1] > 1) parts.push(`${type[1]} ${type[0]}${type[0].endsWith('s') ? '' : 's'}`);
  const ages = vs.map((v) => v.age).sort((a, b) => a - b);
  if (ages.length > 1) parts.push(`aged ${ages[0]}-${ages[ages.length - 1]}`);
  return parts.join(', ');
}

/**
 * Ideas from the residents' notes (free mode). `bugs` links an idea to the
 * bug report of the same problem; `languageLeftOut` adds language wishes.
 */
export function ideasFromNotes(voices: ResidentVoice[], extra: { languageLeftOut?: { reads: string; residents: number }[]; bugs?: { journey: string; step: string }[] } = {}): Idea[] {
  type Group = { c: ReturnType<typeof classify>; voices: Map<number, ResidentVoice>; quote?: string; evidence: Map<string, number>; journey: string; step: string };
  const groups = new Map<string, Group>();
  for (const v of voices) {
    for (const d of v.diary) {
      if (d.ok || !d.step || !d.error) continue;
      const c = classify(d.journey, d.step, d.error, d.status);
      const g: Group = groups.get(c.key) ?? { c, voices: new Map(), evidence: new Map(), journey: d.journey, step: d.step };
      g.voices.set(v.id, v);
      g.quote ??= quoteOf(v.style, c.said);
      const ev = `"${d.journey}" at "${d.step}": ${d.error}`;
      g.evidence.set(ev, (g.evidence.get(ev) ?? 0) + 1);
      groups.set(c.key, g);
    }
  }
  const ideas: Idea[] = [...groups.values()].map((g) => {
    const vs = [...g.voices.values()];
    const bug = extra.bugs?.findIndex((b) => b.journey === g.journey && b.step === g.step) ?? -1;
    return {
      key: g.c.key,
      kind: g.c.kind,
      title: g.c.title,
      wish: g.quote!,
      votes: vs.length,
      names: vs.slice(0, 4).map((v) => v.name),
      who: whoOf(vs),
      evidence: [...g.evidence.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([e, n]) => `${e} (${n}×)`).join('; '),
      source: 'notes' as const,
      bug: bug >= 0 ? bug + 1 : undefined,
      residentIds: vs.map((v) => v.id),
    };
  });
  // People who stopped using the app: what would have kept them.
  const quitters = voices.filter((v) => v.gaveUp);
  if (quitters.length)
    ideas.push({
      key: 'keep|gave-up',
      kind: 'keep',
      title: 'Help people recover after something fails, so they do not give up on the app',
      wish: quoteOf(quitters[0].style, `After it failed ${quitters[0].failed} times I stopped using it. Tell me what went wrong and keep what I had done.`),
      votes: quitters.length,
      names: quitters.slice(0, 4).map((v) => v.name),
      who: whoOf(quitters),
      evidence: `${quitters.length} resident${quitters.length === 1 ? '' : 's'} stopped using the app after repeated failures.`,
      source: 'notes',
      residentIds: quitters.map((v) => v.id),
    });
  for (const l of extra.languageLeftOut ?? [])
    ideas.push({
      key: `language|${l.reads}`,
      kind: 'language',
      title: `Offer the app in ${l.reads}`,
      wish: `"I wanted to use it, but I read ${l.reads} and it is not offered in my language."`,
      votes: l.residents,
      names: [],
      who: `${l.residents} resident${l.residents === 1 ? '' : 's'} who read ${l.reads}`,
      evidence: `${l.residents} residents who would have used the app could not read it.`,
      source: 'notes',
      residentIds: [],
    });
  return rank(ideas);
}

export const rank = (ideas: Idea[]) => ideas.sort((a, b) => b.votes - a.votes || (a.source === b.source ? 0 : a.source === 'notes' ? -1 : 1));

/**
 * The ideas as a brief for the developer's AI assistant: each idea with its
 * votes and evidence, and what to do with them.
 */
export function ideasMarkdown(r: Pick<RunReport, 'run' | 'score'> & { adapter: { ideas?: Idea[]; ideasNote?: string } }): string {
  const ideas = r.adapter.ideas ?? [];
  const out: string[] = [];
  out.push(`# Resident ideas: ${r.run.adapterName}`, '');
  out.push(`What the residents of the town wished ${r.run.adapterName} did, after using it for ${r.run.days} simulated day${r.run.days === 1 ? '' : 's'} (score ${r.score.score}/100). Ranked by how many residents asked for each one.${r.adapter.ideasNote ? ` ${r.adapter.ideasNote}` : ''}`, '');
  out.push('## For your AI assistant', '');
  out.push('Give this file to the AI assistant you build with (Claude Code, Cursor, Copilot, ChatGPT...) and ask:', '');
  out.push('> Read our code. For each idea below, most votes first: say whether it is worth doing, then write a short plan to build it: the files to change, the steps, how to test it, and how big the change is (small, medium, large). Group ideas that share a fix. Start with the top three.', '');
  out.push('After building one, run the same town test again with `--compare-to` to see whether the residents are happier.', '');
  out.push('## Ideas', '');
  ideas.forEach((i, n) => {
    out.push(`### ${n + 1}. ${i.title}`, '');
    out.push(`**${i.votes} resident${i.votes === 1 ? '' : 's'}** asked for this${i.who ? ` (${i.who})` : ''}. ${kindLabel(i.kind)}${i.source === 'ai' ? ', from a resident thinking it through' : ''}.`, '');
    out.push(`> ${i.wish}${i.names[0] ? ` (${i.names[0]})` : ''}`, '');
    if (i.evidence) out.push(`Evidence: ${i.evidence}${i.bug ? ` (bug report ${i.bug} has the exact steps)` : ''}`, '');
  });
  if (!ideas.length) out.push('Nobody got stuck and nobody wished for anything in this run.', '');
  return out.join('\n');
}

/** The "Resident ideas" section of the HTML report. */
export function ideasHtml(ideas: Idea[], note?: string): string {
  if (!ideas.length) return '';
  const max = Math.max(...ideas.map((i) => i.votes));
  const rows = ideas.slice(0, 15).map(
    (i, n) =>
      `<li style="margin:10px 0"><b>${n + 1}. ${esc(i.title)}</b> <span style="display:inline-block;background:#e8eef7;border-radius:10px;padding:0 8px;font-size:12px">${esc(kindLabel(i.kind))}${i.source === 'ai' ? ' · thought through' : ''}</span>` +
      `<div style="display:flex;align-items:center;gap:8px;margin:4px 0"><span style="display:inline-block;height:8px;width:${Math.max(4, Math.round((i.votes / max) * 220))}px;background:#c58b1b;border-radius:4px"></span><span>${i.votes} resident${i.votes === 1 ? '' : 's'}${i.who ? ` (${esc(i.who)})` : ''}</span></div>` +
      `<div style="font-style:italic;color:#444">${esc(i.wish)}${i.names[0] ? ` <span style="font-style:normal;color:#777">(${esc(i.names[0])})</span>` : ''}</div>` +
      (i.evidence ? `<div style="font-size:12px;color:#777">${esc(i.evidence)}${i.bug ? ` · bug report ${i.bug}` : ''}</div>` : '') +
      `</li>`,
  );
  return `<p>What residents wished the app did, most asked first.${note ? ` ${esc(note)}` : ''} All of them, with a brief for your AI assistant to turn each into a plan, are in the <code>.ideas.md</code> file next to this report.</p><ol style="list-style:none;padding:0">${rows.join('')}</ol>`;
}
