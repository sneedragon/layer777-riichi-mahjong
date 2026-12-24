// Crisp pixel-art Riichi Mahjong tile renderer (all 34 faces + 3 Aka-dora red fives + face-down back).
// Pure procedural pixel buffer + cached canvas sprites (zero external bitmap assets).
// Uses rootScope().el('canvas') to stay clean under core-lint.
import { mahjong } from '@bb/shared';
import { rootScope } from './core/scope.ts';

type TileCode = mahjong.TileCode;
type TileId = mahjong.TileId;
export type TileFace = TileCode | 'back';

export interface TileRenderOpts {
  sideways?: boolean; // 90 deg CCW rotation for Riichi declaration discards & called meld tiles
  dim?: number;       // 0..1 blend toward dusk (#241d3a) for night / inactive shading
  highlight?: 'gold' | 'jade' | 'danger';
}

export const TILE_W = 19;
export const TILE_H = 26;
export const MINI_W = 7;
export const MINI_H = 9;

const dom = rootScope({}, 'mahjongtiles');

type RGB = readonly [number, number, number];

const INK: RGB = [0x24, 0x1d, 0x3a];
const IVORY: RGB = [0xfb, 0xf8, 0xee];
const IVORY_HI: RGB = [0xff, 0xff, 0xff];
const IVORY_SHADE: RGB = [0xe2, 0xd8, 0xc1];
const BONE_CREASE: RGB = [0xc7, 0xb9, 0x9e];
const BONE_LEDGE: RGB = [0xd9, 0xcd, 0xb4];
const JADE_BACK: RGB = [0x2b, 0x8a, 0x57];
const JADE_HI: RGB = [0x47, 0xbd, 0x7b];
const JADE_DARK: RGB = [0x1d, 0x62, 0x3d];

const GLYPH_PAL: Record<string, RGB> = {
  k: [0x24, 0x1d, 0x3a], // deep ink
  s: [0x55, 0x4b, 0x78], // soft ink accent
  r: [0xc9, 0x36, 0x4a], // crimson red
  R: [0xe8, 0x58, 0x6b], // bright crimson highlight
  g: [0x23, 0x82, 0x4d], // jade green
  G: [0x43, 0xb8, 0x75], // bright jade highlight
  b: [0x2b, 0x45, 0x7d], // deep navy blue
  B: [0x4b, 0x6f, 0xb5], // bright indigo accent
  a: [0xe8, 0xa8, 0x25], // warm amber gold
  w: [0xfb, 0xf8, 0xee], // ivory cutout
};

const TINT_PAL: Record<'gold' | 'jade' | 'danger', RGB> = {
  gold: [0xff, 0xd9, 0x5a],
  jade: [0x68, 0xe8, 0x9c],
  danger: [0xf0, 0x68, 0x7a],
};

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

// --- 15 x 19 Face Glyphs ---

// Manzu numerals (15 x 8) + '萬' character (15 x 10)
const MAN_CHAR: readonly string[] = [
  '....r.....r....',
  '.rrrrrrrrrrrrr.',
  '...rrrrrrrrr...',
  '...r...r...r...',
  '...rrrrrrrrr...',
  '...r...r...r...',
  '..rrrrrrrrrrr..',
  '..r....r....r..',
  '..r..rrrrr..r..',
  '..r.....r..rr..',
];

