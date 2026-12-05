import type { AppPlugin } from '../sim/plugins/plugin';
import type { World } from '../sim/world';
import type { ApiClient } from './http';
import type { ActiveStress, Scenario } from './scenarios';

/**
 * An adapter connects one real app under test to the town.
 *
 * The town's `AppPlugin` interface (src/sim/plugins/plugin.ts) says how an app
 * reacts to residents. An adapter adds what a *real* app needs around that:
 * connecting to it, linking residents to accounts, waiting for its network
 * calls, and reporting results. Each app gets its own folder under
 * src/adapters/ and is listed in src/adapters/index.ts.
 *
 * Lifecycle, driven by `runAdapter` (src/integration/runner.ts):
 *   1. `connect(ctx)`  check the app is reachable, load what it needs
 *   2. `plugin(ctx)`   return the AppPlugin; the runner installs it on the world
 *   3. each sim hour   world.advance(60), then `await flush()`
 *   4. `report(ctx)`   app-specific findings and HTML sections
 */
export interface AdapterContext {
  world: World;
  /** Shared HTTP client; its call log feeds the generic "App health" section. */
  client: ApiClient;
  /** Command-line options (`--name value`), for adapter-specific settings. */
  options: Record<string, string>;
  /** Real-world time of sim minute 0, for apps that work with real dates. */
  baseDate: Date;
  /**
   * True when the run was started with --strict-order: adapters should send
   * requests one at a time in a fixed order so a rerun hits the app in exactly
   * the same sequence (see TaskQueue concurrency).
   */
  strictOrder: boolean;
  /** Active stress scenarios (--scenario), if any. Journey tests use `stress.load()` to change how often residents act. */
  stress?: ActiveStress;
  log: (line: string) => void;
}

/** One thing users try to do with the app, and how often it worked. Feeds the run score. */
export interface TaskResult {
  /** Plain name, e.g. "Checkout" or "Book an appointment". */
  name: string;
  /** Times residents tried it (leave out tries skipped on purpose). */
  tried: number;
  /** Times it worked. */
  finished: number;
  /** Step where most failed tries stopped, if known. */
  stuckAt?: string;
  /** Most common error, if known. */
  topError?: string;
  /** Every place it failed, if known (step, times, most common error); shown as separate problems. */
  failures?: { step: string; count: number; error: string }[];
}

export interface AdapterReport {
  /** Plain-language findings shown first. */
  findings: string[];
  /** What users tried to do and how often it worked; the run score is built from these. */
  tasks?: TaskResult[];
  /** Each try's outcome and sim minute, for comparing a stress window with the rest of the run. */
  timeline?: { at: number; ok: boolean }[];
  /** Extra HTML sections (already escaped). */
  sections: { title: string; html: string }[];
  /** Raw data saved in the JSON output. */
  data: unknown;
}

export interface AppAdapter {
  id: string;
  name: string;
  description: string;
  /** Default base URL of the app under test. */
  defaultUrl: string;
  /** HTTP client settings (session cookie name, login path...). */
  http?: Omit<ConstructorParameters<typeof ApiClient>[0], 'baseUrl'>;
  /** Town profile id to run with unless `--profile` says otherwise (see src/sim/profiles). */
  defaultProfile?: string;
  /** Show the "app users vs. non-users" health comparison (default true). Turn off for apps that are not about health. */
  healthOutcomes?: boolean;
  /** Extra stress scenarios this app's test defines, usable with --scenario (see scenarios.ts). */
  scenarios?: Scenario[];
  /** Longest run the adapter supports, in sim days. */
  maxDays?: number;
  connect(ctx: AdapterContext): Promise<void>;
  plugin(ctx: AdapterContext): AppPlugin;
  /** Wait for queued network work. */
  flush(): Promise<void>;
  /** Residents who could use the app at all (e.g. old enough for an account). Used to compare users with non-users. */
  isEligible?(resident: Readonly<import('../sim/types').Resident>): boolean;
  /** One short status line for the end of each sim day. */
  dailyStatus?(ctx: AdapterContext): string;
  /** Called before the first and after the last sim hour, e.g. to snapshot app totals. */
  beforeRun?(ctx: AdapterContext): Promise<void>;
  afterRun?(ctx: AdapterContext): Promise<void>;
  /** Free what the adapter holds (e.g. a browser). Called once the run ends, also after an error. */
  close?(): Promise<void>;
  report(ctx: AdapterContext): AdapterReport;
}
