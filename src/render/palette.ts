import type { AgeGroup, BuildingKind } from '../sim/types';

export const TILE = 16;

export const AGE_COLORS: Record<AgeGroup, number> = {
  toddler: 0xff9ecf,
  child: 0xffd23f,
  teen: 0xff8c42,
  adult: 0x4cc9f0,
  elderly: 0xb8a1ff,
};

export const BUILDING_COLORS: Record<BuildingKind, { fill: number; edge: number }> = {
  home: { fill: 0xe9d8a6, edge: 0x9c7a3c },
  hospital: { fill: 0xf4f4f4, edge: 0xc9302c },
  clinic: { fill: 0xd6ecff, edge: 0x2f6fb5 },
  police: { fill: 0x3d5a80, edge: 0x1d2d44 },
  school: { fill: 0xf4a261, edge: 0xa05a1c },
  office: { fill: 0x8d99ae, edge: 0x4a5568 },
  park: { fill: 0x95d5b2, edge: 0x40916c },
  gym: { fill: 0x9d4edd, edge: 0x5a189a },
  supermarket: { fill: 0xffd166, edge: 0xb08900 },
  cafe: { fill: 0xb5835a, edge: 0x6f4518 },
};

export const ROOFS = [0xc8553d, 0x8e5572, 0x588157, 0x3a6ea5, 0xbc6c25, 0x6d597a];

export const toCss = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
