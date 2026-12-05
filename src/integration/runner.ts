import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { World } from '../sim/world';
import type { AdapterContext, AppAdapter } from './adapter';
import { ApiClient } from './http';
import { buildRunReport, runReportHtml, type RunReport } from './report';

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
  const parts = ['npm run bridge --', opts.adapterFile ? `--adapter-file "${opts.adapterFile}"` : `--adapter ${adapter.id}`];
  parts.push(`--days ${opts.days}`, `--seed ${opts.seed}`, `--start ${localDate(baseDate)}`);
  if (opts.profile) parts.push(`--profile ${opts.profile}`);
  if (opts.url) parts.push(`--url ${opts.url}`);
  if (opts.strictOrder) parts.push('--strict-order');
  for (const [k, v] of Object.entries(opts.options ?? {})) parts.push(v === 'true' ? `--${k}` : `--${k} ${/\s/.test(v) ? `"${v}"` : v}`);
  return parts.join(' ');
}

export interface RunOptions {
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
  const world = new World({
    seed: opts.seed,
    profile: opts.profile ?? adapter.defaultProfile,
    startWeekday: (baseDate.getDay() + 6) % 7,
    startMonth: baseDate.getMonth(),
    startDayOfMonth: Math.min(28, baseDate.getDate()),
  });
  const ctx: AdapterContext = {
    world,
    client: new ApiClient({ baseUrl: opts.url ?? adapter.defaultUrl, ...adapter.http }),
    options: opts.options ?? {},
    baseDate,
    strictOrder: opts.strictOrder ?? false,
    log,
  };

  await adapter.connect(ctx);
  const plugin = adapter.plugin(ctx);
  ctx.world.installPlugin(plugin);
  const eligible = ctx.world.residents.filter((r) => adapter.isEligible?.(r) ?? true);
  const appUsers = ctx.world.residents.filter((r) => r.apps.includes(plugin.id)).length;
  log(`${adapter.name} at ${ctx.client.baseUrl}: ${eligible.length} residents could use it, ${appUsers} do. Sim day 1 = ${ctx.baseDate.toDateString()}`);
  log(`Town profile: ${world.profile.name}\n`);

  await adapter.beforeRun?.(ctx);
  for (let d = 0; d < opts.days; d++) {
    for (let h = 0; h < 24; h++) {
      ctx.world.advance(60);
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
      healthOutcomes: adapter.healthOutcomes ?? true,
    },
    calls: ctx.client.calls,
    events: ctx.world.bus.history,
    eligible,
    appId: plugin.id,
    adapter: adapter.report(ctx),
  });

  const outDir = opts.outDir ?? 'results';
  mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `${adapter.id}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
  writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
  writeFileSync(`${base}.html`, runReportHtml(report));
  return { report, files: [`${base}.html`, `${base}.json`] };
}
