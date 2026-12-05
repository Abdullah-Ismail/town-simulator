import Phaser from 'phaser';
import { hash01 } from '../sim/rng';
import type { Building, BuildingKind, Resident } from '../sim/types';
import type { SimController } from '../controller';
import { HEAT_CELL } from '../ui/heat';
import { notableNow, thoughtOf } from '../ui/thoughts';
import { Bubbles, type BubbleSpec } from './bubbles';
import { AGE_COLORS, BUILDING_COLORS, ROOFS } from './palette';

/**
 * The town in 2.5D (isometric), like a city-builder game: buildings have
 * height, walls in light and shade, roofs, windows that light up at night,
 * trees, and residents walking the streets in front of and behind them.
 *
 * Same sim, same controls as the flat view (TownScene); `?view=flat` in the
 * address switches back. All state lives in the sim World.
 */

/** Half the width and half the height of one tile's diamond, in pixels. */
const HW = 16;
const HH = 8;

const WALL_HEIGHT: Record<BuildingKind, number> = {
  home: 16,
  hospital: 64,
  clinic: 30,
  police: 34,
  school: 30,
  office: 80,
  park: 0,
  gym: 28,
  supermarket: 24,
  cafe: 18,
};

type P3 = [number, number, number];

/** Tile coordinates (x, y) and height z in pixels → screen position. */
export function iso(x: number, y: number, z = 0): { x: number; y: number } {
  return { x: (x - y) * HW, y: (x + y) * HH - z };
}

/** Screen position on the ground → tile coordinates. */
export function unIso(sx: number, sy: number): { x: number; y: number } {
  const a = sx / HW;
  const b = sy / HH;
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

const shade = (c: number, f: number) => {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * f));
  const b = Math.min(255, Math.round((c & 255) * f));
  return (r << 16) | (g << 8) | b;
};

interface BuildingView {
  b: Building;
  depth: number;
  /** Screen outline, for clicks. */
  outline: Phaser.Geom.Polygon;
  lit: Phaser.GameObjects.Graphics;
  top: number;
  /** Screen point above the roof, for bubbles of people inside. */
  roof: { x: number; y: number };
}

export class IsoScene extends Phaser.Scene {
  private ctl!: SimController;
  private views: BuildingView[] = [];
  private labels: Phaser.GameObjects.Text[] = [];
  /** Name label per public building, to show how many people are inside. */
  private named = new Map<number, { text: Phaser.GameObjects.Text; count: number }>();
  private people = new Map<number, Phaser.GameObjects.Graphics>();
  private night!: Phaser.GameObjects.Rectangle;
  private selection!: Phaser.GameObjects.Graphics;
  private dragStart: { x: number; y: number; sx: number; sy: number } | null = null;
  private dragged = false;
  private bubbles!: Bubbles;
  private heatGfx!: Phaser.GameObjects.Graphics;
  private heatShown = false;

  constructor() {
    super('iso');
  }

  init(data: { ctl: SimController }): void {
    this.ctl = data.ctl;
  }

