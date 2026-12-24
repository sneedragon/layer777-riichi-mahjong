// Interactive 5-lesson Riichi Mahjong tutorial, visual Yaku guide, and plain-English tile/wait helpers.
// Strictly zero Phaser / Colyseus / WorldScene coupling so both Layer 777 and standalone mahjong.sevensevenseven.net
// mount the exact same interactive walkthrough and helpers.
import { mahjong } from '@bb/shared';
import type { Scope } from './core/scope.ts';
import { mahjongTile, type TileFace, type TileRenderOpts } from './mahjongtiles.ts';
import { mahjongTileHD } from './mahjong-tile-hd.ts';
import { btn, el } from './ui/kit.ts';

type Meld = mahjong.Meld;
type MeldType = mahjong.MeldType;
type ScoreResult = mahjong.ScoreResult;
type TileCode = mahjong.TileCode;
type TileId = mahjong.TileId;
type TileKind = mahjong.TileKind;
type Wind = mahjong.Wind;
type YakuName = mahjong.YakuName;

export const TOTAL_TUTORIAL_LESSONS = 5 as const;
export type LessonNumber = 1 | 2 | 3 | 4 | 5;

export const LESSON_TITLES: Record<LessonNumber, string> = {
  1: 'The Tiles & Dora',
  2: '4 Sets + 1 Pair',
  3: 'Calling & Yaku',
  4: 'Riichi & Winning',
  5: 'Furiten & Practice',
};

const HONOR_PLAIN_NAMES: Record<number, string> = {
  27: 'East Wind',
  28: 'South Wind',
  29: 'West Wind',
  30: 'North Wind',
  31: 'White Dragon',
  32: 'Green Dragon',
  33: 'Red Dragon',
};

export function kindPlainName(kind: TileKind): string {
  if (kind >= 27) return HONOR_PLAIN_NAMES[kind] ?? 'Honor';
  const rank = (kind % 9) + 1;
  if (kind < 9) return `${rank} Character${rank === 1 ? '' : 's'}`;
  if (kind < 18) return `${rank} Dot${rank === 1 ? '' : 's'}`;
  return `${rank} Bamboo`;
}

export function tilePlainName(
  id: TileId,
  doraKinds?: ReadonlySet<TileKind>,
  akaDora = true,
): string {
  const kind = mahjong.kindOf(id);
  const base = kindPlainName(kind);
  const aka = mahjong.isAka(id, akaDora);
  const dora = doraKinds?.has(kind) ?? false;
  if (aka && dora) return `${base} · Red Dora + Dora`;
  if (aka) return `${base} · Red Dora`;
  if (dora) return `${base} · Dora`;
  return base;
}

export function doraKindsFromIndicators(indicators: readonly TileId[]): Set<TileKind> {
  const out = new Set<TileKind>();
  for (const ind of indicators) {
    out.add(mahjong.doraFromIndicator(mahjong.kindOf(ind)));
  }
  return out;
}

export interface DoraPreviewInfo {
  indicatorKind: TileKind;
  indicatorCode: TileCode;
  indicatorName: string;
  doraKind: TileKind;
  doraCode: TileCode;
  doraName: string;
}

export function describeDoraIndicator(ind: TileId | TileCode): DoraPreviewInfo {
  const indicatorKind = typeof ind === 'number' ? mahjong.kindOf(ind) : (mahjong.parseKind(ind) ?? 0);
  const indicatorCode = typeof ind === 'number' ? mahjong.tileCode(ind, true) : ind;
  const doraKind = mahjong.doraFromIndicator(indicatorKind);
  const doraCode = mahjong.kindCode(doraKind);
  return {
    indicatorKind,
    indicatorCode,
    indicatorName: kindPlainName(indicatorKind),
    doraKind,
    doraCode,
    doraName: kindPlainName(doraKind),
  };
}

export interface WaitEvalInfo {
  waitKind: TileKind;
  ronValid: boolean;
  ronHan: number;
  ronYakuman: boolean;
  tsumoValid: boolean;
  tsumoHan: number;
}

// Evaluates whether a 13-tile Tenpai hand actually has a legal Yaku on each wait tile for Ron and Tsumo.
export function evaluateTenpaiWait(
  closed13: readonly TileId[],
  melds: readonly Meld[],
  waitKind: TileKind,
  ctx: {
    seatWind: Wind;
    roundWind: Wind;
    riichi: boolean;
    doubleRiichi?: boolean;
    doraIndicators: readonly TileId[];
  },
): WaitEvalInfo {
  const held = new Set<TileId>(closed13);
  for (const m of melds) for (const t of m.tiles) held.add(t);
  const base = waitKind * 4;
  // Pick a plain copy first so we don't assume an unseen Red Five unless all 3 plain copies are already held.
  const winTile = [1, 2, 3, 0].map(off => base + off).find(id => !held.has(id)) ?? base + 1;
  const closedTiles = [...closed13, winTile];

  const ronRes = mahjong.evaluateHand({
    closedTiles,
    melds,
    winTile,
    isTsumo: false,
    seatWind: ctx.seatWind,
    roundWind: ctx.roundWind,
    riichi: ctx.riichi,
    doubleRiichi: ctx.doubleRiichi,
    doraIndicators: ctx.doraIndicators,
    akaDora: true,
    kuitan: true,
  });

  const tsumoRes = mahjong.evaluateHand({
    closedTiles,
    melds,
    winTile,
    isTsumo: true,
    seatWind: ctx.seatWind,
    roundWind: ctx.roundWind,
    riichi: ctx.riichi,
    doubleRiichi: ctx.doubleRiichi,
    doraIndicators: ctx.doraIndicators,
    akaDora: true,
    kuitan: true,
  });

  return {
    waitKind,
    ronValid: ronRes.valid,
    ronHan: ronRes.han,
    ronYakuman: ronRes.yakumanCount > 0,
    tsumoValid: tsumoRes.valid,
    tsumoHan: tsumoRes.han,
  };
}

// --- Scoped pixel-tile canvas helpers (zero bare createElement calls) ---

export function scopeTileCanvas(
  s: Scope,
  face: TileFace,
  scale = 2,
  opts: TileRenderOpts = {},
): HTMLCanvasElement {
  const src = mahjongTile(face, scale, opts);
  const cv = s.el('canvas');
  cv.width = src.width;
  cv.height = src.height;
  cv.className = opts.sideways ? 'pix mj-tile sideways' : 'pix mj-tile';
  const ctx = cv.getContext('2d');
  if (ctx) ctx.drawImage(src, 0, 0);
  return cv;
}

export function scopeTileById(
  s: Scope,
  id: TileId,
  scale = 2,
  opts: TileRenderOpts = {},
): HTMLCanvasElement {
  return scopeTileCanvas(s, mahjong.tileCode(id, true), scale, opts);
}

export function scopeTileByKind(
  s: Scope,
  kind: TileKind,
  scale = 2,
  opts: TileRenderOpts = {},
): HTMLCanvasElement {
  return scopeTileCanvas(s, mahjong.kindCode(kind), scale, opts);
}

export type TileBadgeSuit = 'm' | 'p' | 's' | 'w' | 'dw' | 'dg' | 'dr';

export interface TileCornerBadge {
  label: string;
  suit: TileBadgeSuit;
  aka?: boolean;
}

