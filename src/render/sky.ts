import Phaser from 'phaser';
import { weatherAt } from '../sim/weather';
import type { SimController } from '../controller';
import { skyLook, type SkyLook } from '../ui/sky';

/**
 * Screen-wide sky layer used by both views: night blue, sunrise/sunset glow,
 * a cloud, rain or dust wash, and animated rain drops or blowing dust.
 * Looks only: it reads the weather, it never changes the simulation.
 */
/** Well-mixed 0..1 hash so drops and motes spread evenly over the screen. */
function hash01(i: number, k: number): number {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export class Sky {
  private night: Phaser.GameObjects.Rectangle;
  private glow: Phaser.GameObjects.Rectangle;
  private wash: Phaser.GameObjects.Rectangle;
  private fx: Phaser.GameObjects.Graphics;
  look!: SkyLook;

  constructor(private scene: Phaser.Scene, private ctl: SimController, depth: number, private nightStrength = 0.55) {
    // Fixed to the screen and far larger than it, so zooming never uncovers an edge.
    const big = (c: number) => scene.add.rectangle(-50_000, -50_000, 100_000, 100_000, c, 0).setOrigin(0, 0).setScrollFactor(0);
    this.glow = big(0xff8c42).setDepth(depth);
    this.wash = big(0).setDepth(depth + 1);
    this.night = big(0x0b1a3a).setDepth(depth + 2);
    this.fx = scene.add.graphics().setScrollFactor(0).setDepth(depth + 3);
    this.update();
  }

  update(): void {
    const w = this.ctl.world;
    const weather = weatherAt(w.seed, w.profile, w.clock);
    const look = skyLook((w.clock.time % 1440) / 60, weather, this.nightStrength);
    this.look = look;
    this.night.setFillStyle(look.night.color, look.night.alpha);
    this.glow.setFillStyle(look.glow.color, look.glow.alpha);
    this.wash.setFillStyle(look.weather.color, look.weather.alpha);

    const g = this.fx.clear();
    const cam = this.scene.cameras.main;
    const W = cam.width;
    const H = cam.height;
    const t = this.scene.time.now / 1000;
    // Screen-fixed objects are still zoomed around the screen centre; undo that so
    // drops and motes always fill the whole view.
    const z = cam.zoom;
    g.setScale(1 / z).setPosition((W / 2) * (1 - 1 / z), (H / 2) * (1 - 1 / z));
    if (look.drops) {
      g.lineStyle(1, 0xc9d6e8, 0.55);
      for (let i = 0; i < look.drops; i++) {
        const speed = 500 + 300 * hash01(i, 3);
        const x = (hash01(i, 1) * (W + 100) + t * 60) % (W + 100) - 50;
        const y = (hash01(i, 2) * (H + 40) + t * speed) % (H + 40) - 20;
        g.lineBetween(x, y, x - 3, y + 12);
      }
    }
    if (look.motes) {
      for (let i = 0; i < look.motes; i++) {
        const speed = 40 + 80 * hash01(i, 6);
        const x = (hash01(i, 4) * (W + 40) + t * speed) % (W + 40) - 20;
        const y = (hash01(i, 5) * H + Math.sin(t + i) * 6 + H) % H;
        g.fillStyle(0xe8bd7a, 0.3 + 0.4 * hash01(i, 7)).fillCircle(x, y, 1.2 + 2.2 * hash01(i, 8));
      }
    }
  }
}
