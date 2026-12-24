// Decoupled Riichi Mahjong online lobby, match, timer, spectate & 4-player Elo service (#1610).
// Strictly zero WorldRoom / Colyseus coupling so both Layer 777's Stack Lounge adapter (server/src/mahjong.ts)
// and the upcoming standalone mahjong.sevensevenseven.net app can mount or talk to this exact service.
import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  MAHJONG_TIMERS,
  mahjong,
  type MahjongActionEvent,
  type MahjongEloRow,
  type MahjongLobbySummary,
  type MahjongMatchView,
  type MahjongMode,
  type MahjongPlayerView,
  type MahjongSeatInfo,
  type MahjongTableKind,
  type MahjongTableWorldView,
} from '@bb/shared';

type MahjongState = mahjong.MahjongState;
type MahjongMove = mahjong.MahjongMove;
type TileId = mahjong.TileId;
type TileKind = mahjong.TileKind;

export const INITIAL_ELO = 1500;
export const UMA_4P: readonly [number, number, number, number] = [15, 5, -5, -15];
const BOT_NAMES = ['CPU East', 'CPU South', 'CPU West', 'MJ-CPU'] as const;

export interface MahjongServiceOptions {
  turnMs?: number;
  claimMs?: number;
  roundEndMs?: number;
  disconnectGraceMs?: number;
  botDelayMs?: number;
  botCallPauseMs?: number;
  onChange?: (ev: { lobbyId: string; matchId?: string; stationId?: number; ended?: boolean }) => void;
}

interface InternalSeat extends MahjongSeatInfo {
  originalHandle: string | null; // preserved across mid-game bot takeover for rated 4th-place penalty
  originalName: string;
  disconnectedAt: number | null;
}

interface InternalLobby {
  lobbyId: string;
  title: string;
  tableKind: MahjongTableKind;
  stationId?: number;
  mode: MahjongMode;
  status: 'waiting' | 'playing' | 'ended';
  matchId?: string;
  createdAt: number;
  seats: [InternalSeat, InternalSeat, InternalSeat, InternalSeat];
}

interface InternalMatch {
  matchId: string;
  lobbyId: string;
  tableKind: MahjongTableKind;
  stationId?: number;
  mode: MahjongMode;
  rated: boolean;
  seats: [InternalSeat, InternalSeat, InternalSeat, InternalSeat];
  state: MahjongState;
  deadlineMs: number;
  totalMs: number;
  nextConfirmed: Set<number>;
  eloBefore: [number, number, number, number] | null;
  eloChanges: [number, number, number, number] | null;
  startedAt: number;
  endedAt: number | null;
  eventSeq: number;
  lastEvent: MahjongActionEvent | null;
  nextBotAt: number;
}

interface PersistedMatchBlob {
  matchId: string;
  lobbyId: string;
  lobbyTitle: string;
  tableKind: MahjongTableKind;
  stationId?: number;
  mode: MahjongMode;
  rated: boolean;
  seats: [InternalSeat, InternalSeat, InternalSeat, InternalSeat];
  state: Omit<MahjongState, 'players'> & {
    players: (Omit<mahjong.PlayerState, 'postRiichiSafe'> & { postRiichiSafe: TileKind[] })[];
  };
  deadlineMs: number;
  totalMs: number;
  eloBefore: [number, number, number, number] | null;
  eloChanges: [number, number, number, number] | null;
  startedAt: number;
  eventSeq?: number;
  lastEvent?: MahjongActionEvent | null;
}

const lower = (h: string) => h.trim().toLowerCase();

function emptySeat(isCpuTerminal = false): InternalSeat {
  return {
    handle: null,
    name: isCpuTerminal ? 'MJ-CPU' : '',
    isBot: isCpuTerminal,
    originalHandle: null,
    originalName: isCpuTerminal ? 'MJ-CPU' : '',
    disconnectedAt: null,
  };
}

function serializeState(st: MahjongState): PersistedMatchBlob['state'] {
  return {
    ...st,
    liveWall: [...st.liveWall],
    deadWall: {
      rinshan: [...st.deadWall.rinshan],
      doraIndicators: [...st.deadWall.doraIndicators],
      uraDoraIndicators: [...st.deadWall.uraDoraIndicators],
      pad: [...st.deadWall.pad],
      doraCount: st.deadWall.doraCount,
    },
    scores: [...st.scores] as [number, number, number, number],
    forbiddenKinds: [...st.forbiddenKinds],
    kanOwners: [...st.kanOwners],
    rankings: [...st.rankings],
    claim: st.claim
      ? {
          ...st.claim,
          eligible: { ...st.claim.eligible },
          responses: { ...st.claim.responses },
        }
      : null,
    roundResult: st.roundResult ? structuredClone(st.roundResult) : null,
    players: st.players.map(p => ({
      hand: [...p.hand],
      melds: p.melds.map(m => ({ ...m, tiles: [...m.tiles] })),
      river: p.river.map(r => ({ ...r })),
      allDiscards: [...p.allDiscards],
      riichi: p.riichi,
      doubleRiichi: p.doubleRiichi,
      ippatsu: p.ippatsu,
      tempFuriten: p.tempFuriten,
      riichiFuriten: p.riichiFuriten,
      firstTurn: p.firstTurn,
      postRiichiSafe: [...p.postRiichiSafe],
    })),
  };
}

function deserializeState(raw: PersistedMatchBlob['state']): MahjongState {
  const players = raw.players.map(p => ({
    ...p,
    hand: [...p.hand],
    melds: p.melds.map(m => ({ ...m, tiles: [...m.tiles] })),
    river: p.river.map(r => ({ ...r })),
    allDiscards: [...p.allDiscards],
    postRiichiSafe: new Set<TileKind>(p.postRiichiSafe ?? []),
  })) as [mahjong.PlayerState, mahjong.PlayerState, mahjong.PlayerState, mahjong.PlayerState];
  return {
    ...raw,
    players,
  };
}

function ownMeldCounts(p: mahjong.PlayerState): number[] {
  const c = new Array<number>(34).fill(0);
  for (const m of p.melds) for (const t of m.tiles) c[t >> 2]!++;
  return c;
}