export function tileCornerBadge(face: TileFace): TileCornerBadge | null {
  if (face === 'back') return null;
  if (face === 'E' || face === 'S' || face === 'W' || face === 'N') {
    return { label: face, suit: 'w' };
  }
  if (face === 'Wh') return { label: 'Wh', suit: 'dw' };
  if (face === 'G') return { label: 'G', suit: 'dg' };
  if (face === 'R') return { label: 'R', suit: 'dr' };
  if (face.length === 2) {
    const ch = face[0]!;
    const s = face[1];
    if (s === 'm' || s === 'p' || s === 's') {
      if (ch === '0') return { label: '5', suit: s, aka: true };
      if (ch >= '1' && ch <= '9') return { label: ch, suit: s };
    }
  }
  return null;
}

export function scopeTileHDCanvas(
  s: Scope,
  face: TileFace,
  opts: TileRenderOpts = {},
): HTMLCanvasElement {
  const src = mahjongTileHD(face, opts);
  const cv = s.el('canvas');
  cv.width = src.width;
  cv.height = src.height;
  cv.className = opts.sideways ? 'mj-tile mj-tile-hd sideways' : 'mj-tile mj-tile-hd';
  const ctx = cv.getContext('2d');
  if (ctx) ctx.drawImage(src, 0, 0);
  return cv;
}

export function scopeTileFace(
  s: Scope,
  face: TileFace,
  _scale = 2,
  opts: TileRenderOpts = {},
): HTMLElement {
  const wrap = s.el('span');
  wrap.className = opts.sideways ? 'mj-tface sideways' : 'mj-tface';
  wrap.append(scopeTileHDCanvas(s, face, opts));
  const badge = tileCornerBadge(face);
  if (badge) {
    const idx = s.el('span');
    idx.className = badge.aka ? `mj-tidx suit-${badge.suit} aka` : `mj-tidx suit-${badge.suit}`;
    idx.textContent = badge.label;
    wrap.append(idx);
  }
  return wrap;
}

export function scopeIndexedTileById(
  s: Scope,
  id: TileId,
  scale = 2,
  opts: TileRenderOpts = {},
): HTMLElement {
  return scopeTileFace(s, mahjong.tileCode(id, true), scale, opts);
}

export function scopeIndexedTileByKind(
  s: Scope,
  kind: TileKind,
  scale = 2,
  opts: TileRenderOpts = {},
): HTMLElement {
  return scopeTileFace(s, mahjong.kindCode(kind), scale, opts);
}

// --- Visual Yaku Guide (Beginner Essentials first, every example hand engine-verified) ---

export interface YakuExampleMeldSpec {
  type: MeldType;
  tiles: string;
}

export interface YakuVisualEntry {
  name: string;
  desc: string;
  tag: string;
  closed: string;
  melds?: readonly YakuExampleMeldSpec[];
  win: TileCode;
  expectYaku: YakuName;
  evalOpts?: {
    isTsumo?: boolean;
    riichi?: boolean;
    seatWind?: Wind;
    roundWind?: Wind;
  };
}

export interface YakuVisualGroup {
  group: string;
  subtitle?: string;
  essential?: boolean;
  items: readonly YakuVisualEntry[];
}

export const YAKU_VISUAL_GUIDE: readonly YakuVisualGroup[] = [
  {
    group: 'Beginner Essentials — Your Core Winning Patterns',
    subtitle: 'Know these five and you can play confident Riichi Mahjong right away.',
    essential: true,
    items: [
      {
        name: 'Riichi',
        desc: 'Keep your hand closed, reach Tenpai (1 tile from winning), and bet a 1,000-point stick.',
        tag: '1 Han · Closed',
        closed: '123m 456p 78p 234s WW',
        win: '9p',
        expectYaku: 'Riichi',
        evalOpts: { riichi: true },
      },
      {
        name: 'Tanyao (All Simples)',
        desc: 'Build your whole hand from suited tiles 2 through 8, with no 1s, 9s, Winds, or Dragons.',
        tag: '1 Han · Open OK',
        closed: '234m 406p 67s 88s',
        melds: [{ type: 'chi', tiles: '345s' }],
        win: '8s',
        expectYaku: 'Tanyao',
      },
      {
        name: 'Yakuhai (Dragons & Your Wind)',
        desc: 'A triplet or Kan of any Dragon, the Round Wind, or your own Seat Wind.',
        tag: '1 Han · Open OK',
        closed: '123m 456p 78s 99m',
        melds: [{ type: 'pon', tiles: 'RRR' }],
        win: '9s',
        expectYaku: 'Yakuhai: Chun',
      },
      {
        name: 'Pinfu',
        desc: 'Four sequences, a pair that gives no Yakuhai bonus, and a two-sided sequence wait.',
        tag: '1 Han · Closed',
        closed: '123m 345p 67p 234s 99s',
        win: '8p',
        expectYaku: 'Pinfu',
      },
      {
        name: 'Menzen Tsumo',
        desc: 'Draw your own winning tile from the wall while your hand is still completely closed.',
        tag: '1 Han · Closed',
        closed: '123m 567p 234s 789s N',
        win: 'N',
        expectYaku: 'Menzen Tsumo',
        evalOpts: { isTsumo: true },
      },
    ],
  },
  {
    group: '1–2 Han — Common Sequence & Triplet Upgrades',
    items: [
      {
        name: 'Iipeikou (Twin Sequences)',
        desc: 'Two identical sequences in the same suit inside a closed hand.',
        tag: '1 Han · Closed',
        closed: '234m 234m 456p 67s 99p',
        win: '8s',
        expectYaku: 'Iipeikou',
      },
      {
        name: 'Chiitoitsu (Seven Pairs)',
        desc: 'Seven distinct pairs instead of four sets and a pair.',
        tag: '2 Han · Closed',
        closed: '11m 44m 22p 77p 33s 88s E',
        win: 'E',
        expectYaku: 'Chiitoitsu',
      },
      {
        name: 'Toitoi (All Triplets)',
        desc: 'Four triplets or Kans (called or concealed) plus any pair.',
        tag: '2 Han · Open OK',
        closed: '222m 88s 55p',
        melds: [
          { type: 'pon', tiles: '777p' },
          { type: 'pon', tiles: 'WWW' },
        ],
        win: '8s',
        expectYaku: 'Toitoi',
      },
      {
        name: 'Sanankou (Three Concealed Triplets)',
        desc: 'Three triplets drawn into your own hand without calling Pon on them.',
        tag: '2 Han · Open OK',
        closed: '111m 444p 777s 23m 99p',
        win: '4m',
        expectYaku: 'Sanankou',
      },
      {
        name: 'Sanshoku Doujun (Mixed Triple Sequence)',
        desc: 'The exact same numbered run across Characters, Dots, and Bamboo.',
        tag: '2 Han (1 Open)',
        closed: '234m 234p 23s 789p 99m',
        win: '4s',
        expectYaku: 'Sanshoku Doujun',
      },
      {
        name: 'Ittsuu (Pure Straight)',
        desc: '1-2-3, 4-5-6, and 7-8-9 all in the same suit.',
        tag: '2 Han (1 Open)',
        closed: '123m 456m 78m 345p 22s',
        win: '9m',
        expectYaku: 'Ittsuu',
      },
      {
        name: 'Chanta (Half Outside Hand)',
        desc: 'Every set and the pair includes at least one 1, 9, or Honor tile.',
        tag: '2 Han (1 Open)',
        closed: '123m 789p 78s EEE 99m',
        win: '9s',
        expectYaku: 'Chanta',
      },
    ],
  },
  {
    group: '3–6 Han — Single-Suit Flushes & Pure Terminals',
    items: [
      {
        name: 'Honitsu (Half Flush)',
        desc: 'One numbered suit combined with Wind or Dragon tiles.',
        tag: '3 Han (2 Open)',
        closed: '123p 456p 78p EEE GG',
        win: '9p',
        expectYaku: 'Honitsu',
      },
      {
        name: 'Junchan (Pure Outside Hand)',
        desc: 'Every set and the pair includes a 1 or 9, with no Honor tiles at all.',
        tag: '3 Han (2 Open)',
        closed: '123m 789m 123p 78s 99p',
        win: '9s',
        expectYaku: 'Junchan',
      },
      {
        name: 'Chinitsu (Full Flush)',
        desc: 'All 14 tiles belong to a single numbered suit.',
        tag: '6 Han (5 Open)',
        closed: '123s 345s 567s 78s 99s',
        win: '9s',
        expectYaku: 'Chinitsu',
      },
    ],
  },
  {
    group: 'Yakuman — Limit Hands',
    items: [
      {
        name: 'Kokushi Musou (Thirteen Orphans)',
        desc: 'One of each 1, 9, Wind, and Dragon, plus one matching pair.',
        tag: 'Yakuman · Closed',
        closed: '1m 9m 1p 9p 1s 9s E S W N Wh G R',
        win: 'E',
        expectYaku: 'Kokushi Musou',
      },
      {
        name: 'Suuankou (Four Concealed Triplets)',
        desc: 'Four triplets completed entirely by your own draws.',
        tag: 'Yakuman · Closed',
        closed: '222m 555p 888p 33s 99s',
        win: '3s',
        expectYaku: 'Suuankou',
        evalOpts: { isTsumo: true },
      },
      {
        name: 'Daisangen (Big Three Dragons)',
        desc: 'Triplets or Kans of White, Green, and Red Dragons.',
        tag: 'Yakuman · Open OK',
        closed: 'WhWhWh GGG 23m 55p',
        melds: [{ type: 'pon', tiles: 'RRR' }],
        win: '4m',
        expectYaku: 'Daisangen',
      },
      {
        name: 'Chuuren Poutou (Nine Gates)',
        desc: '1-1-1-2-3-4-5-6-7-8-9-9-9 in one suit plus any extra tile in that suit.',
        tag: 'Yakuman · Closed',
        closed: '1112345678999m',
        win: '5m',
        expectYaku: 'Chuuren Poutou',
      },
    ],
  },
];

