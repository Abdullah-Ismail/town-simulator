import type { World } from './sim/world';
import { HeatField } from './ui/heat';
import type { ReplayPlayer } from './ui/replayPlayer';

export type Selection = { kind: 'resident'; id: number } | { kind: 'building'; id: number } | null;

/** Shared UI state between the Phaser scene and the HTML panel. */
export class SimController {
  speed = 15; // sim minutes per real second
  selected: Selection = null;
  follow = false;
  /** Speech bubbles over residents with something notable to say (the selected one always has one). */
  bubbles = true;
  /** Colour the map by where people have been over about the last day. */
  showHeat = false;
  readonly heat: HeatField;
  /** Set when playing back a recorded run instead of simulating live. */
  replay?: ReplayPlayer;
  private tickListeners = new Set<() => void>();
  private selectListeners = new Set<() => void>();

  constructor(readonly world: World) {
    this.heat = new HeatField(world);
  }

  /** Move time on by one frame: simulate live, or play the recording. */
  step(dtSec: number): void {
    if (this.speed <= 0) return;
    if (this.replay) this.replay.advance(dtSec * this.speed);
    else this.world.advance(dtSec * this.speed);
  }

  select(s: Selection): void {
    this.selected = s;
    if (!s || s.kind !== 'resident') this.follow = false;
    for (const l of this.selectListeners) l();
  }

  onSelect(l: () => void): void {
    this.selectListeners.add(l);
  }

  onTick(l: () => void): void {
    this.tickListeners.add(l);
  }

  tick(): void {
    for (const l of this.tickListeners) l();
  }
}
