// Comprehensive tests for #1610 Part 2B:
// 1. Stack Lounge 4-seat Riichi table ('mahjongtable') & 3-seat + CRT CPU table ('mahjongcpu') geometry & walkways
// 2. Decoupled MahjongService: 4-human rated & 1-3 human + bot casual lobbies, strict per-recipient hidden-tile masking,
//    20s turn auto-tsumogiri & 10s claim auto-pass timers, mid-game disconnect/leave bot takeover + rated 4th-place penalty,
//    4-player Elo + placement Uma (+15/+5/-5/-15), and SQLite mahjong_live / mahjong_elo persistence across reload
// 3. End-to-end WorldRoom adapter ('mj' -> 'mjui' & 'mahjong' tabletop broadcasts) with zero stars wagered
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchMaker } from 'colyseus';
import {
  blocked,
  floorMap,
  mahjong,
  mahjongSeats,
  mahjongTableOf,
  map,
  standAt,
  type MahjongServerPush,
  type MahjongWorldMsg,
  type Rect,
  type Vec,
} from '@bb/shared';
import { makeServer } from '../server/src/app.ts';
import { openDb } from '../server/src/db.ts';
import { INITIAL_ELO, MahjongService, computeFourPlayerElo } from '../server/src/mahjong-service.ts';
import { Bot, joined, noQuests, sleep, testPort, until } from './headless.ts';

// ── 1. Stack Lounge Map Layout, Seat Order & Two-Player-Wide Walkways ──