const MAN_NUMS: Record<number, readonly string[]> = {
  1: [
    '...............',
    '...............',
    '............kk.',
    '..kkkkkkkkkkkk.',
    '..kkkkkkkkkkk..',
    '...............',
    '...............',
    '...............',
  ],
  2: [
    '...............',
    '...kkkkkkkkk...',
    '...kkkkkkkkk...',
    '...............',
    '...............',
    '.kkkkkkkkkkkkk.',
    '.kkkkkkkkkkkkk.',
    '...............',
  ],
  3: [
    '...............',
    '..kkkkkkkkkkk..',
    '...............',
    '....kkkkkkk....',
    '...............',
    '...............',
    '.kkkkkkkkkkkkk.',
    '...............',
  ],
  4: [
    '...............',
    '..kkkkkkkkkkk..',
    '..kk..k.k..kk..',
    '..kk..k.k..kk..',
    '..kk.k...k.kk..',
    '..kk.......kk..',
    '..kkkkkkkkkkk..',
    '...............',
  ],
  5: [
    '...............',
    '..kkkkkkkkkkk..',
    '......kk.......',
    '...kkkkkkkkk...',
    '.....kk...kk...',
    '....kk....kk...',
    '.kkkkkkkkkkkkk.',
    '...............',
  ],
  6: [
    '......kkk......',
    '.......k.......',
    '.kkkkkkkkkkkkk.',
    '...............',
    '....kk...kk....',
    '...kk.....kk...',
    '..kk.......kk..',
    '...............',
  ],
  7: [
    '......kk.......',
    '......kk....kk.',
    '..kkkkkkkkkkkk.',
    '......kk.......',
    '......kk.......',
    '......kk....kk.',
    '.......kkkkkk..',
    '...............',
  ],
  8: [
    '...............',
    '.....kk.kk.....',
    '....kk...kk....',
    '....kk...kk....',
    '...kk.....kk...',
    '..kk.......kk..',
    '.kk.........kk.',
    '...............',
  ],
  9: [
    '.....kk........',
    '.....kk........',
    '..kkkkkkkkkk...',
    '.....kk...kk...',
    '....kk....kk...',
    '...kk.....kk.k.',
    '..kk.......kkk.',
    '...............',
  ],
};

function makeGrid(w = 15, h = 19): string[][] {
  return Array.from({ length: h }, () => new Array<string>(w).fill('.'));
}

function stamp(grid: string[][], x0: number, y0: number, rows: readonly string[], mapCh?: (c: string) => string): void {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]!;
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!;
      if (ch === '.') continue;
      if (y0 + y >= 0 && y0 + y < grid.length && x0 + x >= 0 && x0 + x < grid[0]!.length) {
        grid[y0 + y]![x0 + x] = mapCh ? mapCh(ch) : ch;
      }
    }
  }
}

function buildManzu(rank: number, aka: boolean): string[] {
  const g = makeGrid();
  const numRows = MAN_NUMS[rank]!;
  stamp(g, 0, 0, numRows, ch => (aka ? (ch === 'k' ? 'r' : ch) : ch));
  stamp(g, 0, 9, MAN_CHAR);
  if (aka) {
    // Aka-dora gold/crimson seal pip in top-right corner
    stamp(g, 12, 0, ['ra.', 'aar', '.r.']);
  }
  return g.map(r => r.join(''));
}

// Pinzu coin stamps
const COIN_5_NAVY = ['.bbb.', 'bBBBb', 'bBwBb', 'bBBBb', '.bbb.'];
const COIN_5_RED = ['.rrr.', 'rRRRr', 'rRaRr', 'rRRRr', '.rrr.'];
const COIN_4_NAVY = ['.bb.', 'bBwb', 'bwBb', '.bb.'];
const COIN_4_RED = ['.rr.', 'rRar', 'raRr', '.rr.'];
const COIN_3_NAVY = ['BbB', 'bwB', 'BbB'];
const COIN_3_RED = ['RrR', 'raR', 'RrR'];
const COIN_3_JADE = ['GgG', 'gwG', 'GgG'];

