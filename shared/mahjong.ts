// Four-player Japanese Riichi Mahjong engine, scorer, and bot AI.
// Pure and deterministic: 136-tile wall with Aka-dora and 14-tile wanpai, Tonpuusen & Hanchan match flow,
// Chi/Pon/Kan/Riichi/Ron/Tsumo claim window, all three Furiten rules, Kuikae guard, Shanten/Waits/Ukeire,
// complete standard Riichi Yaku + Han/Fu point tables, and a yaku-aware + defensive bot.

export type TileId = number;   // 0..135 physical tile id; kind = id >> 2 (0..33)
export type TileKind = number; // 0..33 logical tile kind
export type Wind = 'E' | 'S' | 'W' | 'N';
export type Suit = 'm' | 'p' | 's' | 'z';
export type TileCode =
  | '1m' | '2m' | '3m' | '4m' | '5m' | '0m' | '6m' | '7m' | '8m' | '9m'
  | '1p' | '2p' | '3p' | '4p' | '5p' | '0p' | '6p' | '7p' | '8p' | '9p'
  | '1s' | '2s' | '3s' | '4s' | '5s' | '0s' | '6s' | '7s' | '8s' | '9s'
  | 'E' | 'S' | 'W' | 'N' | 'Wh' | 'G' | 'R';

export const KIND_CODES: readonly TileCode[] = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'Wh', 'G', 'R',
] as const;

export const WINDS: readonly Wind[] = ['E', 'S', 'W', 'N'] as const;
export const WIND_KINDS: readonly TileKind[] = [27, 28, 29, 30] as const;
export const DRAGON_KINDS: readonly TileKind[] = [31, 32, 33] as const;
export const TERMINAL_HONOR_KINDS: readonly TileKind[] = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33] as const;
export const GREEN_KINDS = new Set<TileKind>([19, 20, 21, 23, 25, 32]); // 2s, 3s, 4s, 6s, 8s, G
export const AKA_IDS = { m: 16, p: 52, s: 88 } as const; // copy 0 of 5m (4*4), 5p (13*4), 5s (22*4)

export const kindOf = (id: TileId): TileKind => id >> 2;
export const isAka = (id: TileId, akaDora = true): boolean => akaDora && (id === 16 || id === 52 || id === 88);

export function kindCode(k: TileKind): TileCode {
  return KIND_CODES[k]!;
}

export function tileCode(id: TileId, akaDora = true): TileCode {
  if (isAka(id, akaDora)) return id === 16 ? '0m' : id === 52 ? '0p' : '0s';
  return KIND_CODES[id >> 2]!;
}

export const suitOf = (k: TileKind): Suit => k < 9 ? 'm' : k < 18 ? 'p' : k < 27 ? 's' : 'z';
export const rankOf = (k: TileKind): number => k < 27 ? (k % 9) + 1 : k - 26; // 1..9 for m/p/s, 1..7 for z
export const isHonor = (k: TileKind): boolean => k >= 27;
export const isWind = (k: TileKind): boolean => k >= 27 && k <= 30;
export const isDragon = (k: TileKind): boolean => k >= 31 && k <= 33;
export const isTerminal = (k: TileKind): boolean => k < 27 && (k % 9 === 0 || k % 9 === 8);
export const isTerminalOrHonor = (k: TileKind): boolean => k >= 27 || k % 9 === 0 || k % 9 === 8;
export const isSimple = (k: TileKind): boolean => k < 27 && k % 9 >= 1 && k % 9 <= 7;
export const isGreen = (k: TileKind): boolean => GREEN_KINDS.has(k);
export const windKind = (w: Wind): TileKind => w === 'E' ? 27 : w === 'S' ? 28 : w === 'W' ? 29 : 30;

// Dora wraps within its own suit / wind / dragon cycle: 9->1, E->S->W->N->E, Wh->G->R->Wh.
export function doraFromIndicator(indKind: TileKind): TileKind {
  if (indKind < 9) return indKind === 8 ? 0 : indKind + 1;
  if (indKind < 18) return indKind === 17 ? 9 : indKind + 1;
  if (indKind < 27) return indKind === 26 ? 18 : indKind + 1;
  if (indKind < 31) return indKind === 30 ? 27 : indKind + 1;
  return indKind === 33 ? 31 : indKind + 1;
}

const CODE_TO_KIND: Record<string, { kind: TileKind; aka?: boolean }> = {
  '0m': { kind: 4, aka: true }, '0p': { kind: 13, aka: true }, '0s': { kind: 22, aka: true },
  E: { kind: 27 }, S: { kind: 28 }, W: { kind: 29 }, N: { kind: 30 },
  Wh: { kind: 31 }, G: { kind: 32 }, R: { kind: 33 },
  '1z': { kind: 27 }, '2z': { kind: 28 }, '3z': { kind: 29 }, '4z': { kind: 30 },
  '5z': { kind: 31 }, '6z': { kind: 32 }, '7z': { kind: 33 },
};
for (let i = 0; i < 27; i++) CODE_TO_KIND[KIND_CODES[i]!] = { kind: i };

export function parseKind(code: string): TileKind | null {
  const hit = CODE_TO_KIND[code];
  return hit ? hit.kind : null;
}

// Tokenize either space-separated codes ("1m 2m 0p E Wh") or compact notation ("123m05p1155z" / "EEWhWhWh").
function tokenizeTiles(spec: string): { kind: TileKind; aka: boolean }[] {
  const out: { kind: TileKind; aka: boolean }[] = [];
  const trimmed = spec.trim();
  if (!trimmed) return out;
  for (const part of trimmed.split(/\s+/)) {
    let i = 0;
    while (i < part.length) {
      if (part.startsWith('Wh', i)) { out.push({ kind: 31, aka: false }); i += 2; continue; }
      const ch = part[i]!;
      if (ch === 'E' || ch === 'S' || ch === 'W' || ch === 'N' || ch === 'G' || ch === 'R') {
        out.push({ kind: CODE_TO_KIND[ch]!.kind, aka: false });
        i++;
        continue;
      }
      if (ch >= '0' && ch <= '9') {
        let j = i;
        while (j < part.length && part[j]! >= '0' && part[j]! <= '9') j++;
        const suit = part[j];
        if (suit !== 'm' && suit !== 'p' && suit !== 's' && suit !== 'z') {
          throw new Error(`Invalid tile token in "${spec}" near "${part.slice(i)}"`);
        }
        for (let k = i; k < j; k++) {
          const d = Number(part[k]!);
          if (suit === 'z') {
            if (d < 1 || d > 7) throw new Error(`Invalid honor "${d}z" in "${spec}"`);
            out.push({ kind: 26 + d, aka: false });
          } else {
            const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
            if (d === 0) out.push({ kind: base + 4, aka: true });
            else out.push({ kind: base + d - 1, aka: false });
          }
        }
        i = j + 1;
        continue;
      }
      throw new Error(`Invalid tile character "${ch}" in "${spec}"`);
    }
  }
  return out;
}

export function parseKinds(spec: string): TileKind[] {
  return tokenizeTiles(spec).map(t => t.kind);
}

// Converts a tile string into distinct physical TileIds (0..135). `used` optionally tracks already-allocated ids.
export function parseTiles(spec: string, used = new Set<TileId>(), akaDora = true): TileId[] {
  const tokens = tokenizeTiles(spec);
  const out: TileId[] = [];
  for (const tok of tokens) {
    const base = tok.kind * 4;
    const isFive = tok.kind === 4 || tok.kind === 13 || tok.kind === 22;
    let picked = -1;
    if (tok.aka && akaDora && isFive) {
      if (used.has(base)) throw new Error(`Duplicate red five for kind ${KIND_CODES[tok.kind]}`);
      picked = base;
    } else {
      // For non-aka 5s when akaDora is on, allocate copies 1, 2, 3 before falling back to 0.
      const order = isFive && akaDora ? [1, 2, 3, 0] : [0, 1, 2, 3];
      for (const off of order) {
        if (!used.has(base + off)) { picked = base + off; break; }
      }
    }
    if (picked < 0) throw new Error(`More than 4 copies of ${KIND_CODES[tok.kind]} in "${spec}"`);
    used.add(picked);
    out.push(picked);
  }
  return out;
}

export function sortTiles(tiles: readonly TileId[]): TileId[] {
  return [...tiles].sort((a, b) => {
    const ka = a >> 2, kb = b >> 2;
    return ka !== kb ? ka - kb : a - b;
  });
}

export function countsOfKinds(kinds: readonly TileKind[]): number[] {
  const c = new Array<number>(34).fill(0);
  for (const k of kinds) c[k]!++;
  return c;
}

export function countsOfTiles(tiles: readonly TileId[]): number[] {
  const c = new Array<number>(34).fill(0);
  for (const t of tiles) c[t >> 2]!++;
  return c;
}

// Deterministic 32-bit Mulberry32 PRNG.
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DeadWall {
  rinshan: TileId[];           // up to 4 replacement tiles
  doraIndicators: TileId[];    // 5 dora indicator tiles
  uraDoraIndicators: TileId[]; // 5 ura-dora indicator tiles
  pad: TileId[];               // tiles shifted from liveWall on Kan so wanpai stays 14 tiles
  doraCount: number;           // currently flipped indicators (1..5)
}

export function deadWallSize(dw: DeadWall): number {
  return dw.rinshan.length + dw.doraIndicators.length + dw.uraDoraIndicators.length + dw.pad.length;
}

export function buildWall(seed = 1): { liveWall: TileId[]; deadWall: DeadWall } {
  const deck: TileId[] = Array.from({ length: 136 }, (_, i) => i);
  const rng = createRng(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i]!;
    deck[i] = deck[j]!;
    deck[j] = tmp;
  }
  const wanpai = deck.slice(122); // 14 tiles
  const liveWall = deck.slice(0, 122); // 122 tiles (52 initial deal + 70 live draws)
  return {
    liveWall,
    deadWall: {
      rinshan: wanpai.slice(0, 4),
      doraIndicators: wanpai.slice(4, 9),
      uraDoraIndicators: wanpai.slice(9, 14),
      pad: [],
      doraCount: 1,
    },
  };
}

// --- Melds ---

export type MeldType = 'chi' | 'pon' | 'daiminkan' | 'ankan' | 'kakan';

export interface Meld {
  type: MeldType;
  tiles: TileId[];     // 3 for chi/pon, 4 for kans; sorted with calledTile tracked
  calledTile?: TileId; // tile taken from discard (undefined for ankan)
  fromSeat?: number;   // seat from which calledTile was claimed
}

export const isMeldOpen = (m: Meld): boolean => m.type !== 'ankan';

// --- Shanten, Tenpai & Waits ---

// Find all achievable (melds, taatsu) pairs in a 9-rank number suit without pair extraction.
function suitBest(c: number[], idx: number, melds: number, taatsu: number, best: [number, number]): void {
  while (idx < 9 && c[idx] === 0) idx++;
  if (idx >= 9) {
    if (melds > best[0] || (melds === best[0] && taatsu > best[1])) {
      best[0] = melds;
      best[1] = taatsu;
    }
    return;
  }
  const v = c[idx]!;
  // 1. Triplet
  if (v >= 3) {
    c[idx] = v - 3;
    suitBest(c, idx, melds + 1, taatsu, best);
    c[idx] = v;
  }
  // 2. Sequence
  if (idx <= 6 && c[idx + 1]! > 0 && c[idx + 2]! > 0) {
    c[idx]!--; c[idx + 1]!--; c[idx + 2]!--;
    suitBest(c, idx, melds + 1, taatsu, best);
    c[idx]!++; c[idx + 1]!++; c[idx + 2]!++;
  }
  // 3. Pair taatsu
  if (v >= 2) {
    c[idx] = v - 2;
    suitBest(c, idx, melds, taatsu + 1, best);
    c[idx] = v;
  }
  // 4. Adjacent taatsu (idx, idx+1)
  if (idx <= 7 && c[idx + 1]! > 0) {
    c[idx]!--; c[idx + 1]!--;
    suitBest(c, idx, melds, taatsu + 1, best);
    c[idx]!++; c[idx + 1]!++;
  }
  // 5. Kanchan taatsu (idx, idx+2)
  if (idx <= 6 && c[idx + 2]! > 0) {
    c[idx]!--; c[idx + 2]!--;
    suitBest(c, idx, melds, taatsu + 1, best);
    c[idx]!++; c[idx + 2]!++;
  }
  // 6. Skip isolated tile
  c[idx] = 0;
  suitBest(c, idx + 1, melds, taatsu, best);
  c[idx] = v;
}