// Compute 4-player Riichi Elo deltas with placement Uma (+15/+5/-5/-15).
// Strictly zero-sum across the 4 seats; mid-game leavers (`abandoned`) are forced behind all staying players.
export function computeFourPlayerElo(
  elos: readonly [number, number, number, number],
  scores: readonly [number, number, number, number],
  abandoned: readonly [boolean, boolean, boolean, boolean],
  mode: MahjongMode,
  startScore = 25000,
): { order: [number, number, number, number]; deltas: [number, number, number, number] } {
  const order = [0, 1, 2, 3].sort((a, b) => {
    if (abandoned[a] !== abandoned[b]) return abandoned[a] ? 1 : -1;
    if (scores[b]! !== scores[a]!) return scores[b]! - scores[a]!;
    return a - b;
  }) as [number, number, number, number];

  const placeOf = [0, 0, 0, 0];
  order.forEach((seat, rankIdx) => { placeOf[seat] = rankIdx; });

  // Raw score adjustment in thousands around startScore, clamped <= 0 for any abandoned seat so a leaver
  // can never profit from having been ahead before quitting; any clamped excess is shared equally among stayers.
  const scoreK = [0, 1, 2, 3].map(s => (scores[s]! - startScore) / 1000);
  let forfeited = 0;
  let stayers = 0;
  for (let s = 0; s < 4; s++) {
    if (abandoned[s]) {
      if (scoreK[s]! > 0) {
        forfeited += scoreK[s]!;
        scoreK[s] = 0;
      }
    } else {
      stayers++;
    }
  }
  if (forfeited > 0 && stayers > 0) {
    const share = forfeited / stayers;
    for (let s = 0; s < 4; s++) if (!abandoned[s]) scoreK[s]! += share;
  }

  const K = mode === 'hanchan' ? 14 : 10;
  const rawDeltas = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    let pairSum = 0;
    for (let j = 0; j < 4; j++) {
      if (i === j) continue;
      const actual = placeOf[i]! < placeOf[j]! ? 1 : 0;
      const expected = 1 / (1 + Math.pow(10, (elos[j]! - elos[i]!) / 400));
      pairSum += actual - expected;
    }
    const uma = UMA_4P[placeOf[i]!]! + scoreK[i]!;
    rawDeltas[i] = K * pairSum + uma * 0.45;
  }

  const deltas = rawDeltas.map(d => Math.round(d)) as [number, number, number, number];
  const drift = deltas[0] + deltas[1] + deltas[2] + deltas[3];
  if (drift !== 0) {
    // Absorb rounding residual on 1st (when drift < 0) or 4th (when drift > 0) so Elo stays strictly conserved.
    const adjustSeat = (drift > 0 ? order[3] : order[0]) as 0 | 1 | 2 | 3;
    deltas[adjustSeat] -= drift;
  }
  return { order, deltas };
}

export class MahjongService {
  private lobbies = new Map<string, InternalLobby>();
  private matches = new Map<string, InternalMatch>();
  private nextSeq = 1;
  readonly turnMs: number;
  readonly claimMs: number;
  readonly roundEndMs: number;
  readonly disconnectGraceMs: number;
  readonly botDelayMs: number;
  readonly botCallPauseMs: number;
  private onChange?: MahjongServiceOptions['onChange'];

  constructor(private db: DatabaseSync | null = null, opts: MahjongServiceOptions = {}) {
    this.turnMs = opts.turnMs ?? MAHJONG_TIMERS.turnMs;
    this.claimMs = opts.claimMs ?? MAHJONG_TIMERS.claimMs;
    this.roundEndMs = opts.roundEndMs ?? MAHJONG_TIMERS.roundEndMs;
    this.disconnectGraceMs = opts.disconnectGraceMs ?? MAHJONG_TIMERS.disconnectGraceMs;
    this.botDelayMs = opts.botDelayMs ?? 0;
    this.botCallPauseMs = opts.botCallPauseMs ?? 0;
    this.onChange = opts.onChange;
  }

  setOnChange(fn: MahjongServiceOptions['onChange']): void {
    this.onChange = fn;
  }

  private emit(lobbyId: string, matchId?: string, stationId?: number, ended?: boolean): void {
    this.onChange?.({ lobbyId, matchId, stationId, ended });
  }

  getPlayerElo(handle: string): { elo: number; games: number; firsts: number; avgRank: number } {
    if (!this.db) return { elo: INITIAL_ELO, games: 0, firsts: 0, avgRank: 2.5 };
    const row = this.db
      .prepare('SELECT elo, games, firsts, seconds, thirds, fourths FROM mahjong_elo WHERE handle = ? COLLATE NOCASE')
      .get(handle) as
      | { elo: number; games: number; firsts: number; seconds: number; thirds: number; fourths: number }
      | undefined;
    if (!row || row.games <= 0) return { elo: row?.elo ?? INITIAL_ELO, games: 0, firsts: 0, avgRank: 2.5 };
    const weighted = row.firsts * 1 + row.seconds * 2 + row.thirds * 3 + row.fourths * 4;
    return {
      elo: row.elo,
      games: row.games,
      firsts: row.firsts,
      avgRank: Math.round((weighted / row.games) * 100) / 100,
    };
  }

  getLeaderboard(limit = 20, viewerHandle?: string): { top: MahjongEloRow[]; me: MahjongEloRow | null } {
    if (!this.db) return { top: [], me: null };
    const rows = this.db
      .prepare(
        `SELECT handle, name, elo, games, firsts, seconds, thirds, fourths
         FROM mahjong_elo
         WHERE games > 0
         ORDER BY elo DESC, firsts DESC, games DESC, handle ASC
         LIMIT ?`,
      )
      .all(Math.max(1, Math.min(100, limit))) as {
      handle: string;
      name: string;
      elo: number;
      games: number;
      firsts: number;
      seconds: number;
      thirds: number;
      fourths: number;
    }[];

    const toRow = (r: (typeof rows)[number], rank: number): MahjongEloRow => {
      const avg = r.games > 0 ? Math.round(((r.firsts + r.seconds * 2 + r.thirds * 3 + r.fourths * 4) / r.games) * 100) / 100 : 2.5;
      return {
        rank,
        handle: r.handle,
        name: r.name || r.handle,
        elo: r.elo,
        games: r.games,
        firsts: r.firsts,
        avgRank: avg,
      };
    };

    const top = rows.map((r, i) => toRow(r, i + 1));
    let me: MahjongEloRow | null = null;
    if (viewerHandle) {
      const hit = top.find(r => lower(r.handle) === lower(viewerHandle));
      if (hit) {
        me = hit;
      } else {
        const mine = this.db
          .prepare('SELECT handle, name, elo, games, firsts, seconds, thirds, fourths FROM mahjong_elo WHERE handle = ? COLLATE NOCASE')
          .get(viewerHandle) as (typeof rows)[number] | undefined;
        if (mine && mine.games > 0) {
          const above = (
            this.db
              .prepare('SELECT COUNT(*) AS n FROM mahjong_elo WHERE games > 0 AND (elo > ? OR (elo = ? AND firsts > ?))')
              .get(mine.elo, mine.elo, mine.firsts) as { n: number }
          ).n;
          me = toRow(mine, above + 1);
        } else {
          me = {
            rank: 0,
            handle: viewerHandle,
            name: viewerHandle,
            elo: mine?.elo ?? INITIAL_ELO,
            games: 0,
            firsts: 0,
            avgRank: 2.5,
          };
        }
      }
    }
    return { top, me };
  }

  activeMatchForPlayer(handle: string): InternalMatch | undefined {
    const h = lower(handle);
    for (const m of this.matches.values()) {
      if (m.state.phase === 'match_end') continue;
      if (m.seats.some(s => !s.isBot && !s.abandoned && s.handle && lower(s.handle) === h)) return m;
    }
    return undefined;
  }

  isBusy(handle: string): boolean {
    return !!this.activeMatchForPlayer(handle);
  }

  createLobby(opts: {
    lobbyId?: string;
    title?: string;
    tableKind: MahjongTableKind;
    mode?: MahjongMode;
    stationId?: number;
    creator?: { handle: string; name?: string };
    now?: number;
  }): MahjongLobbySummary {
    const lobbyId = opts.lobbyId ?? `mj-lobby-${this.nextSeq++}`;
    const existing = this.lobbies.get(lobbyId);
    if (existing) return this.summarizeLobby(existing);

    const isCpu = opts.tableKind === 'cpu';
    const seats: [InternalSeat, InternalSeat, InternalSeat, InternalSeat] = [
      emptySeat(false),
      emptySeat(false),
      emptySeat(false),
      emptySeat(isCpu),
    ];
    const lobby: InternalLobby = {
      lobbyId,
      title: opts.title ?? (isCpu ? 'Lounge CPU Table' : 'Rated Riichi Table'),
      tableKind: opts.tableKind,
      ...(opts.stationId !== undefined ? { stationId: opts.stationId } : {}),
      mode: opts.mode ?? 'tonpuusen',
      status: 'waiting',
      createdAt: opts.now ?? Date.now(),
      seats,
    };
    this.lobbies.set(lobbyId, lobby);
    if (opts.creator) {
      this.joinSeat(lobbyId, opts.creator.handle, opts.creator.name ?? opts.creator.handle);
    } else {
      this.emit(lobbyId, undefined, lobby.stationId);
    }
    return this.summarizeLobby(lobby);
  }

