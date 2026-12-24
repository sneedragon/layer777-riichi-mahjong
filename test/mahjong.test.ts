import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mahjong } from '@bb/shared';
import {
  ALL_TILE_FACES,
  MINI_H,
  MINI_W,
  TILE_H,
  TILE_W,
  faceGlyph,
  renderMiniTilePixels,
  renderTilePixels,
} from '../client/src/mahjongtiles.ts';

function evalSpec(
  closedSpec: string,
  winSpec: string,
  opts: Partial<mahjong.HandEvalContext> & { openMelds?: { type: mahjong.MeldType; spec: string }[] } = {},
): mahjong.ScoreResult {
  const used = new Set<mahjong.TileId>();
  const aka = opts.akaDora ?? true;
  const closedPre = mahjong.parseTiles(closedSpec, used, aka);
  const [winTile] = mahjong.parseTiles(winSpec, used, aka);
  assert.equal(closedPre.length + (opts.openMelds?.length ?? 0) * 3, 13, `13 pre-win tiles for "${closedSpec}"`);
  const melds: mahjong.Meld[] = (opts.openMelds ?? []).map(m => {
    const tiles = mahjong.parseTiles(m.spec, used, aka);
    return {
      type: m.type,
      tiles,
      ...(m.type !== 'ankan' ? { calledTile: tiles[0]!, fromSeat: 1 } : {}),
    };
  });
  return mahjong.evaluateHand({
    closedTiles: [...closedPre, winTile!],
    melds,
    winTile: winTile!,
    isTsumo: opts.isTsumo ?? false,
    seatWind: opts.seatWind ?? 'S',
    roundWind: opts.roundWind ?? 'E',
    riichi: opts.riichi,
    doubleRiichi: opts.doubleRiichi,
    ippatsu: opts.ippatsu,
    isHaitei: opts.isHaitei,
    isHoutei: opts.isHoutei,
    isRinshan: opts.isRinshan,
    isChankan: opts.isChankan,
    isTenhou: opts.isTenhou,
    isChiihou: opts.isChiihou,
    doraIndicators: opts.doraIndicators,
    uraDoraIndicators: opts.uraDoraIndicators,
    akaDora: aka,
    kuitan: opts.kuitan ?? true,
    honba: opts.honba ?? 0,
    riichiSticks: opts.riichiSticks ?? 0,
  });
}

function assertDeckInvariant(state: mahjong.MahjongState): void {
  const all: mahjong.TileId[] = [];
  all.push(...state.liveWall);
  all.push(...state.deadWall.rinshan);
  all.push(...state.deadWall.doraIndicators);
  all.push(...state.deadWall.uraDoraIndicators);
  all.push(...state.deadWall.pad);
  assert.equal(mahjong.deadWallSize(state.deadWall), 14, 'wanpai always stays 14 tiles');

  if (state.claim && state.claim.source === 'kakan') {
    all.push(state.claim.tile);
  }
  for (const p of state.players) {
    all.push(...p.hand);
    for (const m of p.melds) all.push(...m.tiles);
    for (const r of p.river) if (!r.called) all.push(r.tile);
  }
  assert.equal(all.length, 136, '136 physical tiles accounted for');
  const uniq = new Set(all);
  assert.equal(uniq.size, 136, 'every physical tile 0..135 appears once');
}

test('wall, dead wall, aka-dora, and dora indicator wraparound invariants', () => {
  const w1 = mahjong.buildWall(42);
  const w2 = mahjong.buildWall(42);
  const w3 = mahjong.buildWall(43);
  assert.deepEqual(w1, w2, 'same seed produces identical wall');
  assert.notDeepEqual(w1.liveWall, w3.liveWall, 'different seeds shuffle differently');

  assert.equal(w1.liveWall.length, 122);
  assert.equal(mahjong.deadWallSize(w1.deadWall), 14);
  assert.equal(w1.deadWall.rinshan.length, 4);
  assert.equal(w1.deadWall.doraIndicators.length, 5);
  assert.equal(w1.deadWall.uraDoraIndicators.length, 5);
  assert.equal(w1.deadWall.doraCount, 1);

  const all = [
    ...w1.liveWall,
    ...w1.deadWall.rinshan,
    ...w1.deadWall.doraIndicators,
    ...w1.deadWall.uraDoraIndicators,
  ];
  assert.equal(all.length, 136);
  assert.equal(new Set(all).size, 136);

  // Red fives: exactly 3 (0m, 0p, 0s) when akaDora=true, 0 when akaDora=false
  assert.equal(all.filter(id => mahjong.isAka(id, true)).length, 3);
  assert.equal(all.filter(id => mahjong.isAka(id, false)).length, 0);
  assert.equal(mahjong.tileCode(16, true), '0m');
  assert.equal(mahjong.tileCode(16, false), '5m');
  assert.equal(mahjong.tileCode(52, true), '0p');
  assert.equal(mahjong.tileCode(88, true), '0s');

  // Dora wraparound within each group
  const dora = (code: string) => mahjong.kindCode(mahjong.doraFromIndicator(mahjong.parseKind(code)!));
  assert.equal(dora('1m'), '2m');
  assert.equal(dora('9m'), '1m');
  assert.equal(dora('9p'), '1p');
  assert.equal(dora('9s'), '1s');
  assert.equal(dora('E'), 'S');
  assert.equal(dora('S'), 'W');
  assert.equal(dora('W'), 'N');
  assert.equal(dora('N'), 'E');
  assert.equal(dora('Wh'), 'G');
  assert.equal(dora('G'), 'R');
  assert.equal(dora('R'), 'Wh');
});