test('Stack Lounge places both 4-seat Riichi and 3-seat CPU Mahjong tables with clear 4-side walkways and reachable seats', () => {
  const lounge = map.zones.find(z => z.kind === 'reserve' && z.name === 'lounge' && z.z === 1);
  assert.ok(lounge, 'Stack lounge zone exists on z=1');

  const ratedTables = map.stations.filter(s => s.kind === 'mahjongtable' && s.z === 1);
  const cpuTables = map.stations.filter(s => s.kind === 'mahjongcpu' && s.z === 1);
  assert.equal(ratedTables.length, 1, 'one 4-seat rated Riichi table in Stack Lounge');
  assert.equal(cpuTables.length, 1, 'one 3-seat CPU Mahjong table in Stack Lounge');

  const stRated = ratedTables[0]!;
  const stCpu = cpuTables[0]!;
  assert.ok(stRated.thing && stCpu.thing, 'both Mahjong stations link their things');

  // Verify 4 seats (E/S/W/N -> facings left, up, right, down) on mahjongtable
  const rSeats = mahjongSeats(map, stRated);
  assert.equal(rSeats.length, 4, '4 seats at rated Riichi table');
  assert.deepEqual(
    rSeats.map(k => map.seats[k]!.facing),
    ['left', 'up', 'right', 'down'],
    'seats ordered East, South, West, North',
  );
  for (const k of rSeats) assert.equal(mahjongTableOf(map, k), stRated);

  // Verify 3 human seats (E/S/W -> facings left, up, right) on mahjongcpu
  const cSeats = mahjongSeats(map, stCpu);
  assert.equal(cSeats.length, 3, '3 human seats at CPU Mahjong table (4th side is retro CRT CPU unit)');
  assert.deepEqual(
    cSeats.map(k => map.seats[k]!.facing),
    ['left', 'up', 'right'],
  );
  for (const k of cSeats) assert.equal(mahjongTableOf(map, k), stCpu);

  // Verify zero station overlap with any other Lounge station
  const loungeStations = map.stations.filter(
    o =>
      (o.z ?? 0) === 1 &&
      o.x < lounge.x + lounge.w &&
      o.x + o.w > lounge.x &&
      o.y < lounge.y + lounge.h &&
      o.y + o.h > lounge.y &&
      o.kind !== 'door',
  );
  for (const target of [stRated, stCpu]) {
    for (const other of loungeStations) {
      if (other === target) continue;
      const disjoint =
        other.x + other.w <= target.x ||
        target.x + target.w <= other.x ||
        other.y + other.h <= target.y ||
        target.y + target.h <= other.y;
      assert.ok(disjoint, `station ${target.name} does not overlap ${other.name}`);
    }
  }

  // Verify main Lounge doorway aisle (Stack local x: 952..1048 -> lounge.x + 632..728) stays completely unobstructed
  const f = floorMap(map, 1);
  const doorAisleX0 = lounge.x + (952 - 320);
  const doorAisleX1 = lounge.x + (1048 - 320);
  for (let y = lounge.y + 20; y <= lounge.y + lounge.h - 24; y += 12) {
    for (let x = doorAisleX0 + 16; x <= doorAisleX1 - 16; x += 12) {
      assert.equal(blocked(x, y, f), false, `Lounge doorway aisle unobstructed at (${x}, ${y})`);
    }
  }

  // Two-player-wide walkability flood-fill from Lounge doorway to every seat and both tables
  const G = 2;
  const BOX: Rect = { x: lounge.x, y: lounge.y - 20, w: lounge.w, h: lounge.h + 20 };
  const W = Math.ceil(BOX.w / G), H = Math.ceil(BOX.h / G);
  const cat = new Uint8Array(W * H), row = new Uint8Array(W * H), free = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      cat[j * W + i] = blocked(BOX.x + i * G, BOX.y + j * G, f) ? 0 : 1;
    }
  }
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let ok = 1;
      for (let d = -16; d <= 16 && ok; d++) if (!cat[j * W + Math.min(W - 1, Math.max(0, i + d))]) ok = 0;
      row[j * W + i] = ok;
    }
  }
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let ok = 1;
      for (let d = -18; d <= 21 && ok; d++) if (!row[Math.min(H - 1, Math.max(0, j + d)) * W + i]) ok = 0;
      free[j * W + i] = ok;
    }
  }
  const idxOf = (x: number, y: number) => Math.round((y - BOX.y) / G) * W + Math.round((x - BOX.x) / G);
  const seen = new Uint8Array(W * H);
  const start = idxOf(lounge.x + 680, lounge.y + 60);
  const q = [start];
  seen[start] = 1;
  for (let k = 0; k < q.length; k++) {
    const c = q[k]!, i = c % W;
    for (const n of [i > 0 ? c - 1 : -1, i < W - 1 ? c + 1 : -1, c - W, c + W]) {
      if (n >= 0 && n < W * H && free[n] && !seen[n]) {
        seen[n] = 1;
        q.push(n);
      }
    }
  }
  const near = (p: Vec, d: number) => {
    for (let y = p.y - d; y <= p.y + d; y += G) {
      for (let x = p.x - d; x <= p.x + d; x += G) {
        const idx = idxOf(x, y);
        if (idx >= 0 && idx < seen.length && seen[idx]) return true;
      }
    }
    return false;
  };

  for (const k of [...rSeats, ...cSeats]) {
    const sp = standAt(map.seats[k]!);
    assert.equal(blocked(sp.x, sp.y, f), false, `standAt(seat ${k}) is unblocked`);
    assert.ok(near(sp, 44), `seat ${k} reachable via two-player-wide walkway`);
  }
});

// ── 2. Lobby Modes, Hidden-Tile Masking & Spectator Safety ──

