import Phaser from 'phaser';
import { hash01 } from '../sim/rng';
import type { Building } from '../sim/types';
import type { SimController } from '../controller';
import { HEAT_CELL } from '../ui/heat';
import { notableNow, thoughtOf } from '../ui/thoughts';
import { Bubbles, type BubbleSpec } from './bubbles';
import { AGE_COLORS, BUILDING_COLORS, ROOFS, TILE } from './palette';

/** Draws the town and residents; all state lives in the sim World. */
export class TownScene extends Phaser.Scene {
  private ctl!: SimController;
  private people!: Phaser.GameObjects.Graphics;
  private night!: Phaser.GameObjects.Rectangle;
  private windows!: Phaser.GameObjects.Graphics;
  private dragStart: { x: number; y: number; sx: number; sy: number } | null = null;
  private dragged = false;
  private bubbles!: Bubbles;
  private heatGfx!: Phaser.GameObjects.Graphics;
  private heatShown = false;

  constructor() {
    super('town');
  }

  init(data: { ctl: SimController }): void {
    this.ctl = data.ctl;
  }

  create(): void {
    const map = this.ctl.world.map;
    const W = map.width * TILE;
    const H = map.height * TILE;
    this.cameras.main.setBackgroundColor('#1b2430');
    this.drawMap();
    this.night = this.add.rectangle(0, 0, W, H, 0x0b1a3a, 0).setOrigin(0, 0);
    this.windows = this.add.graphics();
    this.heatGfx = this.add.graphics();
    this.people = this.add.graphics();
    this.bubbles = new Bubbles(this);

    const cam = this.cameras.main;
    cam.setBounds(-W * 0.25, -H * 0.25, W * 1.5, H * 1.5);
    this.fit();
    this.scale.on('resize', () => this.fit());

    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const before = cam.getWorldPoint(p.x, p.y);
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 0.3, 4));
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
    const W = map.width * TILE;
    const H = map.height * TILE;
    const zoom = Math.min(this.scale.width / W, this.scale.height / H) * 0.98;
    cam.setZoom(zoom);
    cam.centerOn(W / 2, H / 2);
  }

  update(_time: number, delta: number): void {
    const dtSec = Math.min(delta, 100) / 1000;
    if (this.ctl.speed > 0) this.ctl.world.advance(dtSec * this.ctl.speed);
    this.drawPeople();
    this.ctl.tick();
  }

  private pick(p: Phaser.Input.Pointer): void {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    const world = this.ctl.world;
    let best = -1;
    let bestD = (10 / this.cameras.main.zoom) ** 2 + 30;
    for (const r of world.residents) {
      const d = (r.pos.x * TILE - wp.x) ** 2 + (r.pos.y * TILE - wp.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = r.id;
      }
    }
    if (best >= 0) this.ctl.select({ kind: 'resident', id: best });
    else {
      const b = world.map.buildingAt(Math.floor(wp.x / TILE), Math.floor(wp.y / TILE));
      this.ctl.select(b ? { kind: 'building', id: b.id } : null);
    }
  }

  private drawMap(): void {
    const map = this.ctl.world.map;
    const g = this.add.graphics();
    const W = map.width * TILE;
    const H = map.height * TILE;
    g.fillStyle(0x7fb069).fillRect(0, 0, W, H);
    // Grass speckles.
    for (let i = 0; i < 900; i++) {
      g.fillStyle(0x6c9a57, 0.6).fillRect(hash01(i, 1) * W, hash01(i, 2) * H, 2, 2);
    }
    // Roads.
    g.fillStyle(0x4a5059);
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) if (map.isRoad(x, y)) g.fillRect(x * TILE, y * TILE, TILE, TILE);
    }
    // Lane markings.
    g.fillStyle(0xe8e8e8, 0.7);
    for (let k = 0; k * 12 < map.width; k++) {
      const x = (k * 12 + 1) * TILE;
      for (let y = 0; y < map.height; y++) if (y % 12 >= 2 && y % 2 === 0) g.fillRect(x - 1, y * TILE + 3, 2, TILE - 6);
    }
    for (let k = 0; k * 12 < map.height; k++) {
      const y = (k * 12 + 1) * TILE;
      for (let x = 0; x < map.width; x++) if (x % 12 >= 2 && x % 2 === 0) g.fillRect(x * TILE + 3, y - 1, TILE - 6, 2);
    }
    for (const b of map.buildings) this.drawBuilding(g, b);
  }

  private drawBuilding(g: Phaser.GameObjects.Graphics, b: Building): void {
    const x = b.x * TILE;
    const y = b.y * TILE;
    const w = b.w * TILE;
    const h = b.h * TILE;
    const c = BUILDING_COLORS[b.kind];
    if (b.kind === 'home') {
      g.fillStyle(0x8cc084).fillRect(x - 4, y - 4, w + 8, h + 8);
      g.fillStyle(ROOFS[Math.floor(hash01(b.id, 3) * ROOFS.length)]).fillRect(x + 4, y + 4, w - 8, h - 8);
      g.lineStyle(2, 0x000000, 0.25).strokeRect(x + 4, y + 4, w - 8, h - 8);
      g.lineStyle(1, 0xffffff, 0.25).lineBetween(x + 4, y + h / 2, x + w - 4, y + h / 2);
      return;
    }
    if (b.kind === 'park') {
      g.fillStyle(c.fill).fillRect(x + 2, y + 2, w - 4, h - 4);
      g.lineStyle(6, 0xe9d8a6, 0.9).strokeCircle(x + w / 2, y + h / 2, w * 0.3);
      if (b.name.includes('Lake')) g.fillStyle(0x5aa9e6).fillEllipse(x + w * 0.5, y + h * 0.5, w * 0.38, h * 0.3);
      for (let i = 0; i < 18; i++) {
        const tx = x + 10 + hash01(b.id, i, 4) * (w - 20);
        const ty = y + 10 + hash01(b.id, i, 5) * (h - 20);
        const d = Math.hypot(tx - (x + w / 2), ty - (y + h / 2));
        if (d > w * 0.24 && d < w * 0.36) continue;
        g.fillStyle(0x2d6a4f).fillCircle(tx, ty, 7);
        g.fillStyle(0x40916c).fillCircle(tx - 2, ty - 2, 4);
      }
    } else {
      g.fillStyle(0x000000, 0.2).fillRect(x + 6, y + 6, w - 6, h - 6);
      g.fillStyle(c.fill).fillRect(x + 2, y + 2, w - 6, h - 6);
      g.lineStyle(3, c.edge).strokeRect(x + 2, y + 2, w - 6, h - 6);
      if (b.kind === 'hospital' || b.kind === 'clinic') {
        const cx = x + w / 2;
        const cy = y + h / 2 - 6;
        const s = b.kind === 'hospital' ? 18 : 12;
        g.fillStyle(0xd62828).fillRect(cx - s / 3, cy - s, (2 * s) / 3, 2 * s).fillRect(cx - s, cy - s / 3, 2 * s, (2 * s) / 3);
      }
      if (b.kind === 'office') {
        g.fillStyle(0xcfe8ff, 0.8);
        for (let wx = x + 12; wx < x + w - 14; wx += 14) for (let wy = y + 10; wy < y + h - 24; wy += 14) g.fillRect(wx, wy, 8, 8);
      }
      if (b.kind === 'school') {
        g.fillStyle(0xe9c46a).fillRect(x + 10, y + h - 50, w - 26, 34);
      }
    }
    // Entrance.
    g.fillStyle(0x2b2d42).fillRect(b.entrance.x * TILE + 2, (b.entrance.y < b.y ? b.y : b.y + b.h) * TILE - 3, TILE - 4, 4);
    this.add
      .text(x + w / 2, y + h - 10, b.name, { fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#ffffff', fontStyle: 'bold' })
      .setOrigin(0.5, 1)
      .setStroke('#1b2430', 4)
      .setResolution(2);
  }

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
    const s = HEAT_CELL * TILE;
    for (let cy = 0; cy < heat.rows; cy++)
      for (let cx = 0; cx < heat.cols; cx++) {
        const v = heat.level(cx, cy);
        if (v >= 0.08) g.fillStyle(0xe76624, 0.12 + 0.55 * v).fillRect(cx * s, cy * s, s, s);
      }
  }

  private drawPeople(): void {
    const world = this.ctl.world;
    const m = world.clock.time % 1440;
    // Night darkness: 0 by day, up to 0.5 at night, with dawn/dusk ramps.
    const h = m / 60;
    const dark = h < 5 ? 1 : h < 7 ? 1 - (h - 5) / 2 : h < 18 ? 0 : h < 20.5 ? (h - 18) / 2.5 : 1;
    this.night.setFillStyle(0x0b1a3a, dark * 0.5);

    // Lit windows in homes where someone is awake after dark.
    this.windows.clear();
    if (dark > 0.2) {
      const awake = new Set<number>();
      for (const r of world.residents) if (r.locationId !== null && r.activity !== 'sleeping') awake.add(r.locationId);
      for (const id of awake) {
        const b = world.map.get(id);
        if (b.kind === 'park') continue;
        this.windows.fillStyle(0xffd166, 0.55 * dark);
        this.windows.fillRect(b.x * TILE + 8, b.y * TILE + 8, 8, 6).fillRect((b.x + b.w) * TILE - 18, b.y * TILE + 8, 8, 6);
      }
    }

    const g = this.people;
    g.clear();
    const sel = this.ctl.selected;
    for (const r of world.residents) {
      const px = r.pos.x * TILE;
      const py = r.pos.y * TILE;
      const asleep = r.activity === 'sleeping';
      const radius = r.ageGroup === 'toddler' || r.ageGroup === 'child' ? 3.2 : 4;
      g.fillStyle(0x000000, asleep ? 0.15 : 0.35).fillCircle(px + 1, py + 1.5, radius);
      g.fillStyle(AGE_COLORS[r.ageGroup], asleep ? 0.45 : 1).fillCircle(px, py, radius);
      const ill = r.illness;
      if (ill && ill.stage === 'symptomatic') {
        g.lineStyle(1.5 + ill.severity * 2, 0xe63946, asleep ? 0.6 : 1).strokeCircle(px, py, radius + 1.5);
      }
      if (sel?.kind === 'resident' && sel.id === r.id) {
        g.lineStyle(2, 0xffffff, 1).strokeCircle(px, py, radius + 5);
        if (this.ctl.follow) this.cameras.main.centerOn(px, py);
      }
    }
    const specs: BubbleSpec[] = [];
    if (sel?.kind === 'resident') {
      const r = world.residents[sel.id];
      const t = thoughtOf(r, world, world.bus.history);
      specs.push({ id: r.id, x: r.pos.x * TILE, y: r.pos.y * TILE - 10, text: t.text, selected: true, notable: t.notable });
    }
    if (this.ctl.bubbles)
      for (const n of notableNow(world)) {
        if (sel?.kind === 'resident' && n.residentId === sel.id) continue;
        const r = world.residents[n.residentId];
        specs.push({ id: r.id, x: r.pos.x * TILE, y: r.pos.y * TILE - 8, text: `${r.firstName}: ${n.text}`, selected: false, notable: true });
      }
    this.bubbles.show(specs, this.cameras.main.zoom);
    this.drawHeat();
    if (sel?.kind === 'building') {
      const b = world.map.get(sel.id);
      g.lineStyle(3, 0xffffff, 0.9).strokeRect(b.x * TILE - 2, b.y * TILE - 2, b.w * TILE + 4, b.h * TILE + 4);
    }
  }
}
