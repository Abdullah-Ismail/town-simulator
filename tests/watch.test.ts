import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serveReplay } from '../src/cli/watch';

describe('watch: the optional town view', () => {
  it('serves the viewer and the replay file from a local address', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'watch-'));
    const viewer = join(dir, 'viewer');
    mkdirSync(join(viewer, 'assets'), { recursive: true });
    writeFileSync(join(viewer, 'index.html'), '<!doctype html><title>town</title>');
    writeFileSync(join(viewer, 'assets', 'a.js'), 'console.log(1)');
    const replay = join(dir, 'run.replay.json');
    writeFileSync(replay, '{"version":1,"frames":[[0]]}');
    const w = await serveReplay(replay, { port: 0, viewerDir: viewer });
    try {
      expect(w.url).toMatch(/^http:\/\/localhost:\d+\/\?replay=\/replay\.json$/);
      const base = w.url.split('?')[0];
      expect(await (await fetch(base)).text()).toContain('town');
      expect((await fetch(base + 'assets/a.js')).headers.get('content-type')).toContain('javascript');
      expect(await (await fetch(base + 'replay.json')).json()).toEqual({ version: 1, frames: [[0]] });
      expect((await fetch(base + '..%2f..%2frun.replay.json')).status).toBe(404);
    } finally {
      await w.close();
    }
  });

  it('says plainly when the replay file is missing', async () => {
    await expect(serveReplay('/nowhere/run.replay.json', { port: 0 })).rejects.toThrow(/No replay file/);
  });
});
