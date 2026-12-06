import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { World } from '../sim/world';
import type { AdapterContext, AppAdapter } from './adapter';
import { ApiClient } from './http';
import { Rng } from '../sim/rng';
import { activeStress } from './scenarios';
import { FRAME_MINUTES, ReplayRecorder } from './replay';
import { buildRunReport, runReportHtml, type RunReport } from './report';
import { bugsMarkdown, shotName } from './bugs';
import { ideasMarkdown } from './ideas';
import { thinkIdeas, type Think } from './ideasAi';

/** YYYY-MM-DD in local time. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Midnight (local) of `start` (YYYY-MM-DD), or of tomorrow when not given. */
export function startDate(start?: string, now = new Date()): Date {
  if (!start) return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(NaN);
  if (!m || Number.isNaN(d.getTime()) || localDate(d) !== start) throw new Error(`--start must be a date like 2027-01-04 (got "${start}").`);
  return d;
}

/** The bridge command that repeats this run: same app, seed, days, profile and start date. */
export function repeatCommand(adapter: AppAdapter, opts: RunOptions, baseDate: Date): string {
  const parts =
    opts.via === 'cli' && opts.adapterFile
      ? ['npx town-tester run', `"${opts.adapterFile.replace(/\\/g, '/')}"`]
      : ['npm run bridge --', opts.adapterFile ? `--adapter-file "${opts.adapterFile}"` : `--adapter ${adapter.id}`];
  parts.push(`--days ${opts.days}`, `--seed ${opts.seed}`, `--start ${localDate(baseDate)}`);
  if (opts.profile) parts.push(`--profile ${opts.profile}`);
  if (opts.url) parts.push(`--url ${opts.url}`);
  if (opts.strictOrder) parts.push('--strict-order');
  if (opts.scenario) parts.push(`--scenario ${opts.scenario}`);
  if (opts.scenario && opts.stressDay) parts.push(`--stress-day ${opts.stressDay}`);
  for (const [k, v] of Object.entries(opts.options ?? {})) parts.push(v === 'true' ? `--${k}` : `--${k} ${/\s/.test(v) ? `"${v}"` : v}`);
  return parts.join(' ');
}

export interface RunOptions {
  /** Resident ideas: from their notes (default, free), also thought through with Claude ('ai', needs a key), or 'off'. */
  ideas?: 'notes' | 'ai' | 'off';
  /** Claude model for --ideas ai. */
  ideasModel?: string;
  /** How many residents think it through with --ideas ai (default 6). */
  ideasResidents?: number;
  /** Replace the Claude call (tests). */
  think?: Think;
  /** Started from the town-tester command: "repeat this run" then uses it. */
  via?: 'cli' | 'bridge';
  days: number;
  seed: number;
  /** Town profile id; defaults to the adapter's, then 'generic'. */
  profile?: string;
  url?: string;
  /**
   * Day 1 on the app's calendar, as YYYY-MM-DD. Default: tomorrow. Pass the
   * same date (with the same seed) to repeat a run exactly; the town's
   * weekday, month and season follow this date.
   */
  start?: string;
  /** Send residents' requests one at a time, in a fixed order (slower, fully repeatable). */
  strictOrder?: boolean;
  /** Stress scenarios, comma-separated ids (see scenarios.ts), e.g. "rush,bad-internet". */
  scenario?: string;
  /** Day the stress happens on (default 2, or 1 for a one-day run). */
  stressDay?: number;
  outDir?: string;
  /** Path of the adapter file, when it came from --adapter-file (for the repeat command). */
  adapterFile?: string;
  /** Adapter-specific `--name value` options. */
  options?: Record<string, string>;
  log?: (line: string) => void;
}

/**
 * Run the town headless against a live app through its adapter, in lockstep:
 * one sim hour, then wait for the app to answer everything residents asked.
 * Writes <outDir>/<adapter>-<time>.json and .html and returns the report.
 */