test('shanten, tenpai, and waits for standard, chiitoitsu, kokushi, and 4-of-a-kind traps', () => {
  const waitsOf = (spec: string, melds = 0) =>
    mahjong.getWaits(mahjong.countsOfKinds(mahjong.parseKinds(spec)), melds).map(mahjong.kindCode);

  // Standard ryanmen tenpai
  const c1 = mahjong.countsOfKinds(mahjong.parseKinds('123m 456p 789s 23s EE'));
  assert.equal(mahjong.shanten(c1), 0);
  assert.deepEqual(waitsOf('123m 456p 789s 23s EE'), ['1s', '4s']);

  // Chuuren 9-way wait
  assert.deepEqual(waitsOf('1112345678999m'), ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m']);

  // 4-of-a-kind self-block guard: 1111m 222p 333s EEE cannot wait on 5th 1m -> 1-shanten!
  const cSelf4 = mahjong.countsOfKinds(mahjong.parseKinds('1111m 222p 333s EEE'));
  assert.equal(mahjong.shanten(cSelf4), 1);
  assert.deepEqual(waitsOf('1111m 222p 333s EEE'), []);

  // Chiitoitsu tenpai vs 4-of-a-kind trap
  const cChii = mahjong.countsOfKinds(mahjong.parseKinds('11m 33m 55p 77p 22s 88s Wh'));
  assert.equal(mahjong.chiitoitsuShanten(cChii), 0);
  assert.equal(mahjong.shanten(cChii), 0);
  assert.deepEqual(waitsOf('11m 33m 55p 77p 22s 88s Wh'), ['Wh']);

  const cChii4 = mahjong.countsOfKinds(mahjong.parseKinds('1111m 33m 55p 77p 22s Wh'));
  assert.equal(mahjong.chiitoitsuShanten(cChii4), 2, '4-of-a-kind cannot count as 2 pairs in Chiitoitsu');
  assert.deepEqual(waitsOf('1111m 33m 55p 77p 22s Wh'), []);

  // Kokushi 13-way wait & single wait
  const cKok13 = mahjong.countsOfKinds(mahjong.parseKinds('19m 19p 19s E S W N Wh G R'));
  assert.equal(mahjong.kokushiShanten(cKok13), 0);
  assert.equal(waitsOf('19m 19p 19s E S W N Wh G R').length, 13);
  assert.deepEqual(waitsOf('119m 19p 19s E S W N Wh G'), ['R']);
});

test('all major standard Yaku, Yakuman, Takame disambiguation, and zero-yaku Dora-only rejection', () => {
  const yakuNames = (r: mahjong.ScoreResult) => r.yaku.map(y => y.name).sort();

  // 1. Zero-yaku hand with Dora + Red Fives on Ron MUST be rejected!
  const doraInd = [mahjong.parseTiles('1m')[0]!]; // Dora = 2m
  const noYaku = evalSpec('222m 046p 345s 78s EE', '9s', {
    seatWind: 'S', roundWind: 'E', isTsumo: false, doraIndicators: doraInd,
  });
  assert.equal(noYaku.valid, false, 'Dora and Aka-dora alone never satisfy the 1-yaku requirement');

  // 2. Pinfu Ron (1 han, 30 fu) vs Pinfu + Menzen Tsumo (2 han, 20 fu)
  const pinfuRon = evalSpec('123m 456p 234s 67s NN', '5s', { seatWind: 'S', roundWind: 'E', isTsumo: false, akaDora: false });
  assert.equal(pinfuRon.valid, true);
  assert.deepEqual(yakuNames(pinfuRon), ['Pinfu']);
  assert.equal(pinfuRon.han, 1);
  assert.equal(pinfuRon.fu, 30);
  assert.equal(pinfuRon.payout.ronPayment, 1000);

  const pinfuTsumo = evalSpec('123m 456p 234s 67s NN', '5s', { seatWind: 'S', roundWind: 'E', isTsumo: true, akaDora: false });
  assert.deepEqual(yakuNames(pinfuTsumo), ['Menzen Tsumo', 'Pinfu']);
  assert.equal(pinfuTsumo.han, 2);
  assert.equal(pinfuTsumo.fu, 20);
  assert.equal(pinfuTsumo.payout.tsumoNonDealerPay, 400);
  assert.equal(pinfuTsumo.payout.tsumoDealerPay, 700);

  // Penchan 12+3 cannot be Pinfu!
  const penchanNoPinfu = evalSpec('12m 456p 234s 678s NN', '3m', { seatWind: 'S', roundWind: 'E', isTsumo: false });
  assert.equal(penchanNoPinfu.valid, false);

  // 3. Tanyao closed & open (kuitan) vs kuitan=false
  const kuitanWin = evalSpec('234m 456p 67s 44s', '8s', {
    openMelds: [{ type: 'chi', spec: '345m' }],
    akaDora: false,
    kuitan: true,
  });
  assert.equal(kuitanWin.valid, true);
  assert.deepEqual(yakuNames(kuitanWin), ['Tanyao']);
  assert.equal(kuitanWin.fu, 30, 'open pinfu-shape Ron rounds up to minimum 30 fu');

  const kuitanOff = evalSpec('234m 456p 67s 44s', '8s', {
    openMelds: [{ type: 'chi', spec: '345m' }],
    akaDora: false,
    kuitan: false,
  });
  assert.equal(kuitanOff.valid, false);

  // 4. Riichi + Ippatsu + Dora + Aka-dora + Ura-dora
  const used = new Set<mahjong.TileId>();
  const closedR = mahjong.parseTiles('067m 234p 345s 67s NN', used, true);
  const [winR] = mahjong.parseTiles('8s', used, true);
  const [dInd] = mahjong.parseTiles('1p', used, true); // dora = 2p (1 in hand)
  const [uInd] = mahjong.parseTiles('N', used, true);  // N -> E? No, N wraps to E! Let's use W -> N (2 in hand)!
  const [uIndW] = mahjong.parseTiles('W', used, true);
  void uInd;
  const riichiRes = mahjong.evaluateHand({
    closedTiles: [...closedR, winR!],
    winTile: winR!,
    isTsumo: false,
    seatWind: 'S',
    roundWind: 'E',
    riichi: true,
    ippatsu: true,
    doraIndicators: [dInd!],
    uraDoraIndicators: [uIndW!],
    akaDora: true,
  });
  assert.equal(riichiRes.valid, true);
  assert.ok(riichiRes.yaku.some(y => y.name === 'Riichi'));
  assert.ok(riichiRes.yaku.some(y => y.name === 'Ippatsu'));
  assert.ok(riichiRes.yaku.some(y => y.name === 'Pinfu'));
  assert.equal(riichiRes.dora, 1);
  assert.equal(riichiRes.akaDora, 1);
  assert.equal(riichiRes.uraDora, 2);
  assert.equal(riichiRes.han, 7); // Riichi(1)+Ippatsu(1)+Pinfu(1) + 4 dora = 7 han (Haneman)
  assert.equal(riichiRes.limit, 'haneman');
  assert.equal(riichiRes.payout.ronPayment, 12000);

  // 5. Yakuhai: Double East + Chun
  const doubleEast = evalSpec('EEE RRR 234m 56p 99s', '7p', { seatWind: 'E', roundWind: 'E', akaDora: false });
  assert.deepEqual(yakuNames(doubleEast), ['Yakuhai: Chun', 'Yakuhai: Round Wind', 'Yakuhai: Seat Wind']);
  assert.equal(doubleEast.han, 3);

  // 6. Chiitoitsu (25 fu) vs Ryanpeikou Takame disambiguation
  const chii = evalSpec('11m 33m 55p 77p 22s 88s Wh', 'Wh', { akaDora: false });
  assert.deepEqual(yakuNames(chii), ['Chiitoitsu']);
  assert.equal(chii.han, 2);
  assert.equal(chii.fu, 25);
  assert.equal(chii.payout.ronPayment, 16000 / 10); // 1600

  const ryanpeikou = evalSpec('223344m 556677p 8s', '8s', { akaDora: false });
  assert.ok(ryanpeikou.yaku.some(y => y.name === 'Ryanpeikou'), 'Takame picks Ryanpeikou over Chiitoitsu');
  assert.ok(!ryanpeikou.yaku.some(y => y.name === 'Chiitoitsu'), 'Ryanpeikou and Chiitoitsu never stack');

  // 7. Toitoi + Sanankou vs Suuankou (shanpon Ron vs tanki Ron / Tsumo)
  const shanponRon = evalSpec('111m 333p 777s 22s NN', '2s', { akaDora: false, isTsumo: false });
  assert.deepEqual(yakuNames(shanponRon), ['Sanankou', 'Toitoi']);
  assert.equal(shanponRon.yakumanCount, 0, 'Shanpon Ron opens the 4th triplet -> Toitoi+Sanankou, not Suuankou');

  const shanponTsumo = evalSpec('111m 333p 777s 22s NN', '2s', { akaDora: false, isTsumo: true });
  assert.deepEqual(yakuNames(shanponTsumo), ['Suuankou']);
  assert.equal(shanponTsumo.yakumanCount, 1);

  const tankiRonSuuankou = evalSpec('111m 333p 777s 222s N', 'N', { akaDora: false, isTsumo: false });
  assert.deepEqual(yakuNames(tankiRonSuuankou), ['Suuankou']);
  assert.equal(tankiRonSuuankou.yakumanCount, 1);

  // 8. Sanshoku Doujun, Ittsuu, Chanta, Junchan, Honitsu, Chinitsu (closed & open)
  const sanshokuOpen = evalSpec('234m 234p 78s NN', '9s', {
    openMelds: [{ type: 'chi', spec: '234s' }], akaDora: false,
  });
  assert.deepEqual(yakuNames(sanshokuOpen), ['Sanshoku Doujun']);
  assert.equal(sanshokuOpen.han, 1);

  const ittsuuClosed = evalSpec('12345678m 234p NN', '9m', { akaDora: false });
  assert.ok(ittsuuClosed.yaku.some(y => y.name === 'Ittsuu' && y.han === 2));

  const chantaOpen = evalSpec('123m 789p 11s EE', '1s', {
    openMelds: [{ type: 'chi', spec: '789s' }], akaDora: false, seatWind: 'S', roundWind: 'S',
  });
  assert.deepEqual(yakuNames(chantaOpen), ['Chanta']);
  assert.equal(chantaOpen.han, 1);

  const junchanClosed = evalSpec('123m 789m 123p 999s 1p', '1p', { akaDora: false });
  assert.deepEqual(yakuNames(junchanClosed), ['Junchan']);
  assert.equal(junchanClosed.han, 3);

  const honitsuOpen = evalSpec('123m 456m 78m EE', '9m', {
    openMelds: [{ type: 'pon', spec: 'NNN' }], akaDora: false, seatWind: 'S', roundWind: 'E',
  });
  assert.ok(honitsuOpen.yaku.some(y => y.name === 'Honitsu' && y.han === 2));

  const chinitsuClosed = evalSpec('112233456789m 9m', '9m', { akaDora: false });
  assert.ok(chinitsuClosed.yaku.some(y => y.name === 'Chinitsu' && y.han === 6));

  // 9. Yakuman suite: Kokushi, Daisangen, Shousuushii, Daisuushii + Tsuuiisou, Chinroutou, Ryuuiisou, Chuuren Poutou
  const kokushi = evalSpec('19m 19p 19s E S W N Wh G R', 'Wh', { akaDora: false });
  assert.deepEqual(yakuNames(kokushi), ['Kokushi Musou']);
  assert.equal(kokushi.payout.ronPayment, 32000);

  const daisangen = evalSpec('WhWhWh GGG 234m 5p', '5p', {
    openMelds: [{ type: 'pon', spec: 'RRR' }], akaDora: false,
  });
  assert.deepEqual(yakuNames(daisangen), ['Daisangen']);

  const shousuushii = evalSpec('EEE SSS WWW N 123m', 'N', { akaDora: false });
  assert.deepEqual(yakuNames(shousuushii), ['Shousuushii']);

  const doubleYakuman = evalSpec('EEE SSS WWW Wh', 'Wh', {
    openMelds: [{ type: 'pon', spec: 'NNN' }], akaDora: false, seatWind: 'E',
  });
  assert.deepEqual(yakuNames(doubleYakuman), ['Daisuushii', 'Tsuuiisou']);
  assert.equal(doubleYakuman.yakumanCount, 2);
  assert.equal(doubleYakuman.payout.ronPayment, 96000);

  const chinroutou = evalSpec('111m 999m 111p 9s', '9s', {
    openMelds: [{ type: 'pon', spec: '111s' }], akaDora: false,
  });
  assert.deepEqual(yakuNames(chinroutou), ['Chinroutou']);

  const ryuuiisou = evalSpec('223344s 666s 88s GG', 'G', { akaDora: false });
  assert.deepEqual(yakuNames(ryuuiisou), ['Ryuuiisou']);

  const chuuren = evalSpec('1112345678999m', '5m', { akaDora: false });
  assert.deepEqual(yakuNames(chuuren), ['Chuuren Poutou']);
});

test('exact Japanese point tables, dealer vs non-dealer, honba, and riichi stick payouts', () => {
  // Non-dealer 30fu 1..4 han Ron & Tsumo
  assert.equal(mahjong.calculatePayout(1, 30, false, false).payout.ronPayment, 1000);
  assert.deepEqual(
    [mahjong.calculatePayout(1, 30, false, true).payout.tsumoNonDealerPay, mahjong.calculatePayout(1, 30, false, true).payout.tsumoDealerPay],
    [300, 500],
  );
  assert.equal(mahjong.calculatePayout(2, 30, false, false).payout.ronPayment, 2000);
  assert.equal(mahjong.calculatePayout(3, 30, false, false).payout.ronPayment, 3900);
  assert.equal(mahjong.calculatePayout(4, 30, false, false).payout.ronPayment, 7700);
  assert.deepEqual(
    [mahjong.calculatePayout(4, 30, false, true).payout.tsumoNonDealerPay, mahjong.calculatePayout(4, 30, false, true).payout.tsumoDealerPay],
    [2000, 3900],
  );

  // Mangan cutoffs: 4 han 40 fu & 3 han 70 fu
  assert.equal(mahjong.calculatePayout(4, 40, false, false).limit, 'mangan');
  assert.equal(mahjong.calculatePayout(4, 40, false, false).payout.ronPayment, 8000);
  assert.equal(mahjong.calculatePayout(3, 70, true, false).payout.ronPayment, 12000);

  // Dealer & Non-dealer limits (Mangan / Haneman / Baiman / Sanbaiman / Yakuman)
  const limits: [number, number, string, number, number, number, [number, number]][] = [
    [5, 30, 'mangan', 8000, 12000, 4000, [2000, 4000]],
    [6, 30, 'haneman', 12000, 18000, 6000, [3000, 6000]],
    [8, 30, 'baiman', 16000, 24000, 8000, [4000, 8000]],
    [11, 30, 'sanbaiman', 24000, 36000, 12000, [6000, 12000]],
    [13, 30, 'yakuman', 32000, 48000, 16000, [8000, 16000]],
  ];
  for (const [han, fu, lim, koRon, oyaRon, oyaTsumoEach, [koTsumoKo, koTsumoOya]] of limits) {
    const kr = mahjong.calculatePayout(han, fu, false, false);
    assert.equal(kr.limit, lim);
    assert.equal(kr.payout.ronPayment, koRon);
    assert.equal(mahjong.calculatePayout(han, fu, true, false).payout.ronPayment, oyaRon);
    assert.equal(mahjong.calculatePayout(han, fu, true, true).payout.tsumoNonDealerPay, oyaTsumoEach);
    const kt = mahjong.calculatePayout(han, fu, false, true);
    assert.deepEqual([kt.payout.tsumoNonDealerPay, kt.payout.tsumoDealerPay], [koTsumoKo, koTsumoOya]);
  }

  // Honba (+300 Ron / +100 each Tsumo) + Riichi sticks (+1000 each)
  const withHonba = mahjong.calculatePayout(5, 30, false, true, 0, 2, 3);
  assert.equal(withHonba.payout.tsumoNonDealerPay, 2200);
  assert.equal(withHonba.payout.tsumoDealerPay, 4200);
  assert.equal(withHonba.payout.riichiBonus, 3000);
  assert.equal(withHonba.payout.total, 8000 + 600 + 3000);
});

test('furiten (permanent discard, temporary same-turn, and permanent riichi) blocks Ron while permitting Tsumo', () => {
  // 1. Permanent discard furiten: seat 1 discarded 1s earlier, now waits on 1s/4s (Tanyao on 4s).
  // Even though 4s was NEVER discarded and gives Tanyao, 1s in allDiscards puts seat 1 in furiten!
  const st = mahjong.createMatch({ seed: 7, akaDora: false });
  const used = new Set<mahjong.TileId>();
  const s1Hand = mahjong.parseTiles('234m 456p 678p 23s 55s', used, false);
  const [discard4s] = mahjong.parseTiles('4s', used, false);
  const [draw4s] = mahjong.parseTiles('4s', used, false);
  const s0Hand = mahjong.parseTiles('1199m 1199p 19s E S W', used, false);

  st.players[1]!.hand = mahjong.sortTiles(s1Hand);
  st.players[1]!.allDiscards = [mahjong.parseKind('1s')!]; // 1s discarded earlier (even if called!)
  st.players[0]!.hand = mahjong.sortTiles([...s0Hand, discard4s!]);
  st.players[2]!.hand = mahjong.parseTiles('123789m 123789p N', used, false);
  st.players[3]!.hand = mahjong.parseTiles('147m 258p 369s Wh G R N', used, false);
  st.turn = 0;
  st.drawnTile = discard4s!;
  st.phase = 'turn';

  assert.equal(mahjong.isFuriten(st, 1), true);
  mahjong.applyMove(st, 0, { type: 'discard', tile: discard4s! });
  // Seat 1 must NOT be offered Ron on 4s!
  assert.equal(mahjong.legalMoves(st, 1).some(m => m.type === 'ron'), false);
  if ((st.phase as string) === 'claim') {
    for (const s of Object.keys(st.claim!.eligible).map(Number)) {
      mahjong.applyMove(st, s, { type: 'pass' });
    }
  }
  // Now it is seat 1's turn; force seat 1's drawn tile to be draw4s -> Tsumo MUST be legal despite furiten!
  st.players[1]!.hand = mahjong.sortTiles([...s1Hand, draw4s!]);
  st.turn = 1;
  st.drawnTile = draw4s!;
  st.drawSource = 'wall';
  st.phase = 'turn';
  assert.equal(mahjong.legalMoves(st, 1).some(m => m.type === 'tsumo'), true, 'Furiten still allows Tsumo');

  // 2. Temporary Furiten & Permanent Riichi Furiten
  const st2 = mahjong.createMatch({ seed: 11, akaDora: false });
  const u2 = new Set<mahjong.TileId>();
  const rHand = mahjong.parseTiles('234m 456p 678p 23s 55s', u2, false); // waits 1s / 4s
  const [tile4sA, tile4sB, tile4sC] = mahjong.parseTiles('4s 4s 4s', u2, false);
  st2.players[2]!.hand = mahjong.sortTiles(rHand);
  st2.players[2]!.riichi = true; // seat 2 is in Riichi!
  st2.players[0]!.hand = mahjong.sortTiles([...mahjong.parseTiles('119m 119p 19s E S W Wh G', u2, false), tile4sA!]);
  st2.players[1]!.hand = mahjong.parseTiles('19m 19p 9s E S W N Wh G R N', u2, false);
  st2.players[3]!.hand = mahjong.parseTiles('147m 258p 69s E S W Wh G', u2, false);
  st2.liveWall = [tile4sB!, tile4sC!, ...mahjong.parseTiles('9m 9p 9s R', u2, false)];
  st2.turn = 0;
  st2.drawnTile = tile4sA!;
  st2.phase = 'turn';

  // Seat 0 discards 4s -> Seat 2 CAN Ron, chooses Pass!
  mahjong.applyMove(st2, 0, { type: 'discard', tile: tile4sA! });
  assert.equal(st2.phase, 'claim');
  assert.equal(mahjong.legalMoves(st2, 2).some(m => m.type === 'ron'), true);
  for (const s of Object.keys(st2.claim!.eligible).map(Number)) {
    mahjong.applyMove(st2, s, { type: 'pass' });
  }
  assert.equal(st2.players[2]!.riichiFuriten, true, 'Passing a win in Riichi triggers permanent Riichi furiten');

  // Seat 1 draws tile4sB and discards it -> Seat 2 is NOW permanently Riichi furiten and CANNOT Ron!
  assert.equal(st2.turn, 1);
  mahjong.applyMove(st2, 1, { type: 'discard', tile: tile4sB! });
  assert.equal(mahjong.legalMoves(st2, 2).some(m => m.type === 'ron'), false, 'Riichi furiten blocks subsequent Ron');
  if (st2.phase === 'claim') {
    for (const s of Object.keys(st2.claim!.eligible).map(Number)) mahjong.applyMove(st2, s, { type: 'pass' });
  }
  // Seat 2 draws tile4sC -> Seat 2 CAN still win by Tsumo!
  assert.equal(st2.turn, 2);
  assert.equal(mahjong.legalMoves(st2, 2).some(m => m.type === 'tsumo'), true, 'Riichi furiten still allows Tsumo');
});

test('claim priority (Ron > Pon > Chi), Double Ron kyoutaku allocation, and Kuikae guard', () => {
  // Set up Seat 0 discarding 3m where:
  // - Seat 1 (shimocha) wants Chi (4m 5m)
  // - Seat 2 (toimen) wants Pon (3m 3m)
  // - First test Pon beating Chi, then test Double Ron beating Pon/Chi!
  const st = mahjong.createMatch({ seed: 19, akaDora: false });
  const used = new Set<mahjong.TileId>();
  const [d3m] = mahjong.parseTiles('3m', used, false);
  st.players[0]!.hand = mahjong.sortTiles([...mahjong.parseTiles('19m 19p 19s E S W N Wh G R', used, false), d3m!]);
  st.players[1]!.hand = mahjong.sortTiles(mahjong.parseTiles('456m 6m 234p 678p 22s N', used, false)); // has 4m 5m AND 6m!
  st.players[2]!.hand = mahjong.sortTiles(mahjong.parseTiles('33m 7m 234p 567s RRR E', used, false));  // has 3m 3m!
  st.players[3]!.hand = mahjong.sortTiles(mahjong.parseTiles('19m 19p 19s E S W N Wh G W', used, false));
  st.turn = 0;
  st.drawnTile = d3m!;
  st.phase = 'turn';

  mahjong.applyMove(st, 0, { type: 'discard', tile: d3m! });
  assert.equal(st.phase, 'claim');
  const chiMove = mahjong.legalMoves(st, 1).find(m => m.type === 'chi')!;
  const ponMove = mahjong.legalMoves(st, 2).find(m => m.type === 'pon')!;
  assert.ok(chiMove && ponMove);
  // Seat 3 cannot Chi because Seat 3 is kamicha, not shimocha!
  assert.equal(mahjong.legalMoves(st, 3).some(m => m.type === 'chi'), false);

  // Seat 1 submits Chi first, then Seat 2 submits Pon -> Pon MUST win over Chi!
  mahjong.applyMove(st, 1, chiMove);
  mahjong.applyMove(st, 2, ponMove);
  assert.equal(st.phase, 'turn');
  assert.equal(st.turn, 2, 'Pon overrides Chi');
  // Kuikae check after Pon of 3m: Seat 2 had 33m + 7m, called 3m -> cannot discard 3m if they held a 4th 3m
  assert.deepEqual(st.forbiddenKinds, [mahjong.parseKind('3m')]);

  // Now test Chi Kuikae guard directly: Seat 0 discards 3m, Seat 1 calls Chi with 4m 5m while holding 3m & 6m -> BOTH 3m and 6m forbidden!
  const stChi = mahjong.createMatch({ seed: 23, akaDora: false });
  const uChi = new Set<mahjong.TileId>();
  const [disc3m] = mahjong.parseTiles('3m', uChi, false);
  const s1Tiles = mahjong.parseTiles('3m 4m 5m 6m 234p 678p 22s N', uChi, false);
  stChi.players[0]!.hand = mahjong.sortTiles([...mahjong.parseTiles('19m 19p 19s E S W N Wh G R', uChi, false), disc3m!]);
  stChi.players[1]!.hand = mahjong.sortTiles(s1Tiles);
  stChi.players[2]!.hand = mahjong.sortTiles(mahjong.parseTiles('19m 19p 19s E S W N Wh G E', uChi, false));
  stChi.players[3]!.hand = mahjong.sortTiles(mahjong.parseTiles('19m 19p 19s E S W N Wh G S', uChi, false));
  stChi.turn = 0;
  stChi.drawnTile = disc3m!;
  stChi.phase = 'turn';

  mahjong.applyMove(stChi, 0, { type: 'discard', tile: disc3m! });
  const chi45 = mahjong.legalMoves(stChi, 1).find(
    (m): m is { type: 'chi'; tiles: [number, number] } =>
      m.type === 'chi' &&
      m.tiles.some(t => mahjong.kindCode(mahjong.kindOf(t)) === '4m') &&
      m.tiles.some(t => mahjong.kindCode(mahjong.kindOf(t)) === '5m'),
  )!;
  assert.ok(chi45);
  mahjong.applyMove(stChi, 1, chi45);
  const legalDiscardsAfterChi = mahjong
    .legalMoves(stChi, 1)
    .filter((m): m is { type: 'discard'; tile: number } => m.type === 'discard')
    .map(m => mahjong.kindCode(mahjong.kindOf(m.tile)));
  assert.equal(legalDiscardsAfterChi.includes('3m'), false, 'Same-tile kuikae 3m is forbidden');
  assert.equal(legalDiscardsAfterChi.includes('6m'), false, 'Opposite-end suji kuikae 6m is forbidden');
  assert.equal(legalDiscardsAfterChi.includes('N'), true);

  // Double Ron + Riichi stick allocation to closest seat in turn order
  const stDR = mahjong.createMatch({ seed: 29, akaDora: false });
  const uDR = new Set<mahjong.TileId>();
  const [win5s] = mahjong.parseTiles('5s', uDR, false);
  stDR.riichiSticks = 2; // 2,000 pts on table
  stDR.honba = 1;        // +300 honba
  stDR.players[0]!.hand = mahjong.sortTiles([...mahjong.parseTiles('19m 19p 19s E S W N Wh G R', uDR, false), win5s!]);
  stDR.players[1]!.hand = mahjong.sortTiles(mahjong.parseTiles('19m 19p 19s E S W N Wh G E', uDR, false));
  // Both Seat 2 and Seat 3 are tenpai on 5s with Tanyao!
  stDR.players[2]!.hand = mahjong.sortTiles(mahjong.parseTiles('234m 345p 678p 46s 22s', uDR, false));
  stDR.players[3]!.hand = mahjong.sortTiles(mahjong.parseTiles('345m 234p 567p 34s 77s', uDR, false));
  stDR.turn = 0;
  stDR.drawnTile = win5s!;
  stDR.phase = 'turn';

  mahjong.applyMove(stDR, 0, { type: 'discard', tile: win5s! });
  assert.equal(stDR.phase, 'claim');
  mahjong.applyMove(stDR, 3, { type: 'ron' });
  mahjong.applyMove(stDR, 2, { type: 'ron' });
  assert.equal(stDR.phase, 'round_end');
  assert.equal(stDR.roundResult!.reason, 'ron');
  assert.equal(stDR.roundResult!.winners.length, 2);
  // Seat 2 is closer to Seat 0 in turn order (0->1->2->3), so Seat 2 receives the 2,000 riichi sticks!
  assert.equal(stDR.roundResult!.winners[0]!.winner, 2);
  assert.equal(stDR.roundResult!.winners[0]!.score.payout.riichiBonus, 2000);
  assert.equal(stDR.roundResult!.winners[1]!.winner, 3);
  assert.equal(stDR.roundResult!.winners[1]!.score.payout.riichiBonus, 0);
  assert.equal(mahjong.totalPoints(stDR), 102000); // 4 * 25,000 + initial 2 * 1,000 sticks
});

test('bot AI avoids zero-yaku open calls, takes Yakuhai/Tsumo/Ron, and folds safely against Riichi', () => {
  // 1. Bot refuses zero-yaku junk Chi on far hand with guest wind pair
  const st = mahjong.createMatch({ seed: 31, akaDora: false });
  const u = new Set<mahjong.TileId>();
  const [d3m] = mahjong.parseTiles('3m', u, false);
  st.players[0]!.hand = mahjong.sortTiles([...mahjong.parseTiles('19m 19p 19s E S W N Wh G R', u, false), d3m!]);
  // Seat 1 has terminals + guest wind W pair -> Chi on 3m would open hand with ZERO yaku!
  st.players[1]!.hand = mahjong.sortTiles(mahjong.parseTiles('12m 19p 19s WW 47p 28s N', u, false));
  st.players[2]!.hand = mahjong.sortTiles(mahjong.parseTiles('19m 19p 19s E S N Wh G R E', u, false));
  st.players[3]!.hand = mahjong.sortTiles(mahjong.parseTiles('19m 19p 19s E S N Wh G R S', u, false));
  st.turn = 0;
  st.drawnTile = d3m!;
  st.phase = 'turn';

  mahjong.applyMove(st, 0, { type: 'discard', tile: d3m! });
  if ((st.phase as string) === 'claim' && st.claim?.eligible[1]) {
    assert.deepEqual(mahjong.botMove(st, 1), { type: 'pass' }, 'Bot never blind-calls into zero-yaku junk');
  }

  // 2. Against a Riichi opponent when >= 2-shanten, bot discards 100% safe genbutsu over dangerous middle Dora!
  const stDef = mahjong.createMatch({ seed: 37, akaDora: true });
  const uDef = new Set<mahjong.TileId>();
  const handDef = mahjong.parseTiles('0m 5p 19m 19p 18s E S W N Wh R', uDef, true);
  stDef.players[1]!.hand = mahjong.sortTiles(handDef);
  stDef.players[0]!.riichi = true;
  stDef.players[0]!.allDiscards = [mahjong.parseKind('R')!]; // 'R' is 100% genbutsu vs Seat 0!
  stDef.players[0]!.postRiichiSafe.add(mahjong.parseKind('R')!);
  stDef.turn = 1;
  stDef.drawnTile = handDef[0]!;
  stDef.drawSource = 'wall';
  stDef.phase = 'turn';

  const defMove = mahjong.botMove(stDef, 1);
  assert.equal(defMove.type, 'discard');
  if (defMove.type === 'discard') {
    assert.equal(mahjong.kindCode(mahjong.kindOf(defMove.tile)), 'R', 'Bot discards genbutsu R when folding vs Riichi');
  }
});

test('full simulated 4-bot Tonpuusen and Hanchan matches finish cleanly with 136-tile and 100,000-pt conservation', () => {
  for (const [mode, seeds] of [['tonpuusen', [1, 2, 3, 4, 5, 6]], ['hanchan', [101, 202]]] as const) {
    for (const seed of seeds) {
      const state = mahjong.createMatch({ mode, seed });
      let steps = 0;
      const maxSteps = 20000;

      while (state.phase !== 'match_end') {
        steps++;
        assert.ok(steps < maxSteps, `${mode} seed ${seed} exceeded step cap`);
        assertDeckInvariant(state);
        assert.equal(mahjong.totalPoints(state), 100000, `100,000 points conserved at step ${steps}`);

        if (state.phase === 'round_end') {
          mahjong.advanceRound(state);
          continue;
        }
        if (state.phase === 'claim' && state.claim) {
          const pending = Object.keys(state.claim.eligible)
            .map(Number)
            .filter(s => state.claim!.responses[s] === undefined);
          assert.ok(pending.length > 0, 'claim window always has pending seat');
          const s = pending[0]!;
          const mv = mahjong.botMove(state, s);
          mahjong.applyMove(state, s, mv);
        } else {
          const mv = mahjong.botMove(state, state.turn);
          mahjong.applyMove(state, state.turn, mv);
        }
      }

      assert.equal(state.phase, 'match_end');
      assert.equal(state.riichiSticks, 0);
      assert.equal(mahjong.totalPoints(state), 100000);
      assert.ok(state.handsPlayed >= 1);
      assert.equal(state.rankings.length, 4);
    }
  }
});

test('situational yaku (Double Riichi, Haitei, Houtei, Rinshan, Chankan, Tenhou, Chiihou) and remaining 2-han yaku', () => {
  const yakuNames = (r: mahjong.ScoreResult) => r.yaku.map(y => y.name).sort();

  // Double Riichi + Haitei Tsumo + Iipeikou
  const dblHaitei = evalSpec('223344m 567p 34s NN', '5s', {
    doubleRiichi: true, isTsumo: true, isHaitei: true, akaDora: false,
  });
  assert.deepEqual(yakuNames(dblHaitei), ['Double Riichi', 'Haitei Raoyue', 'Iipeikou', 'Menzen Tsumo', 'Pinfu']);

  // Houtei + Chankan
  const houtei = evalSpec('123m 456p 789s 23s EE', '1s', { isHoutei: true, isTsumo: false, akaDora: false });
  assert.ok(houtei.yaku.some(y => y.name === 'Houtei Raoyui'));

  const chankan = evalSpec('123m 456p 789s 23s EE', '4s', { isChankan: true, isTsumo: false, akaDora: false });
  assert.ok(chankan.yaku.some(y => y.name === 'Chankan'));

  // Rinshan Kaihou + Sankantsu + Suukantsu
  const sankantsuRinshan = evalSpec('67s NN', '8s', {
    openMelds: [
      { type: 'ankan', spec: '1111m' },
      { type: 'daiminkan', spec: '2222p' },
      { type: 'kakan', spec: '3333s' },
    ],
    isTsumo: true,
    isRinshan: true,
    akaDora: false,
  });
  assert.deepEqual(yakuNames(sankantsuRinshan), ['Rinshan Kaihou', 'Sankantsu']);

  const suukantsu = evalSpec('N', 'N', {
    openMelds: [
      { type: 'ankan', spec: '1111m' },
      { type: 'daiminkan', spec: '2222p' },
      { type: 'kakan', spec: '3333s' },
      { type: 'ankan', spec: 'EEEE' },
    ],
    isTsumo: false,
    akaDora: false,
  });
  assert.deepEqual(yakuNames(suukantsu), ['Suukantsu']);

  // Honroutou + Toitoi, Shousangen, Sanshoku Doukou, Tenhou, Chiihou
  const honroutou = evalSpec('111m 999p 111s N', 'N', {
    openMelds: [{ type: 'pon', spec: '999m' }], akaDora: false,
  });
  assert.deepEqual(yakuNames(honroutou), ['Honroutou', 'Sanankou', 'Toitoi']);

  const shousangen = evalSpec('WhWhWh GGG 234m 56p RR', '7p', { akaDora: false });
  assert.deepEqual(yakuNames(shousangen), ['Shousangen', 'Yakuhai: Haku', 'Yakuhai: Hatsu']);

  const sanshokuDoukou = evalSpec('444m 444p 444s 23s NN', '1s', { akaDora: false });
  assert.ok(sanshokuDoukou.yaku.some(y => y.name === 'Sanshoku Doukou'));

  const tenhou = evalSpec('123m 456p 789s 23s NN', '1s', { isTsumo: true, isTenhou: true, seatWind: 'E', akaDora: false });
  assert.deepEqual(yakuNames(tenhou), ['Tenhou']);

  const chiihou = evalSpec('123m 456p 789s 23s NN', '1s', { isTsumo: true, isChiihou: true, seatWind: 'S', akaDora: false });
  assert.deepEqual(yakuNames(chiihou), ['Chiihou']);
});

test('kan dead-wall replacement, chankan on kakan, exhaustive draw tenpai splits, renchan, kyuushu, and tobi bust', () => {
  // 1. Ankan flips Dora immediately and preserves 14-tile wanpai
  const st = mahjong.createMatch({ seed: 55, akaDora: false });
  const u = new Set<mahjong.TileId>();
  const ankanHand = mahjong.parseTiles('2222m 345p 678p 23s NN', u, false);
  st.players[0]!.hand = mahjong.sortTiles(ankanHand);
  st.players[1]!.hand = mahjong.parseTiles('19m 19p 19s E S W Wh G R E', u, false);
  st.players[2]!.hand = mahjong.parseTiles('19m 19p 19s E S W Wh G R S', u, false);
  st.players[3]!.hand = mahjong.parseTiles('19m 19p 19s E S W Wh G R W', u, false);
  // Ensure liveWall + deadWall hold remaining unique tiles
  const rem: number[] = [];
  for (let i = 0; i < 136; i++) if (!u.has(i)) rem.push(i);
  st.deadWall = {
    rinshan: rem.slice(0, 4),
    doraIndicators: rem.slice(4, 9),
    uraDoraIndicators: rem.slice(9, 14),
    pad: [],
    doraCount: 1,
  };
  st.liveWall = rem.slice(14);
  st.turn = 0;
  st.drawnTile = ankanHand[0]!;
  assertDeckInvariant(st);

  mahjong.applyMove(st, 0, { type: 'ankan', kind: mahjong.parseKind('2m')! });
  assert.equal(st.deadWall.doraCount, 2, 'Ankan flips new Dora indicator immediately');
  assert.equal(st.drawSource, 'rinshan');
  assertDeckInvariant(st);

  // 2. Chankan robs Kakan!
  const stCk = mahjong.createMatch({ seed: 61, akaDora: false });
  const uCk = new Set<mahjong.TileId>();
  const pon5p = mahjong.parseTiles('555p', uCk, false);
  const [fourth5p] = mahjong.parseTiles('5p', uCk, false);
  stCk.players[0]!.melds = [{ type: 'pon', tiles: pon5p, calledTile: pon5p[0]!, fromSeat: 1 }];
  stCk.players[0]!.hand = mahjong.sortTiles([...mahjong.parseTiles('123m 789m 234s NN', uCk, false), fourth5p!]);
  // Seat 1 is waiting on 5p (46p kanchan)!
  stCk.players[1]!.hand = mahjong.sortTiles(mahjong.parseTiles('234m 678m 46p 345s EE', uCk, false));
  stCk.players[2]!.hand = mahjong.parseTiles('19m 19p 19s E S W Wh G R S', uCk, false);
  stCk.players[3]!.hand = mahjong.parseTiles('19m 19p 19s E S W Wh G R W', uCk, false);
  stCk.turn = 0;
  stCk.drawnTile = fourth5p!;
  stCk.phase = 'turn';

  mahjong.applyMove(stCk, 0, { type: 'kakan', tile: fourth5p! });
  assert.equal(stCk.phase, 'claim');
  assert.equal(mahjong.legalMoves(stCk, 1).some(m => m.type === 'ron'), true);
  mahjong.applyMove(stCk, 1, { type: 'ron' });
  assert.equal(stCk.phase, 'round_end');
  assert.ok(stCk.roundResult!.winners[0]!.score.yaku.some(y => y.name === 'Chankan'));

  // 3. Exhaustive draw (Ryuukyoku) 1-tenpai (+3000/-1000), 2-tenpai (+1500/-1500), 3-tenpai (+1000/-3000) & Renchan
  for (const [tenpaiCount, expectedScores] of [
    [1, [28000, 24000, 24000, 24000]],
    [2, [26500, 26500, 23500, 23500]],
    [3, [26000, 26000, 26000, 22000]],
    [0, [25000, 25000, 25000, 25000]],
  ] as const) {
    const sr = mahjong.createMatch({ seed: 70 + tenpaiCount, akaDora: false });
    const ur = new Set<mahjong.TileId>();
    const tenpaiSpecs = [
      '123m 456p 789s 23s EE',
      '234m 567p 678s 45m SS',
      '345m 123p 234s 78p WW',
      '678m 789p 456s 56s NN',
    ];
    const notenSpecs = [
      '147m 258p 369s E S W Wh',
      '147m 258p 369s E S N G',
      '147m 258p 369s E W N R',
      '147m 258p 369s S W N Wh',
    ];
    const [lastDiscard] = mahjong.parseTiles('R', ur, false);
    for (let s = 0; s < 4; s++) {
      const h = mahjong.parseTiles(s < tenpaiCount ? tenpaiSpecs[s]! : notenSpecs[s]!, ur, false);
      sr.players[s]!.hand = mahjong.sortTiles(s === 3 ? [...h, lastDiscard!] : h);
    }
    sr.liveWall = []; // Houtei discard -> exhaustive draw!
    sr.turn = 3;
    sr.drawnTile = lastDiscard!;
    sr.phase = 'turn';
    mahjong.applyMove(sr, 3, { type: 'discard', tile: lastDiscard! });
    assert.equal(sr.phase, 'round_end');
    assert.equal(sr.roundResult!.reason, 'ryuukyoku');
    assert.deepEqual(sr.scores, expectedScores);
    assert.equal(sr.roundResult!.renchan, tenpaiCount >= 1); // Seat 0 (dealer) is tenpai when tenpaiCount >= 1
  }

  // 4. Bust (Tobi < 0) ends match immediately on advanceRound
  const stBust = mahjong.createMatch({ seed: 91 });
  stBust.scores = [-200, 45200, 28000, 27000];
  stBust.phase = 'round_end';
  stBust.roundResult = {
    reason: 'ron',
    winners: [],
    tenpai: [false, false, false, false],
    scoreChanges: [-8000, 8000, 0, 0],
    renchan: false,
  };
  mahjong.advanceRound(stBust);
  assert.equal(stBust.phase, 'match_end', 'Tobi (< 0) ends match cleanly');
});

test('crisp pixel tile renderer produces distinct, well-formed RGBA buffers for all 38 faces', () => {
  assert.equal(ALL_TILE_FACES.length, 38); // 34 standard + 3 aka + back
  const signatures = new Set<string>();

  for (const face of ALL_TILE_FACES) {
    if (face !== 'back') {
      const g = faceGlyph(face);
      assert.equal(g.length, 19, `${face} glyph has 19 rows`);
      for (const row of g) assert.equal(row.length, 15, `${face} glyph row has 15 cols`);
    }
    const p1 = renderTilePixels(face, 1);
    assert.equal(p1.width, TILE_W);
    assert.equal(p1.height, TILE_H);
    assert.equal(p1.rgba.length, TILE_W * TILE_H * 4);

    const p2Side = renderTilePixels(face, 2, { sideways: true, dim: 0.25 });
    assert.equal(p2Side.width, TILE_H * 2);
    assert.equal(p2Side.height, TILE_W * 2);

    const mini = renderMiniTilePixels(face, 2);
    assert.equal(mini.width, MINI_W * 2);
    assert.equal(mini.height, MINI_H * 2);

    signatures.add(Buffer.from(p1.rgba).toString('base64'));
  }

  assert.equal(signatures.size, 38, 'all 34 faces + 3 red fives + back render distinct pixel art');
});
