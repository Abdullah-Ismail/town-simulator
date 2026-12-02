import { hm } from './clock';
import type { Building, BuildingKind, Hours, Point } from './types';

/**
 * The town is a tile grid. Roads (2 tiles wide) run every BLOCK tiles in both
 * directions; the 10x10 squares between them are "blocks" that hold buildings.
 * Residents walk along roads between building entrances.
 */
export const BLOCK = 12;
export const ROAD = 2;
export const BLOCK_COLS = 6;
export const BLOCK_ROWS = 4;
export const MAP_W = BLOCK_COLS * BLOCK + ROAD;
export const MAP_H = BLOCK_ROWS * BLOCK + ROAD;
const LOT = BLOCK - ROAD; // 10

type BlockUse =
  | { kind: 'homes' }
  | { kind: Exclude<BuildingKind, 'home'>; name: string }
  | { kind: 'split'; top: { kind: Exclude<BuildingKind, 'home'>; name: string }; bottom: { kind: Exclude<BuildingKind, 'home'>; name: string } };

const H: BlockUse = { kind: 'homes' };

/** Town layout, one entry per block (rows x cols). */
const LAYOUT: BlockUse[][] = [
  [H, H, { kind: 'park', name: 'Central Park' }, { kind: 'gym', name: 'Pulse Gym' }, H, H],
  [
    H,
    { kind: 'school', name: 'Maple School' },
    { kind: 'office', name: 'Northgate Offices' },
    { kind: 'hospital', name: 'St. Mercy Hospital' },
    { kind: 'clinic', name: 'Eastside Clinic' },
    H,
  ],
  [
    H,
    { kind: 'supermarket', name: 'FreshMart' },
    { kind: 'police', name: 'Police Station' },
    { kind: 'office', name: 'Central Tower' },
    {
      kind: 'split',
      top: { kind: 'office', name: 'Tech Hub' },
      bottom: { kind: 'cafe', name: 'Corner Café' },
    },
    H,
  ],
  [H, { kind: 'cafe', name: 'Bean There Café' }, { kind: 'clinic', name: 'Westside Clinic' }, { kind: 'park', name: 'Lakeside Park' }, H, H],
];

export const OPENING_HOURS: Record<BuildingKind, Hours | 'always'> = {
  home: 'always',
  hospital: 'always',
  police: 'always',
  park: 'always',
  clinic: { start: hm(8), end: hm(20) },
  school: { start: hm(7, 30), end: hm(16, 30) },
  office: { start: hm(7), end: hm(19) },
  gym: { start: hm(6), end: hm(22) },
  supermarket: { start: hm(8), end: hm(21) },
  cafe: { start: hm(7), end: hm(19) },
};

const STREETS_V = ['Oak', 'Elm', 'Birch', 'Cedar', 'Pine', 'Willow', 'Ash'];

export class TownMap {
  readonly width = MAP_W;
  readonly height = MAP_H;
  readonly buildings: Building[] = [];
  private routeCache = new Map<string, Point[]>();

  constructor() {
    this.build();
  }

  isRoad(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return x % BLOCK < ROAD || y % BLOCK < ROAD;
  }

  byKind(kind: BuildingKind): Building[] {
    return this.buildings.filter((b) => b.kind === kind);
  }

  get(id: number): Building {
    return this.buildings[id];
  }

  isOpen(b: Building, minuteOfDay: number): boolean {
    if (b.hours === 'always') return true;
    const { start, end } = b.hours;
    return start <= end ? minuteOfDay >= start && minuteOfDay < end : minuteOfDay >= start || minuteOfDay < end;
  }

  buildingAt(tx: number, ty: number): Building | undefined {
    return this.buildings.find((b) => tx >= b.x && tx < b.x + b.w && ty >= b.y && ty < b.y + b.h);
  }

  center(b: Building): Point {
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }

  /** Road-tile route between two entrances (tile centers), cached. */
  roadRoute(from: Point, to: Point): Point[] {
    const key = `${from.x},${from.y}>${to.x},${to.y}`;
    const cached = this.routeCache.get(key);
    if (cached) return cached;
    const route = this.bfs(from, to);
    this.routeCache.set(key, route);
    return route;
  }

  /** Nearest road tile to a (possibly fractional) position. */
  nearestRoad(p: Point): Point {
    const tx = Math.floor(p.x);
    const ty = Math.floor(p.y);
    if (this.isRoad(tx, ty)) return { x: tx, y: ty };
    for (let r = 1; r < 20; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          if (this.isRoad(tx + dx, ty + dy)) return { x: tx + dx, y: ty + dy };
        }
      }
    }
    return { x: 0, y: 0 };
  }

  private bfs(from: Point, to: Point): Point[] {
    const w = this.width;
    const prev = new Int32Array(w * this.height).fill(-1);
    const start = from.y * w + from.x;
    const goal = to.y * w + to.x;
    prev[start] = start;
    const queue = [start];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur === goal) break;
      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.isRoad(nx, ny)) continue;
        const ni = ny * w + nx;
        if (prev[ni] !== -1) continue;
        prev[ni] = cur;
        queue.push(ni);
      }
    }
    if (prev[goal] === -1) return [from, to];
    const out: Point[] = [];
    for (let cur = goal; cur !== start; cur = prev[cur]) {
      const x = cur % w;
      out.push({ x, y: (cur - x) / w });
    }
    out.push(from);
    out.reverse();
    // Keep only corners so movement is smooth and cheap.
    return simplify(out);
  }

  private add(kind: BuildingKind, name: string, x: number, y: number, w: number, h: number, entrance: Point): void {
    this.buildings.push({
      id: this.buildings.length,
      kind,
      name,
      x,
      y,
      w,
      h,
      entrance,
      hours: OPENING_HOURS[kind],
      outdoor: kind === 'park',
    });
  }

  private build(): void {
    let houseNo = 1;
    for (let r = 0; r < BLOCK_ROWS; r++) {
      for (let c = 0; c < BLOCK_COLS; c++) {
        const x0 = c * BLOCK + ROAD;
        const y0 = r * BLOCK + ROAD;
        const use = LAYOUT[r][c];
        if (use.kind === 'homes') {
          for (let qy = 0; qy < 2; qy++) {
            for (let qx = 0; qx < 2; qx++) {
              const hx = x0 + qx * 5 + (qx === 0 ? 0 : 1);
              const hy = y0 + qy * 5 + (qy === 0 ? 0 : 1);
              const entrance = { x: qx === 0 ? x0 - 1 : x0 + LOT, y: hy + 2 };
              const street = qx === 0 ? STREETS_V[c] : STREETS_V[c + 1];
              this.add('home', `${houseNo++} ${street} St`, hx, hy, 4, 4, entrance);
            }
          }
        } else if (use.kind === 'split') {
          this.add(use.top.kind, use.top.name, x0, y0, LOT, 5, { x: x0 + 5, y: y0 - 1 });
          this.add(use.bottom.kind, use.bottom.name, x0, y0 + 5, LOT, 5, { x: x0 + 5, y: y0 + LOT });
        } else {
          this.add(use.kind, use.name, x0, y0, LOT, LOT, { x: x0 + 5, y: y0 + LOT });
        }
      }
    }
  }
}

function simplify(points: Point[]): Point[] {
  if (points.length <= 2) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = out[out.length - 1];
    const b = points[i];
    const c = points[i + 1];
    const collinear = (b.x - a.x) * (c.y - b.y) === (b.y - a.y) * (c.x - b.x);
    if (!collinear) out.push(b);
  }
  out.push(points[points.length - 1]);
  return out;
}
