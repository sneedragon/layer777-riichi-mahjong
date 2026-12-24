// Thin WorldRoom adapter for Riichi Mahjong at the Stack Lounge's two green-felt tables (#1610).
// All lobby, match, masking, timer, bot takeover, Elo+Uma, and SQLite logic lives in the transport-agnostic
// MahjongService (server/src/mahjong-service.ts) so mahjong.sevensevenseven.net can share the exact same service.
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  isMahjongStation,
  mahjong,
  mahjongSeats,
  map,
  seatAt,
  seatOf,
  type MahjongClientCmd,
  type MahjongServerPush,
  type MahjongWorldMsg,
} from '@bb/shared';
type MahjongMove = mahjong.MahjongMove;
import type { Feature } from './feature.ts';
import { MahjongService } from './mahjong-service.ts';
import type { Client, Slot, WorldRoom } from './WorldRoom.ts';

const TILE_ID = z.number().int().min(0).max(135);
const TILE_KIND = z.number().int().min(0).max(33);

const MOVE_SHAPE: z.ZodType<MahjongMove> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('discard'), tile: TILE_ID }),
  z.object({ type: z.literal('riichi'), tile: TILE_ID }),
  z.object({ type: z.literal('tsumo') }),
  z.object({ type: z.literal('ankan'), kind: TILE_KIND }),
  z.object({ type: z.literal('kakan'), tile: TILE_ID }),
  z.object({ type: z.literal('kyuushu') }),
  z.object({ type: z.literal('ron') }),
  z.object({ type: z.literal('pon'), tiles: z.tuple([TILE_ID, TILE_ID]) }),
  z.object({ type: z.literal('daiminkan') }),
  z.object({ type: z.literal('chi'), tiles: z.tuple([TILE_ID, TILE_ID]) }),
  z.object({ type: z.literal('pass') }),
]);

const CMD_SHAPE: z.ZodType<MahjongClientCmd> = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('sync'),
    lobbyId: z.string().max(80).optional(),
    matchId: z.string().max(80).optional(),
    stationId: z.number().int().min(0).max(9_999_999).optional(),
  }),
  z.object({
    op: z.literal('create'),
    tableKind: z.enum(['rated', 'cpu']),
    mode: z.enum(['tonpuusen', 'hanchan']).optional(),
    title: z.string().max(48).optional(),
  }),
  z.object({
    op: z.literal('join'),
    lobbyId: z.string().min(1).max(80),
    seat: z.number().int().min(0).max(3).optional(),
  }),
  z.object({
    op: z.literal('leave'),
    lobbyId: z.string().max(80).optional(),
    matchId: z.string().max(80).optional(),
  }),
  z.object({
    op: z.literal('mode'),
    lobbyId: z.string().min(1).max(80),
    mode: z.enum(['tonpuusen', 'hanchan']),
  }),
  z.object({
    op: z.literal('start'),
    lobbyId: z.string().min(1).max(80),
    fillBots: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('move'),
    matchId: z.string().min(1).max(80),
    move: MOVE_SHAPE,
  }),
  z.object({
    op: z.literal('next'),
    matchId: z.string().min(1).max(80),
  }),
  z.object({
    op: z.literal('watch'),
    matchId: z.string().min(1).max(80),
  }),
  z.object({
    op: z.literal('unwatch'),
  }),
  z.object({
    op: z.literal('top'),
  }),
]);

const LOUNGE_STATIONS = map.stations.filter(isMahjongStation);
const lower = (h: string) => h.toLowerCase();

let svc: MahjongService | null = null;
const rooms = new Set<WorldRoom>();
const watching = new Map<string, string>(); // sessionId -> matchId
const shownWorld = new Map<number, string>(); // stationId -> serialized last broadcast

export function mahjongService(): MahjongService {
  if (!svc) svc = new MahjongService(null);
  return svc;
}

export function ensureLoungeLobbies(service: MahjongService): void {
  for (const st of LOUNGE_STATIONS) {
    const isCpu = st.kind === 'mahjongcpu';
    service.createLobby({
      lobbyId: isCpu ? `lounge-cpu-${st.id}` : `lounge-rated-${st.id}`,
      title: isCpu ? 'Lounge CPU Machine' : 'Lounge 4-Seat Rated',
      tableKind: isCpu ? 'cpu' : 'rated',
      stationId: st.id,
      mode: 'tonpuusen',
    });
  }
}