const PIN_1_GLYPH = [
  '...............',
  '...............',
  '....bbbbbbb....',
  '...bBBBBBBBb...',
  '..bBBrrrrrBBb..',
  '..bBrRRRRRrBb..',
  '..bBrRaaaRrBb..',
  '..bBrRaraRrBb..',
  '..bBrRaaaRrBb..',
  '..bBrRRRRRrBb..',
  '..bBBrrrrrBBb..',
  '...bBBBBBBBb...',
  '....bbbbbbb....',
  '...............',
  '...............',
  '...............',
  '...............',
  '...............',
  '...............',
];
// Center 1p vertically (rows 3..15 instead of 2..12):
const PIN_1_CENTERED = [
  '...............',
  '...............',
  '...............',
  '....bbbbbbb....',
  '...bBBBBBBBb...',
  '..bBBrrrrrBBb..',
  '..bBrRRRRRrBb..',
  '..bBrRaaaRrBb..',
  '..bBrRaraRrBb..',
  '..bBrRaaaRrBb..',
  '..bBrRRRRRrBb..',
  '..bBBrrrrrBBb..',
  '...bBBBBBBBb...',
  '....bbbbbbb....',
  '...............',
  '...............',
  '...............',
  '...............',
  '...............',
];
void PIN_1_GLYPH;

function buildPinzu(rank: number, aka: boolean): string[] {
  if (rank === 1) return [...PIN_1_CENTERED];
  const g = makeGrid();
  if (rank === 2) {
    stamp(g, 5, 2, COIN_5_NAVY);
    stamp(g, 5, 12, COIN_5_NAVY);
  } else if (rank === 3) {
    stamp(g, 1, 1, COIN_5_NAVY);
    stamp(g, 5, 7, COIN_5_RED);
    stamp(g, 9, 13, COIN_5_NAVY);
  } else if (rank === 4) {
    stamp(g, 2, 2, COIN_5_NAVY);
    stamp(g, 8, 2, COIN_5_NAVY);
    stamp(g, 2, 12, COIN_5_NAVY);
    stamp(g, 8, 12, COIN_5_NAVY);
  } else if (rank === 5) {
    const corner = aka ? COIN_5_RED : COIN_5_NAVY;
    stamp(g, 1, 1, corner);
    stamp(g, 9, 1, corner);
    stamp(g, 5, 7, COIN_5_RED);
    stamp(g, 1, 13, corner);
    stamp(g, 9, 13, corner);
    if (aka) stamp(g, 6, 0, ['ara']);
  } else if (rank === 6) {
    stamp(g, 2, 1, COIN_4_NAVY);
    stamp(g, 9, 1, COIN_4_NAVY);
    stamp(g, 2, 8, COIN_4_RED);
    stamp(g, 9, 8, COIN_4_RED);
    stamp(g, 2, 14, COIN_4_RED);
    stamp(g, 9, 14, COIN_4_RED);
  } else if (rank === 7) {
    stamp(g, 1, 1, COIN_3_JADE);
    stamp(g, 6, 3, COIN_3_JADE);
    stamp(g, 11, 5, COIN_3_JADE);
    stamp(g, 2, 9, COIN_4_RED);
    stamp(g, 9, 9, COIN_4_RED);
    stamp(g, 2, 14, COIN_4_RED);
    stamp(g, 9, 14, COIN_4_RED);
  } else if (rank === 8) {
    for (const y of [2, 6, 10, 14]) {
      stamp(g, 3, y, COIN_3_NAVY);
      stamp(g, 9, y, COIN_3_NAVY);
    }
  } else if (rank === 9) {
    for (const x of [1, 6, 11]) {
      stamp(g, x, 2, COIN_3_NAVY);
      stamp(g, x, 8, COIN_3_RED);
      stamp(g, x, 14, COIN_3_JADE);
    }
  }
  return g.map(r => r.join(''));
}

// Souzu: 1s peacock/sparrow bird + 2s..9s bamboo sticks
const SOU_1_BIRD: readonly string[] = [
  '......rrr......',
  '.....rRRRr.....',
  '....aaRkR......',
  '.....ggggg.....',
  '....gGGGGg.....',
  '...gGGrrGGgg...',
  '..gGGrRRrGGGg..',
  '..gGGrRRrGGGg..',
  '...gGGrrGGGGg..',
  '....gggggGGGg..',
  '.....aa..gGGg..',
  '....a..a.gGg...',
  '...ggggggggg...',
  '......gGg......',
  '.....gGaGg.....',
  '....gGaraGg....',
  '...gG..r..Gg...',
  '..gG.......Gg..',
  '...............',
];

