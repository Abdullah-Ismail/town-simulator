import type { KeyMoment } from '../behavior/brain';
import type { SimEvent, TimedEvent } from '../events';
import type { Rng } from '../rng';
import type { Resident } from '../types';

/** What an app tells a resident at a key moment. */
export interface AppAdvice {
  appId: string;
  recommend?: 'hospital' | 'clinic' | 'rest' | 'none';
  message: string;
}

/** The surface a plug-in app gets. Residents are read-only to apps. */
export interface PluginAPI {
  readonly now: number;
  readonly rng: Rng;
  residents(): readonly Readonly<Resident>[];
  resident(id: number): Readonly<Resident> | undefined;
  emit(event: SimEvent): void;
}

/**
 * An external app that residents can "use", e.g. an e-health app under test.
 *
 * - `adoption` decides which residents install it (called once per resident).
 * - `onKeyMoment` is called when a resident who uses the app hits a key moment
 *   (like feeling sick) and may return advice that the brain takes into account.
 * - `onEvent` / `onHour` let the app observe the town, e.g. to collect metrics.
 */
export interface AppPlugin {
  id: string;
  name: string;
  description?: string;
  adoption(resident: Readonly<Resident>, rng: Rng): boolean;
  onKeyMoment?(resident: Readonly<Resident>, moment: KeyMoment, api: PluginAPI): AppAdvice | void;
  onEvent?(event: TimedEvent, api: PluginAPI): void;
  onHour?(api: PluginAPI): void;
}

export class PluginRegistry {
  readonly plugins: AppPlugin[] = [];

  register(plugin: AppPlugin): void {
    if (this.plugins.some((p) => p.id === plugin.id)) throw new Error(`Plugin ${plugin.id} already registered`);
    this.plugins.push(plugin);
  }

  get(id: string): AppPlugin | undefined {
    return this.plugins.find((p) => p.id === id);
  }
}