export function initMahjong(db: DatabaseSync): MahjongService {
  shownWorld.clear();
  watching.clear();
  const service = new MahjongService(db, {
    botDelayMs: 750,
    botCallPauseMs: 1150,
    onChange: ev => notifyRooms(ev),
  });
  svc = service;
  ensureLoungeLobbies(service);
  service.restore();
  syncAllWorldTables();
  return service;
}

export const mahjongBusy = (handle: string): boolean => (svc ? svc.isBusy(handle) : false);

function pushToSlot(s: Slot, client: Client, opts: { matchId?: string; lobbyId?: string; error?: string } = {}): void {
  const service = mahjongService();
  const h = s.who.handle;
  const activeMatch = service.activeMatchForPlayer(h);
  const watchedMatchId = watching.get(client.sessionId);
  const targetMatchId = opts.matchId ?? activeMatch?.matchId ?? watchedMatchId;
  const matchView = targetMatchId ? service.getView(targetMatchId, h) : null;

  const lobbies = service.listLobbies();
  const myWaiting = lobbies.find(
    l => l.status === 'waiting' && l.seats.some(st => !st.isBot && st.handle && lower(st.handle) === lower(h)),
  );
  const board = service.getLeaderboard(20, h);

  const payload: MahjongServerPush = {
    lobbies,
    activeLobbyId: opts.lobbyId ?? matchView?.lobbyId ?? myWaiting?.lobbyId ?? null,
    match: matchView,
    top: board.top,
    me: board.me,
    ...(opts.error ? { error: opts.error } : {}),
  };
  client.send('mjui', payload);
}

function syncWorldTable(stationId: number): void {
  const service = mahjongService();
  const view = service.getWorldTableView(stationId);
  const msg: MahjongWorldMsg = view ?? { t: stationId, gone: 1 };
  const ser = JSON.stringify(msg);
  if (shownWorld.get(stationId) === ser) return;
  if ('gone' in msg && !shownWorld.has(stationId)) return;
  if ('gone' in msg) shownWorld.delete(stationId);
  else shownWorld.set(stationId, ser);
  for (const room of rooms) {
    room.broadcast('mahjong', msg);
  }
}

function syncAllWorldTables(): void {
  for (const st of LOUNGE_STATIONS) syncWorldTable(st.id);
}

function notifyRooms(ev: { lobbyId: string; matchId?: string; stationId?: number; ended?: boolean }): void {
  if (ev.stationId !== undefined) syncWorldTable(ev.stationId);
  const service = mahjongService();
  const lobbies = service.listLobbies();

  for (const room of rooms) {
    for (const s of room.slots.values()) {
      const h = lower(s.who.handle);
      const watchId = watching.get(s.client.sessionId);
      const inMatch = ev.matchId
        ? service.getView(ev.matchId, s.who.handle)?.mySeat !== -1 ||
          watchId === ev.matchId
        : false;
      const inLobby = lobbies.some(
        l => l.lobbyId === ev.lobbyId && l.seats.some(st => st.handle && lower(st.handle) === h),
      );
      if (inMatch || inLobby || (ev.ended && watchId === ev.matchId)) {
        pushToSlot(s, s.client, { ...(ev.matchId ? { matchId: ev.matchId } : {}), lobbyId: ev.lobbyId });
      }
    }
  }
}