  create(): void {
    const map = this.ctl.world.map;
    this.cameras.main.setBackgroundColor('#1b2430');
    this.drawGround();
    // Buildings far to near; centre-sum order works for this grid of separate blocks.
    const sorted = [...map.buildings].sort((a, b) => a.x + a.w / 2 + a.y + a.h / 2 - (b.x + b.w / 2 + b.y + b.h / 2));
    sorted.forEach((b, i) => this.views.push(this.drawBuilding(b, 10 + i * 2)));
    this.selection = this.add.graphics().setDepth(19_000);
    this.bubbles = new Bubbles(this);
    this.heatGfx = this.add.graphics().setDepth(17_500);
    // Fixed to the screen and far larger than it, so zooming never uncovers an edge.
    this.night = this.add.rectangle(-50_000, -50_000, 100_000, 100_000, 0x0b1a3a, 0).setOrigin(0, 0).setScrollFactor(0).setDepth(20_000);

    const cam = this.cameras.main;
    const left = iso(0, map.height).x;
    const right = iso(map.width, 0).x;
    const bottom = iso(map.width, map.height).y;
    cam.setBounds(left - 400, -500, right - left + 800, bottom + 1000);
    this.fit();
    this.scale.on('resize', () => this.fit());

    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const before = cam.getWorldPoint(p.x, p.y);
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 0.25, 4));
      const after = cam.getWorldPoint(p.x, p.y);
      cam.scrollX += before.x - after.x;
      cam.scrollY += before.y - after.y;
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.dragStart = { x: p.x, y: p.y, sx: cam.scrollX, sy: cam.scrollY };
      this.dragged = false;
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.dragStart || !p.isDown) return;
      const dx = p.x - this.dragStart.x;
      const dy = p.y - this.dragStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) this.dragged = true;
      if (this.dragged) {
        this.ctl.follow = false;
        cam.scrollX = this.dragStart.sx - dx / cam.zoom;
        cam.scrollY = this.dragStart.sy - dy / cam.zoom;
      }
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (!this.dragged) this.pick(p);
      this.dragStart = null;
    });
  }

  fit(): void {
    const map = this.ctl.world.map;
    const cam = this.cameras.main;
    const w = iso(map.width, 0).x - iso(0, map.height).x;
    const h = iso(map.width, map.height).y + 80;
    cam.setZoom(Math.min(this.scale.width / w, this.scale.height / h) * 0.96);
    const c = iso(map.width / 2, map.height / 2);
    cam.centerOn(c.x, c.y - 30);
  }

  update(_time: number, delta: number): void {
    const dtSec = Math.min(delta, 100) / 1000;
    if (this.ctl.speed > 0) this.ctl.world.advance(dtSec * this.ctl.speed);
    this.drawDynamic();
    this.ctl.tick();
  }

  // ------------------------------------------------------------- drawing

  private poly(g: Phaser.GameObjects.Graphics, pts: P3[], fill: number, alpha = 1): void {
    g.fillStyle(fill, alpha);
    g.fillPoints(
      pts.map(([x, y, z]) => {
        const p = iso(x, y, z);
        return new Phaser.Math.Vector2(p.x, p.y);
      }),
      true,
    );
  }

  private drawGround(): void {
    const map = this.ctl.world.map;
    const g = this.add.graphics().setDepth(0);
    const W = map.width;
    const H = map.height;
    // Grass, with a dark edge so the town floats on the background.
    this.poly(g, [[0, 0, -10], [W, 0, -10], [W, H, -10], [0, H, -10]], 0x3e5c3a);
    this.poly(g, [[W, 0, 0], [W, H, 0], [W, H, -10], [W, 0, -10]], 0x31482d);
    this.poly(g, [[0, H, 0], [W, H, 0], [W, H, -10], [0, H, -10]], 0x3a5536);
    this.poly(g, [[0, 0, 0], [W, 0, 0], [W, H, 0], [0, H, 0]], 0x7fb069);
    for (let i = 0; i < 1400; i++) {
      const p = iso(hash01(i, 1) * W, hash01(i, 2) * H);
      g.fillStyle(0x6c9a57, 0.7).fillRect(p.x, p.y, 2, 1);
    }
    // Roads, then lane markings and pavement edges.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map.isRoad(x, y)) this.poly(g, [[x, y, 0], [x + 1, y, 0], [x + 1, y + 1, 0], [x, y + 1, 0]], 0x4a5059);
    for (let k = 0; k * 12 < W; k++) {
      const x = k * 12 + 1;
      for (let y = 0; y < H; y++) if (y % 12 >= 2 && y % 2 === 0) this.poly(g, [[x - 0.05, y + 0.2, 0], [x + 0.05, y + 0.2, 0], [x + 0.05, y + 0.8, 0], [x - 0.05, y + 0.8, 0]], 0xe8e8e8, 0.7);
    }
    for (let k = 0; k * 12 < H; k++) {
      const y = k * 12 + 1;
      for (let x = 0; x < W; x++) if (x % 12 >= 2 && x % 2 === 0) this.poly(g, [[x + 0.2, y - 0.05, 0], [x + 0.8, y - 0.05, 0], [x + 0.8, y + 0.05, 0], [x + 0.2, y + 0.05, 0]], 0xe8e8e8, 0.7);
    }
  }

  private drawBuilding(b: Building, depth: number): BuildingView {
    const g = this.add.graphics().setDepth(depth);
    const lit = this.add.graphics().setDepth(depth + 1).setAlpha(0);
    const c = BUILDING_COLORS[b.kind];
    const x0 = b.x;
    const y0 = b.y;
    const x1 = b.x + b.w;
    const y1 = b.y + b.h;

    if (b.kind === 'park') {
      this.drawPark(g, b);
      const top = iso(x0, y0).y;
      const c2 = iso(x0 + b.w / 2, y0 + b.h - 1.5);
      this.labels.push(
        this.add
          .text(c2.x, c2.y, b.name, { fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#ffffff', fontStyle: 'bold' })
          .setOrigin(0.5, 1)
          .setStroke('#1b2430', 4)
          .setResolution(3)
          .setDepth(18_000),
      );
      return { b, depth, outline: this.outline(x0, y0, x1, y1, 0), lit, top, roof: iso(x0 + b.w / 2, y0 + b.h / 2, 30) };
    }

    // Plot (yard for homes, pavement for the rest), then the box inset from it.
    const inset = b.kind === 'home' ? 0.35 : 0.15;
    this.poly(g, [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]], b.kind === 'home' ? 0x8cc084 : 0xb9b4a6);
    const bx0 = x0 + inset;
    const by0 = y0 + inset;
    const bx1 = x1 - inset;
    const by1 = y1 - inset;
    let Z = WALL_HEIGHT[b.kind];
    if (b.kind === 'home') Z += hash01(b.id, 9) < 0.35 ? 12 : 0; // some homes have two storeys
    if (b.kind === 'office' && /tower/i.test(b.name)) Z = 120;
    const wallColor = b.kind === 'home' ? 0xe9d8a6 : c.fill;

    // Shadow to the north-east of the box.
    const s = Z / 40;
    this.poly(g, [[bx1, by0, 0], [bx1 + s, by0 - s * 0.2, 0], [bx1 + s, by1 - s * 0.2, 0], [bx1, by1, 0]], 0x000000, 0.18);
    // Walls: left (south) face in shade, right (east) face in half light.
    this.poly(g, [[bx0, by1, 0], [bx1, by1, 0], [bx1, by1, Z], [bx0, by1, Z]], shade(wallColor, 0.78));
    this.poly(g, [[bx1, by0, 0], [bx1, by1, 0], [bx1, by1, Z], [bx1, by0, Z]], shade(wallColor, 0.92));
    this.drawWindows(g, lit, b, bx0, by0, bx1, by1, Z);
    // Door on the side facing the entrance.
    this.drawDoor(g, b, bx0, by0, bx1, by1);

    if (b.kind === 'home') {
      this.drawPitchedRoof(g, b, bx0, by0, bx1, by1, Z);
    } else {
      // Flat roof with a parapet.
      this.poly(g, [[bx0, by0, Z], [bx1, by0, Z], [bx1, by1, Z], [bx0, by1, Z]], shade(c.fill, 1.08));
      const e = 0.18;
      this.poly(g, [[bx0 + e, by0 + e, Z], [bx1 - e, by0 + e, Z], [bx1 - e, by1 - e, Z], [bx0 + e, by1 - e, Z]], shade(c.fill, 0.96));
      this.drawRoofDetail(g, b, bx0, by0, bx1, by1, Z);
    }

    const top = iso(x0, y0, Z).y;
    const label = iso((bx0 + bx1) / 2, (by0 + by1) / 2, Z + (b.kind === 'home' ? 30 : 8));
    if (b.kind !== 'home') {
      const text = this.add
        .text(label.x, label.y, b.name, { fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#ffffff', fontStyle: 'bold' })
        .setOrigin(0.5, 1)
        .setStroke('#1b2430', 4)
        .setResolution(3)
        .setDepth(18_000);
      this.labels.push(text);
      this.named.set(b.id, { text, count: 0 });
    }
    return { b, depth, outline: this.outline(bx0, by0, bx1, by1, Z + (b.kind === 'home' ? 14 : 0)), lit, top, roof: { x: label.x, y: label.y - 16 } };
  }

  private outline(x0: number, y0: number, x1: number, y1: number, Z: number): Phaser.Geom.Polygon {
    const pts = ([[x0, y0, Z], [x1, y0, Z], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], [x0, y1, Z]] as P3[]).map(([x, y, z]) => iso(x, y, z));
    return new Phaser.Geom.Polygon(pts.flatMap((p) => [p.x, p.y]));
  }

  private drawPitchedRoof(g: Phaser.GameObjects.Graphics, b: Building, x0: number, y0: number, x1: number, y1: number, Z: number): void {
    const roof = ROOFS[Math.floor(hash01(b.id, 3) * ROOFS.length)];
    const R = 12;
    const o = 0.12; // eaves overhang
    if (x1 - x0 >= y1 - y0) {
      const ym = (y0 + y1) / 2;
      this.poly(g, [[x0 - o, y0 - o, Z], [x1 + o, y0 - o, Z], [x1 + o, ym, Z + R], [x0 - o, ym, Z + R]], shade(roof, 1.1));
      this.poly(g, [[x1, y0, Z], [x1, y1, Z], [x1, ym, Z + R]], shade(0xe9d8a6, 0.9));
      this.poly(g, [[x0 - o, y1 + o, Z], [x1 + o, y1 + o, Z], [x1 + o, ym, Z + R], [x0 - o, ym, Z + R]], shade(roof, 0.85));
    } else {
      const xm = (x0 + x1) / 2;
      this.poly(g, [[x0 - o, y0 - o, Z], [xm, y0 - o, Z + R], [xm, y1 + o, Z + R], [x0 - o, y1 + o, Z]], shade(roof, 1.1));
      this.poly(g, [[x0, y1, Z], [x1, y1, Z], [xm, y1, Z + R]], shade(0xe9d8a6, 0.78));
      this.poly(g, [[xm, y0 - o, Z + R], [x1 + o, y0 - o, Z], [x1 + o, y1 + o, Z], [xm, y1 + o, Z + R]], shade(roof, 0.95));
    }
  }

  private drawRoofDetail(g: Phaser.GameObjects.Graphics, b: Building, x0: number, y0: number, x1: number, y1: number, Z: number): void {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    if (b.kind === 'hospital' || b.kind === 'clinic') {
      const s = b.kind === 'hospital' ? 1.6 : 1.1;
      const t = s / 3;
      this.poly(g, [[cx - t, cy - s, Z], [cx + t, cy - s, Z], [cx + t, cy + s, Z], [cx - t, cy + s, Z]], 0xd62828);
      this.poly(g, [[cx - s, cy - t, Z], [cx + s, cy - t, Z], [cx + s, cy + t, Z], [cx - s, cy + t, Z]], 0xd62828);
    } else if (b.kind === 'office' || b.kind === 'supermarket' || b.kind === 'gym') {
      // Rooftop plant: a small box.
      const u0 = x0 + (x1 - x0) * 0.6;
      const v0 = y0 + (y1 - y0) * 0.2;
      const box = (a: number, bb: number, w: number, h: number, z: number) => {
        this.poly(g, [[a, bb + h, Z], [a + w, bb + h, Z], [a + w, bb + h, Z + z], [a, bb + h, Z + z]], 0x8a8f98);
        this.poly(g, [[a + w, bb, Z], [a + w, bb + h, Z], [a + w, bb + h, Z + z], [a + w, bb, Z + z]], 0x9ea3ac);
        this.poly(g, [[a, bb, Z + z], [a + w, bb, Z + z], [a + w, bb + h, Z + z], [a, bb + h, Z + z]], 0xc2c6cc);
      };
      box(u0, v0, 1.4, 1.2, 6);
    } else if (b.kind === 'school') {
      this.poly(g, [[x0 + 0.6, y1 - 3, Z], [x1 - 0.6, y1 - 3, Z], [x1 - 0.6, y1 - 0.6, Z], [x0 + 0.6, y1 - 0.6, Z]], 0xe9c46a);
    }
  }

  private drawWindows(g: Phaser.GameObjects.Graphics, lit: Phaser.GameObjects.Graphics, b: Building, x0: number, y0: number, x1: number, y1: number, Z: number): void {
    const storey = b.kind === 'home' ? 14 : 12;
    const floors = Math.max(1, Math.floor((Z - 4) / storey));
    const spacing = b.kind === 'home' ? 1.4 : b.kind === 'office' ? 0.9 : 1.6;
    const day = b.kind === 'office' ? 0xcfe8ff : 0x5b6b7c;
    const ww = b.kind === 'office' ? 0.45 : 0.5;
    const wh = b.kind === 'office' ? 6 : 5;
    for (let f = 0; f < floors; f++) {
      const z0 = 4 + f * storey;
      // South face (along x at y = y1).
      for (let x = x0 + 0.5; x + ww < x1 - 0.3; x += spacing) {
        if (hash01(b.id, f, Math.round(x * 10), 1) < 0.15 && b.kind !== 'office') continue;
        const pts: P3[] = [[x, y1, z0], [x + ww, y1, z0], [x + ww, y1, z0 + wh], [x, y1, z0 + wh]];
        this.poly(g, pts, shade(day, 0.85));
        if (hash01(b.id, f, Math.round(x * 10), 2) < 0.7) this.poly(lit, pts, 0xffd166);
      }
      // East face (along y at x = x1).
      for (let y = y0 + 0.5; y + ww < y1 - 0.3; y += spacing) {
        if (hash01(b.id, f, Math.round(y * 10), 3) < 0.15 && b.kind !== 'office') continue;
        const pts: P3[] = [[x1, y, z0], [x1, y + ww, z0], [x1, y + ww, z0 + wh], [x1, y, z0 + wh]];
        this.poly(g, pts, day);
        if (hash01(b.id, f, Math.round(y * 10), 4) < 0.7) this.poly(lit, pts, 0xffd166);
      }
    }
  }

  private drawDoor(g: Phaser.GameObjects.Graphics, b: Building, x0: number, y0: number, x1: number, y1: number): void {
    const e = b.entrance;
    const d = 0.35;
    if (e.y >= b.y + b.h) {
      const x = Phaser.Math.Clamp(e.x + 0.5, x0 + d, x1 - d);
      this.poly(g, [[x - d, y1, 0], [x + d, y1, 0], [x + d, y1, 9], [x - d, y1, 9]], 0x2b2d42);
    } else if (e.x >= b.x + b.w) {
      const y = Phaser.Math.Clamp(e.y + 0.5, y0 + d, y1 - d);
      this.poly(g, [[x1, y - d, 0], [x1, y + d, 0], [x1, y + d, 9], [x1, y - d, 9]], 0x2b2d42);
    }
    // Doors on the north and west faces are out of sight from this angle.
  }

  private drawPark(g: Phaser.GameObjects.Graphics, b: Building): void {
    const { x, y, w, h } = b;
    this.poly(g, [[x + 0.1, y + 0.1, 0], [x + w - 0.1, y + 0.1, 0], [x + w - 0.1, y + h - 0.1, 0], [x + 0.1, y + h - 0.1, 0]], BUILDING_COLORS.park.fill);
    // Path ring.
    const cx = x + w / 2;
    const cy = y + h / 2;
    const ring: Phaser.Math.Vector2[] = [];
    const inner: Phaser.Math.Vector2[] = [];
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const p = iso(cx + Math.cos(a) * w * 0.33, cy + Math.sin(a) * h * 0.33);
      const q = iso(cx + Math.cos(a) * w * 0.27, cy + Math.sin(a) * h * 0.27);
      ring.push(new Phaser.Math.Vector2(p.x, p.y));
      inner.push(new Phaser.Math.Vector2(q.x, q.y));
    }
    g.fillStyle(0xe9d8a6, 0.95).fillPoints(ring, true);
    g.fillStyle(BUILDING_COLORS.park.fill).fillPoints(inner, true);
    if (b.name.includes('Lake')) {
      const lake: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        const p = iso(cx + Math.cos(a) * w * 0.19, cy + Math.sin(a) * h * 0.15);
        lake.push(new Phaser.Math.Vector2(p.x, p.y));
      }
      g.fillStyle(0x5aa9e6).fillPoints(lake, true);
    }
    // Trees, far to near so nearer ones overlap.
    const trees: { tx: number; ty: number }[] = [];
    for (let i = 0; i < 22; i++) {
      const tx = x + 1 + hash01(b.id, i, 4) * (w - 2);
      const ty = y + 1 + hash01(b.id, i, 5) * (h - 2);
      const d = Math.hypot((tx - cx) / w, (ty - cy) / h);
      if ((d > 0.24 && d < 0.37) || (b.name.includes('Lake') && d < 0.22)) continue;
      trees.push({ tx, ty });
    }
    trees.sort((a, b2) => a.tx + a.ty - (b2.tx + b2.ty));
    for (const { tx, ty } of trees) this.drawTree(g, tx, ty, 14 + hash01(tx, ty) * 8);
  }

  private drawTree(g: Phaser.GameObjects.Graphics, tx: number, ty: number, size: number): void {
    const base = iso(tx, ty);
    g.fillStyle(0x000000, 0.18).fillEllipse(base.x + 3, base.y + 1, size * 0.9, size * 0.4);
    g.fillStyle(0x6b4f2a).fillRect(base.x - 1.5, base.y - size * 0.5, 3, size * 0.5);
    g.fillStyle(0x2d6a4f).fillCircle(base.x, base.y - size * 0.75, size * 0.45);
    g.fillStyle(0x40916c).fillCircle(base.x - size * 0.12, base.y - size * 0.85, size * 0.28);
  }

  // ------------------------------------------------------- every frame

  /** Darkness 0 (day) to 1 (night), with dawn and dusk ramps. */
  private darkness(): number {
    const h = (this.ctl.world.clock.time % 1440) / 60;
    return h < 5 ? 1 : h < 7 ? 1 - (h - 5) / 2 : h < 18 ? 0 : h < 20.5 ? (h - 18) / 2.5 : 1;
  }

  private visible(r: Readonly<Resident>): boolean {
    if (r.locationId === null) return true;
    return this.ctl.world.map.get(r.locationId).kind === 'park';
  }

  /** Draw order for a resident: in front of every building they stand in front of on screen. */
  private personDepth(r: Readonly<Resident>, sx: number, sy: number): number {
    let depth = 5;
    for (const v of this.views) {
      const b = v.b;
      if (b.kind === 'park') continue;
      const inFront = r.pos.x >= b.x + b.w - 0.2 || r.pos.y >= b.y + b.h - 0.2;
      if (inFront && v.depth >= depth && Phaser.Geom.Polygon.Contains(v.outline, sx, sy - 6)) depth = v.depth + 1.5;
    }
    return depth;
  }

  private drawDynamic(): void {
    const world = this.ctl.world;
    const dark = this.darkness();
    this.night.setFillStyle(0x0b1a3a, dark * 0.55);
    // Keep building names readable when zoomed out.
    const ls = Math.max(1, 0.85 / this.cameras.main.zoom);
    for (const l of this.labels) l.setScale(ls);
    // People stay big enough to see when zoomed out.
    const ps = Math.max(1, 0.75 / this.cameras.main.zoom);

    // Windows light up where someone is awake after dark.
    const awake = new Set<number>();
    if (dark > 0.15) for (const r of world.residents) if (r.locationId !== null && r.activity !== 'sleeping') awake.add(r.locationId);
    for (const v of this.views) v.lit.setAlpha(awake.has(v.b.id) ? Math.min(1, dark * 1.2) : v.b.kind === 'office' || v.b.kind === 'hospital' ? dark * 0.35 : 0);

    // People inside public buildings are out of sight, so their names show a head count.
    const inside = new Map<number, number>();
    for (const r of world.residents) if (r.locationId !== null) inside.set(r.locationId, (inside.get(r.locationId) ?? 0) + 1);
    for (const [id, n] of this.named) {
      const count = inside.get(id) ?? 0;
      if (count !== n.count) {
        n.count = count;
        const name = world.map.get(id).name;
        n.text.setText(count ? `${name} · ${count}` : name);
      }
    }

    const sel = this.ctl.selected;
    for (const r of world.residents) {
      let g = this.people.get(r.id);
      if (!g) {
        g = this.add.graphics();
        this.people.set(r.id, g);
      }
      const show = this.visible(r);
      g.setVisible(show);
      if (!show) continue;
      const p = iso(r.pos.x, r.pos.y);
      g.setPosition(p.x, p.y).setScale(ps);
      g.setDepth(this.personDepth(r, p.x, p.y));
      g.clear();
      const small = r.ageGroup === 'toddler' || r.ageGroup === 'child';
      const hgt = small ? 7 : 10;
      const asleep = r.activity === 'sleeping';
      const color = AGE_COLORS[r.ageGroup];
      g.fillStyle(0x000000, 0.3).fillEllipse(0, 0, 7, 3);
      g.fillStyle(shade(color, 0.75), asleep ? 0.5 : 1).fillRoundedRect(-2.5, -hgt, 5, hgt - 1, 2);
      g.fillStyle(0xf1c27d, asleep ? 0.5 : 1).fillCircle(0, -hgt - 1.5, 2.4);
      g.fillStyle(color, asleep ? 0.5 : 1).fillRect(-2.5, -hgt + 1, 5, 3);
      const ill = r.illness;
      if (ill && ill.stage === 'symptomatic') g.lineStyle(1 + ill.severity * 1.5, 0xe63946, 1).strokeEllipse(0, 0, 11, 5);
      if (sel?.kind === 'resident' && sel.id === r.id) {
        g.lineStyle(2, 0xffffff, 1).strokeEllipse(0, 0, 16, 7);
        g.fillStyle(0xffffff).fillTriangle(-3, -hgt - 10, 3, -hgt - 10, 0, -hgt - 6);
      }
    }

    this.drawBubbles(ps);
    this.drawHeat();

    this.selection.clear();
    if (sel?.kind === 'resident') {
      const r = world.residents[sel.id];
      if (r && this.ctl.follow) {
        const p = iso(r.pos.x, r.pos.y);
        this.cameras.main.centerOn(p.x, p.y);
      }
    } else if (sel?.kind === 'building') {
      const v = this.views.find((x) => x.b.id === sel.id);
      if (v) this.selection.lineStyle(2.5, 0xffffff, 0.95).strokePoints(v.outline.points, true);
    }
  }

  /** "Where people spend time" overlay: warm cells where residents have been over about the last day. */
  private drawHeat(): void {
    const heat = this.ctl.heat;
    const changed = heat.update();
    if (!this.ctl.showHeat) {
      if (this.heatShown) this.heatGfx.clear();
      this.heatShown = false;
      return;
    }
    if (!changed && this.heatShown) return;
    this.heatShown = true;
    const g = this.heatGfx.clear();
    for (let cy = 0; cy < heat.rows; cy++)
      for (let cx = 0; cx < heat.cols; cx++) {
        const v = heat.level(cx, cy);
        if (v < 0.08) continue;
        const x = cx * HEAT_CELL;
        const y = cy * HEAT_CELL;
        this.poly(g, [[x, y, 0], [x + HEAT_CELL, y, 0], [x + HEAT_CELL, y + HEAT_CELL, 0], [x, y + HEAT_CELL, 0]], 0xe76624, 0.12 + 0.55 * v);
      }
  }

  /** Where a resident's bubble goes: over their head outside, over the roof when inside. */
  private bubbleAnchor(r: Readonly<Resident>, ps: number): { x: number; y: number } {
    if (this.visible(r)) {
      const p = iso(r.pos.x, r.pos.y);
      return { x: p.x, y: p.y - 16 * ps };
    }
    return this.views.find((v) => v.b.id === r.locationId)?.roof ?? iso(r.pos.x, r.pos.y);
  }

  private drawBubbles(ps: number): void {
    const world = this.ctl.world;
    const sel = this.ctl.selected;
    const specs: BubbleSpec[] = [];
    const used = new Set<string>();
    if (sel?.kind === 'resident') {
      const r = world.residents[sel.id];
      const t = thoughtOf(r, world, world.bus.history);
      const a = this.bubbleAnchor(r, ps);
      specs.push({ id: r.id, ...a, text: t.text, selected: true, notable: t.notable });
      used.add(`${Math.round(a.x / 40)},${Math.round(a.y / 30)}`);
    }
    if (this.ctl.bubbles)
      for (const n of notableNow(world)) {
        if (sel?.kind === 'resident' && n.residentId === sel.id) continue;
        const r = world.residents[n.residentId];
        const a = this.bubbleAnchor(r, ps);
        const key = `${Math.round(a.x / 40)},${Math.round(a.y / 30)}`;
        if (used.has(key)) continue; // one bubble per spot, so they never pile up
        used.add(key);
        specs.push({ id: r.id, ...a, text: `${r.firstName}: ${n.text}`, selected: false, notable: true });
      }
    this.bubbles.show(specs, this.cameras.main.zoom);
  }

  private pick(p: Phaser.Input.Pointer): void {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    const world = this.ctl.world;
    let best = -1;
    let bestD = (12 / this.cameras.main.zoom) ** 2 + 40;
    for (const r of world.residents) {
      if (!this.visible(r)) continue;
      const q = iso(r.pos.x, r.pos.y);
      const d = (q.x - wp.x) ** 2 + (q.y - 6 - wp.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = r.id;
      }
    }
    if (best >= 0) return this.ctl.select({ kind: 'resident', id: best });
    // The nearest (highest-drawn) building under the pointer, walls included.
    const hit = this.views.filter((v) => Phaser.Geom.Polygon.Contains(v.outline, wp.x, wp.y)).sort((a, b) => b.depth - a.depth)[0];
    if (hit) return this.ctl.select({ kind: 'building', id: hit.b.id });
    const t = unIso(wp.x, wp.y);
    const b = world.map.buildingAt(Math.floor(t.x), Math.floor(t.y));
    this.ctl.select(b ? { kind: 'building', id: b.id } : null);
  }
}
