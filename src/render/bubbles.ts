import Phaser from 'phaser';

/**
 * Speech bubbles over residents ("Heading to FreshMart"). Kept the same size
 * on screen whatever the zoom. Call `show` every frame with the bubbles that
 * should be visible; texts are reused per resident.
 */
export interface BubbleSpec {
  id: number;
  x: number;
  y: number;
  text: string;
  /** The selected resident: drawn larger, on top. */
  selected: boolean;
  notable: boolean;
}

export class Bubbles {
  private texts = new Map<number, Phaser.GameObjects.Text>();

  constructor(private readonly scene: Phaser.Scene) {}

  show(specs: BubbleSpec[], zoom: number): void {
    const live = new Set<number>();
    for (const s of specs) {
      live.add(s.id);
      let t = this.texts.get(s.id);
      if (!t) {
        t = this.scene.add
          .text(0, 0, '', { fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#1b2430', padding: { x: 7, y: 4 }, wordWrap: { width: 220 } })
          .setOrigin(0.5, 1)
          .setResolution(3);
        this.texts.set(s.id, t);
      }
      if (t.text !== s.text) t.setText(s.text);
      t.setBackgroundColor(s.selected ? '#ffffff' : s.notable ? '#fff3c4' : '#eef2f6');
      t.setFontStyle(s.selected ? 'bold' : 'normal');
      t.setPosition(s.x, s.y).setScale((s.selected ? 1 : 0.85) / zoom).setDepth(s.selected ? 21_001 : 21_000).setVisible(true).setAlpha(s.selected ? 1 : 0.92);
    }
    for (const [id, t] of this.texts) if (!live.has(id)) t.setVisible(false);
  }
}