export function parseYakuExampleTiles(entry: YakuVisualEntry): {
  closedPre: TileId[];
  melds: Meld[];
  winTile: TileId;
} {
  const used = new Set<TileId>();
  const closedPre = mahjong.parseTiles(entry.closed, used, true);
  const [winTile] = mahjong.parseTiles(entry.win, used, true);
  const melds: Meld[] = (entry.melds ?? []).map(ms => {
    const tiles = mahjong.parseTiles(ms.tiles, used, true);
    return {
      type: ms.type,
      tiles,
      ...(ms.type !== 'ankan' ? { calledTile: tiles[0]!, fromSeat: 1 } : {}),
    };
  });
  return { closedPre, melds, winTile: winTile! };
}

export function evalYakuExample(entry: YakuVisualEntry): ScoreResult {
  const { closedPre, melds, winTile } = parseYakuExampleTiles(entry);
  return mahjong.evaluateHand({
    closedTiles: [...closedPre, winTile],
    melds,
    winTile,
    isTsumo: entry.evalOpts?.isTsumo ?? false,
    seatWind: entry.evalOpts?.seatWind ?? 'S',
    roundWind: entry.evalOpts?.roundWind ?? 'E',
    riichi: entry.evalOpts?.riichi ?? false,
    akaDora: true,
    kuitan: true,
  });
}

// ============================================================================
// Pure 5-Lesson Interactive Tutorial State Machine
// ============================================================================

export const LESSON1_DORA_DEMOS: readonly TileCode[] = ['3m', '9p', '4s', 'E', 'N', 'R'];

export interface TutorialState {
  lesson: LessonNumber;
  // Lesson 1: selected Dora indicator demo
  doraDemo: TileCode;
  // Lesson 2: 14-tile hand -> discard stray North Wind to reach Tenpai on 3s / 6s
  l2Hand: TileId[];
  l2StrayId: TileId;
  l2Discarded: TileId | null;
  l2Waits: TileKind[];
  l2Feedback: string;
  l2FeedbackTone: 'info' | 'hint' | 'ok';
  // Lesson 3: Opponent discards Red Dragon -> Call Pon -> discard stray West Wind -> Tenpai on 5s / 8s
  l3Step: 'claim_pon' | 'discard_stray' | 'done';
  l3Hand: TileId[];
  l3OppDiscard: TileId;
  l3StrayId: TileId;
  l3Melds: Meld[];
  l3MyDiscard: TileId | null;
  l3Waits: TileKind[];
  l3Feedback: string;
  l3FeedbackTone: 'info' | 'hint' | 'ok';
  // Lesson 4: Click Riichi -> discard gold 9m -> Opponent drops 5s -> click Ron! -> ScoreResult
  l4Step: 'arm_riichi' | 'discard_riichi' | 'call_ron' | 'won';
  l4Hand: TileId[];
  l4RiichiDiscardId: TileId;
  l4DoraIndicator: TileId;
  l4WinTile: TileId;
  l4Waits: TileKind[];
  l4Score: ScoreResult | null;
  l4Feedback: string;
  l4FeedbackTone: 'info' | 'hint' | 'ok';
}

function buildLesson2Defaults(): Pick<
  TutorialState,
  'l2Hand' | 'l2StrayId' | 'l2Discarded' | 'l2Waits' | 'l2Feedback' | 'l2FeedbackTone'
> {
  const used = new Set<TileId>();
  // 1-2-3m, 2-3-4p, 7-7-7p, 4-5s, 8-8s + stray North Wind
  const base13 = mahjong.sortTiles(mahjong.parseTiles('123m 234p 777p 45s 88s', used, true));
  const [stray] = mahjong.parseTiles('N', used, true);
  return {
    l2Hand: [...base13, stray!],
    l2StrayId: stray!,
    l2Discarded: null,
    l2Waits: [],
    l2Feedback: 'Click the lone tile that doesn\'t fit any set or pair to reach Tenpai.',
    l2FeedbackTone: 'info',
  };
}

function buildLesson3Defaults(): Pick<
  TutorialState,
  | 'l3Step'
  | 'l3Hand'
  | 'l3OppDiscard'
  | 'l3StrayId'
  | 'l3Melds'
  | 'l3MyDiscard'
  | 'l3Waits'
  | 'l3Feedback'
  | 'l3FeedbackTone'
> {
  const used = new Set<TileId>();
  const [oppR] = mahjong.parseTiles('R', used, true);
  const base12 = mahjong.sortTiles(mahjong.parseTiles('234m 345p 67s 99s RR', used, true));
  const [strayW] = mahjong.parseTiles('W', used, true);
  // Keep hand sorted cleanly (`234m 345p 67s 99s W RR`)
  const hand = mahjong.sortTiles([...base12, strayW!]);
  return {
    l3Step: 'claim_pon',
    l3Hand: hand,
    l3OppDiscard: oppR!,
    l3StrayId: strayW!,
    l3Melds: [],
    l3MyDiscard: null,
    l3Waits: [],
    l3Feedback: 'West seat just discarded a Red Dragon, and you hold two more. Click Pon to claim your triplet and lock in a 1 Han Yaku.',
    l3FeedbackTone: 'info',
  };
}

