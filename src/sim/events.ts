import type { DiseaseId } from './types';

/**
 * Everything notable that happens in the town is emitted as a SimEvent.
 * The UI log, stats and (later) the results dashboard and plug-in apps all
 * consume this one stream, so new consumers never need to touch the sim core.
 */
export type SimEvent =
  | { type: 'day.started'; day: number }
  | { type: 'illness.contracted'; residentId: number; disease: DiseaseId; source: 'contact' | 'background' | 'activity' }
  | { type: 'illness.symptoms'; residentId: number; disease: DiseaseId; severity: number }
  | { type: 'illness.worsened'; residentId: number; disease: DiseaseId; severity: number }
  | { type: 'illness.recovered'; residentId: number; disease: DiseaseId }
  | { type: 'care.decision'; residentId: number; action: string; reason: string; brain: string }
  | { type: 'clinic.visit'; residentId: number; clinicId: number; staffed: boolean }
  | { type: 'hospital.admitted'; residentId: number; disease: DiseaseId; severity: number }
  | { type: 'hospital.discharged'; residentId: number }
  | { type: 'app.used'; residentId: number; appId: string; detail: string }
  /** A resident tried something in an app and it did not work (journey tests emit these). */
  | { type: 'app.failed'; residentId: number; appId: string; detail: string }
  | { type: 'custom'; source: string; message: string; data?: unknown };

export type TimedEvent = SimEvent & { time: number };

type Listener = (e: TimedEvent) => void;

export class EventBus {
  private listeners = new Set<Listener>();
  /** Full history, kept for export / dashboard. */
  readonly history: TimedEvent[] = [];
  private readonly maxHistory: number;

  constructor(maxHistory = 50000) {
    this.maxHistory = maxHistory;
  }

  emit(e: SimEvent, time: number): void {
    const timed = { ...e, time } as TimedEvent;
    this.history.push(timed);
    if (this.history.length > this.maxHistory) this.history.splice(0, this.history.length - this.maxHistory);
    for (const l of this.listeners) l(timed);
  }

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