function handleCommand(_room: WorldRoom, s: Slot, client: Client, cmd: MahjongClientCmd): void {
  const service = mahjongService();
  ensureLoungeLobbies(service);
  const h = s.who.handle;
  const name = s.who.name || h;

  if (cmd.op === 'sync') {
    let lobbyId = cmd.lobbyId;
    let matchId = cmd.matchId;
    if (cmd.stationId !== undefined) {
      const stLobby = service.getLobbyByStation(cmd.stationId);
      if (stLobby) {
        lobbyId ??= stLobby.lobbyId;
        if (stLobby.status === 'playing' && stLobby.matchId && !service.activeMatchForPlayer(h)) {
          watching.set(client.sessionId, stLobby.matchId);
          matchId ??= stLobby.matchId;
        }
      }
    }
    pushToSlot(s, client, { ...(lobbyId ? { lobbyId } : {}), ...(matchId ? { matchId } : {}) });
    return;
  }

  if (cmd.op === 'top') {
    pushToSlot(s, client);
    return;
  }

  if (cmd.op === 'create') {
    const created = service.createLobby({
      tableKind: cmd.tableKind,
      mode: cmd.mode ?? 'tonpuusen',
      ...(cmd.title ? { title: cmd.title } : {}),
      creator: { handle: h, name },
    });
    watching.delete(client.sessionId);
    pushToSlot(s, client, { lobbyId: created.lobbyId });
    return;
  }

  if (cmd.op === 'join') {
    watching.delete(client.sessionId);
    const res = service.joinSeat(cmd.lobbyId, h, name, cmd.seat);
    if (!res.ok) {
      pushToSlot(s, client, { lobbyId: cmd.lobbyId, error: res.error });
      return;
    }
    // Auto-start rated 4-player Lounge lobbies once all 4 human seats fill up!
    if (res.lobby.tableKind === 'rated' && res.lobby.seats.every(st => !st.isBot && !!st.handle)) {
      const started = service.startMatch(cmd.lobbyId);
      if (started.ok) {
        pushToSlot(s, client, { lobbyId: cmd.lobbyId, matchId: started.matchId });
        return;
      }
    }
    pushToSlot(s, client, { lobbyId: cmd.lobbyId });
    return;
  }

  if (cmd.op === 'mode') {
    const res = service.setLobbyMode(cmd.lobbyId, h, cmd.mode);
    pushToSlot(s, client, { lobbyId: cmd.lobbyId, ...(!res.ok ? { error: res.error } : {}) });
    return;
  }

  if (cmd.op === 'leave') {
    watching.delete(client.sessionId);
    service.leaveSeat(cmd.matchId ?? cmd.lobbyId, h);
    pushToSlot(s, client);
    return;
  }

  if (cmd.op === 'start') {
    watching.delete(client.sessionId);
    const res = service.startMatch(cmd.lobbyId, { ...(cmd.fillBots !== undefined ? { fillBots: cmd.fillBots } : {}) });
    if (!res.ok) {
      pushToSlot(s, client, { lobbyId: cmd.lobbyId, error: res.error });
      return;
    }
    pushToSlot(s, client, { lobbyId: cmd.lobbyId, matchId: res.matchId });
    return;
  }

  if (cmd.op === 'move') {
    const res = service.submitMove(cmd.matchId, h, cmd.move);
    if (!res.ok) {
      pushToSlot(s, client, { matchId: cmd.matchId, error: res.error });
    }
    return;
  }

  if (cmd.op === 'next') {
    service.confirmNextRound(cmd.matchId, h);
    return;
  }

  if (cmd.op === 'watch') {
    const view = service.getView(cmd.matchId, h);
    if (!view) {
      pushToSlot(s, client, { error: 'no_match' });
      return;
    }
    watching.set(client.sessionId, cmd.matchId);
    pushToSlot(s, client, { matchId: cmd.matchId, lobbyId: view.lobbyId });
    return;
  }

  if (cmd.op === 'unwatch') {
    watching.delete(client.sessionId);
    pushToSlot(s, client);
  }
}

export function listen(room: WorldRoom): () => void {
  rooms.add(room);
  ensureLoungeLobbies(mahjongService());
  room.heard('mj', CMD_SHAPE, (s, _p, m, client) => {
    handleCommand(room, s, client, m);
  });
  return () => {
    rooms.delete(room);
  };
}

export function joined(room: WorldRoom, s: Slot): void {
  const service = mahjongService();
  const resumed = service.markReconnected(s.who.handle, s.who.name);
  if (resumed && resumed.stationId !== undefined && s.seat < 0 && resumed.mySeat >= 0) {
    const st = LOUNGE_STATIONS.find(x => x.id === resumed.stationId);
    const mapSeats = st ? mahjongSeats(map, st) : [];
    const k = mapSeats[resumed.mySeat];
    const seat = k !== undefined ? seatOf(k) : undefined;
    if (k !== undefined && seat && !room.seated.has(k)) {
      room.seated.set(k, s.client.sessionId);
      s.seat = k;
      s.pos = seatAt(seat);
    }
  }
  for (const st of LOUNGE_STATIONS) {
    const v = service.getWorldTableView(st.id);
    if (v) s.client.send('mahjong', v);
  }
  if (resumed) {
    pushToSlot(s, s.client, { matchId: resumed.matchId, lobbyId: resumed.lobbyId });
  }
}

export function left(_room: WorldRoom, s: Slot): void {
  watching.delete(s.client.sessionId);
  mahjongService().markDisconnected(s.who.handle);
}

export function tick(_room: WorldRoom): void {
  mahjongService().tick();
}

export function clear(): void {
  watching.clear();
  shownWorld.clear();
  if (svc) {
    svc.clear();
    ensureLoungeLobbies(svc);
  }
}

export const feature: Feature = {
  name: 'mahjong',
  listen,
  joined,
  left,
  every: 0.2,
  tick,
};