function buildLesson4Defaults(): Pick<
  TutorialState,
  | 'l4Step'
  | 'l4Hand'
  | 'l4RiichiDiscardId'
  | 'l4DoraIndicator'
  | 'l4WinTile'
  | 'l4Waits'
  | 'l4Score'
  | 'l4Feedback'
  | 'l4FeedbackTone'
> {
  const used = new Set<TileId>();
  const [doraInd] = mahjong.parseTiles('3m', used, true); // Dora -> 4m
  const base13 = mahjong.sortTiles(mahjong.parseTiles('234m 340p 678p 34s 66s', used, true));
  const [drawn9m] = mahjong.parseTiles('9m', used, true);
  const [win5s] = mahjong.parseTiles('5s', used, true);
  return {
    l4Step: 'arm_riichi',
    l4Hand: [...base13, drawn9m!],
    l4RiichiDiscardId: drawn9m!,
    l4DoraIndicator: doraInd!,
    l4WinTile: win5s!,
    l4Waits: [],
    l4Score: null,
    l4Feedback: 'Your hand is closed and one discard away from Tenpai. Click Riichi to declare ready.',
    l4FeedbackTone: 'info',
  };
}

export function createTutorialState(lesson: LessonNumber = 1): TutorialState {
  return {
    lesson,
    doraDemo: '9p',
    ...buildLesson2Defaults(),
    ...buildLesson3Defaults(),
    ...buildLesson4Defaults(),
  };
}

export function setTutorialLesson(st: TutorialState, lesson: LessonNumber): void {
  st.lesson = lesson;
}

export function nextTutorialLesson(st: TutorialState): void {
  if (st.lesson < 5) st.lesson = (st.lesson + 1) as LessonNumber;
}

export function prevTutorialLesson(st: TutorialState): void {
  if (st.lesson > 1) st.lesson = (st.lesson - 1) as LessonNumber;
}

export function resetTutorialLesson(st: TutorialState): void {
  if (st.lesson === 1) {
    st.doraDemo = '9p';
  } else if (st.lesson === 2) {
    Object.assign(st, buildLesson2Defaults());
  } else if (st.lesson === 3) {
    Object.assign(st, buildLesson3Defaults());
  } else if (st.lesson === 4) {
    Object.assign(st, buildLesson4Defaults());
  }
}

export function pickTutorialDoraDemo(st: TutorialState, code: TileCode): void {
  st.doraDemo = code;
}

export function clickTutorialHandTile(st: TutorialState, tileId: TileId): boolean {
  if (st.lesson === 2) {
    if (st.l2Discarded !== null) return false;
    if (!st.l2Hand.includes(tileId)) return false;
    if (tileId === st.l2StrayId) {
      st.l2Hand = st.l2Hand.filter(id => id !== tileId);
      st.l2Discarded = tileId;
      st.l2Waits = mahjong.getWaits(mahjong.countsOfTiles(st.l2Hand), 0);
      st.l2Feedback = 'Tenpai! With three sets (1-2-3m, 2-3-4p, 7-7-7p) and your 8-8s pair in place, either 3 Bamboo or 6 Bamboo finishes your fourth set.';
      st.l2FeedbackTone = 'ok';
      return true;
    }
    const kind = mahjong.kindOf(tileId);
    const name = kindPlainName(kind);
    if (kind === 25) {
      st.l2Feedback = `Keep ${name} — those two tiles form your pair, and every standard hand needs 4 sets + 1 pair. Toss the lone North Wind on the right instead.`;
    } else if (kind === 21 || kind === 22) {
      st.l2Feedback = `Hold onto ${name}! Together, 4 and 5 Bamboo wait on both 3 Bamboo and 6 Bamboo. Click the isolated North Wind on the end.`;
    } else {
      st.l2Feedback = `${name} is already locked into a finished 3-tile set. Look at the far right for the lone Wind tile that doesn't connect to anything.`;
    }
    st.l2FeedbackTone = 'hint';
    return false;
  }

  if (st.lesson === 3) {
    if (st.l3Step === 'claim_pon') {
      st.l3Feedback = 'Click the Pon button first to claim the Red Dragon before discarding from your hand.';
      st.l3FeedbackTone = 'hint';
      return false;
    }
    if (st.l3Step !== 'discard_stray') return false;
    if (!st.l3Hand.includes(tileId)) return false;
    if (tileId === st.l3StrayId) {
      st.l3Hand = st.l3Hand.filter(id => id !== tileId);
      st.l3MyDiscard = tileId;
      const meldCounts = new Array<number>(34).fill(0);
      for (const m of st.l3Melds) for (const t of m.tiles) meldCounts[t >> 2]!++;
      st.l3Waits = mahjong.getWaits(mahjong.countsOfTiles(st.l3Hand), st.l3Melds.length, meldCounts);
      st.l3Step = 'done';
      st.l3Feedback = 'You\'re in Tenpai with a guaranteed Yaku (Yakuhai: Red Dragon, 1 Han)! Now either 5 Bamboo or 8 Bamboo wins the hand.';
      st.l3FeedbackTone = 'ok';
      return true;
    }
    const kind = mahjong.kindOf(tileId);
    const name = kindPlainName(kind);
    if (kind === 26) {
      st.l3Feedback = `Keep ${name} — that's your pair! Discard the lone West Wind instead.`;
    } else if (kind === 23 || kind === 24) {
      st.l3Feedback = `${name} is part of your 6-7 Bamboo two-sided wait (for 5 or 8 Bamboo). Click the lone West Wind.`;
    } else {
      st.l3Feedback = `${name} is already part of a completed sequence. Click the lone West Wind on the right.`;
    }
    st.l3FeedbackTone = 'hint';
    return false;
  }

  if (st.lesson === 4) {
    if (st.l4Step === 'arm_riichi') {
      st.l4Feedback = 'Click the Riichi button first! Discarding without declaring Riichi leaves points on the table.';
      st.l4FeedbackTone = 'hint';
      return false;
    }
    if (st.l4Step !== 'discard_riichi') return false;
    if (!st.l4Hand.includes(tileId)) return false;
    if (tileId !== st.l4RiichiDiscardId) {
      st.l4Feedback = 'Only the gold-highlighted 9 Characters keeps your hand in Tenpai. Click 9 Characters to declare Riichi.';
      st.l4FeedbackTone = 'hint';
      return false;
    }
    st.l4Hand = st.l4Hand.filter(id => id !== tileId);
    st.l4Waits = mahjong.getWaits(mahjong.countsOfTiles(st.l4Hand), 0);
    st.l4Step = 'call_ron';
    st.l4Feedback = 'Riichi declared! North seat just dropped 5 Bamboo — one of your winning tiles. Click Ron! to claim the win.';
    st.l4FeedbackTone = 'info';
    return true;
  }

  return false;
}