test('MahjongService enforces 4-human rated vs 1-3 human + CPU casual rules and strictly masks all hidden tiles', () => {
  const db = openDb(':memory:');
  const svc = new MahjongService(db);

  const ratedLob = svc.createLobby({ lobbyId: 'rated-1', tableKind: 'rated', mode: 'tonpuusen' });
  assert.equal(ratedLob.rated, true);

  assert.equal(svc.joinSeat('rated-1', 'Akagi', 'Akagi', 0).ok, true);
  assert.equal(svc.joinSeat('rated-1', 'Washizu', 'Washizu', 1).ok, true);
  assert.equal(svc.joinSeat('rated-1', 'Yasuoka', 'Yasuoka', 2).ok, true);

  // Rated lobby refuses to start with only 3 humans
  const premature = svc.startMatch('rated-1');
  assert.deepEqual(premature, { ok: false, error: 'need_4_humans' });

  // Switch mode to hanchan and add 4th human
  assert.equal(svc.setLobbyMode('rated-1', 'Akagi', 'hanchan').ok, true);
  assert.equal(svc.joinSeat('rated-1', 'Ogi', 'Ogi', 3).ok, true);

  const started = svc.startMatch('rated-1', { seed: 42, now: 1_000 });
  assert.equal(started.ok, true);
  if (!started.ok) return;

  // Verify strict hidden-tile masking for each player and for spectators!
  const akagiView = svc.getView(started.matchId, 'Akagi', 1_000)!;
  assert.equal(akagiView.mySeat, 0);
  assert.equal(akagiView.rated, true);
  assert.equal(akagiView.mode, 'hanchan');
  assert.equal(akagiView.players[0]!.hand?.length, 14, 'dealer sees own 14-tile hand');
  assert.equal(typeof akagiView.players[0]!.drawnTile, 'number', 'dealer sees own drawn tile');
  for (const opp of [1, 2, 3]) {
    assert.equal(akagiView.players[opp]!.hand, undefined, `opponent seat ${opp} hand is strictly omitted`);
    assert.equal(akagiView.players[opp]!.drawnTile, undefined, `opponent seat ${opp} drawnTile omitted`);
    assert.equal(akagiView.players[opp]!.waits, undefined, `opponent seat ${opp} waits omitted`);
    assert.equal(akagiView.players[opp]!.furiten, undefined, `opponent seat ${opp} furiten omitted`);
    assert.equal(akagiView.players[opp]!.handCount, 13);
  }
  assert.equal(akagiView.doraIndicators.length, 1, 'only the 1 flipped Dora indicator is revealed');
  assert.equal(akagiView.revealedUraIndicators, undefined, 'Ura-dora indicators are completely hidden');
  assert.equal('liveWall' in (akagiView as unknown as Record<string, unknown>), false, 'liveWall never sent');
  assert.equal('deadWall' in (akagiView as unknown as Record<string, unknown>), false, 'deadWall/rinshan never sent');

  // Spectator view hides ALL 4 closed hands and exposes zero legalMoves
  const specView = svc.getView(started.matchId, 'SpectatorCat', 1_000)!;
  assert.equal(specView.mySeat, -1);
  assert.deepEqual(specView.legalMoves, []);
  for (let s = 0; s < 4; s++) {
    assert.equal(specView.players[s]!.hand, undefined, `spectator never receives seat ${s} hand`);
    assert.equal(specView.players[s]!.handCount, s === 0 ? 14 : 13);
  }

  // CPU table starts immediately with 1-3 humans + bots, strictly unrated
  const cpuLob = svc.createLobby({ lobbyId: 'cpu-1', tableKind: 'cpu' });
  assert.equal(cpuLob.seats[3]!.isBot, true, '4th seat on CPU table is MJ-CPU terminal');
  assert.equal(svc.joinSeat('cpu-1', 'SoloCat', 'SoloCat').ok, true);
  const cpuStart = svc.startMatch('cpu-1', { fillBots: true, seed: 77, now: 2_000 });
  assert.equal(cpuStart.ok, true);
  if (!cpuStart.ok) return;
  const soloView = svc.getView(cpuStart.matchId, 'SoloCat', 2_000)!;
  assert.equal(soloView.rated, false, 'any match with bots is strictly unrated');
  assert.equal(soloView.seats.filter(s => s.isBot).length, 3, '1 human + 3 CPU bots');
});

// ── 3. Turn Auto-Tsumogiri (~20s) & Claim Window Auto-Pass (~10s) Timers ──