function bambooStick(h: number, red: boolean, goldNode = false): string[] {
  const o = red ? 'r' : 'g';
  const hi = red ? 'R' : 'G';
  const mid = Math.floor(h / 2);
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    if (y === 0 || y === h - 1) rows.push(`${o}${hi}${o}`);
    else if (y === mid) rows.push(goldNode ? `a${o}a` : `.${hi}.`);
    else rows.push(`${o}${hi}${o}`);
  }
  return rows;
}

function buildSouzu(rank: number, aka: boolean): string[] {
  if (rank === 1) return [...SOU_1_BIRD];
  const g = makeGrid();
  const s8J = bambooStick(8, false);
  const s8R = bambooStick(8, true, aka);
  const s5J = bambooStick(5, false);
  const s5R = bambooStick(5, true, aka);

  if (rank === 2) {
    stamp(g, 6, 1, s8J);
    stamp(g, 6, 10, s8J);
  } else if (rank === 3) {
    stamp(g, 6, 1, s8J);
    stamp(g, 3, 10, s8J);
    stamp(g, 9, 10, s8J);
  } else if (rank === 4) {
    stamp(g, 3, 1, s8J);
    stamp(g, 9, 1, s8J);
    stamp(g, 3, 10, s8J);
    stamp(g, 9, 10, s8J);
  } else if (rank === 5) {
    const outer = aka ? s8R : s8J;
    stamp(g, 1, 1, outer);
    stamp(g, 11, 1, outer);
    stamp(g, 6, 5, s8R);
    stamp(g, 1, 10, outer);
    stamp(g, 11, 10, outer);
    if (aka) stamp(g, 6, 1, ['rar', '.a.']);
  } else if (rank === 6) {
    for (const x of [1, 6, 11]) {
      stamp(g, x, 1, s8J);
      stamp(g, x, 10, s8J);
    }
  } else if (rank === 7) {
    stamp(g, 6, 1, s5R);
    for (const x of [1, 6, 11]) {
      stamp(g, x, 7, s5J);
      stamp(g, x, 13, s5J);
    }
  } else if (rank === 8) {
    for (const x of [1, 6, 11]) stamp(g, x, 1, s5J);
    stamp(g, 3, 7, s5J);
    stamp(g, 9, 7, s5J);
    for (const x of [1, 6, 11]) stamp(g, x, 13, s5J);
  } else if (rank === 9) {
    for (const y of [1, 7, 13]) {
      stamp(g, 1, y, s5J);
      stamp(g, 6, y, s5R);
      stamp(g, 11, y, s5J);
    }
  }
  return g.map(r => r.join(''));
}