export function clickTutorialAction(
  st: TutorialState,
  action: 'pon' | 'pass' | 'riichi' | 'ron',
): boolean {
  if (st.lesson === 3 && st.l3Step === 'claim_pon') {
    if (action === 'pass') {
      st.l3Feedback = 'Don\'t pass! Your hand has 9 Bamboo as its pair, so without this Red Dragon triplet you wouldn\'t have an easy open Yaku. Click Pon.';
      st.l3FeedbackTone = 'hint';
      return false;
    }
    if (action === 'pon') {
      const reds = st.l3Hand.filter(id => mahjong.kindOf(id) === 33).slice(0, 2);
      st.l3Hand = st.l3Hand.filter(id => !reds.includes(id));
      st.l3Melds = [
        {
          type: 'pon',
          tiles: [st.l3OppDiscard, ...reds],
          calledTile: st.l3OppDiscard,
          fromSeat: 2,
        },
      ];
      st.l3Step = 'discard_stray';
      st.l3Feedback = 'Pon called! Your Red Dragon triplet locks in Yakuhai (1 Han). Now click the stray West Wind to reach Tenpai.';
      st.l3FeedbackTone = 'info';
      return true;
    }
  }

  if (st.lesson === 4) {
    if (st.l4Step === 'arm_riichi' && action === 'riichi') {
      st.l4Step = 'discard_riichi';
      st.l4Feedback = 'Now click the gold-highlighted 9 Characters tile to lay it sideways and lock in your Riichi.';
      st.l4FeedbackTone = 'info';
      return true;
    }
    if (st.l4Step === 'call_ron' && action === 'ron') {
      st.l4Score = mahjong.evaluateHand({
        closedTiles: [...st.l4Hand, st.l4WinTile],
        melds: [],
        winTile: st.l4WinTile,
        isTsumo: false,
        seatWind: 'S',
        roundWind: 'E',
        riichi: true,
        doraIndicators: [st.l4DoraIndicator],
        akaDora: true,
        kuitan: true,
      });
      st.l4Step = 'won';
      st.l4Feedback = 'Ron! Riichi + All Simples + Pinfu + Dora + Red Five combine into a 5 Han Mangan worth 8,000 points.';
      st.l4FeedbackTone = 'ok';
      return true;
    }
  }

  return false;
}

// ============================================================================
// DOM Renderer for the 5-Lesson Mahjong Soul–Style Walkthrough
// ============================================================================

function renderMeldMini(own: Scope, parent: HTMLElement, meld: Meld, scale = 2): void {
  const mbox = el(own, 'div', 'mj-meld', '', parent);
  let rotatedMarked = false;
  for (const tid of meld.tiles) {
    const sideways = !rotatedMarked && meld.calledTile === tid;
    if (sideways) rotatedMarked = true;
    mbox.append(scopeIndexedTileById(own, tid, scale, { sideways }));
  }
}

export function renderYakuExampleStrip(own: Scope, parent: HTMLElement, entry: YakuVisualEntry): void {
  const { closedPre, melds, winTile } = parseYakuExampleTiles(entry);
  const strip = el(own, 'div', 'mj-yaku-hand', '', parent);

  const closedBox = el(own, 'div', 'mj-yaku-closed', '', strip);
  for (const tid of closedPre) {
    closedBox.append(scopeIndexedTileById(own, tid, 2));
  }

  const winWrap = el(own, 'div', 'mj-yaku-win', '', strip);
  el(own, 'span', 'mj-yaku-plus', entry.evalOpts?.isTsumo ? 'Tsumo' : 'Win', winWrap);
  winWrap.append(scopeIndexedTileById(own, winTile, 2, { highlight: 'gold' }));

  if (melds.length > 0) {
    const meldWrap = el(own, 'div', 'mj-melds', '', strip);
    for (const m of melds) renderMeldMini(own, meldWrap, m, 2);
  }
}

export interface TutorialViewCallbacks {
  onChange: () => void;
  onStartCpuPractice: () => void;
  onSfx?: (name: 'tab' | 'click') => void;
}

export function renderTutorialView(
  own: Scope,
  parent: HTMLElement,
  st: TutorialState,
  cb: TutorialViewCallbacks,
): void {
  const playSfx = (name: 'tab' | 'click') => cb.onSfx?.(name);
  const root = el(own, 'div', 'mj-tut', '', parent);

  // Top progress header: Lesson X of 5 + step pills + Back / Reset / Next
  const header = el(own, 'div', 'mj-tut-head', '', root);
  const leftHead = el(own, 'div', 'mj-tut-progress', '', header);
  el(
    own,
    'span',
    'mj-tut-step-badge',
    `Lesson ${st.lesson} of ${TOTAL_TUTORIAL_LESSONS}`,
    leftHead,
  );
  el(own, 'span', 'mj-tut-title', LESSON_TITLES[st.lesson], leftHead);

  const ctrls = el(own, 'div', 'mj-tut-ctrls', '', header);
  const backBtn = btn(
    own,
    'Back',
    () => {
      if (st.lesson <= 1) return;
      playSfx('tab');
      prevTutorialLesson(st);
      cb.onChange();
    },
    'mj-btn',
  );
  backBtn.disabled = st.lesson === 1;

  const resetBtn = btn(
    own,
    'Reset',
    () => {
      playSfx('click');
      resetTutorialLesson(st);
      cb.onChange();
    },
    'mj-btn',
  );

  const nextBtn = btn(
    own,
    st.lesson === 5 ? 'Done' : 'Next',
    () => {
      playSfx('tab');
      if (st.lesson < 5) {
        nextTutorialLesson(st);
        cb.onChange();
      } else {
        cb.onStartCpuPractice();
      }
    },
    'mj-btn primary',
  );
  ctrls.append(backBtn, resetBtn, nextBtn);

  // 5 clickable step pills
  const stepper = el(own, 'div', 'mj-tut-stepper', '', root);
  for (const n of [1, 2, 3, 4, 5] as const) {
    const pill = btn(
      own,
      `${n}. ${LESSON_TITLES[n]}`,
      () => {
        playSfx('tab');
        setTutorialLesson(st, n);
        cb.onChange();
      },
      st.lesson === n ? 'mj-tut-pill on' : 'mj-tut-pill',
    );
    stepper.append(pill);
  }

  if (st.lesson === 1) renderLesson1(own, root, st, cb.onChange, playSfx);
  else if (st.lesson === 2) renderLesson2(own, root, st, cb.onChange, playSfx);
  else if (st.lesson === 3) renderLesson3(own, root, st, cb.onChange, playSfx);
  else if (st.lesson === 4) renderLesson4(own, root, st, cb.onChange, playSfx);
  else renderLesson5(own, root, cb.onStartCpuPractice, playSfx);
}

