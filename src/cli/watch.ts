/**
 * Watch a finished run in the 2.5D town (optional; runs are headless by default).
 *
 *   town-tester run --watch            run, then open the town playing the run back
 *   town-tester watch <file.replay.json>   open an earlier run
 *
 * Serves the prebuilt town viewer (the `viewer/` folder, made by
 * `npm run build:viewer` and shipped in the npm package) and the replay file
 * from a small local web server, then opens the browser. Node only.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { ROOT } from './tester';

export const VIEWER_DIR = resolve(ROOT, 'viewer');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

/** Make sure the town viewer exists; in a repo checkout it is built on first use. */
export async function ensureViewer(log: (s: string) => void = console.log): Promise<string> {
  if (existsSync(join(VIEWER_DIR, 'index.html'))) return VIEWER_DIR;
  if (!existsSync(resolve(ROOT, 'src/main.ts'))) throw new Error('The town viewer is missing from this installation. Reinstall town-tester, or open the report instead.');
  log('Building the town viewer (first time only)...');
  let vite: typeof import('vite');
  try {
    vite = await import('vite');
  } catch {
    throw new Error('Building the town viewer needs the dev tools: run "npm install" in the town-tester folder first.');
  }
  await vite.build({ root: ROOT, configFile: resolve(ROOT, 'vite.config.ts'), logLevel: 'warn', build: { outDir: VIEWER_DIR, emptyOutDir: true } });
  return VIEWER_DIR;
}

export interface WatchServer {
  url: string;
  server: Server;
  close(): Promise<void>;
}

/** Serve the viewer and one replay file. Port 0 picks a free port. */
export async function serveReplay(replayFile: string, opts: { port?: number; viewerDir?: string } = {}): Promise<WatchServer> {
  const file = resolve(replayFile);
  if (!existsSync(file)) throw new Error(`No replay file at ${file}. Every run writes one next to its report (<name>.replay.json).`);
  const dir = opts.viewerDir ?? VIEWER_DIR;
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (path === '/replay.json') {
      res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
      res.end(readFileSync(file));
      return;
    }
    const target = normalize(join(dir, path === '/' ? 'index.html' : path));
    if (!target.startsWith(dir + sep) || !existsSync(target) || !statSync(target).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream' });
    res.end(readFileSync(target));
  });
  const listen = (port: number) =>
    new Promise<number>((ok, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', fail);
        const a = server.address();
        ok(typeof a === 'object' && a ? a.port : port);
      });
    });
  let port: number;
  try {
    port = await listen(opts.port ?? 4173);
  } catch {
    port = await listen(0); // the usual port is busy
  }
  return {
    url: `http://localhost:${port}/?replay=/replay.json`,
    server,
    close: () => new Promise((ok) => server.close(() => ok())),
  };
}

/** Open an address in the default browser; quietly does nothing if it cannot. */
export function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // no browser here; the address is printed anyway
  }
}

/** True on CI servers and other places with no screen. */
export const noScreen = () => !!process.env.CI || (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);

/** Build if needed, serve, open the browser and keep going until Ctrl+C. */
export async function watch(replayFile: string, opts: { port?: number; open?: boolean; log?: (s: string) => void } = {}): Promise<WatchServer | undefined> {
  const log = opts.log ?? console.log;
  if (process.env.CI) {
    log('Skipping the town view: this looks like a CI server (no screen). The report and replay file were still written.');
    return undefined;
  }
  await ensureViewer(log);
  const w = await serveReplay(replayFile, { port: opts.port });
  log(`\nWatch the run in the town: ${w.url}`);
  log('Press Ctrl+C to stop.');
  if (opts.open !== false && !noScreen()) openBrowser(w.url);
  return w;
}