// Actually we need (melds, taatsu) frontier because sometimes (m-1, t+2) beats (m, t) when capped, though
// 2*m + t with cap t <= need - m: let's track max score directly across suits or return the exact table of max taatsu for each meld count 0..4!
function suitTable(counts: readonly number[], base: number): Int8Array {
  // bestT[m] = max taatsu achievable with `m` melds (0..4), or -1 if `m` melds unreachable.
  const bestT = new Int8Array([-1, -1, -1, -1, -1]);
  const c = counts.slice(base, base + 9);
  const dfs = (idx: number, m: number, t: number) => {
    while (idx < 9 && c[idx] === 0) idx++;
    if (idx >= 9) {
      if (t > bestT[m]!) bestT[m] = t;
      return;
    }
    const v = c[idx]!;
    if (v >= 3) { c[idx] = v - 3; dfs(idx, m + 1, t); c[idx] = v; }
    if (idx <= 6 && c[idx + 1]! > 0 && c[idx + 2]! > 0) {
      c[idx]!--; c[idx + 1]!--; c[idx + 2]!--;
      dfs(idx, m + 1, t);
      c[idx]!++; c[idx + 1]!++; c[idx + 2]!++;
    }
    if (v >= 2) { c[idx] = v - 2; dfs(idx, m, t + 1); c[idx] = v; }
    if (idx <= 7 && c[idx + 1]! > 0) {
      c[idx]!--; c[idx + 1]!--;
      dfs(idx, m, t + 1);
      c[idx]!++; c[idx + 1]!++;
    }
    if (idx <= 6 && c[idx + 2]! > 0) {
      c[idx]!--; c[idx + 2]!--;
      dfs(idx, m, t + 1);
      c[idx]!++; c[idx + 2]!++;
    }
    c[idx] = 0;
    dfs(idx + 1, m, t);
    c[idx] = v;
  };
  dfs(0, 0, 0);
  return bestT;
}

function honorTable(counts: readonly number[]): [number, number] {
  let m = 0, t = 0;
  for (let k = 27; k < 34; k++) {
    const v = counts[k]!;
    if (v >= 3) m++;
    else if (v === 2) t++;
  }
  return [m, t];
}

function combineTables(t0: Int8Array, t1: Int8Array, t2: Int8Array, hm: number, ht: number, needMelds: number, hasPair: boolean): number {
  let minShanten = 8;
  for (let m0 = 0; m0 <= 4; m0++) {
    const a0 = t0[m0]!; if (a0 < 0) continue;
    for (let m1 = 0; m1 <= 4 - m0; m1++) {
      const a1 = t1[m1]!; if (a1 < 0) continue;
      for (let m2 = 0; m2 <= 4 - m0 - m1; m2++) {
        const a2 = t2[m2]!; if (a2 < 0) continue;
        const m = Math.min(needMelds, m0 + m1 + m2 + hm);
        const t = Math.min(needMelds - m, a0 + a1 + a2 + ht);
        const s = 2 * (needMelds - m) - t - (hasPair ? 1 : 0);
        if (s < minShanten) minShanten = s;
      }
    }
  }
  return minShanten;
}

export function standardShanten(counts: readonly number[], calledMelds = 0): number {
  const needMelds = 4 - calledMelds;
  const c = [...counts];
  const base0 = suitTable(c, 0), base1 = suitTable(c, 9), base2 = suitTable(c, 18);
  const [hm0, ht0] = honorTable(c);
  let best = combineTables(base0, base1, base2, hm0, ht0, needMelds, false);

  // Try extracting each available pair across all 34 kinds.
  for (let k = 0; k < 34; k++) {
    if (c[k]! < 2) continue;
    c[k]! -= 2;
    const t0 = k < 9 ? suitTable(c, 0) : base0;
    const t1 = k >= 9 && k < 18 ? suitTable(c, 9) : base1;
    const t2 = k >= 18 && k < 27 ? suitTable(c, 18) : base2;
    const [hm, ht] = k >= 27 ? honorTable(c) : [hm0, ht0];
    const s = combineTables(t0, t1, t2, hm, ht, needMelds, true);
    if (s < best) best = s;
    c[k]! += 2;
  }

  // Edge guard: e.g. 1111m 222p 333s 444z (4 closed triplets + 4th copy of one of them, 0 other tiles) has s=0
  // structurally, yet all 4 copies of 1m are already in hand so no 14th tile of 1m exists, while any OTHER tile drawn
  // still requires discarding 1m before tenpai? Wait: if you hold 1111m 222p 333s 444z (13 tiles) and draw ANY tile X != 1m,
  // you have 1111m 222p 333s 444z X -> STILL NOT a winning hand (you must discard 1m to become tenpai on X)!
  // So 1111m 222p 333s 444z is genuinely 1-shanten, NOT 0-shanten! Let's check: when best === 0 on a 13-tile hand,
  // verify at least one k with counts[k] < 4 reaches best === -1, otherwise bump to 1!
  if (best === 0) {
    let total = 0;
    for (let i = 0; i < 34; i++) total += c[i]!;
    if (total === needMelds * 3 + 1) {
      let anyWin = false;
      for (let k = 0; k < 34; k++) {
        if (c[k]! >= 4) continue;
        c[k]!++;
        if (isStandardWin(c, needMelds)) { anyWin = true; c[k]!--; break; }
        c[k]!--;
      }
      if (!anyWin) best = 1;
    }
  }
  return best;
}

export function chiitoitsuShanten(counts: readonly number[], calledMelds = 0): number {
  if (calledMelds > 0) return 99;
  let pairs = 0, kinds = 0;
  for (let k = 0; k < 34; k++) {
    if (counts[k]! >= 1) kinds++;
    if (counts[k]! >= 2) pairs++;
  }
  return 6 - pairs + Math.max(0, 7 - kinds);
}

export function kokushiShanten(counts: readonly number[], calledMelds = 0): number {
  if (calledMelds > 0) return 99;
  let unique = 0, hasPair = 0;
  for (const k of TERMINAL_HONOR_KINDS) {
    if (counts[k]! >= 1) unique++;
    if (counts[k]! >= 2) hasPair = 1;
  }
  return 13 - unique - hasPair;
}

export function shanten(counts: readonly number[], calledMelds = 0): number {
  return Math.min(
    standardShanten(counts, calledMelds),
    chiitoitsuShanten(counts, calledMelds),
    kokushiShanten(counts, calledMelds),
  );
}

function canFormMelds(c: number[], idx: number, left: number): boolean {
  if (left === 0) return true;
  while (idx < 34 && c[idx] === 0) idx++;
  if (idx >= 34) return false;
  const v = c[idx]!;
  if (v >= 3) {
    c[idx] = v - 3;
    if (canFormMelds(c, idx, left - 1)) { c[idx] = v; return true; }
    c[idx] = v;
  }
  if (idx < 27 && idx % 9 <= 6 && c[idx + 1]! > 0 && c[idx + 2]! > 0) {
    c[idx]!--; c[idx + 1]!--; c[idx + 2]!--;
    if (canFormMelds(c, idx, left - 1)) {
      c[idx]!++; c[idx + 1]!++; c[idx + 2]!++;
      return true;
    }
    c[idx]!++; c[idx + 1]!++; c[idx + 2]!++;
  }
  return false;
}

export function isStandardWin(counts: readonly number[], needMelds: number): boolean {
  const c = [...counts];
  for (let k = 0; k < 34; k++) {
    if (c[k]! < 2) continue;
    c[k]! -= 2;
    if (canFormMelds(c, 0, needMelds)) { c[k]! += 2; return true; }
    c[k]! += 2;
  }
  return false;
}

export function isChiitoitsuWin(counts: readonly number[], calledMelds = 0): boolean {
  if (calledMelds > 0) return false;
  let pairs = 0;
  for (let k = 0; k < 34; k++) {
    if (counts[k] === 2) pairs++;
    else if (counts[k] !== 0) return false;
  }
  return pairs === 7;
}

export function isKokushiWin(counts: readonly number[], calledMelds = 0): boolean {
  if (calledMelds > 0) return false;
  let pairs = 0;
  for (let k = 0; k < 34; k++) {
    const v = counts[k]!;
    if (isTerminalOrHonor(k)) {
      if (v === 1) continue;
      if (v === 2) { pairs++; continue; }
      return false;
    } else if (v !== 0) return false;
  }
  return pairs === 1;
}

export function isWinningShape(counts: readonly number[], calledMelds = 0): boolean {
  return isStandardWin(counts, 4 - calledMelds) || isChiitoitsuWin(counts, calledMelds) || isKokushiWin(counts, calledMelds);
}

// Structural tenpai waits for a 13-tile hand (13 - 3 * calledMelds closed tiles).
export function getWaits(counts: readonly number[], calledMelds = 0, ownMeldCounts?: readonly number[]): TileKind[] {
  const waits: TileKind[] = [];
  const c = [...counts];
  for (let k = 0; k < 34; k++) {
    if (c[k]! + (ownMeldCounts?.[k] ?? 0) >= 4) continue;
    c[k]!++;
    if (isWinningShape(c, calledMelds)) waits.push(k);
    c[k]!--;
  }
  return waits;
}

export function ukeire(
  counts: readonly number[],
  calledMelds = 0,
  visibleCounts?: readonly number[],
): { shanten: number; tiles: TileKind[]; total: number } {
  const cur = shanten(counts, calledMelds);
  const c = [...counts];
  const tiles: TileKind[] = [];
  let total = 0;
  for (let k = 0; k < 34; k++) {
    const used = visibleCounts ? visibleCounts[k]! : c[k]!;
    const rem = Math.max(0, 4 - used);
    if (c[k]! >= 4) continue;
    c[k]!++;
    const next = cur === 0 ? (isWinningShape(c, calledMelds) ? -1 : 0) : shanten(c, calledMelds);
    c[k]!--;
    if (next < cur) {
      tiles.push(k);
      total += rem;
    }
  }
  return { shanten: cur, tiles, total };
}

// --- Hand Decomposition, Yaku, Fu & Points ---

export type YakuName =
  | 'Riichi' | 'Double Riichi' | 'Ippatsu' | 'Menzen Tsumo' | 'Pinfu' | 'Tanyao' | 'Iipeikou'
  | 'Yakuhai: Haku' | 'Yakuhai: Hatsu' | 'Yakuhai: Chun' | 'Yakuhai: Round Wind' | 'Yakuhai: Seat Wind'
  | 'Haitei Raoyue' | 'Houtei Raoyui' | 'Rinshan Kaihou' | 'Chankan'
  | 'Chiitoitsu' | 'Toitoi' | 'Sanankou' | 'Sanshoku Doujun' | 'Ittsuu' | 'Chanta'
  | 'Honroutou' | 'Shousangen' | 'Sanshoku Doukou' | 'Sankantsu'
  | 'Honitsu' | 'Junchan' | 'Ryanpeikou' | 'Chinitsu'
  | 'Kokushi Musou' | 'Suuankou' | 'Daisangen' | 'Shousuushii' | 'Daisuushii'
  | 'Tsuuiisou' | 'Chinroutou' | 'Ryuuiisou' | 'Chuuren Poutou' | 'Suukantsu'
  | 'Tenhou' | 'Chiihou';

export interface YakuEntry {
  name: YakuName;
  han: number;
  yakuman?: boolean;
}

export type LimitName = '' | 'mangan' | 'haneman' | 'baiman' | 'sanbaiman' | 'yakuman' | 'double_yakuman' | 'triple_yakuman';

export interface HandEvalContext {
  closedTiles: readonly TileId[]; // 14-3*M tiles INCLUDING winTile!
  melds?: readonly Meld[];
  winTile: TileId;
  isTsumo: boolean;
  seatWind: Wind;
  roundWind: Wind;
  riichi?: boolean;
  doubleRiichi?: boolean;
  ippatsu?: boolean;
  isHaitei?: boolean;
  isHoutei?: boolean;
  isRinshan?: boolean;
  isChankan?: boolean;
  isTenhou?: boolean;
  isChiihou?: boolean;
  doraIndicators?: readonly TileId[];
  uraDoraIndicators?: readonly TileId[];
  akaDora?: boolean;
  kuitan?: boolean;
  honba?: number;
  riichiSticks?: number;
}

export interface Payout {
  total: number;             // total points gained by winner (including honba + riichiSticks)
  handPoints: number;        // points from hand alone (excluding honba & riichiSticks)
  ronPayment: number;        // paid by discarder on Ron (including honba)
  tsumoDealerPay: number;    // paid by dealer on non-dealer Tsumo (including honba)
  tsumoNonDealerPay: number; // paid by each non-dealer on Tsumo (including honba)
  riichiBonus: number;       // riichiSticks * 1000
}

export interface ScoreResult {
  valid: boolean;
  yaku: YakuEntry[];
  han: number;          // total han including dora (or 13 * yakumanCount)
  yakuHan: number;      // han from yaku alone
  fu: number;
  dora: number;
  akaDora: number;
  uraDora: number;
  yakumanCount: number;
  basePoints: number;
  limit: LimitName;
  payout: Payout;
}

interface Block {
  kind: 'shuntsu' | 'koutsu' | 'kantsu';
  tile: TileKind;    // lowest kind for shuntsu, exact kind for koutsu/kantsu
  open: boolean;     // true for chi/pon/daiminkan/kakan OR closed koutsu completed by Ron
  called: boolean;   // true if came from melds[]
}

interface StandardDecomp {
  pair: TileKind;
  blocks: Block[];
  wait: 'ryanmen' | 'shanpon' | 'kanchan' | 'penchan' | 'tanki';
}

export const ceil100 = (n: number): number => Math.ceil(n / 100) * 100;