function renderLesson1(
  own: Scope,
  parent: HTMLElement,
  st: TutorialState,
  onChange: () => void,
  playSfx: (name: 'tab' | 'click') => void,
): void {
  const felt = el(own, 'div', 'mj-felt mj-tut-felt', '', parent);
  el(
    own,
    'p',
    'mj-tut-lead',
    'A Riichi Mahjong set has 34 distinct tiles (four copies of each, 136 total): three numbered suits from 1 to 9, plus Winds and Dragons.',
    felt,
  );

  const suitGrid = el(own, 'div', 'mj-tut-suits', '', felt);
  const suits: readonly { title: string; note: string; codes: readonly TileCode[] }[] = [
    {
      title: 'Characters (Man)',
      note: '1–9 red & ink character tiles',
      codes: ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m'],
    },
    {
      title: 'Dots (Pin)',
      note: '1–9 coin wheels, easy to count at a glance',
      codes: ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p'],
    },
    {
      title: 'Bamboo (Sou)',
      note: '1 Bamboo is a perched bird, 2–9 are bamboo sticks',
      codes: ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s'],
    },
  ];

  for (const s of suits) {
    const box = el(own, 'div', 'mj-tut-box', '', suitGrid);
    const top = el(own, 'div', 'mj-tut-box-head', '', box);
    el(own, 'span', 'mj-tut-box-title', s.title, top);
    el(own, 'span', 'mj-tut-box-sub', s.note, top);
    const strip = el(own, 'div', 'mj-tut-strip', '', box);
    for (const code of s.codes) {
      const cell = el(own, 'div', 'mj-tut-tile-cell', '', strip);
      cell.append(scopeTileFace(own, code, 2));
      el(own, 'span', '', code[0]!, cell);
    }
  }

  // Honors & Red Fives row
  const honorRow = el(own, 'div', 'mj-tut-honors-grid', '', felt);

  const windsBox = el(own, 'div', 'mj-tut-box', '', honorRow);
  const wHead = el(own, 'div', 'mj-tut-box-head', '', windsBox);
  el(own, 'span', 'mj-tut-box-title', 'Winds & Dragons (Honors)', wHead);
  el(own, 'span', 'mj-tut-box-sub', 'Triplets only — Honors never form 1-2-3 runs', wHead);
  const hStrip = el(own, 'div', 'mj-tut-strip', '', windsBox);
  for (const [code, label] of [
    ['E', 'East'],
    ['S', 'South'],
    ['W', 'West'],
    ['N', 'North'],
    ['Wh', 'White'],
    ['G', 'Green'],
    ['R', 'Red'],
  ] as const) {
    const cell = el(own, 'div', 'mj-tut-tile-cell', '', hStrip);
    cell.append(scopeTileFace(own, code, 2));
    el(own, 'span', '', label, cell);
  }

  const akaBox = el(own, 'div', 'mj-tut-box', '', honorRow);
  const aHead = el(own, 'div', 'mj-tut-box-head', '', akaBox);
  el(own, 'span', 'mj-tut-box-title', 'Red Fives (Aka Dora)', aHead);
  el(own, 'span', 'mj-tut-box-sub', '+1 bonus Han each when you win', aHead);
  const aStrip = el(own, 'div', 'mj-tut-strip', '', akaBox);
  for (const [code, label] of [
    ['0m', 'Red 5m'],
    ['0p', 'Red 5p'],
    ['0s', 'Red 5s'],
  ] as const) {
    const cell = el(own, 'div', 'mj-tut-tile-cell', '', aStrip);
    cell.append(scopeTileFace(own, code, 2, { highlight: 'gold' }));
    el(own, 'span', '', label, cell);
  }

  // Interactive Dora indicator explorer
  const doraBox = el(own, 'div', 'mj-tut-box mj-tut-dora-box', '', felt);
  const dHead = el(own, 'div', 'mj-tut-box-head', '', doraBox);
  el(own, 'span', 'mj-tut-box-title', 'Interactive Dora Check — Indicator → Actual Dora (+1 Han)', dHead);
  el(
    own,
    'span',
    'mj-tut-box-sub',
    'Click any indicator below: the actual Dora is always the next tile in its cycle',
    dHead,
  );

  const demoRow = el(own, 'div', 'mj-tut-dora-demo', '', doraBox);
  const pickers = el(own, 'div', 'mj-tut-dora-picks', '', demoRow);
  for (const code of LESSON1_DORA_DEMOS) {
    const b = own.el('button');
    b.className = st.doraDemo === code ? 'mj-tut-pick on' : 'mj-tut-pick';
    b.title = `Test indicator ${code}`;
    b.append(scopeTileFace(own, code, 2));
    b.onclick = () => {
      playSfx('click');
      pickTutorialDoraDemo(st, code);
      onChange();
    };
    pickers.append(b);
  }

  const info = describeDoraIndicator(st.doraDemo);
  const stage = el(own, 'div', 'mj-tut-dora-stage', '', demoRow);

  const indCard = el(own, 'div', 'mj-tut-dora-card', '', stage);
  indCard.append(scopeTileFace(own, info.indicatorCode, 2));
  const indTxt = el(own, 'div', '', '', indCard);
  el(own, 'div', 'mj-tut-dora-kicker', 'Flipped Indicator', indTxt);
  el(own, 'div', 'mj-tut-dora-name', info.indicatorName, indTxt);

  el(own, 'span', 'mj-tut-arrow', '→', stage);

  const doraCard = el(own, 'div', 'mj-tut-dora-card actual', '', stage);
  doraCard.append(scopeTileFace(own, info.doraCode, 2, { highlight: 'gold' }));
  const doraTxt = el(own, 'div', '', '', doraCard);
  el(own, 'div', 'mj-tut-dora-kicker', 'Actual Dora (+1 Han)', doraTxt);
  el(own, 'div', 'mj-tut-dora-name', info.doraName, doraTxt);
}

function renderLesson2(
  own: Scope,
  parent: HTMLElement,
  st: TutorialState,
  onChange: () => void,
  playSfx: (name: 'tab' | 'click') => void,
): void {
  const felt = el(own, 'div', 'mj-felt mj-tut-felt', '', parent);
  el(
    own,
    'p',
    'mj-tut-lead',
    'A standard winning hand has 4 sets (3-tile sequences like 2-3-4 or triplets like 7-7-7) and 1 pair. When you\'re 1 tile away from finishing all 14 tiles, you\'re in Tenpai.',
    felt,
  );

  // Anatomy legend showing the hand's blocks
  const legend = el(own, 'div', 'mj-tut-blocks', '', felt);
  for (const [label, desc] of [
    ['Set 1', '1-2-3 Characters'],
    ['Set 2', '2-3-4 Dots'],
    ['Set 3', '7-7-7 Dots'],
    ['Wait', '4-5 Bamboo (needs 3 or 6)'],
    ['Pair', '8-8 Bamboo'],
  ] as const) {
    const chip = el(own, 'div', 'mj-tut-block-chip', '', legend);
    el(own, 'b', '', label, chip);
    el(own, 'span', '', desc, chip);
  }

  // Discard river + waits strip
  const mid = el(own, 'div', 'mj-tut-table-row', '', felt);
  const riverBox = el(own, 'div', 'mj-river-box', '', mid);
  el(own, 'div', 'mj-river-tag', 'Your Discards', riverBox);
  const rGrid = el(own, 'div', 'mj-river-grid', '', riverBox);
  if (st.l2Discarded !== null) {
    const slot = el(own, 'span', 'mj-river-slot last-discard', '', rGrid);
    slot.append(scopeIndexedTileById(own, st.l2Discarded, 2, { highlight: 'gold' }));
  }

  if (st.l2Waits.length > 0) {
    const wbar = el(own, 'div', 'mj-waits-bar', '', mid);
    el(own, 'span', '', 'Tenpai waits:', wbar);
    for (const wk of st.l2Waits) {
      const chip = el(own, 'span', 'mj-wait-chip ok', '', wbar);
      chip.append(scopeIndexedTileByKind(own, wk, 2, { highlight: 'jade' }));
      el(own, 'span', '', `${kindPlainName(wk)}`, chip);
    }
  }

  // Feedback / prompt banner
  el(own, 'div', `mj-prompt-banner ${st.l2FeedbackTone}`, st.l2Feedback, felt);

  // Interactive 14-tile hand
  const rack = el(own, 'div', 'mj-my-zone turn', '', felt);
  const handWrap = el(own, 'div', 'mj-hand-tiles', '', rack);
  st.l2Hand.forEach((tid, idx) => {
    const isDrawn = st.l2Discarded === null && idx === st.l2Hand.length - 1;
    const tb = own.el('button');
    tb.className = isDrawn ? 'mj-tile-btn drawn' : 'mj-tile-btn';
    tb.disabled = st.l2Discarded !== null;
    tb.title = tilePlainName(tid);
    tb.append(scopeIndexedTileById(own, tid, 3));
    tb.onclick = () => {
      const ok = clickTutorialHandTile(st, tid);
      playSfx(ok ? 'click' : 'tab');
      onChange();
    };
    handWrap.append(tb);
  });
}