  private resetWaitingLobbySeats(lobby: InternalLobby): void {
    const isCpu = lobby.tableKind === 'cpu';
    lobby.seats = [emptySeat(false), emptySeat(false), emptySeat(false), emptySeat(isCpu)];
    lobby.status = 'waiting';
    delete lobby.matchId;
  }

  joinSeat(
    lobbyId: string,
    handle: string,
    name = handle,
    preferredSeat?: number,
  ): { ok: true; seat: number; lobby: MahjongLobbySummary } | { ok: false; error: string } {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby) return { ok: false, error: 'no_lobby' };
    if (lobby.status !== 'waiting') return { ok: false, error: 'in_progress' };

    const active = this.activeMatchForPlayer(handle);
    if (active) return { ok: false, error: 'already_in_match' };

    const h = lower(handle);
    // Remove from any other waiting lobby first (or check if switching seat inside same lobby).
    for (const other of this.lobbies.values()) {
      if (other.status !== 'waiting') continue;
      for (let i = 0; i < 4; i++) {
        const s = other.seats[i]!;
        if (!s.isBot && s.handle && lower(s.handle) === h) {
          if (other.lobbyId === lobbyId && (preferredSeat === undefined || preferredSeat === i)) {
            s.name = name || handle;
            s.elo = this.getPlayerElo(handle).elo;
            return { ok: true, seat: i, lobby: this.summarizeLobby(lobby) };
          }
          other.seats[i] = emptySeat(false);
          if (other.lobbyId !== lobbyId) this.emit(other.lobbyId, undefined, other.stationId);
        }
      }
    }

    const maxHumanSeat = lobby.tableKind === 'cpu' ? 2 : 3;
    let target = -1;
    if (
      preferredSeat !== undefined &&
      Number.isInteger(preferredSeat) &&
      preferredSeat >= 0 &&
      preferredSeat <= maxHumanSeat &&
      !lobby.seats[preferredSeat]!.isBot &&
      !lobby.seats[preferredSeat]!.handle
    ) {
      target = preferredSeat;
    } else {
      for (let i = 0; i <= maxHumanSeat; i++) {
        if (!lobby.seats[i]!.isBot && !lobby.seats[i]!.handle) {
          target = i;
          break;
        }
      }
    }