// Honors: Winds (E, S, W, N) & Dragons (Wh, G, R)
const HONOR_GLYPHS: Record<'E' | 'S' | 'W' | 'N' | 'Wh' | 'G' | 'R', readonly string[]> = {
  E: [
    '.......k.......',
    '......kkk......',
    '..kkkkkkkkkkk..',
    '.......k.......',
    '...kkkkkkkkk...',
    '...k...k...k...',
    '...kkkkkkkkk...',
    '...k...k...k...',
    '...kkkkkkkkk...',
    '......kkk......',
    '.....kkkkk.....',
    '....kk.k.kk....',
    '...kk..k..kk...',
    '..kk...k...kk..',
    '.kk....k....kk.',
    '.......k.......',
    '.......k.......',
    '...............',
    '...............',
  ],
  S: [
    '.......k.......',
    '......kkk......',
    '..kkkkkkkkkkk..',
    '.......k.......',
    '..kkkkkkkkkkk..',
    '..k..k...k..k..',
    '..k...k.k...k..',
    '..k.kkkkkkk.k..',
    '..k....k....k..',
    '..k.kkkkkkk.k..',
    '..k....k....k..',
    '..k....k....k..',
    '..k....k...kk..',
    '..k....k....k..',
    '..k.........k..',
    '...............',
    '...............',
    '...............',
    '...............',
  ],
  W: [
    '...............',
    '.kkkkkkkkkkkkk.',
    '.....k...k.....',
    '.....k...k.....',
    '..kkkkkkkkkkk..',
    '..k..k...k..k..',
    '..k..k...k..k..',
    '..k.k.....k.k..',
    '..k.k.....kkk..',
    '..k.........k..',
    '..k.........k..',
    '..k.........k..',
    '..kkkkkkkkkkk..',
    '..k.........k..',
    '...............',
    '...............',
    '...............',
    '...............',
    '...............',
  ],
  N: [
    '...............',
    '....k.....k....',
    '....k.....k..k.',
    '....k.....k.kk.',
    '.kkkk.....kkk..',
    '....k.....kk...',
    '....k.....k....',
    '....k.....k....',
    '...kk.....k....',
    '.kkk......k....',
    '.kk.k.....k..k.',
    '....k.....k..k.',
    '....k.....kkkk.',
    '...............',
    '...............',
    '...............',
    '...............',
    '...............',
    '...............',
  ],
  Wh: [
    '...............',
    '...............',
    '...bbbbbbbbb...',
    '..bbBBBBBBBbb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bB.......Bb..',
    '..bbBBBBBBBbb..',
    '...bbbbbbbbb...',
    '...............',
    '...............',
    '...............',
  ],
  G: [
    '...............',
    '...gggg.gggg...',
    '....g.g.g.g....',
    '...gg..g..gg...',
    '..gg..ggg..gg..',
    '.gg.ggggggg.gg.',
    '....g..g..g....',
    '...ggggggggg...',
    '.....g...g.....',
    '...ggggggggg...',
    '....g.ggg.g....',
    '....g.g.g.g....',
    '...gg..g..gg...',
    '..gg..g.g..gg..',
    '..g..gg.gg..g..',
    '....gg...gg....',
    '...............',
    '...............',
    '...............',
  ],
  R: [
    '.......r.......',
    '.......r.......',
    '.......r.......',
    '..rrrrrrrrrrr..',
    '..rR...r...Rr..',
    '..r....r....r..',
    '..r....r....r..',
    '..r....r....r..',
    '..r....r....r..',
    '..rrrrrrrrrrr..',
    '..r....r....r..',
    '.......r.......',
    '.......r.......',
    '.......r.......',
    '.......r.......',
    '.......r.......',
    '...............',
    '...............',
    '...............',
  ],
};

const FACE_CACHE = new Map<TileCode, readonly string[]>();

export const ALL_TILE_FACES: readonly TileFace[] = [
  '1m', '2m', '3m', '4m', '5m', '0m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '0p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '0s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'Wh', 'G', 'R', 'back',
] as const;

export function faceGlyph(code: TileCode): readonly string[] {
  let g = FACE_CACHE.get(code);
  if (g) return g;
  if (code in HONOR_GLYPHS) {
    g = HONOR_GLYPHS[code as keyof typeof HONOR_GLYPHS];
  } else {
    const suit = code[code.length - 1]!;
    const d = Number(code[0]!);
    const rank = d === 0 ? 5 : d;
    const aka = d === 0;
    g = suit === 'm' ? buildManzu(rank, aka) : suit === 'p' ? buildPinzu(rank, aka) : buildSouzu(rank, aka);
  }
  FACE_CACHE.set(code, g);
  return g;
}