function renderLesson3(
  own: Scope,
  parent: HTMLElement,
  st: TutorialState,
  onChange: () => void,
  playSfx: (name: 'tab' | 'click') => void,
): void {
  const felt = el(own, 'div', 'mj-felt mj-tut-felt', '', parent);

  // The #1 rule callout
  const rule = el(own, 'div', 'mj-tut-callout', '', felt);
  el(own, 'b', '', 'The #1 Rule — You need at least 1 Yaku to win: ', rule);
  el(
    own,
    'span',
    '',
    'Calling Chi or Pon opens your hand and turns off closed-only Yaku like Riichi. Don\'t call blindly — only open your hand when you already have an open Yaku like a Dragon triplet (Yakuhai), your Seat/Round Wind, or All Simples (2–8 only).',
    rule,
  );

  // Opponent discard river + Your discard river + waits
  const mid = el(own, 'div', 'mj-tut-table-row', '', felt);

  const oppRiver = el(own, 'div', 'mj-river-box', '', mid);
  el(own, 'div', 'mj-river-tag', 'Across · West Seat', oppRiver);
  const oppGrid = el(own, 'div', 'mj-river-grid', '', oppRiver);
  const oppSlot = el(
    own,
    'span',
    st.l3Step === 'claim_pon' ? 'mj-river-slot last-discard' : 'mj-river-slot',
    '',
    oppGrid,
  );
  const oppCv = scopeIndexedTileById(own, st.l3OppDiscard, 2, st.l3Step === 'claim_pon' ? { highlight: 'gold' } : {});
  if (st.l3Step !== 'claim_pon') oppCv.classList.add('called');
  oppSlot.append(oppCv);

  const myRiver = el(own, 'div', 'mj-river-box', '', mid);
  el(own, 'div', 'mj-river-tag', 'Your Discards', myRiver);
  const myGrid = el(own, 'div', 'mj-river-grid', '', myRiver);
  if (st.l3MyDiscard !== null) {
    const mySlot = el(own, 'span', 'mj-river-slot last-discard', '', myGrid);
    mySlot.append(scopeIndexedTileById(own, st.l3MyDiscard, 2, { highlight: 'gold' }));
  }

  if (st.l3Melds.length > 0) {
    el(own, 'span', 'mj-yaku-chip', 'Yakuhai: Red Dragon · 1 Han', mid);
  }

  if (st.l3Waits.length > 0) {
    const wbar = el(own, 'div', 'mj-waits-bar', '', mid);
    el(own, 'span', '', 'Tenpai waits:', wbar);
    for (const wk of st.l3Waits) {
      const chip = el(own, 'span', 'mj-wait-chip ok', '', wbar);
      chip.append(scopeIndexedTileByKind(own, wk, 2, { highlight: 'jade' }));
      el(own, 'span', '', '1 Han', chip);
    }
  }

  el(own, 'div', `mj-prompt-banner ${st.l3FeedbackTone}`, st.l3Feedback, felt);

  const rack = el(own, 'div', 'mj-my-zone turn', '', felt);
  if (st.l3Step === 'claim_pon') {
    const acts = el(own, 'div', 'mj-actions', '', rack);
    acts.append(
      btn(
        own,
        'Pon (Red Dragon)',
        () => {
          playSfx('click');
          clickTutorialAction(st, 'pon');
          onChange();
        },
        'mj-act-btn mj-win-act',
      ),
      btn(
        own,
        'Pass',
        () => {
          playSfx('tab');
          clickTutorialAction(st, 'pass');
          onChange();
        },
        'mj-act-btn pass',
      ),
    );
  }

  const handRow = el(own, 'div', 'mj-hand-row', '', rack);
  const handWrap = el(own, 'div', 'mj-hand-tiles', '', handRow);
  for (const tid of st.l3Hand) {
    const isRedPair = st.l3Step === 'claim_pon' && mahjong.kindOf(tid) === 33;
    const tb = own.el('button');
    tb.className = isRedPair ? 'mj-tile-btn riichi-ok' : 'mj-tile-btn';
    tb.disabled = st.l3Step === 'done';
    tb.title = tilePlainName(tid);
    tb.append(scopeIndexedTileById(own, tid, 3, isRedPair ? { highlight: 'gold' } : {}));
    tb.onclick = () => {
      const ok = clickTutorialHandTile(st, tid);
      playSfx(ok ? 'click' : 'tab');
      onChange();
    };
    handWrap.append(tb);
  }

  if (st.l3Melds.length > 0) {
    const meldsWrap = el(own, 'div', 'mj-melds', '', handRow);
    for (const m of st.l3Melds) renderMeldMini(own, meldsWrap, m, 2);
  }
}