export async function runAdapter(adapter: AppAdapter, opts: RunOptions): Promise<{ report: RunReport; files: string[] }> {
  const log = opts.log ?? ((l: string) => console.log(l));
  if (adapter.maxDays && opts.days > adapter.maxDays) throw new Error(`${adapter.name} supports runs of up to ${adapter.maxDays} sim days.`);
  const t0 = Date.now();
  // Sim day 1 starts at midnight on the start date (default tomorrow) on the
  // app's calendar. The town uses the same weekday and month, so weekends,
  // clinic days and seasons line up.
  const baseDate = startDate(opts.start);
  const worldOptions = {
    seed: opts.seed,
    profile: opts.profile ?? adapter.defaultProfile ?? 'generic',
    population: 100,
    startWeekday: (baseDate.getDay() + 6) % 7,
    startMonth: baseDate.getMonth(),
    startDayOfMonth: Math.min(28, baseDate.getDate()),
  };
  const world = new World(worldOptions);
  const recorder = new ReplayRecorder();
  const ctx: AdapterContext = {
    world,
    client: new ApiClient({ baseUrl: opts.url ?? adapter.defaultUrl, ...adapter.http }),
    options: opts.options ?? {},
    baseDate,
    strictOrder: opts.strictOrder ?? false,
    stress: activeStress(opts.scenario, opts.days, opts.stressDay, adapter.scenarios),
    log,
  };
  ctx.client.clock = () => world.clock.minute;
  const network = ctx.stress?.scenarios.find((s) => s.network)?.network;
  if (network) {
    ctx.client.network = network;
    ctx.client.networkRng = new Rng(opts.seed * 7919 + 17);
  }

  try {
    await adapter.connect(ctx);
    const plugin = adapter.plugin(ctx);
    ctx.world.installPlugin(plugin);
    const eligible = ctx.world.residents.filter((r) => adapter.isEligible?.(r) ?? true);
    const appUsers = ctx.world.residents.filter((r) => r.apps.includes(plugin.id)).length;
    log(`${adapter.name} at ${ctx.client.baseUrl}: ${eligible.length} residents could use it, ${appUsers} do. Sim day 1 = ${ctx.baseDate.toDateString()}`);
    log(`Town profile: ${world.profile.name}`);
    for (const line of ctx.stress?.describe() ?? []) log(`Stress: ${line}`);
    log('');

    await adapter.beforeRun?.(ctx);
    recorder.record(world);
    for (let d = 0; d < opts.days; d++) {
      for (let h = 0; h < 24; h++) {
        // Same as advance(60), in steps so the replay gets a frame every 10 minutes.
        for (let m = 0; m < 60; m += FRAME_MINUTES) {
          ctx.world.advance(FRAME_MINUTES);
          recorder.record(world);
        }
        await adapter.flush();
      }
      const snap = ctx.world.history[ctx.world.history.length - 1];
      const failed = ctx.client.calls.filter((c) => !c.ok).length;
      log(
        `day ${String(d + 1).padStart(2)}  ill ${String(snap.ill).padStart(3)}  hospital ${snap.hospitalized}  ` +
          `api ${ctx.client.calls.length} (${failed} failed)${adapter.dailyStatus ? '  ' + adapter.dailyStatus(ctx) : ''}`,
      );
    }
    await adapter.afterRun?.(ctx);

    const report = buildRunReport({
      run: {
        adapter: adapter.id,
        adapterName: adapter.name,
        days: opts.days,
        seed: opts.seed,
        profile: world.profile.id,
        profileName: world.profile.name,
        baseUrl: ctx.client.baseUrl,
        baseDate: ctx.baseDate.toISOString(),
        residents: ctx.world.residents.length,
        eligible: eligible.length,
        appUsers,
        wallSeconds: (Date.now() - t0) / 1000,
        start: localDate(baseDate),
        strictOrder: ctx.strictOrder,
        repeatCommand: repeatCommand(adapter, opts, baseDate),
        scenarios: ctx.stress?.describe(),
        healthOutcomes: adapter.healthOutcomes ?? true,
      },
      calls: ctx.client.calls,
      events: ctx.world.bus.history,
      eligible,
      appId: plugin.id,
      adapter: adapter.report(ctx),
      stress: ctx.stress,
    });

    // Smart resident ideas: a few residents think the app through with Claude (needs a key; free ideas stay otherwise).
    if (opts.ideas === 'ai' && report.adapter.ideas && report.adapter.voices?.length) {
      try {
        const smart = await thinkIdeas(report.adapter.voices, report.adapter.ideas, {
          model: opts.ideasModel,
          residents: opts.ideasResidents,
          think: opts.think,
          app: { name: adapter.name, description: adapter.description, journeys: (report.adapter.tasks ?? []).map((t) => t.name) },
        });
        report.adapter.ideas = smart.ideas;
        report.adapter.ideasNote = `${report.adapter.ideasNote ?? ''} ${smart.note}`.trim();
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        report.adapter.ideasNote = `${report.adapter.ideasNote ?? ''} Residents could not think it through with Claude (${/api.?key|auth|credential|401/i.test(why) ? 'no Claude API key: set ANTHROPIC_API_KEY or run "ant auth login"' : why}), so these are the free ideas only.`.trim();
        log(`Resident ideas with AI skipped: ${why}`);
      }
    }
    if (opts.ideas === 'off') delete report.adapter.ideas;

    const outDir = opts.outDir ?? 'results';
    mkdirSync(outDir, { recursive: true });
    const base = join(outDir, `${adapter.id}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
    writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
    writeFileSync(`${base}.html`, runReportHtml(report));
    const replay = recorder.build(world, { ...worldOptions, population: world.residents.length }, {
      adapterName: adapter.name,
      days: opts.days,
      start: report.run.start,
      score: report.score.score,
      grade: report.score.grade,
      scenarios: report.run.scenarios,
      repeatCommand: report.run.repeatCommand,
    });
    writeFileSync(`${base}.replay.json`, JSON.stringify(replay));
    const files = [`${base}.html`, `${base}.json`, `${base}.replay.json`];
    // Issue-ready bug reports, with each screenshot saved as its own file.
    const bugs = report.adapter.bugs ?? [];
    if (report.adapter.ideas?.length) {
      writeFileSync(`${base}.ideas.md`, ideasMarkdown(report));
      files.push(`${base}.ideas.md`);
    }
    if (bugs.length) {
      const images = bugs.map((b, i) => {
        if (!b.screenshot?.startsWith('data:image/jpeg;base64,')) return undefined;
        const file = shotName(base, i);
        writeFileSync(file, Buffer.from(b.screenshot.slice('data:image/jpeg;base64,'.length), 'base64'));
        return basename(file);
      });
      writeFileSync(`${base}.bugs.md`, bugsMarkdown(report, images));
      files.push(`${base}.bugs.md`);
    }
    return { report, files };
  } finally {
    await adapter.close?.();
  }
}