export function calculatePayout(
  han: number,
  fu: number,
  isDealer: boolean,
  isTsumo: boolean,
  yakumanCount = 0,
  honba = 0,
  riichiSticks = 0,
): { basePoints: number; limit: LimitName; payout: Payout } {
  let basePoints: number;
  let limit: LimitName = '';
  if (yakumanCount > 0) {
    basePoints = 8000 * yakumanCount;
    limit = yakumanCount >= 3 ? 'triple_yakuman' : yakumanCount === 2 ? 'double_yakuman' : 'yakuman';
  } else if (han >= 13) {
    basePoints = 8000; limit = 'yakuman';
  } else if (han >= 11) {
    basePoints = 6000; limit = 'sanbaiman';
  } else if (han >= 8) {
    basePoints = 4000; limit = 'baiman';
  } else if (han >= 6) {
    basePoints = 3000; limit = 'haneman';
  } else if (han >= 5) {
    basePoints = 2000; limit = 'mangan';
  } else {
    const raw = fu * (1 << (2 + han));
    if (raw >= 2000) { basePoints = 2000; limit = 'mangan'; }
    else basePoints = raw;
  }

  const riichiBonus = riichiSticks * 1000;
  let handPoints = 0, ronPayment = 0, tsumoDealerPay = 0, tsumoNonDealerPay = 0;
  if (isTsumo) {
    if (isDealer) {
      const each = ceil100(basePoints * 2);
      handPoints = each * 3;
      tsumoNonDealerPay = each + honba * 100;
    } else {
      const dPay = ceil100(basePoints * 2);
      const koPay = ceil100(basePoints);
      handPoints = dPay + koPay * 2;
      tsumoDealerPay = dPay + honba * 100;
      tsumoNonDealerPay = koPay + honba * 100;
    }
  } else {
    handPoints = ceil100(basePoints * (isDealer ? 6 : 4));
    ronPayment = handPoints + honba * 300;
  }
  const total = handPoints + honba * 300 + riichiBonus;
  return {
    basePoints,
    limit,
    payout: { total, handPoints, ronPayment, tsumoDealerPay, tsumoNonDealerPay, riichiBonus },
  };
}

function enumerateClosedMelds(c: number[], idx: number, need: number, acc: { kind: 'shuntsu' | 'koutsu'; tile: TileKind }[], out: { kind: 'shuntsu' | 'koutsu'; tile: TileKind }[][]): void {
  if (need === 0) {
    out.push([...acc]);
    return;
  }
  while (idx < 34 && c[idx] === 0) idx++;
  if (idx >= 34) return;
  const v = c[idx]!;
  if (v >= 3) {
    c[idx] = v - 3;
    acc.push({ kind: 'koutsu', tile: idx });
    enumerateClosedMelds(c, idx, need - 1, acc, out);
    acc.pop();
    c[idx] = v;
  }
  if (idx < 27 && idx % 9 <= 6 && c[idx + 1]! > 0 && c[idx + 2]! > 0) {
    c[idx]!--; c[idx + 1]!--; c[idx + 2]!--;
    acc.push({ kind: 'shuntsu', tile: idx });
    enumerateClosedMelds(c, idx, need - 1, acc, out);
    acc.pop();
    c[idx]!++; c[idx + 1]!++; c[idx + 2]!++;
  }
}

function enumerateStandardDecomps(closedCounts: readonly number[], melds: readonly Meld[], winKind: TileKind, isTsumo: boolean): StandardDecomp[] {
  const fixedBlocks: Block[] = melds.map(m => {
    const k0 = Math.min(...m.tiles.map(kindOf));
    if (m.type === 'chi') return { kind: 'shuntsu', tile: k0, open: true, called: true };
    if (m.type === 'pon') return { kind: 'koutsu', tile: k0, open: true, called: true };
    return { kind: 'kantsu', tile: k0, open: m.type !== 'ankan', called: true };
  });
  const need = 4 - melds.length;
  const c = [...closedCounts];
  const results: StandardDecomp[] = [];

  for (let pair = 0; pair < 34; pair++) {
    if (c[pair]! < 2) continue;
    c[pair]! -= 2;
    const rawSets: { kind: 'shuntsu' | 'koutsu'; tile: TileKind }[][] = [];
    enumerateClosedMelds(c, 0, need, [], rawSets);
    c[pair]! += 2;

    // Deduplicate identical closed meld multisets before expanding wait assignments.
    const seen = new Set<string>();
    for (const raw of rawSets) {
      const key = raw.map(r => `${r.kind[0]}${r.tile}`).sort().join(',');
      if (seen.has(key)) continue;
      seen.add(key);

      // 1. Can winKind have completed the pair (tanki)?
      if (pair === winKind) {
        const blocks: Block[] = [
          ...raw.map(r => ({ kind: r.kind, tile: r.tile, open: false, called: false })),
          ...fixedBlocks,
        ];
        results.push({ pair, blocks, wait: 'tanki' });
      }
      // 2. Can winKind have completed closed meld `i`?
      for (let i = 0; i < raw.length; i++) {
        const target = raw[i]!;
        let wait: StandardDecomp['wait'] | null = null;
        if (target.kind === 'koutsu' && target.tile === winKind) {
          wait = 'shanpon';
        } else if (target.kind === 'shuntsu' && winKind >= target.tile && winKind <= target.tile + 2) {
          const baseRank = target.tile % 9; // 0..6
          if (winKind === target.tile + 1) wait = 'kanchan';
          else if ((winKind === target.tile + 2 && baseRank === 0) || (winKind === target.tile && baseRank === 6)) wait = 'penchan';
          else wait = 'ryanmen';
        }
        if (!wait) continue;
        const blocks: Block[] = [
          ...raw.map((r, idx) => ({
            kind: r.kind,
            tile: r.tile,
            open: idx === i && r.kind === 'koutsu' && !isTsumo,
            called: false,
          })),
          ...fixedBlocks,
        ];
        results.push({ pair, blocks, wait });
      }
    }
  }
  return results;
}

function countBonusDora(allTiles: readonly TileId[], ctx: HandEvalContext): { dora: number; aka: number; ura: number } {
  const akaOn = ctx.akaDora ?? true;
  let dora = 0, aka = 0, ura = 0;
  for (const t of allTiles) if (isAka(t, akaOn)) aka++;
  for (const ind of ctx.doraIndicators ?? []) {
    const dk = doraFromIndicator(kindOf(ind));
    for (const t of allTiles) if (kindOf(t) === dk) dora++;
  }
  if (ctx.riichi || ctx.doubleRiichi) {
    for (const ind of ctx.uraDoraIndicators ?? []) {
      const dk = doraFromIndicator(kindOf(ind));
      for (const t of allTiles) if (kindOf(t) === dk) ura++;
    }
  }
  return { dora, aka, ura };
}

function addSituationalYaku(yaku: YakuEntry[], yakuman: YakuEntry[], isMenzen: boolean, ctx: HandEvalContext): void {
  if (ctx.isTenhou) yakuman.push({ name: 'Tenhou', han: 13, yakuman: true });
  if (ctx.isChiihou) yakuman.push({ name: 'Chiihou', han: 13, yakuman: true });

  if (isMenzen) {
    if (ctx.doubleRiichi) yaku.push({ name: 'Double Riichi', han: 2 });
    else if (ctx.riichi) yaku.push({ name: 'Riichi', han: 1 });
    if ((ctx.riichi || ctx.doubleRiichi) && ctx.ippatsu) yaku.push({ name: 'Ippatsu', han: 1 });
    if (ctx.isTsumo) yaku.push({ name: 'Menzen Tsumo', han: 1 });
  }
  if (ctx.isRinshan && ctx.isTsumo) yaku.push({ name: 'Rinshan Kaihou', han: 1 });
  if (ctx.isChankan && !ctx.isTsumo) yaku.push({ name: 'Chankan', han: 1 });
  if (ctx.isHaitei && ctx.isTsumo && !ctx.isRinshan) yaku.push({ name: 'Haitei Raoyue', han: 1 });
  if (ctx.isHoutei && !ctx.isTsumo && !ctx.isChankan) yaku.push({ name: 'Houtei Raoyui', han: 1 });
}

function addFlushAndHonorTileYaku(
  allKinds: readonly TileKind[],
  isMenzen: boolean,
  kuitan: boolean,
  isAllTripletsOrPairs: boolean,
  yaku: YakuEntry[],
  yakuman: YakuEntry[],
): void {
  let hasMan = false, hasPin = false, hasSou = false, hasHonorTile = false, hasTerminalTile = false, hasSimpleTile = false;
  let allGreen = true;
  for (const k of allKinds) {
    if (k < 9) hasMan = true;
    else if (k < 18) hasPin = true;
    else if (k < 27) hasSou = true;
    else hasHonorTile = true;
    if (isTerminal(k)) hasTerminalTile = true;
    if (isSimple(k)) hasSimpleTile = true;
    if (!isGreen(k)) allGreen = false;
  }
  if (!hasSimpleTile && !hasTerminalTile && hasHonorTile) {
    yakuman.push({ name: 'Tsuuiisou', han: 13, yakuman: true });
  }
  if (!hasSimpleTile && !hasHonorTile && hasTerminalTile && isAllTripletsOrPairs) {
    yakuman.push({ name: 'Chinroutou', han: 13, yakuman: true });
  }
  if (allGreen) {
    yakuman.push({ name: 'Ryuuiisou', han: 13, yakuman: true });
  }

  if (!hasTerminalTile && !hasHonorTile && (isMenzen || kuitan)) {
    yaku.push({ name: 'Tanyao', han: 1 });
  }
  if (!hasSimpleTile && hasTerminalTile && hasHonorTile && isAllTripletsOrPairs) {
    yaku.push({ name: 'Honroutou', han: 2 });
  }
  const suitCount = (hasMan ? 1 : 0) + (hasPin ? 1 : 0) + (hasSou ? 1 : 0);
  if (suitCount === 1) {
    if (!hasHonorTile) yaku.push({ name: 'Chinitsu', han: isMenzen ? 6 : 5 });
    else yaku.push({ name: 'Honitsu', han: isMenzen ? 3 : 2 });
  }
}

function isChuurenShape(closedCounts: readonly number[], isMenzen: boolean, meldsLen: number): boolean {
  if (!isMenzen || meldsLen > 0) return false;
  for (let s = 0; s < 3; s++) {
    const b = s * 9;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += closedCounts[b + i]!;
    if (sum !== 14) continue;
    if (closedCounts[b]! < 3 || closedCounts[b + 8]! < 3) return false;
    for (let i = 1; i <= 7; i++) if (closedCounts[b + i]! < 1) return false;
    return true;
  }
  return false;
}