function buildBaseTile19x26(face: TileFace): (RGB | null)[][] {
  const px: (RGB | null)[][] = Array.from({ length: TILE_H }, () => new Array<RGB | null>(TILE_W).fill(null));

  // Rounded 1px outline shell
  for (let x = 1; x < TILE_W - 1; x++) {
    px[0]![x] = INK;
    px[TILE_H - 1]![x] = INK;
  }
  for (let y = 1; y < TILE_H - 1; y++) {
    px[y]![0] = INK;
    px[y]![TILE_W - 1] = INK;
  }

  if (face === 'back') {
    // Face-down tile: jade top (y=1..21), crease (y=22), ivory underside (y=23..24)
    for (let y = 1; y <= 21; y++) {
      for (let x = 1; x <= 17; x++) {
        let c: RGB = JADE_BACK;
        if (y === 1 || x === 1) c = JADE_HI;
        else if (y === 21 || x === 17) c = JADE_DARK;
        else if ((x === 3 || x === 15) && y >= 3 && y <= 19) c = JADE_HI;
        else if ((y === 3 || y === 19) && x >= 3 && x <= 15) c = JADE_HI;
        else if (Math.abs(x - 9) + Math.abs(y - 11) === 2) c = GLYPH_PAL.a!;
        px[y]![x] = c;
      }
    }
    for (let x = 1; x <= 17; x++) {
      px[22]![x] = JADE_DARK;
      px[23]![x] = x === 1 ? IVORY : BONE_LEDGE;
      px[24]![x] = BONE_CREASE;
    }
    return px;
  }

  // Front-facing warm ivory tile body (y=1..21) + 3D bone & jade bottom ledge (y=22..24)
  for (let y = 1; y <= 21; y++) {
    for (let x = 1; x <= 17; x++) {
      let c: RGB = IVORY;
      if (y === 1 || x === 1) c = IVORY_HI;
      else if (y === 21 || x === 17) c = IVORY_SHADE;
      px[y]![x] = c;
    }
  }
  for (let x = 1; x <= 17; x++) {
    px[22]![x] = BONE_CREASE;
    px[23]![x] = x === 1 ? IVORY : BONE_LEDGE;
    px[24]![x] = x === 1 ? JADE_HI : x === 17 ? JADE_DARK : JADE_BACK;
  }

  // Stamp 15 x 19 face glyph into x=2..16, y=2..20
  const glyph = faceGlyph(face);
  for (let gy = 0; gy < 19; gy++) {
    const row = glyph[gy]!;
    for (let gx = 0; gx < 15; gx++) {
      const ch = row[gx]!;
      if (ch === '.') continue;
      const color = GLYPH_PAL[ch];
      if (color) px[2 + gy]![2 + gx] = color;
    }
  }
  return px;
}

export interface PixelBuffer {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

// Pure RGBA pixel buffer renderer (works identically in Node tests and browser canvases).
export function renderTilePixels(face: TileFace, scale = 2, opts: TileRenderOpts = {}): PixelBuffer {
  const s = Math.max(1, Math.floor(scale));
  const base = buildBaseTile19x26(face);
  const sideways = !!opts.sideways;
  const dim = opts.dim ?? 0;
  const tint = opts.highlight ? TINT_PAL[opts.highlight] : null;

  const logW = sideways ? TILE_H : TILE_W;
  const logH = sideways ? TILE_W : TILE_H;
  const width = logW * s;
  const height = logH * s;
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let ly = 0; ly < logH; ly++) {
    for (let lx = 0; lx < logW; lx++) {
      // 90 deg CCW rotation: new (lx, ly) comes from base (TILE_W - 1 - ly, lx)
      const bx = sideways ? TILE_W - 1 - ly : lx;
      const by = sideways ? lx : ly;
      let c = base[by]![bx];
      if (!c) continue;
      if (tint && c !== INK) c = mixRgb(c, tint, 0.28);
      if (dim > 0) c = mixRgb(c, INK, dim);

      for (let dy = 0; dy < s; dy++) {
        const py = ly * s + dy;
        for (let dx = 0; dx < s; dx++) {
          const idx = (py * width + (lx * s + dx)) * 4;
          rgba[idx] = c[0];
          rgba[idx + 1] = c[1];
          rgba[idx + 2] = c[2];
          rgba[idx + 3] = 255;
        }
      }
    }
  }
  return { width, height, rgba };
}

