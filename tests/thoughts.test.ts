import { describe, expect, it } from 'vitest';
import { symptomChecker } from '../src/sim/plugins/examples/symptomChecker';
import { World } from '../src/sim/world';
import { dayStory, notableNow, routineThought, thoughtOf } from '../src/ui/thoughts';

describe('speech bubbles and day story', () => {
  it('say what each resident is doing, in plain words', () => {
    const w = new World({ seed: 3, plugins: [symptomChecker] });
    w.advance(60 * 10);
    for (const r of w.residents) {
      const t = routineThought(r, w);
      expect(t.length).toBeGreaterThan(3);
      expect(t).not.toMatch(/undefined|null/);
    }
    const commuter = w.residents.find((r) => r.activity === 'commuting');
    if (commuter) expect(routineThought(commuter, w)).toMatch(/^Heading to /);
  });

  it('prefer fresh events (app use, illness) over routine, and tell the day in order', () => {
    const w = new World({ seed: 3, plugins: [symptomChecker] });
    let found = false;
    for (let h = 0; h < 24 * 20 && !found; h++) {
      w.advance(60);
      const fresh = notableNow(w);
      if (fresh.length) {
        found = true;
        const r = w.residents[fresh[0].residentId];
        const t = thoughtOf(r, w, w.bus.history);
        expect(t.notable).toBe(true);
        expect(t.text).toBe(fresh[0].text);
        const story = dayStory(r, w);
        expect(story.length).toBeGreaterThan(0);
        expect(story.every((e, i) => i === 0 || e.time >= story[i - 1].time)).toBe(true);
        expect(story.every((e) => 'residentId' in e && e.residentId === r.id)).toBe(true);
      }
    }
    expect(found).toBe(true);
  });
});
