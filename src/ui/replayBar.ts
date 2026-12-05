import { formatMinuteOfDay } from '../sim/clock';
import type { SimController } from '../controller';
import type { ReplayPlayer } from './replayPlayer';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * The video-style bar over the bottom of the map while a replay plays:
 * play/pause, a scrubber with a mark for every app problem (red) and hospital
 * admission (violet), "previous/next problem" buttons, and the time.
 * Jumping to a problem selects and follows the resident it happened to.
 */
export class ReplayBar {
  private el: HTMLElement;
  private range: HTMLInputElement;
  private label: HTMLElement;
  private playBtn: HTMLButtonElement;
  private dragging = false;

  constructor(
    private readonly ctl: SimController,
    private readonly player: ReplayPlayer,
    host: HTMLElement,
  ) {
    const f = player.file;
    const span = player.end - player.start;
    const problems = player.markers.filter((m) => m.kind === 'problem').length;
    this.el = document.createElement('div');
    this.el.className = 'replay-bar';
    this.el.innerHTML = `
      <div class="replay-head">
        <b>Replay: ${esc(f.title)}</b>
        <span class="muted">${f.run.days} sim days${f.run.start ? ` from ${esc(f.run.start)}` : ''}${f.run.score !== undefined ? ` · score ${f.run.score}/100 (${esc(f.run.grade ?? '')})` : ''}${f.run.scenarios?.length ? ` · ${esc(f.run.scenarios.map((s) => s.split(':')[0]).join(', '))}` : ''} · ${problems} app problems</span>
      </div>
      <div class="replay-row">
        <button data-r="prev" title="Previous problem">⏮</button>
        <button data-r="play" title="Play / pause (space)">▶</button>
        <button data-r="next" title="Next problem">⏭</button>
        <div class="replay-track">
          <div class="replay-marks">${player.markers
            .map((m) => `<i class="${m.kind}" style="inset-inline-start:${(((m.time - player.start) / span) * 100).toFixed(3)}%" title="${esc(`Day ${Math.floor(m.time / 1440) + 1} ${formatMinuteOfDay(m.time % 1440)}: ${m.label}`)}" data-t="${m.time}"></i>`)
            .join('')}</div>
          <input type="range" min="${player.start}" max="${player.end}" step="1" value="${player.start}" aria-label="Replay position">
        </div>
        <span class="replay-time"></span>
      </div>`;
    host.appendChild(this.el);
    this.range = this.el.querySelector('input')!;
    this.label = this.el.querySelector('.replay-time')!;
    this.playBtn = this.el.querySelector('[data-r="play"]')!;
    this.range.addEventListener('input', () => {
      this.dragging = true;
      player.seek(Number(this.range.value));
      this.ctl.tick();
    });
    this.range.addEventListener('change', () => (this.dragging = false));
    this.el.querySelector('[data-r="play"]')!.addEventListener('click', () => {
      if (player.atEnd) player.seek(player.start);
      this.ctl.speed = this.ctl.speed > 0 ? 0 : 60;
    });
    this.el.querySelector('[data-r="next"]')!.addEventListener('click', () => this.jump(1));
    this.el.querySelector('[data-r="prev"]')!.addEventListener('click', () => this.jump(-1));
    this.el.querySelector('.replay-marks')!.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).dataset.t;
      if (t) this.goTo(Number(t));
    });
    ctl.onTick(() => this.update());
  }

  /** Jump to the next (1) or previous (-1) app problem. */
  jump(dir: 1 | -1): void {
    const now = this.player.now;
    const ms = this.player.markers.filter((m) => m.kind === 'problem');
    const target = dir > 0 ? ms.find((m) => m.time > now + 1) : [...ms].reverse().find((m) => m.time < now - 15);
    if (target) this.goTo(target.time);
  }

  private goTo(time: number): void {
    const m = this.player.markers.find((x) => x.time === time);
    this.ctl.speed = 0;
    // Land just before it, so the moment plays out.
    this.player.seek(time - 10);
    if (m?.residentId !== undefined) {
      this.ctl.select({ kind: 'resident', id: m.residentId });
      this.ctl.follow = true;
    }
    this.ctl.tick();
  }

  private update(): void {
    if (this.player.atEnd && this.ctl.speed > 0) this.ctl.speed = 0;
    if (!this.dragging) this.range.value = String(this.player.now);
    const t = this.player.now;
    this.label.textContent = `Day ${Math.floor(t / 1440) + 1} ${formatMinuteOfDay(t % 1440)}`;
    this.playBtn.textContent = this.ctl.speed > 0 ? '⏸' : '▶';
  }
}