function scoreStandardDecomp(
  d: StandardDecomp,
  allTiles: readonly TileId[],
  allKinds: readonly TileKind[],
  closedCounts: readonly number[],
  melds: readonly Meld[],
  isMenzen: boolean,
  ctx: HandEvalContext,
): ScoreResult {
  const yaku: YakuEntry[] = [];
  const yakuman: YakuEntry[] = [];
  const seatKind = windKind(ctx.seatWind);
  const roundKind = windKind(ctx.roundWind);
  const isDealer = ctx.seatWind === 'E';
  const kuitan = ctx.kuitan ?? true;

  addSituationalYaku(yaku, yakuman, isMenzen, ctx);

  const shuntsu = d.blocks.filter(b => b.kind === 'shuntsu');
  const triplets = d.blocks.filter(b => b.kind !== 'shuntsu');
  const kans = d.blocks.filter(b => b.kind === 'kantsu');
  const closedTriplets = triplets.filter(b => !b.open);

  addFlushAndHonorTileYaku(allKinds, isMenzen, kuitan, triplets.length === 4, yaku, yakuman);

  // Chuuren Poutou
  if (isChuurenShape(closedCounts, isMenzen, melds.length)) {
    yakuman.push({ name: 'Chuuren Poutou', han: 13, yakuman: true });
  }
  // Suuankou
  if (isMenzen && closedTriplets.length === 4) {
    yakuman.push({ name: 'Suuankou', han: 13, yakuman: true });
  }
  // Suukantsu / Sankantsu
  if (kans.length === 4) yakuman.push({ name: 'Suukantsu', han: 13, yakuman: true });
  else if (kans.length === 3) yaku.push({ name: 'Sankantsu', han: 2 });

  // Dragons: Daisangen / Shousangen / Yakuhai
  const dragonTrips = triplets.filter(b => isDragon(b.tile)).length;
  if (dragonTrips === 3) {
    yakuman.push({ name: 'Daisangen', han: 13, yakuman: true });
  } else if (dragonTrips === 2 && isDragon(d.pair)) {
    yaku.push({ name: 'Shousangen', han: 2 });
  }
  for (const b of triplets) {
    if (b.tile === 31) yaku.push({ name: 'Yakuhai: Haku', han: 1 });
    if (b.tile === 32) yaku.push({ name: 'Yakuhai: Hatsu', han: 1 });
    if (b.tile === 33) yaku.push({ name: 'Yakuhai: Chun', han: 1 });
    if (b.tile === roundKind) yaku.push({ name: 'Yakuhai: Round Wind', han: 1 });
    if (b.tile === seatKind) yaku.push({ name: 'Yakuhai: Seat Wind', han: 1 });
  }

  // Winds: Daisuushii / Shousuushii
  const windTrips = triplets.filter(b => isWind(b.tile)).length;
  if (windTrips === 4) yakuman.push({ name: 'Daisuushii', han: 13, yakuman: true });
  else if (windTrips === 3 && isWind(d.pair)) yakuman.push({ name: 'Shousuushii', han: 13, yakuman: true });

  // Pinfu
  const valuelessPair = !isDragon(d.pair) && d.pair !== roundKind && d.pair !== seatKind;
  const isPinfu = isMenzen && shuntsu.length === 4 && valuelessPair && d.wait === 'ryanmen';
  if (isPinfu) yaku.push({ name: 'Pinfu', han: 1 });

  // Iipeikou / Ryanpeikou
  if (isMenzen && shuntsu.length >= 2) {
    const seqCounts = new Map<TileKind, number>();
    for (const s of shuntsu) seqCounts.set(s.tile, (seqCounts.get(s.tile) ?? 0) + 1);
    let pairsOfSeq = 0;
    for (const v of seqCounts.values()) pairsOfSeq += Math.floor(v / 2);
    if (pairsOfSeq === 2) yaku.push({ name: 'Ryanpeikou', han: 3 });
    else if (pairsOfSeq === 1) yaku.push({ name: 'Iipeikou', han: 1 });
  }

  // Toitoi & Sanankou
  if (triplets.length === 4) yaku.push({ name: 'Toitoi', han: 2 });
  if (closedTriplets.length === 3) yaku.push({ name: 'Sanankou', han: 2 });

  // Sanshoku Doujun
  if (shuntsu.length >= 3) {
    for (let r = 0; r <= 6; r++) {
      if (shuntsu.some(s => s.tile === r) && shuntsu.some(s => s.tile === 9 + r) && shuntsu.some(s => s.tile === 18 + r)) {
        yaku.push({ name: 'Sanshoku Doujun', han: isMenzen ? 2 : 1 });
        break;
      }
    }
  }

  // Sanshoku Doukou
  if (triplets.length >= 3) {
    for (let r = 0; r < 9; r++) {
      if (triplets.some(t => t.tile === r) && triplets.some(t => t.tile === 9 + r) && triplets.some(t => t.tile === 18 + r)) {
        yaku.push({ name: 'Sanshoku Doukou', han: 2 });
        break;
      }
    }
  }

  // Ittsuu
  if (shuntsu.length >= 3) {
    for (const base of [0, 9, 18]) {
      if (shuntsu.some(s => s.tile === base) && shuntsu.some(s => s.tile === base + 3) && shuntsu.some(s => s.tile === base + 6)) {
        yaku.push({ name: 'Ittsuu', han: isMenzen ? 2 : 1 });
        break;
      }
    }
  }

  // Chanta / Junchan (require >= 1 sequence; all-triplets terminal/honor is Honroutou/Chinroutou)
  if (shuntsu.length >= 1 && isTerminalOrHonor(d.pair)) {
    const everyBlockHasTH = d.blocks.every(b =>
      b.kind === 'shuntsu' ? (b.tile % 9 === 0 || b.tile % 9 === 6) : isTerminalOrHonor(b.tile),
    );
    if (everyBlockHasTH) {
      const hasAnyHonor = isHonor(d.pair) || d.blocks.some(b => isHonor(b.tile));
      if (hasAnyHonor) yaku.push({ name: 'Chanta', han: isMenzen ? 2 : 1 });
      else yaku.push({ name: 'Junchan', han: isMenzen ? 3 : 2 });
    }
  }

  // Fu calculation
  let fu: number;
  if (isPinfu && ctx.isTsumo) {
    fu = 20;
  } else {
    let rawFu = 20;
    if (isMenzen && !ctx.isTsumo) rawFu += 10;
    if (ctx.isTsumo && !isPinfu) rawFu += 2;
    for (const b of d.blocks) {
      if (b.kind === 'shuntsu') continue;
      const th = isTerminalOrHonor(b.tile) ? 2 : 1;
      if (b.kind === 'koutsu') rawFu += (b.open ? 2 : 4) * th;
      else rawFu += (b.open ? 8 : 16) * th;
    }
    if (isDragon(d.pair)) rawFu += 2;
    if (d.pair === roundKind) rawFu += 2;
    if (d.pair === seatKind) rawFu += 2;
    if (d.wait === 'kanchan' || d.wait === 'penchan' || d.wait === 'tanki') rawFu += 2;
    fu = Math.ceil(rawFu / 10) * 10;
    if (!isMenzen && fu < 30) fu = 30;
  }

  return finalizeScore(yaku, yakuman, fu, allTiles, isDealer, ctx);
}

function finalizeScore(
  yaku: YakuEntry[],
  yakuman: YakuEntry[],
  fu: number,
  allTiles: readonly TileId[],
  isDealer: boolean,
  ctx: HandEvalContext,
): ScoreResult {
  if (yakuman.length > 0) {
    const yakumanCount = yakuman.length;
    const han = 13 * yakumanCount;
    const { basePoints, limit, payout } = calculatePayout(
      han, fu, isDealer, ctx.isTsumo, yakumanCount, ctx.honba ?? 0, ctx.riichiSticks ?? 0,
    );
    return {
      valid: true,
      yaku: yakuman,
      han,
      yakuHan: han,
      fu,
      dora: 0,
      akaDora: 0,
      uraDora: 0,
      yakumanCount,
      basePoints,
      limit,
      payout,
    };
  }

  if (yaku.length === 0) {
    return invalidScore();
  }

  const yakuHan = yaku.reduce((s, y) => s + y.han, 0);
  const bonus = countBonusDora(allTiles, ctx);
  const han = yakuHan + bonus.dora + bonus.aka + bonus.ura;
  const { basePoints, limit, payout } = calculatePayout(
    han, fu, isDealer, ctx.isTsumo, 0, ctx.honba ?? 0, ctx.riichiSticks ?? 0,
  );
  return {
    valid: true,
    yaku,
    han,
    yakuHan,
    fu,
    dora: bonus.dora,
    akaDora: bonus.aka,
    uraDora: bonus.ura,
    yakumanCount: 0,
    basePoints,
    limit,
    payout,
  };
}

function invalidScore(): ScoreResult {
  return {
    valid: false,
    yaku: [],
    han: 0,
    yakuHan: 0,
    fu: 0,
    dora: 0,
    akaDora: 0,
    uraDora: 0,
    yakumanCount: 0,
    basePoints: 0,
    limit: '',
    payout: { total: 0, handPoints: 0, ronPayment: 0, tsumoDealerPay: 0, tsumoNonDealerPay: 0, riichiBonus: 0 },
  };
}

export function evaluateHand(ctx: HandEvalContext): ScoreResult {
  const melds = ctx.melds ?? [];
  const expectedClosed = 14 - melds.length * 3;
  if (ctx.closedTiles.length !== expectedClosed) return invalidScore();

  const isMenzen = melds.every(m => !isMeldOpen(m));
  const isDealer = ctx.seatWind === 'E';
  const closedCounts = countsOfTiles(ctx.closedTiles);
  const allTiles: TileId[] = [...ctx.closedTiles];
  for (const m of melds) allTiles.push(...m.tiles);
  const allKinds = allTiles.map(kindOf);
  const winKind = kindOf(ctx.winTile);
  if (!ctx.closedTiles.some(t => kindOf(t) === winKind)) return invalidScore();
  const kuitan = ctx.kuitan ?? true;

  let best: ScoreResult = invalidScore();
  const pickBetter = (cand: ScoreResult) => {
    if (!cand.valid) return;
    if (
      !best.valid ||
      cand.payout.handPoints > best.payout.handPoints ||
      (cand.payout.handPoints === best.payout.handPoints && cand.han > best.han) ||
      (cand.payout.handPoints === best.payout.handPoints && cand.han === best.han && cand.fu > best.fu)
    ) {
      best = cand;
    }
  };

  // 1. Kokushi Musou
  if (isKokushiWin(closedCounts, melds.length)) {
    const yaku: YakuEntry[] = [];
    const yakuman: YakuEntry[] = [{ name: 'Kokushi Musou', han: 13, yakuman: true }];
    addSituationalYaku(yaku, yakuman, true, ctx);
    pickBetter(finalizeScore(yaku, yakuman, 30, allTiles, isDealer, ctx));
  }

  // 2. Chiitoitsu (7 distinct pairs, fixed 25 fu)
  if (isChiitoitsuWin(closedCounts, melds.length)) {
    const yaku: YakuEntry[] = [{ name: 'Chiitoitsu', han: 2 }];
    const yakuman: YakuEntry[] = [];
    addSituationalYaku(yaku, yakuman, true, ctx);
    addFlushAndHonorTileYaku(allKinds, true, kuitan, true, yaku, yakuman);
    pickBetter(finalizeScore(yaku, yakuman, 25, allTiles, isDealer, ctx));
  }

  // 3. Standard 4 melds + 1 pair decompositions
  const decomps = enumerateStandardDecomps(closedCounts, melds, winKind, ctx.isTsumo);
  for (const d of decomps) {
    pickBetter(scoreStandardDecomp(d, allTiles, allKinds, closedCounts, melds, isMenzen, ctx));
  }

  return best;
}

// --- Full 4-Player Match & Round State Machine ---

export interface MatchConfig {
  mode?: 'tonpuusen' | 'hanchan';
  startScore?: number;
  targetScore?: number;
  akaDora?: boolean;
  kuitan?: boolean;
  suddenDeath?: boolean;
  tobi?: boolean;
  kyuushu?: boolean;
  suukaikan?: boolean;
  agariyame?: boolean;
  seed?: number;
}

export interface ResolvedConfig {
  mode: 'tonpuusen' | 'hanchan';
  startScore: number;
  targetScore: number;
  akaDora: boolean;
  kuitan: boolean;
  suddenDeath: boolean;
  tobi: boolean;
  kyuushu: boolean;
  suukaikan: boolean;
  agariyame: boolean;
  seed: number;
}

export interface RiverTile {
  tile: TileId;
  riichi: boolean;
  tsumogiri: boolean;
  called: boolean;
}

export interface PlayerState {
  hand: TileId[];           // sorted closed tiles (13 normally, 14 when holding draw)
  melds: Meld[];
  river: RiverTile[];       // physical discard pile (including `called: true` markers)
  allDiscards: TileKind[];  // every tile kind ever discarded by this player (for permanent Furiten)
  riichi: boolean;
  doubleRiichi: boolean;
  ippatsu: boolean;
  tempFuriten: boolean;
  riichiFuriten: boolean;
  firstTurn: boolean;
  postRiichiSafe: Set<TileKind>; // kinds discarded by anyone at/after this player's Riichi (100% genbutsu vs this player)
}

export type MahjongMove =
  | { type: 'discard'; tile: TileId }
  | { type: 'riichi'; tile: TileId }
  | { type: 'tsumo' }
  | { type: 'ankan'; kind: TileKind }
  | { type: 'kakan'; tile: TileId }
  | { type: 'kyuushu' }
  | { type: 'ron' }
  | { type: 'pon'; tiles: [TileId, TileId] }
  | { type: 'daiminkan' }
  | { type: 'chi'; tiles: [TileId, TileId] }
  | { type: 'pass' };

export interface WinSummary {
  winner: number;
  fromSeat: number; // equals winner on tsumo
  isTsumo: boolean;
  winTile: TileId;
  score: ScoreResult;
}

export interface RoundResult {
  reason: 'tsumo' | 'ron' | 'ryuukyoku' | 'kyuushu' | 'suukaikan';
  winners: WinSummary[];
  tenpai: [boolean, boolean, boolean, boolean];
  scoreChanges: [number, number, number, number];
  renchan: boolean;
}

export interface ClaimWindow {
  source: 'discard' | 'kakan' | 'ankan';
  fromSeat: number;
  tile: TileId;
  riichiDeclare: boolean;
  eligible: Record<number, MahjongMove[]>; // seat -> legal claim moves (including 'pass')
  responses: Record<number, MahjongMove>;  // seat -> chosen move so far
}

export interface MahjongState {
  config: ResolvedConfig;
  roundWind: Wind;       // 'E' | 'S' | 'W'
  roundNumber: number;   // 0..3 (East 1..4)
  dealer: number;        // 0..3
  honba: number;
  riichiSticks: number;
  scores: [number, number, number, number];
  handsPlayed: number;

  // Round-level state
  phase: 'turn' | 'claim' | 'round_end' | 'match_end';
  turn: number;
  drawnTile: TileId | null;
  drawSource: 'initial' | 'wall' | 'rinshan' | 'call';
  forbiddenKinds: TileKind[]; // Kuikae guard after Chi/Pon
  anyCallMade: boolean;
  totalKans: number;
  kanOwners: number[];
  pendingDoraFlip: number;
  liveWall: TileId[];
  deadWall: DeadWall;
  players: [PlayerState, PlayerState, PlayerState, PlayerState];
  claim: ClaimWindow | null;
  roundResult: RoundResult | null;
  rankings: number[]; // seat indices sorted 1st..4th when match_end
}

export function seatWindOf(dealer: number, seat: number): Wind {
  return WINDS[(seat - dealer + 4) % 4]!;
}

export function isPlayerMenzen(p: PlayerState): boolean {
  return p.melds.every(m => !isMeldOpen(m));
}