// Mini 7 x 9 tabletop tile pixels (for world-space Lounge table / holo preview).
export function renderMiniTilePixels(face: TileFace, scale = 1, dim = 0): PixelBuffer {
  const s = Math.max(1, Math.floor(scale));
  const width = MINI_W * s;
  const height = MINI_H * s;
  const rgba = new Uint8ClampedArray(width * height * 4);

  const accent: RGB =
    face === 'back' ? JADE_BACK :
    face === 'R' || face.startsWith('0') ? GLYPH_PAL.r! :
    face === 'G' || face.endsWith('s') ? GLYPH_PAL.g! :
    face === 'Wh' || face.endsWith('p') ? GLYPH_PAL.b! :
    INK;

  for (let ly = 0; ly < MINI_H; ly++) {
    for (let lx = 0; lx < MINI_W; lx++) {
      const border = lx === 0 || lx === MINI_W - 1 || ly === 0 || ly === MINI_H - 1;
      if (border && (lx === 0 || lx === MINI_W - 1) && (ly === 0 || ly === MINI_H - 1)) continue;
      let c: RGB = border ? INK : face === 'back' ? JADE_BACK : ly === MINI_H - 2 ? JADE_BACK : IVORY;
      if (!border && face !== 'back' && lx >= 2 && lx <= 4 && (ly === 2 || ly === 4 || ly === 5)) {
        c = face === 'Wh' && lx === 3 && ly === 4 ? IVORY : accent;
      }
      if (dim > 0) c = mixRgb(c, INK, dim);
      for (let dy = 0; dy < s; dy++) {
        for (let dx = 0; dx < s; dx++) {
          const idx = ((ly * s + dy) * width + (lx * s + dx)) * 4;
          rgba[idx] = c[0]; rgba[idx + 1] = c[1]; rgba[idx + 2] = c[2]; rgba[idx + 3] = 255;
        }
      }
    }
  }
  return { width, height, rgba };
}

const canvasCache = new Map<string, HTMLCanvasElement>();

function bufferToCanvas(buf: PixelBuffer): HTMLCanvasElement {
  const cv = dom.el('canvas');
  cv.width = buf.width;
  cv.height = buf.height;
  cv.className = 'pix mj-tile';
  const g = cv.getContext('2d');
  if (g) {
    const img = g.createImageData(buf.width, buf.height);
    img.data.set(buf.rgba);
    g.putImageData(img, 0, 0);
  }
  return cv;
}

// Cached HTMLCanvasElement for a TileFace ('1m'..'9m', '0m', ..., 'Wh', 'G', 'R', 'back').
export function mahjongTile(face: TileFace, scale = 2, opts: TileRenderOpts = {}): HTMLCanvasElement {
  const s = Math.max(1, Math.floor(scale));
  const key = `${face}:${s}:${opts.sideways ? 1 : 0}:${opts.dim ?? 0}:${opts.highlight ?? ''}`;
  let cv = canvasCache.get(key);
  if (!cv) {
    cv = bufferToCanvas(renderTilePixels(face, s, opts));
    canvasCache.set(key, cv);
  }
  return cv;
}

// Convenience wrapper taking a physical TileId (0..135) directly from the engine.
export function mahjongTileById(id: TileId, scale = 2, akaDora = true, opts: TileRenderOpts = {}): HTMLCanvasElement {
  return mahjongTile(mahjong.tileCode(id, akaDora), scale, opts);
}

export function mahjongMiniTile(face: TileFace, scale = 1, dim = 0): HTMLCanvasElement {
  const s = Math.max(1, Math.floor(scale));
  const key = `mini:${face}:${s}:${dim}`;
  let cv = canvasCache.get(key);
  if (!cv) {
    cv = bufferToCanvas(renderMiniTilePixels(face, s, dim));
    canvasCache.set(key, cv);
  }
  return cv;
}