test('MahjongService auto-discards drawn tile (tsumogiri) on 20s turn timeout and auto-passes on 10s claim timeout', () => {
  const svc = new MahjongService(null, { turnMs: 20_000, claimMs: 10_000, roundEndMs: 5_000 });
  svc.createLobby({ lobbyId: 'timers-lob', tableKind: 'rated' });
  for (const h of ['P0', 'P1', 'P2', 'P3']) svc.joinSeat('timers-lob', h, h);
  const res = svc.startMatch('timers-lob', { seed: 101, now: 10_000 });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  const v0 = svc.getView(res.matchId, 'P0', 10_000)!;
  assert.equal(v0.phase, 'turn');
  assert.equal(v0.turn, 0);
  const drawn = v0.players[0]!.drawnTile!;

  // Before 20s deadline: no auto-move
  svc.tick(29_999);
  assert.equal(svc.getView(res.matchId, 'P0', 29_999)!.players[0]!.river.length, 0);

  // At 20s deadline (t = 30_000): P0 auto-tsumogiris drawn tile!
  svc.tick(30_000);
  const afterTurnTimeout = svc.getView(res.matchId, 'P0', 30_000)!;
  assert.equal(afterTurnTimeout.players[0]!.river.length, 1);
  assert.equal(afterTurnTimeout.players[0]!.river[0]!.tile, drawn, 'auto-discarded the drawn tile');
  assert.equal(afterTurnTimeout.players[0]!.river[0]!.tsumogiri, true);

  // Force or play until a claim window opens, then verify 10s claim timeout auto-passes without stalling
  let now = 31_000;
  let sawClaim = afterTurnTimeout.phase === 'claim';
  for (let step = 0; step < 60 && !sawClaim; step++) {
    const cur = svc.getView(res.matchId, null, now)!;
    if (cur.phase !== 'turn') break;
    const actor = `P${cur.turn}`;
    const actorView = svc.getView(res.matchId, actor, now)!;
    // Pick a middle suited tile more likely to be callable by one of the other 3 seats
    const discards = actorView.legalMoves.filter((m): m is { type: 'discard'; tile: number } => m.type === 'discard');
    const mid = discards.find(d => mahjong.isSimple(mahjong.kindOf(d.tile))) ?? discards[0]!;
    now += 100;
    svc.submitMove(res.matchId, actor, mid, now);
    if (svc.getView(res.matchId, null, now)!.phase === 'claim') {
      sawClaim = true;
    }
  }
  assert.equal(sawClaim, true, 'a claim window opened during play');

  const claimView = svc.getView(res.matchId, null, now)!;
  assert.equal(claimView.phase, 'claim');
  assert.equal(claimView.totalMs, 10_000);

  // Before 10s claim deadline: still waiting in claim phase
  svc.tick(now + 9_999);
  assert.equal(svc.getView(res.matchId, null, now + 9_999)!.phase, 'claim');

  // At +10s: claim window auto-passes every non-responding player and advances turn!
  svc.tick(now + 10_000);
  const afterClaimTimeout = svc.getView(res.matchId, null, now + 10_000)!;
  assert.notEqual(afterClaimTimeout.phase, 'claim', '10s claim timeout resolved cleanly via auto-pass');
});

// ── 4. Mid-Game Disconnect Bot Takeover, Rated 4th-Place Penalty, Elo + Uma & SQLite Reload ──

