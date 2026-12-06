/**
 * Re-record the README demo GIF (docs/demo.gif): the sample shop is tested by
 * the town, then the run plays back in the 2.5D town, then the bug report.
 *
 *   npm run record-demo            (needs Playwright's Chromium and ffmpeg)
 *
 * The terminal scene shows the run's real output. Everything is seeded, so
 * the story is the same each time.
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run, ROOT } from '../src/cli/tester';
import { ensureViewer, serveReplay } from '../src/cli/watch';
import { loadPlaywright } from '../src/integration/browser';

const PORT = 4111;
const W = 1200;
const H = 720;
const out = resolve(ROOT, 'docs/demo.gif');
const tmp = mkdtempSync(join(tmpdir(), 'town-demo-'));

const shop = spawn(process.execPath, [resolve(ROOT, 'examples/sample-shop/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
try {
  await new Promise((ok) => setTimeout(ok, 800));
  const r = await run({ file: resolve(ROOT, 'examples/sample-shop/town-test/adapter.ts'), url: `http://localhost:${PORT}`, days: 2, seed: 42, start: '2027-01-04', out: tmp, quiet: true });
  const s = r.report.score;
  const lines = [
    `${r.report.run.adapterName} at http://localhost:${PORT}: ${r.report.run.eligible} residents could use it, ${r.report.run.appUsers} do.`,
    '',
    ...r.report.findings.filter((f) => /^\d+ of \d+ requests/.test(f)).map((f) => f),
    '',
    `Score: ${s.score}/100 (${s.grade})`,
    'Fix these first:',
    ...s.problems.slice(0, 3).map((p, i) => `  ${i + 1}. ${p.what}`),
    '',
    `Bug reports with steps to reproduce: town-test/results/${r.report.run.adapter}-....bugs.md`,
    'Watch the run in the town: http://localhost:4173',
  ];

  await ensureViewer();
  const w = await serveReplay(r.files.replay!, { port: 0 });
  const pw = await loadPlaywright();
  const browser = await pw.chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: tmp, size: { width: W, height: H } } });
  const p = await ctx.newPage();
  p.on('dialog', (d: { dismiss(): Promise<void> }) => d.dismiss());
  const pause = (ms: number) => p.waitForTimeout(ms);

  // 1. The command and its output.
  await p.setContent(`<html><body style="margin:0;background:#0f1720;color:#d6e2ee;font:20px/1.5 ui-monospace,Menlo,Consolas,monospace">
    <div style="margin:40px;padding:28px 32px;background:#16202b;border-radius:12px;height:560px;overflow:hidden">
    <div style="color:#7a8a99;margin-bottom:12px">● ● ●&nbsp;&nbsp; my-shop</div><pre id="t" style="margin:0;white-space:pre-wrap;font:inherit"></pre></div></body></html>`);
  const cmd = '$ npx town-tester run --days 2 --watch';
  for (let i = 1; i <= cmd.length; i++) {
    await p.evaluate((t: string) => (document.getElementById('t')!.textContent = t), cmd.slice(0, i));
    await pause(45);
  }
  await pause(400);
  let shown = cmd + '\n';
  for (const line of lines) {
    shown += line + '\n';
    await p.evaluate((t: string) => {
      document.getElementById('t')!.innerHTML = t
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/(Score: \d+\/100[^\n]*)/, '<b style="color:#f5b041">$1</b>')
        .replace(/(Watch the run in the town: .*)/, '<span style="color:#5dade2">$1</span>')
        .replace(/(Bug reports[^\n]*)/, '<span style="color:#58d68d">$1</span>');
    }, shown);
    await pause(180);
  }
  await pause(1800);

  // 2. The town plays the run back and jumps to the first app problem.
  await p.goto(w.url);
  await pause(2500);
  await p.click('[data-speed="60"]');
  await pause(3000);
  await p.click('[data-r="next"]');
  await pause(300);
  await p.click('[data-speed="5"]');
  await pause(5000);

  // 3. The bug report, with the exact steps.
  await p.goto('file://' + resolve(r.files.html));
  await pause(1200);
  await p.evaluate(() => [...document.querySelectorAll('h2')].find((x) => x.textContent?.includes('Bug reports'))?.scrollIntoView({ behavior: 'smooth' }));
  await pause(3500);
  await p.mouse.wheel(0, 300);
  await pause(2000);
  await ctx.close();
  await browser.close();
  await w.close();

  const video = join(tmp, readdirSync(tmp).find((f) => f.endsWith('.webm'))!);
  const pal = join(tmp, 'palette.png');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', 'fps=10,scale=900:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff', pal]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-i', pal, '-lavfi', 'fps=10,scale=900:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', out]);
  console.log(`Wrote ${out}`);
} finally {
  shop.kill();
  rmSync(tmp, { recursive: true, force: true });
}