export function totalPoints(state: MahjongState): number {
  return state.scores[0] + state.scores[1] + state.scores[2] + state.scores[3] + state.riichiSticks * 1000;
}

export function createMatch(cfg: MatchConfig = {}): MahjongState {
  const start = cfg.startScore ?? 25000;
  const config: ResolvedConfig = {
    mode: cfg.mode ?? 'tonpuusen',
    startScore: start,
    targetScore: cfg.targetScore ?? 30000,
    akaDora: cfg.akaDora ?? true,
    kuitan: cfg.kuitan ?? true,
    suddenDeath: cfg.suddenDeath ?? true,
    tobi: cfg.tobi ?? true,
    kyuushu: cfg.kyuushu ?? true,
    suukaikan: cfg.suukaikan ?? true,
    agariyame: cfg.agariyame ?? false,
    seed: cfg.seed ?? 1,
  };
  const dummyPlayer = (): PlayerState => ({
    hand: [], melds: [], river: [], allDiscards: [],
    riichi: false, doubleRiichi: false, ippatsu: false,
    tempFuriten: false, riichiFuriten: false, firstTurn: true,
    postRiichiSafe: new Set(),
  });
  const state: MahjongState = {
    config,
    roundWind: 'E',
    roundNumber: 0,
    dealer: 0,
    honba: 0,
    riichiSticks: 0,
    scores: [start, start, start, start],
    handsPlayed: 0,
    phase: 'turn',
    turn: 0,
    drawnTile: null,
    drawSource: 'initial',
    forbiddenKinds: [],
    anyCallMade: false,
    totalKans: 0,
    kanOwners: [],
    pendingDoraFlip: 0,
    liveWall: [],
    deadWall: { rinshan: [], doraIndicators: [], uraDoraIndicators: [], pad: [], doraCount: 1 },
    players: [dummyPlayer(), dummyPlayer(), dummyPlayer(), dummyPlayer()],
    claim: null,
    roundResult: null,
    rankings: [0, 1, 2, 3],
  };
  startRound(state);
  return state;
}

export function startRound(state: MahjongState, roundSeed?: number): void {
  const seed = roundSeed ?? ((state.config.seed + Math.imul(state.handsPlayed + 1, 0x9e3779b1)) >>> 0);
  const { liveWall, deadWall } = buildWall(seed);
  state.liveWall = liveWall;
  state.deadWall = deadWall;
  for (let s = 0; s < 4; s++) {
    const hand = sortTiles(state.liveWall.splice(0, 13));
    state.players[s] = {
      hand,
      melds: [],
      river: [],
      allDiscards: [],
      riichi: false,
      doubleRiichi: false,
      ippatsu: false,
      tempFuriten: false,
      riichiFuriten: false,
      firstTurn: true,
      postRiichiSafe: new Set(),
    };
  }
  state.turn = state.dealer;
  state.anyCallMade = false;
  state.totalKans = 0;
  state.kanOwners = [];
  state.pendingDoraFlip = 0;
  state.forbiddenKinds = [];
  state.claim = null;
  state.roundResult = null;
  state.phase = 'turn';

  // Dealer draws 14th tile to open the round.
  const firstDraw = state.liveWall.shift()!;
  state.drawnTile = firstDraw;
  state.drawSource = 'initial';
  state.players[state.dealer]!.hand = sortTiles([...state.players[state.dealer]!.hand, firstDraw]);
}

function ownMeldKindCounts(p: PlayerState): number[] {
  const c = new Array<number>(34).fill(0);
  for (const m of p.melds) for (const t of m.tiles) c[t >> 2]!++;
  return c;
}

// Check Furiten for a 13-tile waiting seat `seat`.
export function isFuriten(state: MahjongState, seat: number): boolean {
  const p = state.players[seat]!;
  if (p.tempFuriten || p.riichiFuriten) return true;
  const counts = countsOfTiles(p.hand);
  const waits = getWaits(counts, p.melds.length, ownMeldKindCounts(p));
  if (waits.length === 0) return false;
  const waitSet = new Set(waits);
  for (const dk of p.allDiscards) {
    if (waitSet.has(dk)) return true;
  }
  return false;
}

function currentDoraIndicators(state: MahjongState): TileId[] {
  return state.deadWall.doraIndicators.slice(0, state.deadWall.doraCount);
}

function currentUraIndicators(state: MahjongState): TileId[] {
  return state.deadWall.uraDoraIndicators.slice(0, state.deadWall.doraCount);
}

function evalWinForSeat(
  state: MahjongState,
  seat: number,
  closedTiles14: readonly TileId[],
  winTile: TileId,
  isTsumo: boolean,
  opts: { isRinshan?: boolean; isChankan?: boolean; isHaitei?: boolean; isHoutei?: boolean } = {},
): ScoreResult {
  const p = state.players[seat]!;
  const isFirstUninterrupted = p.firstTurn && !state.anyCallMade && isTsumo && !opts.isRinshan;
  return evaluateHand({
    closedTiles: closedTiles14,
    melds: p.melds,
    winTile,
    isTsumo,
    seatWind: seatWindOf(state.dealer, seat),
    roundWind: state.roundWind,
    riichi: p.riichi,
    doubleRiichi: p.doubleRiichi,
    ippatsu: p.ippatsu,
    isHaitei: opts.isHaitei,
    isHoutei: opts.isHoutei,
    isRinshan: opts.isRinshan,
    isChankan: opts.isChankan,
    isTenhou: isFirstUninterrupted && seat === state.dealer,
    isChiihou: isFirstUninterrupted && seat !== state.dealer,
    doraIndicators: currentDoraIndicators(state),
    uraDoraIndicators: currentUraIndicators(state),
    akaDora: state.config.akaDora,
    kuitan: state.config.kuitan,
    honba: state.honba,
    riichiSticks: state.riichiSticks,
  });
}

// Strict Riichi Ankan validation: must be kind of drawnTile, cannot change waits, and cannot overlap any sequence in any tenpai shape.
function canRiichiAnkan(p: PlayerState, drawnTile: TileId): boolean {
  const k = kindOf(drawnTile);
  const hand13 = p.hand.filter(t => t !== drawnTile);
  if (hand13.length !== p.hand.length - 1) return false;
  const c13 = countsOfTiles(hand13);
  if (c13[k] !== 3) return false;
  const meldCounts = ownMeldKindCounts(p);
  const waitsBefore = getWaits(c13, p.melds.length, meldCounts);
  if (waitsBefore.length === 0) return false;

  const cAfter = [...c13];
  cAfter[k] = 0;
  const meldCountsAfter = [...meldCounts];
  meldCountsAfter[k]! += 4;
  const waitsAfter = getWaits(cAfter, p.melds.length + 1, meldCountsAfter);
  if (waitsBefore.length !== waitsAfter.length || waitsBefore.some((w, i) => w !== waitsAfter[i])) return false;

  // Also ensure no wait decomposition used `k` in a sequence or pair rather than as an invariant closed triplet.
  for (const w of waitsBefore) {
    const test14 = [...c13];
    test14[w]!++;
    if (isChiitoitsuWin(test14, p.melds.length) || isKokushiWin(test14, p.melds.length)) return false;
    const decomps = enumerateStandardDecomps(test14, p.melds, w, true);
    for (const d of decomps) {
      if (d.pair === k || !d.blocks.some(b => b.kind === 'koutsu' && b.tile === k)) return false;
    }
  }
  return true;
}

export function kuikaeForbiddenForChi(handTileA: TileId, handTileB: TileId): TileKind[] {
  const ka = Math.min(kindOf(handTileA), kindOf(handTileB));
  const kb = Math.max(kindOf(handTileA), kindOf(handTileB));
  const suitBase = Math.floor(ka / 9) * 9;
  const ra = ka - suitBase, rb = kb - suitBase;
  const out: TileKind[] = [];
  if (rb - ra === 2) {
    out.push(suitBase + ra + 1);
  } else if (rb - ra === 1) {
    if (ra - 1 >= 0) out.push(suitBase + ra - 1);
    if (rb + 1 <= 8) out.push(suitBase + rb + 1);
  }
  return out;
}

export function legalMoves(state: MahjongState, seat: number): MahjongMove[] {
  if (state.phase === 'round_end' || state.phase === 'match_end') return [];
  if (state.phase === 'claim') {
    return state.claim?.eligible[seat] ? [...state.claim.eligible[seat]!] : [];
  }
  if (seat !== state.turn) return [];

  const p = state.players[seat]!;
  const moves: MahjongMove[] = [];
  const fromCall = state.drawSource === 'call';
  const isRinshan = state.drawSource === 'rinshan';
  const isHaitei = !fromCall && !isRinshan && state.liveWall.length === 0;

  // 1. Tsumo
  if (!fromCall && state.drawnTile !== null) {
    const winRes = evalWinForSeat(state, seat, p.hand, state.drawnTile, true, { isRinshan, isHaitei });
    if (winRes.valid) moves.push({ type: 'tsumo' });
  }

  // 2. Kyuushu Kyuuhai (uninterrupted first turn, >= 9 distinct terminals/honors)
  if (state.config.kyuushu && !fromCall && !isRinshan && p.firstTurn && !state.anyCallMade) {
    const c = countsOfTiles(p.hand);
    let thKinds = 0;
    for (const k of TERMINAL_HONOR_KINDS) if (c[k]! > 0) thKinds++;
    if (thKinds >= 9) moves.push({ type: 'kyuushu' });
  }

  // 3. Ankan & Kakan
  if (!fromCall && state.liveWall.length >= 1 && state.totalKans < 4) {
    if (p.riichi) {
      if (state.drawnTile !== null && canRiichiAnkan(p, state.drawnTile)) {
        moves.push({ type: 'ankan', kind: kindOf(state.drawnTile) });
      }
    } else {
      const c = countsOfTiles(p.hand);
      for (let k = 0; k < 34; k++) {
        if (c[k] === 4) moves.push({ type: 'ankan', kind: k });
      }
      for (const m of p.melds) {
        if (m.type !== 'pon') continue;
        const pk = kindOf(m.tiles[0]!);
        const fourth = p.hand.find(t => kindOf(t) === pk);
        if (fourth !== undefined) moves.push({ type: 'kakan', tile: fourth });
      }
    }
  }

  // 4. Riichi declarations
  if (
    !fromCall &&
    !p.riichi &&
    isPlayerMenzen(p) &&
    state.scores[seat]! >= 1000 &&
    state.liveWall.length >= 4
  ) {
    const c = countsOfTiles(p.hand);
    const meldCounts = ownMeldKindCounts(p);
    for (const t of p.hand) {
      const k = kindOf(t);
      c[k]!--;
      const waits = getWaits(c, p.melds.length, meldCounts);
      c[k]!++;
      if (waits.length > 0) moves.push({ type: 'riichi', tile: t });
    }
  }

  // 5. Discards
  if (p.riichi) {
    if (state.drawnTile !== null && p.hand.includes(state.drawnTile)) {
      moves.push({ type: 'discard', tile: state.drawnTile });
    } else if (p.hand.length > 0) {
      moves.push({ type: 'discard', tile: p.hand[p.hand.length - 1]! });
    }
  } else {
    const forbidden = new Set(state.forbiddenKinds);
    for (const t of p.hand) {
      if (!forbidden.has(kindOf(t))) moves.push({ type: 'discard', tile: t });
    }
  }

  return moves;
}

