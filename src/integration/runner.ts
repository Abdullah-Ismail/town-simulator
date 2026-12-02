import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { World } from '../sim/world';
import type { AdapterContext, AppAdapter } from './adapter';
import { ApiClient } from './http';
import { buildRunReport, runReportHtml, type RunReport } from './report';

export interface RunOptions {
  days: number;
  seed: number;
  url?: string;
  outDir?: string;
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
  const today = new Date();
  const ctx: AdapterContext = {
    world: new World({ seed: opts.seed }),
    client: new ApiClient({ baseUrl: opts.url ?? adapter.defaultUrl, ...adapter.http }),
    options: opts.options ?? {},
    // Sim day 1 starts at midnight tomorrow on the app's calendar.
    baseDate: new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1),
    log,
  };

  await adapter.connect(ctx);
  const plugin = adapter.plugin(ctx);
  ctx.world.installPlugin(plugin);
  const eligible = ctx.world.residents.filter((r) => adapter.isEligible?.(r) ?? true);
  const appUsers = ctx.world.residents.filter((r) => r.apps.includes(plugin.id)).length;
  log(`${adapter.name} at ${ctx.client.baseUrl}: ${eligible.length} residents could use it, ${appUsers} do. Sim day 1 = ${ctx.baseDate.toDateString()}\n`);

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
      baseUrl: ctx.client.baseUrl,
      baseDate: ctx.baseDate.toISOString(),
      residents: ctx.world.residents.length,
      eligible: eligible.length,
      appUsers,
      wallSeconds: (Date.now() - t0) / 1000,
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
