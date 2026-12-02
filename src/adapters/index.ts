import type { AppAdapter } from '../integration/adapter';
import { createEHealthAdapter } from './ehealth';

/**
 * Apps the town can test. Add a new app by creating src/adapters/<id>/ with a
 * factory that returns an AppAdapter, then listing it here.
 * See docs/adapters.md.
 */
export const ADAPTERS: Record<string, () => AppAdapter> = {
  ehealth: createEHealthAdapter,
};
