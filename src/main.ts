import Phaser from 'phaser';
import './style.css';
import { SimController } from './controller';
import { IsoScene } from './render/IsoScene';
import { TownScene } from './render/TownScene';
import { symptomChecker } from './sim/plugins/examples/symptomChecker';
import { World } from './sim/world';
import { Hud } from './ui/hud';

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 42);
const population = Number(params.get('pop') ?? 100);
const apps = params.get('apps') === 'none' ? [] : [symptomChecker];
const profile = params.get('profile') ?? undefined;
const month = params.has('month') ? Number(params.get('month')) - 1 : undefined;

const world = new World({ seed, population, profile, startMonth: month, plugins: apps });
const ctl = new SimController(world);
if (params.has('speed')) ctl.speed = Number(params.get('speed'));

new Hud(ctl, document.getElementById('panel')!);

const game = new Phaser.Game({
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