test('mid-game leaver/disconnect triggers seamless bot takeover + rated 4th-place penalty, zero-sum 4P Elo+Uma, and SQLite reload', () => {
  const db = openDb(':memory:');
  let now = 100_000;
  const svc1 = new MahjongService(db, { disconnectGraceMs: 5_000, roundEndMs: 2_000 });

  svc1.createLobby({ lobbyId: 'rated-persist', tableKind: 'rated', mode: 'tonpuusen' });
  for (const h of ['EastCat', 'SouthCat', 'WestCat', 'NorthCat']) {
    assert.equal(svc1.joinSeat('rated-persist', h, h).ok, true);
  }
  const started = svc1.startMatch('rated-persist', { seed: 2026, now });
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const matchId = started.matchId;

  // Play 3 moves so rivers & hands progress, then verify row exists in mahjong_live
  for (let i = 0; i < 3; i++) {
    const snap = svc1.getView(matchId, null, now)!;
    if (snap.phase === 'turn') {
      const who = snap.seats[snap.turn]!.handle!;
      const pv = svc1.getView(matchId, who, now)!;
      const mv = pv.legalMoves.find(m => m.type === 'discard')!;
      now += 200;
      svc1.submitMove(matchId, who, mv, now);
    } else if (snap.phase === 'claim') {
      for (const h of ['EastCat', 'SouthCat', 'WestCat', 'NorthCat']) {
        const pv = svc1.getView(matchId, h, now)!;
        if (pv.legalMoves.some(m => m.type === 'pass')) svc1.submitMove(matchId, h, { type: 'pass' }, now);
      }
    }
  }

  const savedRows = (db.prepare('SELECT COUNT(*) AS n FROM mahjong_live WHERE id = ?').get(matchId) as { n: number }).n;
  assert.equal(savedRows, 1, 'active match persisted in SQLite mahjong_live');

  // Simulate full server restart: create a brand-new MahjongService on the same SQLite DB and call restore()!
  const svc2 = new MahjongService(db, { disconnectGraceMs: 5_000, roundEndMs: 2_000 });
  assert.equal(svc2.restore(now), 1, 'restored 1 live match from mahjong_live');

  const restoredEast = svc2.getView(matchId, 'EastCat', now)!;
  assert.equal(restoredEast.rated, true);
  assert.equal(restoredEast.players[0]!.river.length >= 1, true, 'restored exact discard rivers');

  // Simulate NorthCat disconnecting and exceeding disconnectGraceMs (5s) -> seamless bot takeover!
  svc2.markDisconnected('NorthCat', now);
  svc2.tick(now + 5_000);
  now += 5_000;
  const afterTakeover = svc2.getView(matchId, 'EastCat', now)!;
  assert.equal(afterTakeover.seats[3]!.isBot, true, 'bot seamlessly took over disconnected NorthCat seat');
  assert.equal(afterTakeover.seats[3]!.abandoned, true, 'NorthCat flagged abandoned for rated 4th-place penalty');

  // Play match all the way to match_end with bot piloting seat 3 and humans piloting seats 0..2
  let guard = 0;
  while (guard++ < 4000) {
    const cur = svc2.getView(matchId, null, now)!;
    if (cur.phase === 'match_end') break;
    if (cur.phase === 'round_end') {
      now += 2_500;
      svc2.tick(now);
      continue;
    }
    if (cur.phase === 'claim') {
      for (const h of ['EastCat', 'SouthCat', 'WestCat']) {
        const pv = svc2.getView(matchId, h, now)!;
        if (pv.legalMoves.length > 0) {
          const win = pv.legalMoves.find(m => m.type === 'ron');
          svc2.submitMove(matchId, h, win ?? { type: 'pass' }, now);
        }
      }
      continue;
    }
    if (cur.phase === 'turn') {
      const seatInfo = cur.seats[cur.turn]!;
      assert.equal(seatInfo.isBot, false, 'stepBots never leaves turn stuck on a bot seat');
      const who = seatInfo.handle!;
      const pv = svc2.getView(matchId, who, now)!;
      const tsumo = pv.legalMoves.find(m => m.type === 'tsumo');
      const disc = pv.legalMoves.find(m => m.type === 'discard')!;
      now += 100;
      svc2.submitMove(matchId, who, tsumo ?? disc, now);
    }
  }

  const finalView = svc2.getView(matchId, 'EastCat', now)!;
  assert.equal(finalView.phase, 'match_end', 'match finished cleanly to match_end with bot substitute');
  assert.equal(finalView.rankings[3], 3, 'abandoned NorthCat received forced 4th-place ranking');
  assert.ok(finalView.eloChanges, 'rated match computed 4-player Elo changes');

  const eloSum = finalView.eloChanges!.reduce((a, b) => a + b, 0);
  assert.equal(eloSum, 0, '4-player Elo + Uma updates are strictly zero-sum');
  assert.ok(finalView.eloChanges![3]! < 0, 'mid-game leaver lost Elo in 4th place');
  assert.ok(finalView.eloChanges![finalView.rankings[0]!]! > 0, '1st place gained Elo');

  // Ended match is cleaned out of mahjong_live, while ratings persist in mahjong_elo!
  const remainingLive = (db.prepare('SELECT COUNT(*) AS n FROM mahjong_live').get() as { n: number }).n;
  assert.equal(remainingLive, 0, 'ended match deleted from mahjong_live');

  const board = svc2.getLeaderboard(10, 'NorthCat');
  assert.equal(board.top.length, 4, 'all 4 players recorded in mahjong_elo');
  assert.equal(board.me?.handle, 'NorthCat');
  assert.ok((board.me?.elo ?? INITIAL_ELO) < INITIAL_ELO);

  // Direct unit check on computeFourPlayerElo when a leaver had 45,000 pts (1st in raw tiles) before abandoning
  const penaltyCheck = computeFourPlayerElo(
    [1500, 1500, 1500, 1500],
    [45000, 22000, 18000, 15000],
    [true, false, false, false], // seat 0 abandoned while ahead!
    'tonpuusen',
  );
  assert.equal(penaltyCheck.order[3], 0, 'leaver forced to 4th even when leading in raw points');
  assert.ok(penaltyCheck.deltas[0] < 0, 'leaver strictly loses Elo');
  assert.equal(penaltyCheck.deltas.reduce((a, b) => a + b, 0), 0);
});