function buildClaimWindow(
  state: MahjongState,
  source: 'discard' | 'kakan' | 'ankan',
  fromSeat: number,
  tile: TileId,
  riichiDeclare: boolean,
): ClaimWindow | null {
  const tk = kindOf(tile);
  const isHoutei = source === 'discard' && state.liveWall.length === 0;
  const eligible: Record<number, MahjongMove[]> = {};

  for (let offset = 1; offset <= 3; offset++) {
    const seat = (fromSeat + offset) % 4;
    const p = state.players[seat]!;
    const opts: MahjongMove[] = [];

    // Check structural tenpai on tk FIRST (so passing/missing yaku still triggers temp/riichi furiten!).
    const handCounts = countsOfTiles(p.hand);
    const waits = getWaits(handCounts, p.melds.length, ownMeldKindCounts(p));
    const waitsOnTile = waits.includes(tk);

    if (waitsOnTile) {
      // On Ankan, only Kokushi Musou may rob a closed kan.
      const closed14 = [...p.hand, tile];
      const allowedAnkanRob = source !== 'ankan' || isKokushiWin(countsOfTiles(closed14), p.melds.length);
      if (allowedAnkanRob && !isFuriten(state, seat)) {
        const res = evalWinForSeat(state, seat, closed14, tile, false, {
          isHoutei,
          isChankan: source === 'kakan' || source === 'ankan',
        });
        if (res.valid) opts.push({ type: 'ron' });
      }
      // If waiting structurally on tk, passing or lacking yaku triggers temp/riichi furiten!
      if (opts.length === 0) {
        p.tempFuriten = true;
        if (p.riichi) p.riichiFuriten = true;
      }
    }

    if (source === 'discard' && !isHoutei && !p.riichi) {
      // Pon & Daiminkan
      const matching = p.hand.filter(t => kindOf(t) === tk);
      if (matching.length >= 2) {
        // Must have at least 1 non-tk tile left to discard after Pon (Kuikae guard).
        const hasNonKuikaeDiscard = p.hand.some(t => kindOf(t) !== tk);
        if (hasNonKuikaeDiscard) {
          // Deduplicate Pon pairs by whether Aka-dora is included.
          const pairsSeen = new Set<string>();
          for (let i = 0; i < matching.length; i++) {
            for (let j = i + 1; j < matching.length; j++) {
              const a = matching[i]!, b = matching[j]!;
              const sig = `${isAka(a, state.config.akaDora) || isAka(b, state.config.akaDora) ? 1 : 0}`;
              if (!pairsSeen.has(sig)) {
                pairsSeen.add(sig);
                opts.push({ type: 'pon', tiles: [a, b] });
              }
            }
          }
        }
      }
      if (matching.length === 3 && state.totalKans < 4) {
        opts.push({ type: 'daiminkan' });
      }

      // Chi (only shimocha: offset === 1, suited tiles 0..26)
      if (offset === 1 && tk < 27) {
        const suitBase = Math.floor(tk / 9) * 9;
        const r = tk - suitBase;
        const patterns: [number, number][] = [];
        if (r >= 2) patterns.push([suitBase + r - 2, suitBase + r - 1]);
        if (r >= 1 && r <= 7) patterns.push([suitBase + r - 1, suitBase + r + 1]);
        if (r <= 6) patterns.push([suitBase + r + 1, suitBase + r + 2]);

        for (const [ka, kb] of patterns) {
          const groupA = p.hand.filter(t => kindOf(t) === ka);
          const groupB = p.hand.filter(t => kindOf(t) === kb);
          if (!groupA.length || !groupB.length) continue;
          const chiSeen = new Set<string>();
          for (const ta of groupA) {
            for (const tb of groupB) {
              const sig = `${ka}:${kb}:${isAka(ta, state.config.akaDora) ? 1 : 0}:${isAka(tb, state.config.akaDora) ? 1 : 0}`;
              if (chiSeen.has(sig)) continue;
              const kuikae = new Set(kuikaeForbiddenForChi(ta, tb));
              const canDiscardAfter = p.hand.some(t => t !== ta && t !== tb && !kuikae.has(kindOf(t)));
              if (canDiscardAfter) {
                chiSeen.add(sig);
                opts.push({ type: 'chi', tiles: [ta, tb] });
              }
            }
          }
        }
      }
    }

    if (opts.length > 0) {
      opts.push({ type: 'pass' });
      eligible[seat] = opts;
    }
  }

  return Object.keys(eligible).length > 0
    ? { source, fromSeat, tile, riichiDeclare, eligible, responses: {} }
    : null;
}

function movesEqual(a: MahjongMove, b: MahjongMove): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'discard' && b.type === 'discard') return a.tile === b.tile;
  if (a.type === 'riichi' && b.type === 'riichi') return a.tile === b.tile;
  if (a.type === 'ankan' && b.type === 'ankan') return a.kind === b.kind;
  if (a.type === 'kakan' && b.type === 'kakan') return a.tile === b.tile;
  if ((a.type === 'pon' && b.type === 'pon') || (a.type === 'chi' && b.type === 'chi')) {
    return (a.tiles[0] === b.tiles[0] && a.tiles[1] === b.tiles[1]) ||
      (a.tiles[0] === b.tiles[1] && a.tiles[1] === b.tiles[0]);
  }
  return true;
}

function clearAllIppatsu(state: MahjongState): void {
  for (const p of state.players) p.ippatsu = false;
}

function flushPendingDora(state: MahjongState): void {
  if (state.pendingDoraFlip > 0) {
    state.deadWall.doraCount = Math.min(5, state.deadWall.doraCount + state.pendingDoraFlip);
    state.pendingDoraFlip = 0;
  }
}

function drawRinshanFor(state: MahjongState, seat: number): void {
  const replacement = state.deadWall.rinshan.shift()!;
  const padTile = state.liveWall.pop()!;
  state.deadWall.pad.push(padTile);
  state.turn = seat;
  state.drawnTile = replacement;
  state.drawSource = 'rinshan';
  state.forbiddenKinds = [];
  state.phase = 'turn';
  state.players[seat]!.hand = sortTiles([...state.players[seat]!.hand, replacement]);
}

function recordKanOwner(state: MahjongState, seat: number): void {
  state.totalKans++;
  if (!state.kanOwners.includes(seat)) state.kanOwners.push(seat);
}

function addTuple(arr: [number, number, number, number], idx: number, val: number): void {
  arr[idx as 0 | 1 | 2 | 3] += val;
}

function finalizePassedDiscard(state: MahjongState, fromSeat: number, riichiDeclare: boolean): void {
  const p = state.players[fromSeat]!;
  if (riichiDeclare && !p.riichi) {
    const isDouble = p.firstTurn && !state.anyCallMade;
    p.riichi = true;
    p.doubleRiichi = isDouble;
    p.ippatsu = true;
    addTuple(state.scores, fromSeat, -1000);
    state.riichiSticks++;
    // The Riichi declaration tile itself is genbutsu against this player.
    const lastDiscard = p.river[p.river.length - 1];
    if (lastDiscard) p.postRiichiSafe.add(kindOf(lastDiscard.tile));
  }
  p.firstTurn = false;
  flushPendingDora(state);

  // Suukaikan: 4 kans made by >= 2 different players aborts after the 4th kan's discard passes without Ron.
  if (state.config.suukaikan && state.totalKans === 4 && state.kanOwners.length >= 2) {
    finishAbortiveDraw(state, 'suukaikan');
    return;
  }

  // Exhaustive draw if live wall is empty.
  if (state.liveWall.length === 0) {
    finishExhaustiveDraw(state);
    return;
  }

  // Advance to next seat and draw from live wall.
  const next = (fromSeat + 1) % 4;
  const nextP = state.players[next]!;
  if (!nextP.riichi) nextP.tempFuriten = false;
  const drawn = state.liveWall.shift()!;
  state.turn = next;
  state.drawnTile = drawn;
  state.drawSource = 'wall';
  state.forbiddenKinds = [];
  state.phase = 'turn';
  nextP.hand = sortTiles([...nextP.hand, drawn]);
}

function finishAbortiveDraw(state: MahjongState, reason: 'kyuushu' | 'suukaikan'): void {
  state.claim = null;
  state.phase = 'round_end';
  state.roundResult = {
    reason,
    winners: [],
    tenpai: [false, false, false, false],
    scoreChanges: [0, 0, 0, 0],
    renchan: true,
  };
}

function finishExhaustiveDraw(state: MahjongState): void {
  const tenpai: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  let count = 0;
  for (let s = 0; s < 4; s++) {
    const p = state.players[s]!;
    const waits = getWaits(countsOfTiles(p.hand), p.melds.length, ownMeldKindCounts(p));
    if (waits.length > 0) { tenpai[s] = true; count++; }
  }
  const delta: [number, number, number, number] = [0, 0, 0, 0];
  if (count >= 1 && count <= 3) {
    const gain = count === 1 ? 3000 : count === 2 ? 1500 : 1000;
    const loss = count === 1 ? -1000 : count === 2 ? -1500 : -3000;
    for (let s = 0; s < 4; s++) {
      const d = tenpai[s] ? gain : loss;
      addTuple(delta, s, d);
      addTuple(state.scores, s, d);
    }
  }
  state.claim = null;
  state.phase = 'round_end';
  state.roundResult = {
    reason: 'ryuukyoku',
    winners: [],
    tenpai,
    scoreChanges: delta,
    renchan: tenpai[state.dealer]!,
  };
}

function computeRankings(scores: readonly [number, number, number, number]): number[] {
  return [0, 1, 2, 3].sort((a, b) => scores[b]! !== scores[a]! ? scores[b]! - scores[a]! : a - b);
}

function finalizeMatchEnd(state: MahjongState): void {
  state.phase = 'match_end';
  const ranks = computeRankings(state.scores);
  // Any unclaimed riichi sticks at match end go to 1st place so total points stay strictly conserved.
  if (state.riichiSticks > 0) {
    addTuple(state.scores, ranks[0]!, state.riichiSticks * 1000);
    state.riichiSticks = 0;
  }
  state.rankings = computeRankings(state.scores);
}

export function advanceRound(state: MahjongState, nextSeed?: number): void {
  if (state.phase !== 'round_end' || !state.roundResult) return;
  state.handsPlayed++;

  // 1. Check bust (tobi < 0)
  if (state.config.tobi && state.scores.some(sc => sc < 0)) {
    finalizeMatchEnd(state);
    return;
  }

  const res = state.roundResult;
  const maxBaseWindIdx = state.config.mode === 'tonpuusen' ? 0 : 1; // 0='E', 1='S'
  const curWindIdx = state.roundWind === 'E' ? 0 : state.roundWind === 'S' ? 1 : 2;
  const isFinalScheduledHand = curWindIdx === maxBaseWindIdx && state.roundNumber === 3;
  const inSuddenDeath = curWindIdx > maxBaseWindIdx;

  // Sudden death ends immediately once any player reaches >= targetScore.
  if (inSuddenDeath && Math.max(...state.scores) >= state.config.targetScore) {
    finalizeMatchEnd(state);
    return;
  }

  // Optional agariyame on final hand if dealer is #1 and >= targetScore.
  if (
    state.config.agariyame &&
    (isFinalScheduledHand || inSuddenDeath) &&
    res.renchan &&
    res.reason !== 'kyuushu' &&
    res.reason !== 'suukaikan' &&
    computeRankings(state.scores)[0] === state.dealer &&
    state.scores[state.dealer]! >= state.config.targetScore
  ) {
    finalizeMatchEnd(state);
    return;
  }

  const nonDealerWin = (res.reason === 'tsumo' || res.reason === 'ron') && !res.renchan;
  state.honba = nonDealerWin ? 0 : state.honba + 1;

  if (!res.renchan) {
    state.dealer = (state.dealer + 1) % 4;
    state.roundNumber++;
    if (state.roundNumber >= 4) {
      state.roundNumber = 0;
      const nextWindIdx = curWindIdx + 1;
      if (nextWindIdx > maxBaseWindIdx) {
        // Past East (Tonpuusen) or South (Hanchan): check Sudden Death extension!
        const someoneReachedTarget = Math.max(...state.scores) >= state.config.targetScore;
        const suddenCapIdx = maxBaseWindIdx + 1; // South for Tonpuusen, West for Hanchan
        if (!state.config.suddenDeath || someoneReachedTarget || nextWindIdx > suddenCapIdx) {
          finalizeMatchEnd(state);
          return;
        }
      }
      state.roundWind = WINDS[nextWindIdx]!;
    }
  }

  startRound(state, nextSeed);
}