function renderLesson4(
  own: Scope,
  parent: HTMLElement,
  st: TutorialState,
  onChange: () => void,
  playSfx: (name: 'tab' | 'click') => void,
): void {
  const felt = el(own, 'div', 'mj-felt mj-tut-felt', '', parent);
  el(
    own,
    'p',
    'mj-tut-lead',
    'With a closed Tenpai hand, declaring Riichi gives you a Yaku on its own (+1 Han) and unlocks hidden Ura Dora when you win by Ron (an opponent\'s discard) or Tsumo (your own draw).',
    felt,
  );

  const doraInfo = describeDoraIndicator(st.l4DoraIndicator);
  const doraSet = new Set<TileKind>([doraInfo.doraKind]);

  // Mini table row: Dora preview + Your River + Right Opponent River
  const mid = el(own, 'div', 'mj-tut-table-row', '', felt);

  const doraPill = el(own, 'div', 'mj-tut-mini-compass', '', mid);
  el(own, 'span', 'mj-dora-label', 'Ind', doraPill);
  doraPill.append(scopeIndexedTileById(own, st.l4DoraIndicator, 2));
  el(own, 'span', 'mj-dora-arrow', 'Dora →', doraPill);
  doraPill.append(scopeIndexedTileByKind(own, doraInfo.doraKind, 2, { highlight: 'gold' }));

  const myRiver = el(own, 'div', 'mj-river-box', '', mid);
  el(own, 'div', 'mj-river-tag', 'Your Discards', myRiver);
  const myGrid = el(own, 'div', 'mj-river-grid', '', myRiver);
  if (st.l4Step === 'call_ron' || st.l4Step === 'won') {
    const rSlot = el(own, 'span', 'mj-river-slot', '', myGrid);
    rSlot.append(scopeIndexedTileById(own, st.l4RiichiDiscardId, 2, { sideways: true }));
  }

  const oppRiver = el(own, 'div', 'mj-river-box', '', mid);
  el(own, 'div', 'mj-river-tag', 'Right · North Seat', oppRiver);
  const oppGrid = el(own, 'div', 'mj-river-grid', '', oppRiver);
  if (st.l4Step === 'call_ron' || st.l4Step === 'won') {
    const wSlot = el(
      own,
      'span',
      st.l4Step === 'call_ron' ? 'mj-river-slot last-discard' : 'mj-river-slot',
      '',
      oppGrid,
    );
    wSlot.append(scopeIndexedTileById(own, st.l4WinTile, 2, { highlight: 'gold' }));
  }

  if (st.l4Waits.length > 0 && st.l4Step !== 'won') {
    const wbar = el(own, 'div', 'mj-waits-bar', '', mid);
    el(own, 'span', '', 'Tenpai waits:', wbar);
    for (const wk of st.l4Waits) {
      const chip = el(own, 'span', 'mj-wait-chip ok', '', wbar);
      chip.append(scopeIndexedTileByKind(own, wk, 2, { highlight: 'jade' }));
      el(own, 'span', '', '5 Han', chip);
    }
  }

  // Real @bb/shared mahjong score breakdown box on Ron!
  if (st.l4Step === 'won' && st.l4Score) {
    const res = el(own, 'div', 'mj-result-box', '', felt);
    const rHead = el(own, 'div', 'mj-result-head', '', res);
    el(own, 'span', 'mj-result-title', 'You — Ron on 5 Bamboo!', rHead);
    el(
      own,
      'span',
      'mj-seat-score',
      `${st.l4Score.han} Han · ${st.l4Score.fu} Fu · Mangan · +${st.l4Score.payout.total.toLocaleString()} pts`,
      rHead,
    );
    const chips = el(own, 'div', 'mj-yaku-chips', '', res);
    for (const y of st.l4Score.yaku) {
      el(own, 'span', 'mj-yaku-chip', `${y.name} (${y.han} Han)`, chips);
    }
    if (st.l4Score.dora > 0) el(own, 'span', 'mj-yaku-chip', `Dora (${st.l4Score.dora} Han)`, chips);
    if (st.l4Score.akaDora > 0) el(own, 'span', 'mj-yaku-chip', `Red Five (${st.l4Score.akaDora} Han)`, chips);
  }

  el(own, 'div', `mj-prompt-banner ${st.l4FeedbackTone}`, st.l4Feedback, felt);

  const rack = el(own, 'div', 'mj-my-zone turn', '', felt);
  const myMeta = el(own, 'div', 'mj-my-head', '', rack);
  const leftMeta = el(own, 'div', 'mj-seat-meta', '', myMeta);
  el(own, 'span', 'mj-wind-tag', 'S', leftMeta);
  el(own, 'span', 'mj-seat-name', 'You (South)', leftMeta);
  if (st.l4Step === 'call_ron' || st.l4Step === 'won') {
    el(own, 'span', 'mj-riichi-pip', 'RIICHI', leftMeta);
  }

  const acts = el(own, 'div', 'mj-actions', '', myMeta);
  if (st.l4Step === 'arm_riichi') {
    acts.append(
      btn(
        own,
        'Riichi',
        () => {
          playSfx('click');
          clickTutorialAction(st, 'riichi');
          onChange();
        },
        'mj-act-btn riichi',
      ),
    );
  } else if (st.l4Step === 'call_ron') {
    acts.append(
      btn(
        own,
        'Ron!',
        () => {
          playSfx('click');
          clickTutorialAction(st, 'ron');
          onChange();
        },
        'mj-act-btn mj-win-act',
      ),
    );
  }

  const handWrap = el(own, 'div', 'mj-hand-tiles', '', rack);
  st.l4Hand.forEach((tid, idx) => {
    const isCandidate = tid === st.l4RiichiDiscardId;
    const isArmed = st.l4Step === 'discard_riichi';
    const hasDora = mahjong.isAka(tid, true) || doraSet.has(mahjong.kindOf(tid));
    const tb = own.el('button');
    tb.className = [
      'mj-tile-btn',
      st.l4Hand.length === 14 && idx === st.l4Hand.length - 1 ? 'drawn' : '',
      isArmed && isCandidate ? 'riichi-ok' : '',
      isArmed && !isCandidate ? 'locked' : '',
      hasDora ? 'has-dora' : '',
    ]
      .filter(Boolean)
      .join(' ');
    tb.disabled = st.l4Step === 'call_ron' || st.l4Step === 'won' || (isArmed && !isCandidate);
    tb.title = tilePlainName(tid, doraSet, true);
    tb.append(scopeIndexedTileById(own, tid, 3, isArmed && isCandidate ? { highlight: 'gold' } : {}));
    if (hasDora) el(own, 'span', 'mj-dora-pip', '', tb);
    tb.onclick = () => {
      const ok = clickTutorialHandTile(st, tid);
      playSfx(ok ? 'click' : 'tab');
      onChange();
    };
    handWrap.append(tb);
  });
}

function renderLesson5(
  own: Scope,
  parent: HTMLElement,
  onStartCpuPractice: () => void,
  playSfx: (name: 'tab' | 'click') => void,
): void {
  const felt = el(own, 'div', 'mj-felt mj-tut-felt', '', parent);
  el(
    own,
    'p',
    'mj-tut-lead',
    'One final rule saves everyone from their first surprise at the table: Furiten.',
    felt,
  );

  // Visual Furiten diagram on green felt
  const diag = el(own, 'div', 'mj-tut-box mj-tut-furiten-diag', '', felt);
  const dTop = el(own, 'div', 'mj-tut-table-row', '', diag);

  const rbox = el(own, 'div', 'mj-river-box', '', dTop);
  el(own, 'div', 'mj-river-tag', 'Your Earlier Discards', rbox);
  const rGrid = el(own, 'div', 'mj-river-grid', '', rbox);
  for (const code of ['1m', '9p', '2s', 'W'] as const) {
    const slot = el(own, 'span', code === '2s' ? 'mj-river-slot mj-match-hl' : 'mj-river-slot', '', rGrid);
    slot.append(scopeTileFace(own, code, 2, code === '2s' ? { highlight: 'danger' } : {}));
  }

  const rightCol = el(own, 'div', 'mj-tut-furiten-waits', '', dTop);
  const badges = el(own, 'div', 'mj-seat-meta', '', rightCol);
  el(own, 'span', 'mj-furiten-badge', 'FURITEN · Tsumo only', badges);

  const wbar = el(own, 'div', 'mj-waits-bar', '', rightCol);
  el(own, 'span', '', 'Your waits (holding 3-4 Bamboo):', wbar);
  for (const code of ['2s', '5s'] as const) {
    const chip = el(own, 'span', 'mj-wait-chip', '', wbar);
    chip.append(scopeTileFace(own, code, 2, code === '2s' ? { highlight: 'danger' } : { highlight: 'jade' }));
    el(own, 'span', '', code === '2s' ? 'In your river!' : 'Ron blocked too', chip);
  }

  el(
    own,
    'p',
    'mj-tut-body-text',
    'Because 2 Bamboo is already sitting in your own discard pile, your entire hand is in Furiten — you can\'t call Ron on 2 Bamboo OR 5 Bamboo from an opponent. You can still win by drawing either tile yourself (Tsumo), or by reshaping your hand onto fresh waits. Passing up a winning tile an opponent drops also puts you in temporary Furiten until your next draw.',
    diag,
  );

  // Clean 3-card cheat recap + Play CPU Practice CTA
  const tips = el(own, 'div', 'mj-tut-recap', '', felt);
  for (const [heading, text] of [
    ['Always secure 1 Yaku', 'Keep your hand closed for Riichi, or aim for All Simples (2–8) and Dragon/Wind triplets when calling.'],
    ['Read the table live', 'Hover any tile in your hand to see its name, check Yaku on your waits, and highlight matching river tiles.'],
    ['Use table helpers', 'Check Dora → [tile] in the center compass, and toggle No Call when you want to stay hidden without prompts.'],
  ] as const) {
    const card = el(own, 'div', 'mj-tut-box', '', tips);
    el(own, 'div', 'mj-tut-box-title', heading, card);
    el(own, 'p', 'mj-tut-body-text', text, card);
  }

  const ctaBar = el(own, 'div', 'mj-tut-cta', '', felt);
  el(
    own,
    'span',
    'mj-tut-cta-text',
    'Ready to try a zero-stakes warmup hand with all helpers switched on?',
    ctaBar,
  );
  ctaBar.append(
    btn(
      own,
      'Play a CPU practice game',
      () => {
        playSfx('click');
        onStartCpuPractice();
      },
      'mj-btn jade mj-tut-play-btn',
    ),
  );
}
