import Phaser from 'phaser';
import './style.css';
import { SimController } from './controller';
import type { ReplayFile } from './integration/replay';
import { IsoScene } from './render/IsoScene';
import { TownScene } from './render/TownScene';
import { symptomChecker } from './sim/plugins/examples/symptomChecker';
import { PROFILES } from './sim/profiles';
import { World } from './sim/world';
import { Hud } from './ui/hud';
import { ReplayBar } from './ui/replayBar';
import { ReplayPlayer } from './ui/replayPlayer';

const params = new URLSearchParams(location.search);
let game: Phaser.Game | undefined;

/** Start (or restart) the page: a live town, or the playback of a recorded run. */
function boot(replay?: ReplayFile): void {
  game?.destroy(true);
  document.querySelector('.replay-bar')?.remove();
  const panel = document.getElementById('panel')!;
  const fresh = panel.cloneNode(false) as HTMLElement; // drop old listeners
  panel.replaceWith(fresh);

  let world: World;
  if (replay) {
    // A town made from the developer's own profile file cannot be rebuilt here: show the generic town instead.
    const known = PROFILES[replay.world.profile];
    if (!known) console.warn(`This run used the town profile "${replay.world.profile}", which the viewer does not have. Showing the generic town; the people and events are the run's own.`);
    world = new World({ ...replay.world, profile: known ? replay.world.profile : 'generic', plugins: [] });
  } else {
    const seed = Number(params.get('seed') ?? 42);
    const population = Number(params.get('pop') ?? 100);
    const apps = params.get('apps') === 'none' ? [] : [symptomChecker];
    const profile = params.get('profile') ?? undefined;
    const month = params.has('month') ? Number(params.get('month')) - 1 : undefined;
    world = new World({ seed, population, profile, startMonth: month, plugins: apps });
  }
  const ctl = new SimController(world);
  if (replay) {
    ctl.replay = new ReplayPlayer(world, replay);
    ctl.speed = 0;
  } else if (params.has('speed')) ctl.speed = Number(params.get('speed'));

  new Hud(ctl, fresh);
  if (ctl.replay) new ReplayBar(ctl, ctl.replay, document.getElementById('game')!);

  game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    backgroundColor: '#1b2430',
    scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
    antialias: true,
    scene: [],
  });
  // 2.5D isometric town by default; ?view=flat for the original top-down map.
  if (params.get('view') === 'flat') game.scene.add('town', TownScene, true, { ctl });
  else game.scene.add('iso', IsoScene, true, { ctl });

  // Handy for poking at the sim from the browser console (and for future tooling).
  Object.assign(window, { town: world, sim: ctl, game });
}

function loadReplay(text: string): void {
  try {
    const file = JSON.parse(text) as ReplayFile;
    if (!file.frames?.length || !file.world) throw new Error('not a replay file');
    boot(file);
  } catch (err) {
    alert(`Could not open that replay: ${err instanceof Error ? err.message : String(err)}`);
  }
}

window.addEventListener('town:open-replay', (e) => loadReplay((e as CustomEvent<string>).detail));

const replayUrl = params.get('replay');
if (replayUrl) {
  fetch(replayUrl.startsWith('/') || /^https?:/.test(replayUrl) ? replayUrl : `/${replayUrl}`)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status} for ${replayUrl}`))))
    .then(loadReplay)
    .catch((err) => {
      alert(`Could not load the replay: ${err.message}. Showing a live town instead.`);
      boot();
    });
} else boot();