// ── 5. End-to-End WorldRoom Adapter ('mj' -> 'mjui' & 'mahjong') ──

test('WorldRoom adapter bridges Lounge Mahjong lobbies, masked spectate, tabletop broadcasts, and zero stars wagered', { timeout: 30_000 }, async () => {
  process.env.DEV_LOGIN = '1';
  const PORT = testPort(), URL = `ws://localhost:${PORT}`;
  const db = openDb(':memory:');
  const server = makeServer(db);
  noQuests(server);
  await server.listen(PORT);

  const a = await Bot.join(URL, { token: 'dev-Tetsuya' });
  const b = await Bot.join(URL, { token: 'dev-Boshu' });
  try {
    await joined(a, b);
    const starsBefore = server.wallet.get('Tetsuya').stars ?? 0;

    const cpuStation = map.stations.find(s => s.kind === 'mahjongcpu' && s.z === 1)!;
    const room = matchMaker.getLocalRoomById(a.room.roomId) as any;
    room.slots.get(a.id).pos = { x: cpuStation.x + 20, y: cpuStation.y + 20, z: 1 };
    room.slots.get(b.id).pos = { x: cpuStation.x + 40, y: cpuStation.y + 20, z: 1 };

    // Tetsuya syncs CPU table lobby and starts a 1-human + 3-bot game
    a.room.send('mj', { op: 'sync', stationId: cpuStation.id });
    await until(() => a.got.mjui.length > 0, 'Tetsuya received initial mjui sync');
    const initPush = a.got.mjui.at(-1) as MahjongServerPush;
    const cpuLobby = initPush.lobbies?.find(l => l.stationId === cpuStation.id);
    assert.ok(cpuLobby, 'Lounge CPU table lobby exists');

    a.room.send('mj', { op: 'join', lobbyId: cpuLobby.lobbyId });
    a.room.send('mj', { op: 'start', lobbyId: cpuLobby.lobbyId, fillBots: true });

    await until(() => {
      const last = a.got.mjui.at(-1) as MahjongServerPush | undefined;
      return !!last?.match && last.match.mySeat === 0;
    }, 'Tetsuya entered active CPU match');

    const activePush = a.got.mjui.at(-1) as MahjongServerPush;
    const matchId = activePush.match!.matchId;
    assert.equal(activePush.match!.rated, false);
    assert.ok(activePush.match!.players[0]!.hand!.length >= 13);
    assert.equal(activePush.match!.players[1]!.hand, undefined);

    // World tabletop broadcast arrived for Stack Lounge rendering!
    await until(() => a.got.mahjong.length > 0, 'Lounge mahjong tabletop broadcast received');
    const worldTable = a.got.mahjong.at(-1) as MahjongWorldMsg;
    assert.equal('gone' in worldTable, false);
    if (!('gone' in worldTable)) {
      assert.equal(worldTable.t, cpuStation.id);
      assert.equal(worldTable.status, 'playing');
    }

    // Boshu spectates Tetsuya's match and never receives Tetsuya's closed hand!
    b.room.send('mj', { op: 'watch', matchId });
    await until(() => {
      const last = b.got.mjui.at(-1) as MahjongServerPush | undefined;
      return last?.match?.matchId === matchId;
    }, 'Boshu received live spectate view');
    const boshuSpec = (b.got.mjui.at(-1) as MahjongServerPush).match!;
    assert.equal(boshuSpec.mySeat, -1);
    for (let s = 0; s < 4; s++) {
      assert.equal(boshuSpec.players[s]!.hand, undefined, `Boshu spectate masks seat ${s} closed hand`);
    }

    assert.equal(server.wallet.get('Tetsuya').stars ?? 0, starsBefore, 'zero stars wagered or deducted');
  } finally {
    await a.stop();
    await b.stop();
    await Promise.race([server.gracefullyShutdown(false), sleep(3000)]);
  }
});

// ── 6. Paced CPU Turns (botDelayMs / botCallPauseMs) & Monotonic lastEvent ──