function tryResolveClaimWindow(state: MahjongState): void {
  const cw = state.claim;
  if (!cw) return;
  const seats = Object.keys(cw.eligible).map(Number);

  // Track temp/riichi furiten on any seat that could Ron and chose not to Ron.
  for (const s of seats) {
    const resp = cw.responses[s];
    if (resp && resp.type !== 'ron' && cw.eligible[s]!.some(m => m.type === 'ron')) {
      state.players[s]!.tempFuriten = true;
      if (state.players[s]!.riichi) state.players[s]!.riichiFuriten = true;
    }
  }

  const ronCapable = seats.filter(s => cw.eligible[s]!.some(m => m.type === 'ron'));
  const allRonResponded = ronCapable.every(s => cw.responses[s] !== undefined);
  if (!allRonResponded) return;

  // 1. Priority 1: Ron (supports single, double, and triple Ron!)
  const ronWinners = ronCapable
    .filter(s => cw.responses[s]?.type === 'ron')
    .sort((a, b) => ((a - cw.fromSeat + 4) % 4) - ((b - cw.fromSeat + 4) % 4));

  if (ronWinners.length > 0) {
    const isHoutei = cw.source === 'discard' && state.liveWall.length === 0;
    const isChankan = cw.source === 'kakan' || cw.source === 'ankan';
    const delta: [number, number, number, number] = [0, 0, 0, 0];
    const summaries: WinSummary[] = [];

    // Note: if cw.riichiDeclare was true, the discarder's Riichi was Ron'd so they do NOT lose 1,000 pts!
    ronWinners.forEach((wSeat, idx) => {
      const wp = state.players[wSeat]!;
      const riichiSticksForThisWinner = idx === 0 ? state.riichiSticks : 0;
      const res = evaluateHand({
        closedTiles: [...wp.hand, cw.tile],
        melds: wp.melds,
        winTile: cw.tile,
        isTsumo: false,
        seatWind: seatWindOf(state.dealer, wSeat),
        roundWind: state.roundWind,
        riichi: wp.riichi,
        doubleRiichi: wp.doubleRiichi,
        ippatsu: wp.ippatsu,
        isHoutei,
        isChankan,
        doraIndicators: currentDoraIndicators(state),
        uraDoraIndicators: currentUraIndicators(state),
        akaDora: state.config.akaDora,
        kuitan: state.config.kuitan,
        honba: state.honba,
        riichiSticks: riichiSticksForThisWinner,
      });
      addTuple(delta, wSeat, res.payout.total);
      addTuple(delta, cw.fromSeat, -res.payout.ronPayment);
      summaries.push({ winner: wSeat, fromSeat: cw.fromSeat, isTsumo: false, winTile: cw.tile, score: res });
    });

    for (let s = 0; s < 4; s++) addTuple(state.scores, s, delta[s]!);
    state.riichiSticks = 0;
    state.claim = null;
    state.phase = 'round_end';
    state.roundResult = {
      reason: 'ron',
      winners: summaries,
      tenpai: [false, false, false, false],
      scoreChanges: delta,
      renchan: ronWinners.includes(state.dealer),
    };
    return;
  }

  // If this claim window was for Chankan (kakan or ankan) and all Ron-capable players passed, complete the Kan now!
  if (cw.source === 'kakan') {
    state.claim = null;
    const kp = state.players[cw.fromSeat]!;
    const ponMeld = kp.melds.find(m => m.type === 'pon' && kindOf(m.tiles[0]!) === kindOf(cw.tile))!;
    ponMeld.type = 'kakan';
    ponMeld.tiles = sortTiles([...ponMeld.tiles, cw.tile]);
    recordKanOwner(state, cw.fromSeat);
    state.pendingDoraFlip++;
    drawRinshanFor(state, cw.fromSeat);
    return;
  }
  if (cw.source === 'ankan') {
    state.claim = null;
    state.deadWall.doraCount = Math.min(5, state.deadWall.doraCount + 1);
    drawRinshanFor(state, cw.fromSeat);
    return;
  }

  // 2. Priority 2: Pon / Daiminkan (at most one seat can hold >= 2 copies of the discarded tile!)
  const ponKanCapable = seats.filter(s => cw.eligible[s]!.some(m => m.type === 'pon' || m.type === 'daiminkan'));
  const allPonKanResponded = ponKanCapable.every(s => cw.responses[s] !== undefined);
  if (!allPonKanResponded) return;

  const ponKanWinner = ponKanCapable.find(s => {
    const r = cw.responses[s];
    return r?.type === 'pon' || r?.type === 'daiminkan';
  });

  if (ponKanWinner !== undefined) {
    // Finalize Riichi stick if the called discard was a Riichi declaration!
    if (cw.riichiDeclare) {
      const fp = state.players[cw.fromSeat]!;
      fp.riichi = true;
      fp.doubleRiichi = fp.firstTurn && !state.anyCallMade;
      addTuple(state.scores, cw.fromSeat, -1000);
      state.riichiSticks++;
      fp.postRiichiSafe.add(kindOf(cw.tile));
    }
    state.players[cw.fromSeat]!.firstTurn = false;
    flushPendingDora(state);
    const riverArr = state.players[cw.fromSeat]!.river;
    if (riverArr.length > 0) riverArr[riverArr.length - 1]!.called = true;

    state.anyCallMade = true;
    clearAllIppatsu(state);
    for (const p of state.players) p.firstTurn = false;

    const chosen = cw.responses[ponKanWinner]!;
    const wp = state.players[ponKanWinner]!;
    if (!wp.riichi) wp.tempFuriten = false;
    state.claim = null;

    if (chosen.type === 'pon') {
      const [t1, t2] = chosen.tiles;
      wp.hand = wp.hand.filter(t => t !== t1 && t !== t2);
      wp.melds.push({
        type: 'pon',
        tiles: sortTiles([t1, t2, cw.tile]),
        calledTile: cw.tile,
        fromSeat: cw.fromSeat,
      });
      state.turn = ponKanWinner;
      state.drawnTile = null;
      state.drawSource = 'call';
      state.forbiddenKinds = [kindOf(cw.tile)];
      state.phase = 'turn';
    } else if (chosen.type === 'daiminkan') {
      const tk = kindOf(cw.tile);
      const matching = wp.hand.filter(t => kindOf(t) === tk);
      wp.hand = wp.hand.filter(t => kindOf(t) !== tk);
      wp.melds.push({
        type: 'daiminkan',
        tiles: sortTiles([...matching, cw.tile]),
        calledTile: cw.tile,
        fromSeat: cw.fromSeat,
      });
      recordKanOwner(state, ponKanWinner);
      state.pendingDoraFlip++;
      drawRinshanFor(state, ponKanWinner);
    }
    return;
  }

  // 3. Priority 3: Chi (wait for remaining seats)
  if (!seats.every(s => cw.responses[s] !== undefined)) return;

  const chiSeat = seats.find(s => cw.responses[s]?.type === 'chi');
  if (chiSeat !== undefined) {
    const chosen = cw.responses[chiSeat]! as { type: 'chi'; tiles: [TileId, TileId] };
    if (cw.riichiDeclare) {
      const fp = state.players[cw.fromSeat]!;
      fp.riichi = true;
      fp.doubleRiichi = fp.firstTurn && !state.anyCallMade;
      addTuple(state.scores, cw.fromSeat, -1000);
      state.riichiSticks++;
      fp.postRiichiSafe.add(kindOf(cw.tile));
    }
    state.players[cw.fromSeat]!.firstTurn = false;
    flushPendingDora(state);
    const riverArr = state.players[cw.fromSeat]!.river;
    if (riverArr.length > 0) riverArr[riverArr.length - 1]!.called = true;

    state.anyCallMade = true;
    clearAllIppatsu(state);
    for (const p of state.players) p.firstTurn = false;

    const wp = state.players[chiSeat]!;
    if (!wp.riichi) wp.tempFuriten = false;
    const [t1, t2] = chosen.tiles;
    wp.hand = wp.hand.filter(t => t !== t1 && t !== t2);
    wp.melds.push({
      type: 'chi',
      tiles: sortTiles([t1, t2, cw.tile]),
      calledTile: cw.tile,
      fromSeat: cw.fromSeat,
    });
    state.claim = null;
    state.turn = chiSeat;
    state.drawnTile = null;
    state.drawSource = 'call';
    state.forbiddenKinds = kuikaeForbiddenForChi(t1, t2);
    state.phase = 'turn';
    return;
  }

  // Everyone passed!
  state.claim = null;
  finalizePassedDiscard(state, cw.fromSeat, cw.riichiDeclare);
}

export function applyMove(state: MahjongState, seat: number, move: MahjongMove): void {
  const legal = legalMoves(state, seat);
  if (!legal.some(m => movesEqual(m, move))) {
    throw new Error(`Illegal move ${JSON.stringify(move)} by seat ${seat} in phase ${state.phase}`);
  }

  if (state.phase === 'claim') {
    state.claim!.responses[seat] = move;
    tryResolveClaimWindow(state);
    return;
  }

  const p = state.players[seat]!;

  if (move.type === 'tsumo') {
    const isRinshan = state.drawSource === 'rinshan';
    const isHaitei = !isRinshan && state.liveWall.length === 0;
    const res = evalWinForSeat(state, seat, p.hand, state.drawnTile!, true, { isRinshan, isHaitei });
    const delta: [number, number, number, number] = [0, 0, 0, 0];
    const isDealer = seat === state.dealer;
    for (let s = 0; s < 4; s++) {
      const d =
        s === seat ? res.payout.total :
        isDealer ? -res.payout.tsumoNonDealerPay :
        -(s === state.dealer ? res.payout.tsumoDealerPay : res.payout.tsumoNonDealerPay);
      addTuple(delta, s, d);
      addTuple(state.scores, s, d);
    }
    state.riichiSticks = 0;
    state.phase = 'round_end';
    state.roundResult = {
      reason: 'tsumo',
      winners: [{ winner: seat, fromSeat: seat, isTsumo: true, winTile: state.drawnTile!, score: res }],
      tenpai: [false, false, false, false],
      scoreChanges: delta,
      renchan: isDealer,
    };
    return;
  }

  if (move.type === 'kyuushu') {
    finishAbortiveDraw(state, 'kyuushu');
    return;
  }

  if (move.type === 'ankan') {
    const ankanTiles = p.hand.filter(t => kindOf(t) === move.kind);
    p.hand = p.hand.filter(t => kindOf(t) !== move.kind);
    p.melds.push({ type: 'ankan', tiles: sortTiles(ankanTiles) });
    state.anyCallMade = true;
    clearAllIppatsu(state);
    for (const pl of state.players) pl.firstTurn = false;
    recordKanOwner(state, seat);

    // Kokushi Musou Chankan check on Ankan
    const cw = buildClaimWindow(state, 'ankan', seat, ankanTiles[0]!, false);
    if (cw) {
      state.claim = cw;
      state.phase = 'claim';
      return;
    }
    state.deadWall.doraCount = Math.min(5, state.deadWall.doraCount + 1);
    drawRinshanFor(state, seat);
    return;
  }

  if (move.type === 'kakan') {
    p.hand = p.hand.filter(t => t !== move.tile);
    state.anyCallMade = true;
    clearAllIppatsu(state);
    for (const pl of state.players) pl.firstTurn = false;

    const cw = buildClaimWindow(state, 'kakan', seat, move.tile, false);
    if (cw) {
      state.claim = cw;
      state.phase = 'claim';
      return;
    }
    const ponMeld = p.melds.find(m => m.type === 'pon' && kindOf(m.tiles[0]!) === kindOf(move.tile))!;
    ponMeld.type = 'kakan';
    ponMeld.tiles = sortTiles([...ponMeld.tiles, move.tile]);
    recordKanOwner(state, seat);
    state.pendingDoraFlip++;
    drawRinshanFor(state, seat);
    return;
  }

  // Discard or Riichi declaration discard
  if (move.type !== 'discard' && move.type !== 'riichi') {
    throw new Error(`Unexpected move type ${move.type} in turn phase`);
  }
  const isRiichiDecl = move.type === 'riichi';
  const tile = move.tile;
  const tsumogiri = tile === state.drawnTile;
  const idx = p.hand.indexOf(tile);
  p.hand.splice(idx, 1);
  p.hand = sortTiles(p.hand);

  // If player was already in Riichi before this turn, Ippatsu expires once they discard again.
  if (p.riichi) p.ippatsu = false;

  p.river.push({ tile, riichi: isRiichiDecl, tsumogiri, called: false });
  const dk = kindOf(tile);
  p.allDiscards.push(dk);
  for (const opp of state.players) {
    if (opp.riichi) opp.postRiichiSafe.add(dk);
  }

  state.drawnTile = null;
  state.forbiddenKinds = [];

  const cw = buildClaimWindow(state, 'discard', seat, tile, isRiichiDecl);
  if (cw) {
    state.claim = cw;
    state.phase = 'claim';
  } else {
    finalizePassedDiscard(state, seat, isRiichiDecl);
  }
}

// --- Competent Bot AI ---

// Count all tiles currently visible to `seat` (own hand, all melds, all rivers, flipped dora indicators).
function visibleKindCountsFor(state: MahjongState, seat: number): number[] {
  const vis = new Array<number>(34).fill(0);
  for (const t of state.players[seat]!.hand) vis[t >> 2]!++;
  for (const ind of currentDoraIndicators(state)) vis[ind >> 2]!++;
  if (state.claim && state.claim.source === 'kakan') vis[state.claim.tile >> 2]!++;
  for (let s = 0; s < 4; s++) {
    const p = state.players[s]!;
    for (const m of p.melds) for (const t of m.tiles) vis[t >> 2]!++;
    for (const r of p.river) if (!r.called) vis[r.tile >> 2]!++;
  }
  return vis;
}

function activeDoraKinds(state: MahjongState): TileKind[] {
  return currentDoraIndicators(state).map(ind => doraFromIndicator(kindOf(ind)));
}

function hasConfirmedYakuhai(p: PlayerState, seatWind: Wind, roundWind: Wind): boolean {
  const sw = windKind(seatWind), rw = windKind(roundWind);
  for (const m of p.melds) {
    if (m.type === 'chi') continue;
    const k = kindOf(m.tiles[0]!);
    if (isDragon(k) || k === sw || k === rw) return true;
  }
  const c = countsOfTiles(p.hand);
  for (const k of [31, 32, 33, sw, rw]) if (c[k]! >= 3) return true;
  return false;
}

// Evaluate safety of discarding `k` against a Riichi opponent `opp` (higher = safer, max 100 = 100% genbutsu).
function tileSafetyVsOpponent(k: TileKind, opp: PlayerState, vis: readonly number[]): number {
  if (opp.postRiichiSafe.has(k) || opp.allDiscards.includes(k)) return 100;
  if (isHonor(k)) {
    const seen = vis[k]!;
    if (seen >= 4) return 96; // 4th copy (impossible except Kokushi)
    if (seen === 3) return 85; // only tanki possible
    if (seen === 2) return 68;
    return 48;
  }
  const suitBase = Math.floor(k / 9) * 9;
  const r = k - suitBase + 1; // 1..9
  const safe = (rank: number) => {
    const sk = suitBase + rank - 1;
    return opp.postRiichiSafe.has(sk) || opp.allDiscards.includes(sk);
  };
  let score = r === 1 || r === 9 ? 42 : r === 2 || r === 8 ? 30 : r === 3 || r === 7 ? 20 : 12;
  // Suji boost
  if ((r === 1 && safe(4)) || (r === 9 && safe(6))) score += 32;
  else if ((r === 2 && safe(5)) || (r === 8 && safe(5))) score += 28;
  else if ((r === 3 && safe(6)) || (r === 7 && safe(4))) score += 24;
  else if (r === 4 && safe(1) && safe(7)) score += 36;
  else if (r === 5 && safe(2) && safe(8)) score += 36;
  else if (r === 6 && safe(3) && safe(9)) score += 36;
  // Kabe (4 copies of adjacent rank visible blocks ryanmen)
  if (r <= 2 && vis[suitBase + 2]! >= 4) score += 20;
  if (r >= 8 && vis[suitBase + 6]! >= 4) score += 20;
  return score;
}