    if (target < 0) return { ok: false, error: 'full' };
    const elo = this.getPlayerElo(handle).elo;
    lobby.seats[target] = {
      handle,
      name: name || handle,
      isBot: false,
      elo,
      originalHandle: handle,
      originalName: name || handle,
      disconnectedAt: null,
    };
    this.emit(lobby.lobbyId, undefined, lobby.stationId);
    return { ok: true, seat: target, lobby: this.summarizeLobby(lobby) };
  }

  setLobbyMode(
    lobbyId: string,
    handle: string,
    mode: MahjongMode,
  ): { ok: true; lobby: MahjongLobbySummary } | { ok: false; error: string } {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby || lobby.status !== 'waiting') return { ok: false, error: 'not_waiting' };
    if (mode !== 'tonpuusen' && mode !== 'hanchan') return { ok: false, error: 'bad_mode' };
    const h = lower(handle);
    const seated = lobby.seats.some(s => !s.isBot && s.handle && lower(s.handle) === h);
    if (!seated) return { ok: false, error: 'not_seated' };
    lobby.mode = mode;
    this.emit(lobby.lobbyId, undefined, lobby.stationId);
    return { ok: true, lobby: this.summarizeLobby(lobby) };
  }

  leaveSeat(idOrEmpty: string | undefined, handle: string, now = Date.now()): { ok: boolean; tookOverMatchId?: string } {
    const h = lower(handle);

    // 1. Check active match first (either matching idOrEmpty or any active match for this handle)
    for (const m of this.matches.values()) {
      if (idOrEmpty && m.matchId !== idOrEmpty && m.lobbyId !== idOrEmpty) continue;
      if (m.state.phase === 'match_end') continue;
      const idx = m.seats.findIndex(s => !s.isBot && !s.abandoned && s.handle && lower(s.handle) === h);
      if (idx >= 0) {
        this.convertSeatToBot(m, idx, now);
        return { ok: true, tookOverMatchId: m.matchId };
      }
    }

    // 2. Check waiting lobbies
    let removed = false;
    for (const lobby of this.lobbies.values()) {
      if (idOrEmpty && lobby.lobbyId !== idOrEmpty) continue;
      if (lobby.status !== 'waiting') continue;
      for (let i = 0; i < 4; i++) {
        const s = lobby.seats[i]!;
        if (!s.isBot && s.handle && lower(s.handle) === h) {
          lobby.seats[i] = emptySeat(false);
          removed = true;
        }
      }
      if (removed) {
        const anyHumans = lobby.seats.some(s => !s.isBot && !!s.handle);
        if (!anyHumans && lobby.stationId === undefined) {
          this.lobbies.delete(lobby.lobbyId);
        }
        this.emit(lobby.lobbyId, undefined, lobby.stationId);
        return { ok: true };
      }
    }
    return { ok: false };
  }

  markDisconnected(handle: string, now = Date.now()): void {
    const h = lower(handle);
    // Leave any waiting lobby immediately so open table stools free up right away.
    for (const lobby of [...this.lobbies.values()]) {
      if (lobby.status !== 'waiting') continue;
      let changed = false;
      for (let i = 0; i < 4; i++) {
        const s = lobby.seats[i]!;
        if (!s.isBot && s.handle && lower(s.handle) === h) {
          lobby.seats[i] = emptySeat(false);
          changed = true;
        }
      }
      if (changed) {
        if (!lobby.seats.some(s => !s.isBot && !!s.handle) && lobby.stationId === undefined) {
          this.lobbies.delete(lobby.lobbyId);
        }
        this.emit(lobby.lobbyId, undefined, lobby.stationId);
      }
    }

    // Mark active match seat disconnected with grace timer.
    const m = this.activeMatchForPlayer(handle);
    if (!m) return;
    for (let i = 0; i < 4; i++) {
      const s = m.seats[i]!;
      if (!s.isBot && !s.abandoned && s.handle && lower(s.handle) === h) {
        s.disconnected = true;
        s.disconnectedAt = now;
        if (this.disconnectGraceMs <= 0) {
          this.convertSeatToBot(m, i, now);
        } else {
          this.persistMatch(m, now);
          this.emit(m.lobbyId, m.matchId, m.stationId);
        }
        break;
      }
    }
  }

  markReconnected(handle: string, name?: string, now = Date.now()): MahjongMatchView | null {
    const m = this.activeMatchForPlayer(handle);
    if (!m) return null;
    const h = lower(handle);
    for (const s of m.seats) {
      if (!s.isBot && !s.abandoned && s.handle && lower(s.handle) === h) {
        s.disconnected = false;
        s.disconnectedAt = null;
        if (name) s.name = name;
      }
    }
    this.persistMatch(m, now);
    this.emit(m.lobbyId, m.matchId, m.stationId);
    return this.getView(m.matchId, handle, now);
  }

  private convertSeatToBot(m: InternalMatch, seatIdx: number, now: number): void {
    const s = m.seats[seatIdx]!;
    s.abandoned = true;
    s.isBot = true;
    s.disconnected = false;
    s.disconnectedAt = null;
    s.handle = null;
    s.name = `${s.originalName || 'Player'} (CPU)`;

    // If all 4 seats are now bots (every human left a casual CPU match), close the match cleanly!
    const remainingHumans = m.seats.some(x => !x.isBot && !x.abandoned && !!x.handle);
    if (!remainingHumans && !m.rated) {
      m.state.phase = 'match_end';
      m.endedAt = now;
      this.deletePersistedMatch(m.matchId);
      const lobby = this.lobbies.get(m.lobbyId);
      if (lobby) {
        if (lobby.stationId !== undefined) this.resetWaitingLobbySeats(lobby);
        else this.lobbies.delete(lobby.lobbyId);
      }
      this.emit(m.lobbyId, m.matchId, m.stationId, true);
      return;
    }

    this.stepBots(m, now);
    this.afterStateAdvance(m, now);
  }

  startMatch(
    lobbyId: string,
    opts: { fillBots?: boolean; seed?: number; now?: number } = {},
  ): { ok: true; matchId: string } | { ok: false; error: string } {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby) return { ok: false, error: 'no_lobby' };
    if (lobby.status !== 'waiting') return { ok: false, error: 'already_started' };

    const now = opts.now ?? Date.now();
    const fillBots = opts.fillBots ?? (lobby.tableKind === 'cpu');
    const humanSeats = lobby.seats.filter(s => !s.isBot && !!s.handle);
    if (humanSeats.length === 0) return { ok: false, error: 'no_humans' };

    if (lobby.tableKind === 'rated' && !opts.fillBots) {
      if (humanSeats.length < 4) return { ok: false, error: 'need_4_humans' };
    }

    const matchSeats = lobby.seats.map((s, idx) => {
      if (!s.isBot && s.handle) {
        return {
          ...s,
          elo: this.getPlayerElo(s.handle).elo,
          originalHandle: s.handle,
          originalName: s.name || s.handle,
          abandoned: false,
          disconnected: false,
          disconnectedAt: null,
        };
      }
      if (!fillBots) return null;
      const botLabel = idx === 3 && lobby.tableKind === 'cpu' ? 'MJ-CPU' : BOT_NAMES[idx]!;
      return {
        handle: null,
        name: botLabel,
        isBot: true,
        originalHandle: null,
        originalName: botLabel,
        abandoned: false,
        disconnected: false,
        disconnectedAt: null,
      } satisfies InternalSeat;
    });

    if (matchSeats.some(s => s === null)) return { ok: false, error: 'need_4_players' };
    const seats = matchSeats as [InternalSeat, InternalSeat, InternalSeat, InternalSeat];

    // Rated ONLY when all 4 seats are distinct humans and zero bots!
    const distinctHumans = new Set(seats.filter(s => !s.isBot && s.handle).map(s => lower(s.handle!)));
    const rated = lobby.tableKind === 'rated' && distinctHumans.size === 4 && seats.every(s => !s.isBot);

    const seed = opts.seed ?? randomInt(1, 0x7fffffff);
    const state = mahjong.createMatch({ mode: lobby.mode, seed });
    const matchId = `mj-match-${this.nextSeq++}-${now.toString(36)}`;
    const eloBefore: [number, number, number, number] | null = rated
      ? (seats.map(s => this.getPlayerElo(s.originalHandle!).elo) as [number, number, number, number])
      : null;

    const match: InternalMatch = {
      matchId,
      lobbyId: lobby.lobbyId,
      tableKind: lobby.tableKind,
      ...(lobby.stationId !== undefined ? { stationId: lobby.stationId } : {}),
      mode: lobby.mode,
      rated,
      seats,
      state,
      deadlineMs: now + this.turnMs,
      totalMs: this.turnMs,
      nextConfirmed: new Set(),
      eloBefore,
      eloChanges: null,
      startedAt: now,
      endedAt: null,
      eventSeq: 1,
      lastEvent: { seq: 1, seat: state.dealer, kind: 'round_start' },
      nextBotAt: 0,
    };

    lobby.status = 'playing';
    lobby.matchId = matchId;
    lobby.seats = seats;
    this.matches.set(matchId, match);

    this.stepBots(match, now);
    this.afterStateAdvance(match, now);
    return { ok: true, matchId };
  }

  submitMove(
    matchId: string,
    handle: string,
    move: MahjongMove,
    now = Date.now(),
  ): { ok: true } | { ok: false; error: string } {
    const m = this.matches.get(matchId);
    if (!m) return { ok: false, error: 'no_match' };
    if (m.state.phase === 'match_end' || m.state.phase === 'round_end') return { ok: false, error: 'wrong_phase' };

    const h = lower(handle);
    const seatIdx = m.seats.findIndex(s => !s.isBot && !s.abandoned && s.handle && lower(s.handle) === h);
    if (seatIdx < 0) return { ok: false, error: 'not_in_match' };

    const prevClaimTile = m.state.claim
      ? { tile: m.state.claim.tile, fromSeat: m.state.claim.fromSeat }
      : null;
    const prevPhase = m.state.phase;
    const prevMeldLens = m.state.players.map(p => p.melds.length);
    try {
      mahjong.applyMove(m.state, seatIdx, move);
    } catch {
      return { ok: false, error: 'illegal_move' };
    }

    this.recordMoveEvent(m, seatIdx, move, prevClaimTile, prevPhase, prevMeldLens);
    this.resetTimerForPhase(m, now);
    this.stepBots(m, now);
    this.afterStateAdvance(m, now);
    return { ok: true };
  }

  confirmNextRound(matchId: string, handle: string, now = Date.now()): { ok: boolean } {
    const m = this.matches.get(matchId);
    if (!m || m.state.phase !== 'round_end') return { ok: false };
    const h = lower(handle);
    const seatIdx = m.seats.findIndex(s => !s.isBot && !s.abandoned && s.handle && lower(s.handle) === h);
    if (seatIdx < 0) return { ok: false };

    m.nextConfirmed.add(seatIdx);
    const allHumansConfirmed = m.seats.every((s, idx) => s.isBot || s.abandoned || m.nextConfirmed.has(idx));
    if (allHumansConfirmed) {
      m.nextConfirmed.clear();
      mahjong.advanceRound(m.state);
      if ((m.state.phase as string) !== 'match_end') {
        m.eventSeq++;
        m.lastEvent = { seq: m.eventSeq, seat: m.state.dealer, kind: 'round_start' };
      }
      this.resetTimerForPhase(m, now);
      this.stepBots(m, now);
      this.afterStateAdvance(m, now);
    } else {
      this.emit(m.lobbyId, m.matchId, m.stationId);
    }
    return { ok: true };
  }

  private resetTimerForPhase(m: InternalMatch, now: number): void {
    if (m.state.phase === 'turn') {
      m.totalMs = this.turnMs;
      m.deadlineMs = now + this.turnMs;
    } else if (m.state.phase === 'claim') {
      m.totalMs = this.claimMs;
      m.deadlineMs = now + this.claimMs;
    } else if (m.state.phase === 'round_end') {
      m.totalMs = this.roundEndMs;
      m.deadlineMs = now + this.roundEndMs;
    } else {
      m.totalMs = 0;
      m.deadlineMs = now;
    }
  }

  private static isBigEventKind(kind: MahjongActionEvent['kind'] | undefined): boolean {
    return (
      kind === 'chi' ||
      kind === 'pon' ||
      kind === 'kan' ||
      kind === 'riichi' ||
      kind === 'double_riichi' ||
      kind === 'ron' ||
      kind === 'tsumo'
    );
  }

  private static claimPriority(move: MahjongMove): number {
    if (move.type === 'ron') return 3;
    if (move.type === 'daiminkan' || move.type === 'pon') return 2;
    if (move.type === 'chi') return 1;
    return 0;
  }

  private recordMoveEvent(
    m: InternalMatch,
    seat: number,
    move: MahjongMove,
    prevClaimTile?: { tile: TileId; fromSeat: number } | null,
    prevPhase?: MahjongState['phase'],
    prevMeldLens?: readonly number[],
  ): boolean {
    const st = m.state;
    const push = (ev: Omit<MahjongActionEvent, 'seq'>): true => {
      m.eventSeq++;
      m.lastEvent = { seq: m.eventSeq, ...ev };
      return true;
    };

    if (st.phase === 'round_end' && st.roundResult) {
      const rr = st.roundResult;
      if (rr.reason === 'ron') {
        const w = rr.winners[0];
        return push({
          seat: w ? w.winner : seat,
          kind: 'ron',
          tile: prevClaimTile?.tile ?? w?.winTile,
          fromSeat: prevClaimTile?.fromSeat ?? w?.fromSeat,
        });
      }
      if (rr.reason === 'tsumo') {
        const w = rr.winners[0];
        return push({
          seat: w ? w.winner : seat,
          kind: 'tsumo',
          tile: w?.winTile,
          fromSeat: w ? w.winner : seat,
        });
      }
      return push({ seat, kind: 'ryuukyoku' });
    }

    if (prevPhase === 'claim' && prevClaimTile) {
      if (st.phase === 'turn' && prevMeldLens) {
        for (let s = 0; s < 4; s++) {
          const p = st.players[s]!;
          if (p.melds.length > prevMeldLens[s]!) {
            const added = p.melds[p.melds.length - 1]!;
            const kind: MahjongActionEvent['kind'] =
              added.type === 'chi' ? 'chi' : added.type === 'pon' ? 'pon' : 'kan';
            return push({
              seat: s,
              kind,
              tile: prevClaimTile.tile,
              fromSeat: prevClaimTile.fromSeat,
            });
          }
        }
      }
      // A claim response that didn't immediately end the round or resolve a meld (e.g. pass / waiting for others)
      return false;
    }

    if (move.type === 'discard') {
      return push({ seat, kind: 'discard', tile: move.tile });
    }
    if (move.type === 'riichi') {
      return push({
        seat,
        kind: st.players[seat]!.doubleRiichi ? 'double_riichi' : 'riichi',
        tile: move.tile,
      });
    }
    if (move.type === 'chi' || move.type === 'pon') {
      return push({
        seat,
        kind: move.type,
        ...(prevClaimTile ? { tile: prevClaimTile.tile, fromSeat: prevClaimTile.fromSeat } : {}),
      });
    }
    if (move.type === 'ankan' || move.type === 'kakan' || move.type === 'daiminkan') {
      const tile =
        move.type === 'kakan'
          ? move.tile
          : move.type === 'ankan'
            ? (prevClaimTile?.tile ?? move.kind * 4)
            : prevClaimTile?.tile;
      return push({
        seat,
        kind: 'kan',
        ...(tile !== undefined ? { tile } : {}),
        ...(prevClaimTile?.fromSeat !== undefined ? { fromSeat: prevClaimTile.fromSeat } : {}),
      });
    }
    if (move.type === 'ron' || move.type === 'tsumo') {
      return push({
        seat,
        kind: move.type,
        tile: prevClaimTile?.tile ?? st.roundResult?.winners[0]?.winTile,
        ...(prevClaimTile?.fromSeat !== undefined ? { fromSeat: prevClaimTile.fromSeat } : {}),
      });
    }
    if (move.type === 'kyuushu') {
      return push({ seat, kind: 'ryuukyoku' });
    }
    return false;
  }

  private applyWithEvent(m: InternalMatch, seat: number, move: MahjongMove): boolean {
    const prevClaimTile = m.state.claim
      ? { tile: m.state.claim.tile, fromSeat: m.state.claim.fromSeat }
      : null;
    const prevPhase = m.state.phase;
    const prevMeldLens = m.state.players.map(p => p.melds.length);
    mahjong.applyMove(m.state, seat, move);
    return this.recordMoveEvent(m, seat, move, prevClaimTile, prevPhase, prevMeldLens);
  }

  private sweepImmediateBotPasses(m: InternalMatch, now: number): { passed: boolean; resolvedBig: boolean } {
    let passed = false;
    let resolvedBig = false;
    let safety = 0;
    while (safety++ < 8 && m.state.phase === 'claim' && m.state.claim) {
      let acted = false;
      for (const sStr of Object.keys(m.state.claim.eligible)) {
        const s = Number(sStr);
        if (m.state.claim.responses[s] !== undefined) continue;
        if (!m.seats[s]!.isBot) continue;
        const mv = mahjong.botMove(m.state, s);
        if (mv.type === 'pass') {
          const recorded = this.applyWithEvent(m, s, mv);
          if (recorded && MahjongService.isBigEventKind(m.lastEvent?.kind)) resolvedBig = true;
          passed = true;
          acted = true;
          if (m.state.phase !== 'claim' || !m.state.claim) break;
        }
      }
      if (!acted) break;
    }
    if (passed) this.resetTimerForPhase(m, now);
    return { passed, resolvedBig };
  }

  private scheduleNextBot(m: InternalMatch, now: number, useCallPause = false): void {
    const st = m.state;
    const delay = useCallPause ? (this.botCallPauseMs || this.botDelayMs) : this.botDelayMs;
    if (st.phase === 'turn' && m.seats[st.turn]!.isBot) {
      m.nextBotAt = m.nextBotAt > now ? m.nextBotAt : now + delay;
      return;
    }
    if (st.phase === 'claim' && st.claim) {
      const pending = Object.keys(st.claim.eligible)
        .map(Number)
        .filter(s => st.claim!.responses[s] === undefined);
      const anyHumanPending = pending.some(s => !m.seats[s]!.isBot);
      if (anyHumanPending) {
        m.nextBotAt = 0;
        return;
      }
      const anyBotWantsCall = pending.some(s => m.seats[s]!.isBot && mahjong.botMove(st, s).type !== 'pass');
      if (anyBotWantsCall) {
        m.nextBotAt = m.nextBotAt > now ? m.nextBotAt : now + delay;
        return;
      }
    }
    m.nextBotAt = 0;
  }

  private stepBots(m: InternalMatch, now: number): void {
    if (this.botDelayMs > 0) {
      const st = m.state;
      if (st.phase === 'round_end' || st.phase === 'match_end') {
        m.nextBotAt = 0;
        return;
      }
      if (st.phase === 'claim' && st.claim) {
        const { resolvedBig } = this.sweepImmediateBotPasses(m, now);
        this.scheduleNextBot(m, now, resolvedBig);
        return;
      }
      if (st.phase === 'turn') {
        const bigPrev = MahjongService.isBigEventKind(m.lastEvent?.kind);
        this.scheduleNextBot(m, now, bigPrev);
        return;
      }
      m.nextBotAt = 0;
      return;
    }

    let safety = 0;
    while (safety++ < 400) {
      const st = m.state;
      if (st.phase === 'round_end' || st.phase === 'match_end') break;

      if (st.phase === 'claim' && st.claim) {
        let acted = false;
        for (const sStr of Object.keys(st.claim.eligible)) {
          const s = Number(sStr);
          if (st.claim.responses[s] !== undefined) continue;
          if (m.seats[s]!.isBot) {
            const mv = mahjong.botMove(st, s);
            this.applyWithEvent(m, s, mv);
            acted = true;
            if (st.phase !== 'claim' || !st.claim) break;
          }
        }
        if (acted) {
          this.resetTimerForPhase(m, now);
          continue;
        }
        break;
      }

      if (st.phase === 'turn') {
        const turnSeat = st.turn;
        if (m.seats[turnSeat]!.isBot) {
          const mv = mahjong.botMove(st, turnSeat);
          this.applyWithEvent(m, turnSeat, mv);
          this.resetTimerForPhase(m, now);
          continue;
        }
        break;
      }
      break;
    }
  }

  private afterStateAdvance(m: InternalMatch, now: number): void {
    if (m.state.phase === 'match_end' && m.endedAt === null) {
      m.endedAt = now;
      if (m.rated && m.eloBefore) {
        this.finalizeRatedElo(m, now);
      }
      this.deletePersistedMatch(m.matchId);
      const lobby = this.lobbies.get(m.lobbyId);
      if (lobby) {
        if (lobby.stationId !== undefined) this.resetWaitingLobbySeats(lobby);
        else this.lobbies.delete(lobby.lobbyId);
      }
      this.emit(m.lobbyId, m.matchId, m.stationId, true);
      return;
    }

    this.persistMatch(m, now);
    this.emit(m.lobbyId, m.matchId, m.stationId, false);
  }

  private finalizeRatedElo(m: InternalMatch, now: number): void {
    if (!m.eloBefore) return;
    const abandoned = m.seats.map(s => !!s.abandoned) as [boolean, boolean, boolean, boolean];
    const { order, deltas } = computeFourPlayerElo(
      m.eloBefore,
      m.state.scores,
      abandoned,
      m.mode,
      m.state.config.startScore,
    );
    m.state.rankings = [...order];
    m.eloChanges = deltas;

    if (!this.db) return;
    const upsert = this.db.prepare(`
      INSERT INTO mahjong_elo (handle, name, elo, games, firsts, seconds, thirds, fourths, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
      ON CONFLICT(handle) DO UPDATE SET
        name = excluded.name,
        elo = mahjong_elo.elo + ?,
        games = mahjong_elo.games + 1,
        firsts = mahjong_elo.firsts + excluded.firsts,
        seconds = mahjong_elo.seconds + excluded.seconds,
        thirds = mahjong_elo.thirds + excluded.thirds,
        fourths = mahjong_elo.fourths + excluded.fourths,
        updated_at = excluded.updated_at
    `);

    order.forEach((seatIdx, placeIdx) => {
      const seat = m.seats[seatIdx]!;
      const handle = seat.originalHandle;
      if (!handle) return;
      const delta = deltas[seatIdx]!;
      const newElo = Math.max(100, m.eloBefore![seatIdx]! + delta);
      upsert.run(
        handle,
        seat.originalName || handle,
        newElo,
        placeIdx === 0 ? 1 : 0,
        placeIdx === 1 ? 1 : 0,
        placeIdx === 2 ? 1 : 0,
        placeIdx === 3 ? 1 : 0,
        now,
        delta,
      );
    });
  }

  tick(now = Date.now()): void {
    for (const m of [...this.matches.values()]) {
      if (m.state.phase === 'match_end') {
        // Prune ended match snapshots after 5 minutes so memory stays bounded.
        if (m.endedAt !== null && now - m.endedAt > 300_000) {
          this.matches.delete(m.matchId);
        }
        continue;
      }

      // 1. Disconnect grace expiration -> seamless bot takeover
      for (let i = 0; i < 4; i++) {
        const s = m.seats[i]!;
        if (!s.isBot && !s.abandoned && s.disconnectedAt !== null && now - s.disconnectedAt >= this.disconnectGraceMs) {
          this.convertSeatToBot(m, i, now);
        }
      }
      if ((m.state.phase as string) === 'match_end') continue;

      // 2. Paced single-move CPU turn / claim execution (when botDelayMs > 0)
      if (this.botDelayMs > 0 && (m.state.phase === 'turn' || m.state.phase === 'claim')) {
        if (m.nextBotAt === 0) {
          this.scheduleNextBot(m, now, false);
        }
        if (m.nextBotAt > 0 && now >= m.nextBotAt) {
          let acted = false;
          let recorded = false;
          if (m.state.phase === 'claim' && m.state.claim) {
            const pendingBots = Object.keys(m.state.claim.eligible)
              .map(Number)
              .filter(s => m.state.claim!.responses[s] === undefined && m.seats[s]!.isBot)
              .map(s => ({ seat: s, move: mahjong.botMove(m.state, s) }));
            const anyHumanPending = Object.keys(m.state.claim.eligible)
              .map(Number)
              .some(s => m.state.claim!.responses[s] === undefined && !m.seats[s]!.isBot);
            if (!anyHumanPending && pendingBots.length > 0) {
              pendingBots.sort((a, b) => MahjongService.claimPriority(b.move) - MahjongService.claimPriority(a.move));
              const chosen = pendingBots[0]!;
              recorded = this.applyWithEvent(m, chosen.seat, chosen.move);
              acted = true;
            } else {
              m.nextBotAt = 0;
            }
          } else if (m.state.phase === 'turn' && m.seats[m.state.turn]!.isBot) {
            const seat = m.state.turn;
            const mv = mahjong.botMove(m.state, seat);
            recorded = this.applyWithEvent(m, seat, mv);
            acted = true;
          } else {
            m.nextBotAt = 0;
          }

          if (acted) {
            // If we chose a non-pass call (e.g. ron or pon), immediately resolve any remaining
            // bots whose pending call is strictly lower priority so the table never stalls.
            if (m.state.phase === 'claim' && m.state.claim && recorded === false) {
              const allPending = Object.keys(m.state.claim.eligible)
                .map(Number)
                .filter(s => m.state.claim!.responses[s] === undefined);
              if (allPending.every(s => m.seats[s]!.isBot)) {
                const chosenPrio = Math.max(
                  ...Object.values(m.state.claim.responses).map(mv => MahjongService.claimPriority(mv)),
                );
                const anyHigherOrEqualPending = allPending.some(s => {
                  const mv = mahjong.botMove(m.state, s);
                  return MahjongService.claimPriority(mv) >= chosenPrio && mv.type !== 'pass';
                });
                if (!anyHigherOrEqualPending) {
                  for (const s of allPending) {
                    if (m.state.phase !== 'claim' || !m.state.claim) break;
                    if (this.applyWithEvent(m, s, { type: 'pass' })) recorded = true;
                  }
                }
              }
            }
            this.resetTimerForPhase(m, now);
            m.nextBotAt = 0;
            let resolvedBig = recorded && MahjongService.isBigEventKind(m.lastEvent?.kind);
            if (m.state.phase === 'claim' && m.state.claim) {
              const swept = this.sweepImmediateBotPasses(m, now);
              if (swept.resolvedBig) resolvedBig = true;
            }
            this.scheduleNextBot(m, now, resolvedBig);
            this.afterStateAdvance(m, now);
            continue;
          }
        }
      }

      // 3. Phase timer expiration
      if (now < m.deadlineMs) continue;

      if (m.state.phase === 'turn') {
        const seat = m.state.turn;
        const legal = mahjong.legalMoves(m.state, seat);
        // Auto-tsumogiri (discard drawnTile) if legal, otherwise last legal discard
        const tsumogiri =
          m.state.drawnTile !== null
            ? legal.find(mv => mv.type === 'discard' && mv.tile === m.state.drawnTile)
            : undefined;
        const fallback = tsumogiri ?? [...legal].reverse().find(mv => mv.type === 'discard') ?? legal[0];
        if (fallback) {
          this.applyWithEvent(m, seat, fallback);
          this.resetTimerForPhase(m, now);
          this.stepBots(m, now);
          this.afterStateAdvance(m, now);
        }
      } else if (m.state.phase === 'claim' && m.state.claim) {
        for (const sStr of Object.keys(m.state.claim.eligible)) {
          const s = Number(sStr);
          if (m.state.claim.responses[s] === undefined) {
            this.applyWithEvent(m, s, { type: 'pass' });
            if (m.state.phase !== 'claim' || !m.state.claim) break;
          }
        }
        this.resetTimerForPhase(m, now);
        this.stepBots(m, now);
        this.afterStateAdvance(m, now);
      } else if (m.state.phase === 'round_end') {
        m.nextConfirmed.clear();
        mahjong.advanceRound(m.state);
        if ((m.state.phase as string) !== 'match_end') {
          m.eventSeq++;
          m.lastEvent = { seq: m.eventSeq, seat: m.state.dealer, kind: 'round_start' };
        }
        this.resetTimerForPhase(m, now);
        this.stepBots(m, now);
        this.afterStateAdvance(m, now);
      }
    }
  }

  // Strictly masked view per recipient: NEVER leaks opponents' hands, drawnTile, waits, furiten,
  // unflipped doraIndicators, active uraDoraIndicators, liveWall, or rinshan!
  getView(matchId: string, recipientHandle?: string | null, now = Date.now()): MahjongMatchView | null {
    const m = this.matches.get(matchId);
    if (!m) return null;

    const h = recipientHandle ? lower(recipientHandle) : '';
    const mySeat = h
      ? m.seats.findIndex(s => !s.isBot && !s.abandoned && s.handle && lower(s.handle) === h)
      : -1;

    const st = m.state;
    const flippedDora = st.deadWall.doraIndicators.slice(0, st.deadWall.doraCount);
    const revealAllHands = st.phase === 'round_end' || st.phase === 'match_end';
    const hasRiichiWinner =
      revealAllHands && !!st.roundResult?.winners.some(w => st.players[w.winner]!.riichi);
    const revealedUra = hasRiichiWinner
      ? st.deadWall.uraDoraIndicators.slice(0, st.deadWall.doraCount)
      : undefined;

    const players = [0, 1, 2, 3].map(s => {
      const p = st.players[s]!;
      const hasDraw = st.phase === 'turn' && st.turn === s && st.drawnTile !== null;
      const isMe = s === mySeat;
      const showWinnerHand =
        revealAllHands && !!st.roundResult?.winners.some(w => w.winner === s);
      const showTenpaiHand =
        revealAllHands && st.roundResult?.reason === 'ryuukyoku' && !!st.roundResult.tenpai[s];

      const view: MahjongPlayerView = {
        handCount: p.hand.length,
        hasDraw,
        melds: p.melds.map(meld => ({ ...meld, tiles: [...meld.tiles] })),
        river: p.river.map(r => ({ ...r })),
        riichi: p.riichi,
        doubleRiichi: p.doubleRiichi,
      };

      if (isMe || showWinnerHand || showTenpaiHand) {
        view.hand = [...p.hand];
      }
      if (isMe) {
        view.drawnTile = hasDraw ? st.drawnTile : null;
        // Compute Furiten & live waits for 13-tile waiting state (or post-draw base waits)
        if (p.hand.length % 3 === 1) {
          const waits = mahjong.getWaits(mahjong.countsOfTiles(p.hand), p.melds.length, ownMeldCounts(p));
          view.waits = waits;
          view.furiten = mahjong.isFuriten(st, s);
        } else if (p.hand.length % 3 === 2 && st.drawnTile !== null) {
          const hand13 = p.hand.filter((t, idx) => idx !== p.hand.lastIndexOf(st.drawnTile!));
          const waits = mahjong.getWaits(mahjong.countsOfTiles(hand13), p.melds.length, ownMeldCounts(p));
          view.waits = waits;
          view.furiten =
            p.tempFuriten ||
            p.riichiFuriten ||
            (waits.length > 0 && p.allDiscards.some(dk => waits.includes(dk)));
        } else {
          view.waits = [];
          view.furiten = p.tempFuriten || p.riichiFuriten;
        }
      }
      return view;
    }) as [MahjongPlayerView, MahjongPlayerView, MahjongPlayerView, MahjongPlayerView];

    const legalMoves =
      mySeat >= 0 &&
      (st.phase === 'turn' || (st.phase === 'claim' && st.claim?.responses[mySeat] === undefined))
        ? mahjong.legalMoves(st, mySeat)
        : [];

    const publicSeats = m.seats.map(s => ({
      handle: s.handle,
      name: s.name,
      isBot: s.isBot,
      ...(s.elo !== undefined ? { elo: s.elo } : {}),
      ...(s.abandoned ? { abandoned: true } : {}),
      ...(s.disconnected ? { disconnected: true } : {}),
    })) as [MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo];

    return {
      matchId: m.matchId,
      lobbyId: m.lobbyId,
      tableKind: m.tableKind,
      ...(m.stationId !== undefined ? { stationId: m.stationId } : {}),
      mode: m.mode,
      rated: m.rated,
      seats: publicSeats,
      mySeat,
      roundWind: st.roundWind,
      roundNumber: st.roundNumber,
      dealer: st.dealer,
      honba: st.honba,
      riichiSticks: st.riichiSticks,
      scores: [...st.scores] as [number, number, number, number],
      handsPlayed: st.handsPlayed,
      phase: st.phase,
      turn: st.turn,
      wallRemaining: st.liveWall.length,
      doraIndicators: flippedDora,
      doraTotalSlots: 5,
      ...(revealedUra ? { revealedUraIndicators: revealedUra } : {}),
      players,
      claimTile: st.claim
        ? { tile: st.claim.tile, fromSeat: st.claim.fromSeat, source: st.claim.source }
        : null,
      legalMoves,
      deadlineMs: m.deadlineMs,
      totalMs: m.totalMs,
      serverNowMs: now,
      roundResult: st.roundResult ? structuredClone(st.roundResult) : null,
      rankings: [...st.rankings],
      eloBefore: m.eloBefore ? ([...m.eloBefore] as [number, number, number, number]) : null,
      eloChanges: m.eloChanges ? ([...m.eloChanges] as [number, number, number, number]) : null,
      ...(m.lastEvent ? { lastEvent: { ...m.lastEvent } } : {}),
    };
  }

  getWorldTableView(stationId: number): MahjongTableWorldView | null {
    // Prefer active match at this station, otherwise waiting lobby with seated players
    for (const m of this.matches.values()) {
      if (m.stationId === stationId && m.state.phase !== 'match_end') {
        const st = m.state;
        const firstInd = st.deadWall.doraIndicators[0];
        return {
          t: stationId,
          matchId: m.matchId,
          lobbyId: m.lobbyId,
          tableKind: m.tableKind,
          mode: m.mode,
          rated: m.rated,
          status: 'playing',
          roundWind: st.roundWind,
          roundNumber: st.roundNumber,
          turn: st.turn,
          dealer: st.dealer,
          riichiSticks: st.riichiSticks,
          ...(firstInd !== undefined ? { dora: mahjong.tileCode(firstInd, st.config.akaDora) } : {}),
          seats: m.seats.map((s, idx) => ({
            name: s.name || `Seat ${idx + 1}`,
            isBot: s.isBot,
            riichi: st.players[idx]!.riichi,
            score: st.scores[idx]!,
            river: st.players[idx]!.river
              .filter(r => !r.called)
              .slice(-12)
              .map(r => ({ code: mahjong.tileCode(r.tile, st.config.akaDora), riichi: r.riichi })),
          })),
        };
      }
    }

    const lobby = [...this.lobbies.values()].find(l => l.stationId === stationId);
    if (!lobby) return null;
    const anyHuman = lobby.seats.some(s => !s.isBot && !!s.handle);
    if (!anyHuman) return null;
    return {
      t: stationId,
      lobbyId: lobby.lobbyId,
      tableKind: lobby.tableKind,
      mode: lobby.mode,
      rated: lobby.tableKind === 'rated',
      status: 'waiting',
      seats: lobby.seats.map(s => ({
        name: s.name || 'Open',
        isBot: s.isBot,
        riichi: false,
        score: 25000,
        river: [],
      })),
    };
  }

  private summarizeLobby(lobby: InternalLobby): MahjongLobbySummary {
    const m = lobby.matchId ? this.matches.get(lobby.matchId) : undefined;
    const roundLabel = m ? `${m.state.roundWind}${m.state.roundNumber + 1}` : undefined;
    return {
      lobbyId: lobby.lobbyId,
      title: lobby.title,
      tableKind: lobby.tableKind,
      ...(lobby.stationId !== undefined ? { stationId: lobby.stationId } : {}),
      mode: lobby.mode,
      rated: m ? m.rated : lobby.tableKind === 'rated',
      status: lobby.status,
      ...(lobby.matchId ? { matchId: lobby.matchId } : {}),
      ...(roundLabel ? { roundLabel } : {}),
      seats: lobby.seats.map(s => ({
        handle: s.handle,
        name: s.name,
        isBot: s.isBot,
        ...(s.elo !== undefined ? { elo: s.elo } : {}),
        ...(s.abandoned ? { abandoned: true } : {}),
        ...(s.disconnected ? { disconnected: true } : {}),
      })) as [MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo, MahjongSeatInfo],
    };
  }

  getLobby(lobbyId: string): MahjongLobbySummary | null {
    const l = this.lobbies.get(lobbyId);
    return l ? this.summarizeLobby(l) : null;
  }

  getLobbyByStation(stationId: number): MahjongLobbySummary | null {
    const l = [...this.lobbies.values()].find(x => x.stationId === stationId);
    return l ? this.summarizeLobby(l) : null;
  }

  listLobbies(): MahjongLobbySummary[] {
    return [...this.lobbies.values()].map(l => this.summarizeLobby(l));
  }

  private persistMatch(m: InternalMatch, now: number): void {
    if (!this.db || m.state.phase === 'match_end') return;
    const lobby = this.lobbies.get(m.lobbyId);
    const blob: PersistedMatchBlob = {
      matchId: m.matchId,
      lobbyId: m.lobbyId,
      lobbyTitle: lobby?.title ?? (m.tableKind === 'cpu' ? 'Lounge CPU Table' : 'Rated Riichi Table'),
      tableKind: m.tableKind,
      ...(m.stationId !== undefined ? { stationId: m.stationId } : {}),
      mode: m.mode,
      rated: m.rated,
      seats: m.seats.map(s => ({ ...s })) as [InternalSeat, InternalSeat, InternalSeat, InternalSeat],
      state: serializeState(m.state),
      deadlineMs: m.deadlineMs,
      totalMs: m.totalMs,
      eloBefore: m.eloBefore,
      eloChanges: m.eloChanges,
      startedAt: m.startedAt,
      eventSeq: m.eventSeq,
      lastEvent: m.lastEvent,
    };
    const handles = m.seats.map(s => s.originalHandle ?? s.handle ?? '');
    this.db
      .prepare(
        `INSERT INTO mahjong_live (id, lobby_id, kind, rated, a, b, c, d, data, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           a = excluded.a, b = excluded.b, c = excluded.c, d = excluded.d,
           data = excluded.data, at = excluded.at`,
      )
      .run(
        m.matchId,
        m.lobbyId,
        m.tableKind,
        m.rated ? 1 : 0,
        handles[0]!,
        handles[1]!,
        handles[2]!,
        handles[3]!,
        JSON.stringify(blob),
        now,
      );
  }

  private deletePersistedMatch(matchId: string): void {
    if (!this.db) return;
    this.db.prepare('DELETE FROM mahjong_live WHERE id = ?').run(matchId);
  }

  restore(now = Date.now()): number {
    if (!this.db) return 0;
    const rows = this.db.prepare('SELECT id, data FROM mahjong_live ORDER BY at ASC').all() as {
      id: string;
      data: string;
    }[];
    let count = 0;
    for (const row of rows) {
      let blob: PersistedMatchBlob;
      try {
        blob = JSON.parse(row.data) as PersistedMatchBlob;
        if (!blob || !blob.matchId || !blob.state || !Array.isArray(blob.seats)) throw new Error('invalid');
      } catch {
        this.deletePersistedMatch(row.id);
        continue;
      }

      const state = deserializeState(blob.state);
      const totalMs =
        state.phase === 'claim' ? this.claimMs : state.phase === 'round_end' ? this.roundEndMs : this.turnMs;
      const match: InternalMatch = {
        matchId: blob.matchId,
        lobbyId: blob.lobbyId,
        tableKind: blob.tableKind,
        ...(blob.stationId !== undefined ? { stationId: blob.stationId } : {}),
        mode: blob.mode,
        rated: blob.rated,
        seats: blob.seats.map(s => ({ ...s, disconnectedAt: null })) as [
          InternalSeat,
          InternalSeat,
          InternalSeat,
          InternalSeat,
        ],
        state,
        deadlineMs: Math.max(now + 8_000, blob.deadlineMs),
        totalMs,
        nextConfirmed: new Set(),
        eloBefore: blob.eloBefore,
        eloChanges: blob.eloChanges,
        startedAt: blob.startedAt,
        endedAt: null,
        eventSeq: blob.eventSeq ?? 1,
        lastEvent: blob.lastEvent ?? { seq: 1, seat: state.dealer, kind: 'round_start' },
        nextBotAt: 0,
      };
      this.matches.set(match.matchId, match);

      let lobby = this.lobbies.get(blob.lobbyId);
      if (!lobby) {
        lobby = {
          lobbyId: blob.lobbyId,
          title: blob.lobbyTitle,
          tableKind: blob.tableKind,
          ...(blob.stationId !== undefined ? { stationId: blob.stationId } : {}),
          mode: blob.mode,
          status: 'playing',
          matchId: match.matchId,
          createdAt: blob.startedAt,
          seats: match.seats,
        };
        this.lobbies.set(lobby.lobbyId, lobby);
      } else {
        lobby.status = 'playing';
        lobby.matchId = match.matchId;
        lobby.mode = blob.mode;
        lobby.seats = match.seats;
      }
      count++;
    }
    return count;
  }

  clear(): void {
    this.lobbies.clear();
    this.matches.clear();
  }
}
