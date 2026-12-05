import type { World } from '../sim/world';

/**
 * Where people spend their time: a fading count of residents per map cell
 * (2×2 tiles), sampled every 10 sim minutes. Older presence fades with a
 * half-life of about 12 sim hours, so the map shows roughly the last day.
 */
export const HEAT_CELL = 2;
const SAMPLE_MINUTES = 10;
const DECAY = Math.pow(0.5, SAMPLE_MINUTES / (12 * 60));

export class HeatField {
  readonly cols: number;
  readonly rows: number;
  readonly values: Float32Array;
  max = 0;
  private lastSample = -Infinity;

  constructor(private readonly world: World) {
    this.cols = Math.ceil(world.map.width / HEAT_CELL);
    this.rows = Math.ceil(world.map.height / HEAT_CELL);
    this.values = new Float32Array(this.cols * this.rows);
  }

  /** Catch up on samples since the last call (call every frame). Returns true if it changed. */
  update(): boolean {
    const now = this.world.clock.minute;
    if (now < this.lastSample) {
      // Time went backwards (a replay was rewound): start again from here.
      this.values.fill(0);
      this.lastSample = -Infinity;
    }
    if (now - this.lastSample < SAMPLE_MINUTES) return false;
    // After a big jump only one sample is taken; the field still fades as if time had passed.
    const steps = Number.isFinite(this.lastSample) ? Math.min(200, Math.floor((now - this.lastSample) / SAMPLE_MINUTES)) : 1;
    this.lastSample = now;
    const fade = Math.pow(DECAY, steps);
    let max = 0;
    for (let i = 0; i < this.values.length; i++) this.values[i] *= fade;
    for (const r of this.world.residents) {
      const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(r.pos.x / HEAT_CELL)));
      const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(r.pos.y / HEAT_CELL)));
      this.values[cy * this.cols + cx] += 1;
    }
    for (const v of this.values) if (v > max) max = v;
    this.max = max;
    return true;
  }

  /** 0..1 for a cell, square-root scaled so quieter places still show. */
  level(cx: number, cy: number): number {
    return this.max > 0 ? Math.sqrt(this.values[cy * this.cols + cx] / this.max) : 0;
  }
}