function shouldBotOpenCall(state: MahjongState, seat: number, move: MahjongMove, calledTile: TileId): number {
  const p = state.players[seat]!;
  const seatWind = seatWindOf(state.dealer, seat);
  const sw = windKind(seatWind), rw = windKind(state.roundWind);
  const curCounts = countsOfTiles(p.hand);
  const curShanten = shanten(curCounts, p.melds.length);

  // Build simulated post-call hand counts (14 - 3*(M+1) tiles before discard -> find best discard shanten).
  const remHand = [...p.hand];
  let newMeldKinds: TileKind[] = [];
  if (move.type === 'pon' || move.type === 'chi') {
    for (const t of move.tiles) {
      const idx = remHand.indexOf(t);
      if (idx >= 0) remHand.splice(idx, 1);
    }
    newMeldKinds = [kindOf(move.tiles[0]!), kindOf(move.tiles[1]!), kindOf(calledTile)];
  } else if (move.type === 'daiminkan') {
    const tk = kindOf(calledTile);
    for (let i = remHand.length - 1; i >= 0; i--) if (kindOf(remHand[i]!) === tk) remHand.splice(i, 1);
    newMeldKinds = [tk, tk, tk, tk];
  } else return -1;

  // If any opponent is in Riichi and we're >= 2 shanten before call, stay closed for defense.
  const riichiOpps = [0, 1, 2, 3].filter(s => s !== seat && state.players[s]!.riichi);
  if (riichiOpps.length > 0 && curShanten >= 2) return -1;

  let afterShanten = 99;
  if (move.type === 'daiminkan') {
    afterShanten = shanten(countsOfTiles(remHand), p.melds.length + 1);
  } else {
    const kuikae = new Set(
      move.type === 'pon' ? [kindOf(calledTile)] : kuikaeForbiddenForChi(move.tiles[0]!, move.tiles[1]!),
    );
    const cAfter = countsOfTiles(remHand);
    for (const t of remHand) {
      const k = kindOf(t);
      if (kuikae.has(k)) continue;
      cAfter[k]!--;
      const s = shanten(cAfter, p.melds.length + 1);
      if (s < afterShanten) afterShanten = s;
      cAfter[k]!++;
    }
  }

  // Must strictly improve shanten (except Yakuhai pon at 1-shanten / tenpai upgrade or daiminkan with yaku).
  const tk = kindOf(calledTile);
  const isYakuhaiCall = move.type !== 'chi' && (isDragon(tk) || tk === sw || tk === rw);
  if (afterShanten >= curShanten && !(isYakuhaiCall && curShanten <= 2)) return -1;

  // Yaku viability check (NEVER open into a dead zero-yaku hand!):
  const alreadyHasYakuhai = hasConfirmedYakuhai(p, seatWind, state.roundWind);
  let yakuBonus = 0;

  if (isYakuhaiCall || alreadyHasYakuhai) {
    yakuBonus += isYakuhaiCall ? 60 : 40;
  }

  // Kuitan (open Tanyao) check
  const allExistingMeldsSimple = p.melds.every(m => m.tiles.every(t => isSimple(kindOf(t))));
  const newMeldSimple = newMeldKinds.every(isSimple);
  if (state.config.kuitan && allExistingMeldsSimple && newMeldSimple) {
    const simpleHandTiles = remHand.filter(t => isSimple(kindOf(t))).length;
    const neededSimples = (3 - p.melds.length) * 3 + 1;
    if (simpleHandTiles >= neededSimples - 1 && afterShanten <= 1) {
      yakuBonus += 35;
    }
  }

  // Honitsu / Chinitsu (Flush) check
  for (let suitIdx = 0; suitIdx < 3; suitIdx++) {
    const inSuitOrHonor = (k: TileKind) => Math.floor(k / 9) === suitIdx || isHonor(k);
    const meldsFit = p.melds.every(m => m.tiles.every(t => inSuitOrHonor(kindOf(t)))) && newMeldKinds.every(inSuitOrHonor);
    if (!meldsFit) continue;
    const fitCount = remHand.filter(t => inSuitOrHonor(kindOf(t))).length + (p.melds.length + 1) * 3;
    if (fitCount >= 11 && afterShanten <= 2) {
      yakuBonus += 45;
    }
  }

  // Toitoi check
  const noChiMelds = p.melds.every(m => m.type !== 'chi') && move.type !== 'chi';
  if (noChiMelds) {
    const cRem = countsOfTiles(remHand);
    let pairsPlus = p.melds.length + 1;
    for (let k = 0; k < 34; k++) if (cRem[k]! >= 2) pairsPlus++;
    if (pairsPlus >= 4 && afterShanten <= 1) yakuBonus += 30;
  }

  if (yakuBonus === 0) return -1;

  // Prefer keeping/claiming Aka-dora in the meld.
  let akaBonus = 0;
  if (move.type === 'pon' || move.type === 'chi') {
    for (const t of move.tiles) if (isAka(t, state.config.akaDora)) akaBonus += 5;
  }
  return yakuBonus + (3 - afterShanten) * 20 + akaBonus + (move.type === 'pon' ? 4 : 0);
}

export function botMove(state: MahjongState, seat: number): MahjongMove {
  const legal = legalMoves(state, seat);
  if (legal.length === 0) throw new Error(`No legal moves for seat ${seat}`);
  if (legal.length === 1) return legal[0]!;

  // 1. Always take an immediate win!
  const tsumo = legal.find(m => m.type === 'tsumo');
  if (tsumo) return tsumo;
  const ron = legal.find(m => m.type === 'ron');
  if (ron) return ron;

  const p = state.players[seat]!;
  const vis = visibleKindCountsFor(state, seat);
  const doraKinds = activeDoraKinds(state);
  const seatWind = seatWindOf(state.dealer, seat);
  const sw = windKind(seatWind), rw = windKind(state.roundWind);
  const riichiOpps = [0, 1, 2, 3].filter(s => s !== seat && state.players[s]!.riichi);

  // 2. Claim phase (Pon / Daiminkan / Chi / Pass)
  if (state.phase === 'claim' && state.claim) {
    let bestMove: MahjongMove = { type: 'pass' };
    let bestScore = 0;
    for (const m of legal) {
      if (m.type === 'pass') continue;
      const sc = shouldBotOpenCall(state, seat, m, state.claim.tile);
      if (sc > bestScore) {
        bestScore = sc;
        bestMove = m;
      }
    }
    return bestMove;
  }

  // 3. Kyuushu Kyuuhai unless close to Kokushi
  const kyuushu = legal.find(m => m.type === 'kyuushu');
  if (kyuushu && kokushiShanten(countsOfTiles(p.hand), 0) >= 4) return kyuushu;

  // 4. Riichi evaluation
  const riichiMoves = legal.filter((m): m is { type: 'riichi'; tile: TileId } => m.type === 'riichi');
  if (riichiMoves.length > 0) {
    const handCounts = countsOfTiles(p.hand);
    const meldCounts = ownMeldKindCounts(p);
    let bestRiichi: { type: 'riichi'; tile: TileId } | null = null;
    let bestRiichiScore = -1e9;

    for (const rm of riichiMoves) {
      const tk = kindOf(rm.tile);
      handCounts[tk]!--;
      const waits = getWaits(handCounts, p.melds.length, meldCounts);
      handCounts[tk]!++;
      const furiten = p.tempFuriten || waits.includes(tk) || p.allDiscards.some(d => waits.includes(d));
      let unseenWaits = 0;
      for (const w of waits) unseenWaits += Math.max(0, 4 - vis[w]!);
      if (furiten || unseenWaits === 0) continue;

      let doraLoss = doraKinds.filter(dk => dk === tk).length * 8 + (isAka(rm.tile, state.config.akaDora) ? 8 : 0);
      let safety = 0;
      for (const opp of riichiOpps) safety += tileSafetyVsOpponent(tk, state.players[opp]!, vis);
      const score = unseenWaits * 15 + waits.length * 6 - doraLoss + safety * 0.2;
      if (score > bestRiichiScore) {
        bestRiichiScore = score;
        bestRiichi = rm;
      }
    }
    if (bestRiichi) return bestRiichi;
  }

  // 5. Ankan / Kakan when safe and shanten doesn't worsen
  if (riichiOpps.length === 0) {
    const ankan = legal.find((m): m is { type: 'ankan'; kind: TileKind } => m.type === 'ankan');
    if (ankan) {
      if (p.riichi) return ankan;
      const curC = countsOfTiles(p.hand);
      const before = shanten(curC, p.melds.length);
      const afterC = [...curC];
      afterC[ankan.kind] = 0;
      if (shanten(afterC, p.melds.length + 1) <= before) return ankan;
    }
    const kakan = legal.find((m): m is { type: 'kakan'; tile: TileId } => m.type === 'kakan');
    if (kakan) {
      const curC = countsOfTiles(p.hand);
      const before = shanten(curC, p.melds.length);
      curC[kindOf(kakan.tile)]!--;
      if (shanten(curC, p.melds.length) <= before) return kakan;
    }
  }

  // 6. Discard selection: shanten-minimizing + ukeire-maximizing + Riichi defense (genbutsu/suji/betaori)
  const discardMoves = legal.filter((m): m is { type: 'discard'; tile: TileId } => m.type === 'discard');
  const handCounts = countsOfTiles(p.hand);
  let minShanten = 99;
  const evals = discardMoves.map(dm => {
    const tk = kindOf(dm.tile);
    handCounts[tk]!--;
    const uk = ukeire(handCounts, p.melds.length, vis);
    handCounts[tk]!++;
    if (uk.shanten < minShanten) minShanten = uk.shanten;

    const doraVal = doraKinds.filter(dk => dk === tk).length + (isAka(dm.tile, state.config.akaDora) ? 1 : 0);
    const isYakuhaiKind = isDragon(tk) || tk === sw || tk === rw;
    const tileKeepValue =
      doraVal * 12 +
      (isYakuhaiKind ? (handCounts[tk]! >= 2 ? 14 : 4) : 0) +
      (isSimple(tk) ? (tk % 9 >= 2 && tk % 9 <= 6 ? 4 : 2) : isTerminal(tk) ? 1 : 0);

    let minSafety = 100;
    let avgSafety = 100;
    if (riichiOpps.length > 0) {
      let sum = 0;
      for (const opp of riichiOpps) {
        const sf = tileSafetyVsOpponent(tk, state.players[opp]!, vis);
        if (sf < minSafety) minSafety = sf;
        sum += sf;
      }
      avgSafety = sum / riichiOpps.length;
    }
    return { dm, tk, sh: uk.shanten, ukTotal: uk.total, ukKinds: uk.tiles, tileKeepValue, minSafety, avgSafety };
  });

  // Check if any Riichi opponent forces defensive betaori.
  const defending = riichiOpps.length > 0 && minShanten >= 2;
  const cautious = riichiOpps.length > 0 && minShanten === 1;

  let bestDiscard = evals[0]!.dm;
  let bestScore = -1e12;
  const meldCounts = ownMeldKindCounts(p);

  for (const ev of evals) {
    let score: number;
    if (defending) {
      // Betaori: prioritize safety vs Riichi opponents first, then hand shape.
      score = ev.minSafety * 1000 + ev.avgSafety * 100 - ev.sh * 40 + ev.ukTotal * 2 - ev.tileKeepValue;
    } else {
      // Attack / cautious push
      let furitenPenalty = 0;
      if (ev.sh === 0) {
        handCounts[ev.tk]!--;
        const waits = getWaits(handCounts, p.melds.length, meldCounts);
        handCounts[ev.tk]!++;
        const furiten = p.tempFuriten || waits.includes(ev.tk) || p.allDiscards.some(d => waits.includes(d));
        if (furiten) furitenPenalty = 120;
        // Also verify at least one wait gives a valid Yaku if hand is open!
        if (!isPlayerMenzen(p)) {
          const hasAnyYakuWait = waits.some(wk => {
            const fakeWinTile = wk * 4;
            const closed14 = [...p.hand.filter(t => t !== ev.dm.tile), fakeWinTile];
            return evalWinForSeat(state, seat, closed14, fakeWinTile, false).valid;
          });
          if (!hasAnyYakuWait) furitenPenalty += 500;
        }
      }
      const safetyWeight = cautious ? 18 : riichiOpps.length > 0 ? 6 : 0;
      score =
        -ev.sh * 2000 +
        ev.ukTotal * 20 -
        ev.tileKeepValue -
        furitenPenalty +
        ev.minSafety * safetyWeight;
    }
    if (score > bestScore) {
      bestScore = score;
      bestDiscard = ev.dm;
    }
  }
  return bestDiscard;
}