test('MahjongService paces bots 1 move per tick with botDelayMs/botCallPauseMs and emits monotonic lastEvent to round_end/match_end', () => {
  const svc = new MahjongService(null, {
    botDelayMs: 750,
    botCallPauseMs: 1150,
    turnMs: 20_000,
    claimMs: 10_000,
    roundEndMs: 2_000,
  });
  svc.createLobby({ lobbyId: 'paced-lob', tableKind: 'cpu', mode: 'tonpuusen' });
  assert.equal(svc.joinSeat('paced-lob', 'Solo', 'Solo', 0).ok, true);

  let now = 10_000;
  const started = svc.startMatch('paced-lob', { fillBots: true, seed: 31415, now });
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const matchId = started.matchId;

  const vInit = svc.getView(matchId, 'Solo', now)!;
  assert.equal(vInit.lastEvent?.seq, 1);
  assert.equal(vInit.lastEvent?.kind, 'round_start');

  // Seat 0 (human) discards -> bots MUST NOT instantly run all 3 turns synchronously!
  const firstDisc = vInit.legalMoves.find(mv => mv.type === 'discard')!;
  assert.equal(svc.submitMove(matchId, 'Solo', firstDisc, now).ok, true);

  const afterHuman = svc.getView(matchId, 'Solo', now)!;
  assert.equal(afterHuman.lastEvent?.kind, 'discard');
  assert.equal(afterHuman.lastEvent?.seat, 0);
  assert.ok((afterHuman.lastEvent?.seq ?? 0) > 1);
  assert.equal(afterHuman.players[1]!.river.length, 0, 'bot South waited instead of discarding synchronously');
  assert.equal(afterHuman.players[2]!.river.length, 0, 'bot West waited');
  assert.equal(afterHuman.players[3]!.river.length, 0, 'bot North waited');

  // Before 750ms elapses: still no bot discard
  svc.tick(now + 749);
  assert.equal(svc.getView(matchId, 'Solo', now + 749)!.players[1]!.river.length, 0);

  // At +750ms: EXACTLY ONE bot move executes
  now += 750;
  svc.tick(now);
  const afterOneBotTick = svc.getView(matchId, 'Solo', now)!;
  const totalBotDiscardsAfterOne =
    afterOneBotTick.players[1]!.river.length +
    afterOneBotTick.players[2]!.river.length +
    afterOneBotTick.players[3]!.river.length;
  const totalBotMeldsAfterOne =
    afterOneBotTick.players[1]!.melds.length +
    afterOneBotTick.players[2]!.melds.length +
    afterOneBotTick.players[3]!.melds.length;
  assert.equal(totalBotDiscardsAfterOne + totalBotMeldsAfterOne, 1, 'exactly one bot acted on the tick');

  // Verify monotonic lastEvent.seq while playing through to round_end and match_end
  let prevSeq = afterOneBotTick.lastEvent!.seq;
  let sawRoundEnd = false;
  let sawMatchEnd = false;
  let steps = 0;
  while (steps++ < 3500) {
    const v = svc.getView(matchId, 'Solo', now)!;
    if (v.lastEvent) {
      assert.ok(v.lastEvent.seq >= prevSeq, 'lastEvent.seq is monotonically non-decreasing');
      prevSeq = v.lastEvent.seq;
    }
    if (v.phase === 'match_end') {
      sawMatchEnd = true;
      break;
    }
    if (v.phase === 'round_end') {
      sawRoundEnd = true;
      now += 2_500;
      svc.tick(now);
      continue;
    }
    if (v.phase === 'claim' && v.legalMoves.length > 0) {
      const win = v.legalMoves.find(mv => mv.type === 'ron');
      svc.submitMove(matchId, 'Solo', win ?? { type: 'pass' }, now);
      continue;
    }
    if (v.phase === 'turn' && v.turn === 0) {
      const tsumo = v.legalMoves.find(mv => mv.type === 'tsumo');
      const disc = v.legalMoves.find(mv => mv.type === 'discard')!;
      svc.submitMove(matchId, 'Solo', tsumo ?? disc, now);
      continue;
    }
    // Step clock forward enough for either normal botDelayMs (750) or botCallPauseMs (1150)
    now += 1200;
    svc.tick(now);
  }
  assert.equal(sawRoundEnd, true, 'paced match reached round_end');
  assert.equal(sawMatchEnd, true, 'paced match reached match_end');
  assert.ok(prevSeq > 10, 'emitted many distinct monotonic events');
});
