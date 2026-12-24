// Transport-agnostic Riichi Mahjong wire protocol & Stack Lounge map seat helpers.
// Designed for zero WorldRoom / WorldScene coupling so both Layer 777's Stack Lounge tables
// and the upcoming standalone mahjong.sevensevenseven.net app share the exact same service & client views.
import type { GameMap, Station } from './map.ts';
import type {
  MahjongMove,
  Meld,
  RiverTile,
  RoundResult,
  TileCode,
  TileId,
  TileKind,
  Wind,
} from './mahjong.ts';

export type MahjongMode = 'tonpuusen' | 'hanchan';
export type MahjongTableKind = 'rated' | 'cpu';

export const MAHJONG_TIMERS = {
  turnMs: 20_000,
  claimMs: 10_000,
  roundEndMs: 6_000,
  disconnectGraceMs: 30_000,
  tableKeepMs: 15_000,
} as const;

export interface MahjongSeatInfo {
  handle: string | null;
  name: string;
  isBot: boolean;
  elo?: number;
  abandoned?: boolean;
  disconnected?: boolean;
}

// Masked per-seat view: opponents and spectators NEVER receive `hand`, `drawnTile`, `waits`, or `furiten`.
export interface MahjongPlayerView {
  hand?: TileId[];
  handCount: number;
  drawnTile?: TileId | null;
  hasDraw: boolean;
  melds: Meld[];
  river: RiverTile[];
  riichi: boolean;
  doubleRiichi: boolean;
  furiten?: boolean;
  waits?: TileKind[];
}

export interface MahjongActionEvent {
  seq: number;
  seat: number;
  kind: 'discard' | 'riichi' | 'double_riichi' | 'chi' | 'pon' | 'kan' | 'ron' | 'tsumo' | 'ryuukyoku' | 'round_start';
  tile?: TileId;
  fromSeat?: number;
}

export interface MahjongMatchView {
  matchId: string;
  lobbyId: string;
  tableKind: MahjongTableKind;
  stationId?: number;
  mode: MahjongMode;
  rated: boolean;
  seats: [MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo];
  mySeat: number; // 0..3 for participant, -1 for spectator
  roundWind: Wind;
  roundNumber: number;
  dealer: number;
  honba: number;
  riichiSticks: number;
  scores: [number, number, number, number];
  handsPlayed: number;
  phase: 'turn' | 'claim' | 'round_end' | 'match_end';
  turn: number;
  wallRemaining: number;
  doraIndicators: TileId[];
  doraTotalSlots: number;
  revealedUraIndicators?: TileId[];
  players: [MahjongPlayerView, MahjongPlayerView, MahjongPlayerView, MahjongPlayerView];
  claimTile: { tile: TileId; fromSeat: number; source: 'discard' | 'kakan' | 'ankan' } | null;
  legalMoves: MahjongMove[];
  deadlineMs: number;
  totalMs: number;
  serverNowMs: number;
  roundResult: RoundResult | null;
  rankings: number[];
  eloBefore?: [number, number, number, number] | null;
  eloChanges?: [number, number, number, number] | null;
  lastEvent?: MahjongActionEvent;
}

export interface MahjongLobbySummary {
  lobbyId: string;
  title: string;
  tableKind: MahjongTableKind;
  stationId?: number;
  mode: MahjongMode;
  rated: boolean;
  status: 'waiting' | 'playing' | 'ended';
  matchId?: string;
  roundLabel?: string;
  seats: [MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo];
}

export interface MahjongEloRow {
  rank: number;
  handle: string;
  name: string;
  elo: number;
  games: number;
  firsts: number;
  avgRank: number;
}

export type MahjongClientCmd =
  | { op: 'sync'; lobbyId?: string; matchId?: string; stationId?: number }
  | { op: 'create'; tableKind: MahjongTableKind; mode?: MahjongMode; title?: string }
  | { op: 'join'; lobbyId: string; seat?: number }
  | { op: 'leave'; lobbyId?: string; matchId?: string }
  | { op: 'mode'; lobbyId: string; mode: MahjongMode }
  | { op: 'start'; lobbyId: string; fillBots?: boolean }
  | { op: 'move'; matchId: string; move: MahjongMove }
  | { op: 'next'; matchId: string }
  | { op: 'watch'; matchId: string }
  | { op: 'unwatch' }
  | { op: 'top' };

export interface MahjongServerPush {
  lobbies?: MahjongLobbySummary[];
  activeLobbyId?: string | null;
  match?: MahjongMatchView | null;
  top?: MahjongEloRow[];
  me?: MahjongEloRow | null;
  error?: string;
}

export interface MahjongTableWorldSeat {
  name: string;
  isBot: boolean;
  riichi: boolean;
  score: number;
  river: { code: TileCode; riichi: boolean }[];
}

export interface MahjongTableWorldView {
  t: number; // station.id
  matchId?: string;
  lobbyId?: string;
  tableKind: MahjongTableKind;
  mode: MahjongMode;
  rated: boolean;
  status: 'waiting' | 'playing' | 'ended';
  roundWind?: Wind;
  roundNumber?: number;
  turn?: number;
  dealer?: number;
  riichiSticks?: number;
  dora?: TileCode;
  seats: MahjongTableWorldSeat[];
}

export type MahjongWorldMsg = MahjongTableWorldView | { t: number; gone: 1 };

// Stack Lounge Mahjong tables:
// - 'mahjongtable': 4 seats ordered East ('left' facing), South ('up' facing), West ('right' facing), North ('down' facing)
// - 'mahjongcpu'  : 3 human seats ordered East ('left' facing), South ('up' facing), West ('right' facing)
const FACING_ORDER: Record<string, number> = { left: 0, up: 1, right: 2, down: 3 };

export const isMahjongStation = (st: Pick<Station, 'kind'> | undefined): boolean =>
  !!st && (st.kind === 'mahjongtable' || st.kind === 'mahjongcpu');

export function mahjongSeats(m: GameMap, st: Station): number[] {
  if (!isMahjongStation(st)) return [];
  const r = st.thing ?? st;
  const seatName = st.kind === 'mahjongcpu' ? 'mahjong cpu' : 'mahjong table';
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return m.seats
    .map((c, k) => ({ c, k }))
    .filter(({ c }) =>
      c.name === seatName &&
      (c.z ?? 0) === (st.z ?? 0) &&
      Math.abs(c.x - cx) < 84 &&
      Math.abs(c.y - cy) < 60,
    )
    .sort((a, b) => (FACING_ORDER[a.c.facing] ?? 9) - (FACING_ORDER[b.c.facing] ?? 9))
    .map(x => x.k);
}

export const mahjongTableOf = (m: GameMap, seat: number): Station | undefined =>
  seat < 0 ? undefined : m.stations.find(st => isMahjongStation(st) && mahjongSeats(m, st).includes(seat));
