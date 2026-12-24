import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mahjong, type MahjongClientCmd, type MahjongMatchView } from '@bb/shared';
import {
  LESSON1_DORA_DEMOS,
  LESSON_TITLES,
  TOTAL_TUTORIAL_LESSONS,
  YAKU_VISUAL_GUIDE,
  clickTutorialAction,
  clickTutorialHandTile,
  createTutorialState,
  describeDoraIndicator,
  doraKindsFromIndicators,
  evalYakuExample,
  evaluateTenpaiWait,
  kindPlainName,
  nextTutorialLesson,
  parseYakuExampleTiles,
  pickTutorialDoraDemo,
  prevTutorialLesson,
  resetTutorialLesson,
  setTutorialLesson,
  tileCornerBadge,
  tilePlainName,
} from '../client/src/mahjong-tutorial.ts';

test('plain-English tile names and next-Dora wraparound helpers', () => {
  assert.equal(kindPlainName(0), '1 Character');
  assert.equal(kindPlainName(4), '5 Characters');
  assert.equal(kindPlainName(9), '1 Dot');
  assert.equal(kindPlainName(13), '5 Dots');
  assert.equal(kindPlainName(18), '1 Bamboo');
  assert.equal(kindPlainName(22), '5 Bamboo');
  assert.equal(kindPlainName(27), 'East Wind');
  assert.equal(kindPlainName(28), 'South Wind');
  assert.equal(kindPlainName(29), 'West Wind');
  assert.equal(kindPlainName(30), 'North Wind');
  assert.equal(kindPlainName(31), 'White Dragon');
  assert.equal(kindPlainName(32), 'Green Dragon');
  assert.equal(kindPlainName(33), 'Red Dragon');

  // Red 5s (copy 0: ids 16, 52, 88) vs regular 5s (copy 1: ids 17, 53, 89)
  assert.equal(tilePlainName(88), '5 Bamboo · Red Dora');
  assert.equal(tilePlainName(89), '5 Bamboo');

  // Indicator 4s -> Dora is 5s (kind 22)
  const ind4s = mahjong.parseTiles('4s')[0]!;
  const doraKinds = doraKindsFromIndicators([ind4s]);
  assert.equal(doraKinds.has(22), true);
  assert.equal(tilePlainName(89, doraKinds), '5 Bamboo · Dora');
  assert.equal(tilePlainName(88, doraKinds), '5 Bamboo · Red Dora + Dora');

  // Wraparound checks across suits, winds, and dragons
  assert.equal(describeDoraIndicator('3m').doraCode, '4m');
  assert.equal(describeDoraIndicator('3m').doraName, '4 Characters');
  assert.equal(describeDoraIndicator('9m').doraCode, '1m');
  assert.equal(describeDoraIndicator('9p').doraCode, '1p');
  assert.equal(describeDoraIndicator('9p').doraName, '1 Dot');
  assert.equal(describeDoraIndicator('9s').doraCode, '1s');
  assert.equal(describeDoraIndicator('E').doraName, 'South Wind');
  assert.equal(describeDoraIndicator('N').doraName, 'East Wind');
  assert.equal(describeDoraIndicator('Wh').doraName, 'Green Dragon');
  assert.equal(describeDoraIndicator('G').doraName, 'Red Dragon');
  assert.equal(describeDoraIndicator('R').doraName, 'White Dragon');
});

test('Tenpai wait Yaku check distinguishes winning waits from No Yaku traps', () => {
  // 1. Open Chanta-broken / 0-yaku hand: 123m (open Chi) + 234p 567p 78s 99m -> waiting on 6s (No Yaku!) and 9s (No Yaku!)
  const used1 = new Set<mahjong.TileId>();
  const chi123m = mahjong.parseTiles('123m', used1);
  const closedOpen = mahjong.parseTiles('234p 567p 78s 99m', used1);
  const openMeld: mahjong.Meld = { type: 'chi', tiles: chi123m, calledTile: chi123m[0]!, fromSeat: 3 };
  const ind1m = mahjong.parseTiles('1m', used1); // Dora = 2m (in hand, still 0 Yaku!)

  const wait6s = evaluateTenpaiWait(closedOpen, [openMeld], mahjong.parseKind('6s')!, {
    seatWind: 'S',
    roundWind: 'E',
    riichi: false,
    doraIndicators: ind1m,
  });
  assert.equal(wait6s.ronValid, false, 'Dora without Yaku cannot Ron');
  assert.equal(wait6s.tsumoValid, false, 'Open hand without Yaku cannot Tsumo either');

  // 2. Closed hand with terminals & Yakuhai pair (no Pinfu, no Tanyao): 123m 789p 234s 67s EE
  // Without Riichi, Ron on 5s/8s has No Yaku, while Menzen Tsumo gives 1 Han! With Riichi, Ron is valid!
  const used2 = new Set<mahjong.TileId>();
  const closedMenzen = mahjong.parseTiles('123m 789p 234s 67s EE', used2);
  const k5s = mahjong.parseKind('5s')!;
  const noRiichi = evaluateTenpaiWait(closedMenzen, [], k5s, {
    seatWind: 'S',
    roundWind: 'E',
    riichi: false,
    doraIndicators: [],
  });
  assert.equal(noRiichi.ronValid, false);
  assert.equal(noRiichi.tsumoValid, true);
  assert.equal(noRiichi.tsumoHan, 1);

  const withRiichi = evaluateTenpaiWait(closedMenzen, [], k5s, {
    seatWind: 'S',
    roundWind: 'E',
    riichi: true,
    doraIndicators: [],
  });
  assert.equal(withRiichi.ronValid, true);
  assert.equal(withRiichi.ronHan, 1);
});

test('all 5 tutorial lessons, navigation, wrong-click hints, and engine-verified completion flows', () => {
  const st = createTutorialState();
  assert.equal(st.lesson, 1);
  assert.equal(TOTAL_TUTORIAL_LESSONS, 5);
  assert.equal( Object.keys(LESSON_TITLES).length, 5);

  // Lesson 1: Dora explorer cycling
  for (const code of LESSON1_DORA_DEMOS) {
    pickTutorialDoraDemo(st, code);
    assert.equal(st.doraDemo, code);
    const d = describeDoraIndicator(st.doraDemo);
    assert.notEqual(d.doraKind, d.indicatorKind);
  }

  // Navigation Back / Next bounds
  prevTutorialLesson(st);
  assert.equal(st.lesson, 1, 'Back at lesson 1 stays at 1');
  nextTutorialLesson(st);
  assert.equal(st.lesson, 2);

  // Lesson 2: 14 tiles -> wrong clicks give specific hints; stray North Wind reaches Tenpai on 3s & 6s
  assert.equal(st.l2Hand.length, 14);
  const setTile = st.l2Hand.find(id => mahjong.kindOf(id) === 0)!; // 1m
  const waitTile = st.l2Hand.find(id => mahjong.kindOf(id) === 21)!; // 4s
  const pairTile = st.l2Hand.find(id => mahjong.kindOf(id) === 25)!; // 8s

  assert.equal(clickTutorialHandTile(st, setTile), false);
  assert.equal(st.l2FeedbackTone, 'hint');
  assert.match(st.l2Feedback, /set/i);

  assert.equal(clickTutorialHandTile(st, waitTile), false);
  assert.equal(st.l2FeedbackTone, 'hint');
  assert.match(st.l2Feedback, /3 Bamboo and 6 Bamboo/i);

  assert.equal(clickTutorialHandTile(st, pairTile), false);
  assert.equal(st.l2FeedbackTone, 'hint');
  assert.match(st.l2Feedback, /pair/i);
  assert.equal(st.l2Hand.length, 14, 'wrong clicks never discard a tile');

  // Right click: stray North Wind
  assert.equal(clickTutorialHandTile(st, st.l2StrayId), true);
  assert.equal(st.l2Hand.length, 13);
  assert.equal(st.l2Discarded, st.l2StrayId);
  assert.equal(st.l2FeedbackTone, 'ok');
  assert.deepEqual(st.l2Waits.map(mahjong.kindCode), ['3s', '6s']);

  // Reset Lesson 2 restores 14 tiles
  resetTutorialLesson(st);
  assert.equal(st.l2Hand.length, 14);
  assert.equal(st.l2Discarded, null);

  // Lesson 3: Pon Red Dragon -> Yakuhai -> discard West Wind -> Tenpai on 5s & 8s
  nextTutorialLesson(st);
  assert.equal(st.lesson, 3);
  assert.equal(st.l3Step, 'claim_pon');
  assert.equal(st.l3Hand.length, 13);

  // Clicking hand tile or Pass before Pon gives gentle hint
  assert.equal(clickTutorialHandTile(st, st.l3StrayId), false);
  assert.equal(st.l3FeedbackTone, 'hint');
  assert.equal(clickTutorialAction(st, 'pass'), false);
  assert.equal(st.l3FeedbackTone, 'hint');
  assert.equal(st.l3Step, 'claim_pon');

  // Click Pon
  assert.equal(clickTutorialAction(st, 'pon'), true);
  assert.equal(st.l3Step, 'discard_stray');
  assert.equal(st.l3Melds.length, 1);
  assert.equal(st.l3Hand.length, 11);

  // Wrong discard after Pon
  const nonStray3 = st.l3Hand.find(id => id !== st.l3StrayId)!;
  assert.equal(clickTutorialHandTile(st, nonStray3), false);
  assert.equal(st.l3FeedbackTone, 'hint');

  // Right discard: West Wind
  assert.equal(clickTutorialHandTile(st, st.l3StrayId), true);
  assert.equal(st.l3Step, 'done');
  assert.equal(st.l3Hand.length, 10);
  assert.deepEqual(st.l3Waits.map(mahjong.kindCode), ['5s', '8s']);

  // Verify every Lesson 3 wait actually scores Yakuhai: Chun!
  for (const wk of st.l3Waits) {
    const ev = evaluateTenpaiWait(st.l3Hand, st.l3Melds, wk, {
      seatWind: 'S',
      roundWind: 'E',
      riichi: false,
      doraIndicators: [],
    });
    assert.equal(ev.ronValid, true);
    assert.equal(ev.ronHan, 1);
  }

  // Lesson 4: Riichi -> discard gold 9m -> Ron! on 5s -> 5 Han Mangan breakdown
  nextTutorialLesson(st);
  assert.equal(st.lesson, 4);
  assert.equal(st.l4Step, 'arm_riichi');

  // Clicking hand tile before Riichi prompts to click Riichi first
  assert.equal(clickTutorialHandTile(st, st.l4RiichiDiscardId), false);
  assert.equal(st.l4FeedbackTone, 'hint');

  // Arm Riichi
  assert.equal(clickTutorialAction(st, 'riichi'), true);
  assert.equal(st.l4Step, 'discard_riichi');

  // Wrong tile while Riichi armed
  const nonRiichi4 = st.l4Hand.find(id => id !== st.l4RiichiDiscardId)!;
  assert.equal(clickTutorialHandTile(st, nonRiichi4), false);
  assert.equal(st.l4FeedbackTone, 'hint');

  // Discard gold 9m
  assert.equal(clickTutorialHandTile(st, st.l4RiichiDiscardId), true);
  assert.equal(st.l4Step, 'call_ron');
  assert.deepEqual(st.l4Waits.map(mahjong.kindCode), ['2s', '5s']);

  // Call Ron!
  assert.equal(clickTutorialAction(st, 'ron'), true);
  assert.equal(st.l4Step, 'won');
  assert.ok(st.l4Score && st.l4Score.valid);
  assert.equal(st.l4Score.han, 5);
  assert.equal(st.l4Score.limit, 'mangan');
  assert.equal(st.l4Score.payout.total, 8000);
  const yakuNames = st.l4Score.yaku.map(y => y.name);
  assert.ok(yakuNames.includes('Riichi'));
  assert.ok(yakuNames.includes('Tanyao'));
  assert.ok(yakuNames.includes('Pinfu'));
  assert.equal(st.l4Score.dora, 1);
  assert.equal(st.l4Score.akaDora, 1);

  // Lesson 5 navigation
  nextTutorialLesson(st);
  assert.equal(st.lesson, 5);
  nextTutorialLesson(st);
  assert.equal(st.lesson, 5, 'Next at lesson 5 stays at 5');
  setTutorialLesson(st, 1);
  assert.equal(st.lesson, 1);
});

test('every Yaku Visual Guide example hand is a legal 14-tile win scoring its exact Yaku', () => {
  assert.ok(YAKU_VISUAL_GUIDE.length >= 4);
  const essentials = YAKU_VISUAL_GUIDE[0]!;
  assert.equal(essentials.essential, true);
  const essentialYaku = essentials.items.map(i => i.expectYaku);
  assert.deepEqual(essentialYaku, ['Riichi', 'Tanyao', 'Yakuhai: Chun', 'Pinfu', 'Menzen Tsumo']);

  for (const grp of YAKU_VISUAL_GUIDE) {
    for (const entry of grp.items) {
      const { closedPre, melds, winTile } = parseYakuExampleTiles(entry);
      assert.equal(
        closedPre.length + melds.length * 3,
        13,
        `${entry.name} has 13 pre-win tiles`,
      );
      assert.ok(winTile >= 0 && winTile < 136);
      const score = evalYakuExample(entry);
      assert.equal(score.valid, true, `${entry.name} example hand must be a valid win`);
      assert.ok(
        score.yaku.some(y => y.name === entry.expectYaku),
        `${entry.name} expected ${entry.expectYaku}, got ${score.yaku.map(y => y.name).join(', ')}`,
      );
    }
  }
});

test('MahjongWindow hover highlights without DOM teardown, and No Call / Auto Win obey safety rules', async () => {
  // Minimal DOM stand-in matching test/ui-win.test.ts
  class FakeNode {
    parentNode: FakeNode | null = null;
    kids: FakeNode[] = [];
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.kids.indexOf(this);
        if (i >= 0) this.parentNode.kids.splice(i, 1);
        this.parentNode = null;
      }
    }
    contains(n: unknown): boolean {
      for (let x = n as FakeNode | null; x; x = x.parentNode) if (x === this) return true;
      return false;
    }
  }
  class FakeText extends FakeNode {
    constructor(readonly text: string) {
      super();
    }
  }
  class FakeEl extends FakeNode {
    hidden = false;
    disabled = false;
    private txt = '';
    onclick: ((e?: unknown) => void) | null = null;
    width = 0;
    height = 0;
    type = '';
    title = '';
    style: Record<string, string> = {};
    dataset: Record<string, string> = {};
    attrs: Record<string, string> = {};
    private cls = new Set<string>();
    private fns = new Map<string, Set<EventListener>>();
    constructor(readonly tagName: string) {
      super();
    }
    get textContent(): string {
      if (this.kids.length === 0) return this.txt;
      return this.kids
        .map(k => (k instanceof FakeText ? k.text : k instanceof FakeEl ? k.textContent : ''))
        .join('');
    }
    set textContent(v: string) {
      this.kids = [];
      this.txt = v;
    }
    get parentElement(): FakeEl | null {
      return this.parentNode instanceof FakeEl ? this.parentNode : null;
    }
    get className() {
      return [...this.cls].join(' ');
    }
    set className(v: string) {
      this.cls = new Set(v.split(/\s+/).filter(Boolean));
    }
    classList = {
      add: (...c: string[]) => {
        for (const x of c) if (x) this.cls.add(x);
      },
      remove: (...c: string[]) => {
        for (const x of c) this.cls.delete(x);
      },
      contains: (c: string) => this.cls.has(c),
      toggle: (c: string, force?: boolean) => {
        const on = force !== undefined ? force : !this.cls.has(c);
        if (on) this.cls.add(c);
        else this.cls.delete(c);
        return on;
      },
    };
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    }
    getContext() {
      return {
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
        drawImage() {},
      };
    }
    private put(n: FakeNode | string, at: number) {
      const k = typeof n === 'string' ? new FakeText(n) : n;
      k.remove();
      k.parentNode = this;
      this.kids.splice(at, 0, k);
      return k;
    }
    append(...ns: (FakeNode | string)[]) {
      for (const n of ns) this.put(n, this.kids.length);
    }
    prepend(...ns: (FakeNode | string)[]) {
      ns.forEach((n, i) => this.put(n, i));
    }
    appendChild(n: FakeNode) {
      return this.put(n, this.kids.length);
    }
    replaceChildren(...ns: (FakeNode | string)[]) {
      for (const k of [...this.kids]) k.parentNode = null;
      this.kids = [];
      this.txt = '';
      this.append(...ns);
    }
    addEventListener(type: string, fn: EventListener) {
      const s = this.fns.get(type) ?? new Set();
      s.add(fn);
      this.fns.set(type, s);
    }
    removeEventListener(type: string, fn: EventListener) {
      this.fns.get(type)?.delete(fn);
    }
    fire(type: string, e: object = {}) {
      for (const fn of [...(this.fns.get(type) ?? [])]) fn(e as Event);
    }
  }

  const findAll = (root: FakeNode, pred: (e: FakeEl) => boolean): FakeEl[] => {
    const out: FakeEl[] = [];
    const walk = (n: FakeNode) => {
      if (n instanceof FakeEl && pred(n)) out.push(n);
      for (const k of n.kids) walk(k);
    };
    walk(root);
    return out;
  };

  const body = new FakeEl('body');
  Object.assign(globalThis, {
    window: {
      addEventListener: body.addEventListener.bind(body),
      removeEventListener: body.removeEventListener.bind(body),
    },
    matchMedia: () => ({ matches: true }),
    document: {
      body,
      activeElement: null,
      querySelectorAll: () => [],
      createElement: (tag: string) => new FakeEl(tag),
      addEventListener: body.addEventListener.bind(body),
      removeEventListener: body.removeEventListener.bind(body),
    },
  });

  const { rootScope } = await import('../client/src/core/scope.ts');
  const { frame } = await import('../client/src/ui/win.ts');
  frame.adopt = () => () => {};
  frame.shown = () => {};
  frame.hid = () => {};
  const { MahjongWindow } = await import('../client/src/mahjong-ui.ts');

  const sent: MahjongClientCmd[] = [];
  const scope = rootScope(
    {
      clock: {
        every: () => ({ stop() {} }),
        after: () => ({ stop() {} }),
      },
    },
    'mjtest',
  );

  const win = new MahjongWindow(
    {
      send: cmd => sent.push(cmd),
      myHandle: () => 'alice',
    },
    scope,
  );
  win.openLobby();

  // Build a match snapshot where Alice (seat 0) holds Red 5s (id 88) and two opponents discarded plain 5s (ids 89, 90)
  const used = new Set<mahjong.TileId>([88, 89, 90]);
  const restHand = mahjong.parseTiles('123m 456p 789p 23s EE', used);
  const myHand = mahjong.sortTiles([...restHand, 88]);
  const [ind3m] = mahjong.parseTiles('3m', used);

  const baseMatch: MahjongMatchView = {
    matchId: 'm1',
    lobbyId: 'l1',
    tableKind: 'cpu',
    mode: 'tonpuusen',
    rated: false,
    seats: [
      { handle: 'alice', name: 'Alice', isBot: false },
      { handle: null, name: 'Bot South', isBot: true },
      { handle: null, name: 'Bot West', isBot: true },
      { handle: null, name: 'Bot North', isBot: true },
    ],
    mySeat: 0,
    roundWind: 'E',
    roundNumber: 0,
    dealer: 0,
    honba: 0,
    riichiSticks: 0,
    scores: [25000, 25000, 25000, 25000],
    handsPlayed: 0,
    phase: 'turn',
    turn: 0,
    wallRemaining: 50,
    doraIndicators: [ind3m!],
    doraTotalSlots: 5,
    players: [
      { hand: myHand, handCount: 14, drawnTile: 88, hasDraw: true, melds: [], river: [], riichi: false, doubleRiichi: false, waits: [], furiten: false },
      { handCount: 13, hasDraw: false, melds: [], river: [{ tile: 89, riichi: false, tsumogiri: false, called: false }], riichi: false, doubleRiichi: false },
      { handCount: 13, hasDraw: false, melds: [], river: [], riichi: false, doubleRiichi: false },
      { handCount: 13, hasDraw: false, melds: [], river: [{ tile: 90, riichi: false, tsumogiri: true, called: false }], riichi: false, doubleRiichi: false },
    ],
    claimTile: null,
    legalMoves: myHand.map(t => ({ type: 'discard' as const, tile: t })),
    deadlineMs: 20000,
    totalMs: 20000,
    serverNowMs: 1000,
    roundResult: null,
    rankings: [0, 1, 2, 3],
  };

  win.heard({ match: baseMatch });

  const tileBtnsBefore = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-tile-btn'));
  assert.equal(tileBtnsBefore.length, 14);
  const red5Btn = tileBtnsBefore.find(b => b.title === '5 Bamboo · Red Dora')!;
  assert.ok(red5Btn, 'Red 5s button has plain-English title');

  // Fire pointerenter on Red 5s: readout updates & river 5s tiles light up WITHOUT recreating hand buttons!
  red5Btn.fire('pointerenter');
  const tileBtnsAfter = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-tile-btn'));
  assert.equal(tileBtnsAfter[0], tileBtnsBefore[0], 'zero full-DOM re-render on pointerenter');

  const readoutName = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-readout-name'))[0]!;
  assert.equal(readoutName.textContent, '5 Bamboo · Red Dora');

  const highlighted = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-match-hl'));
  assert.equal(highlighted.length, 2, 'both matching 5 Bamboo tiles in opponent rivers get .mj-match-hl');

  // Toggle "No Call" ON
  const noCallPill = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-toggle-pill') && e.textContent === 'No Call')[0]!;
  sent.length = 0;
  noCallPill.onclick?.();

  // Push a Pon-only claim window -> No Call auto-sends pass!
  win.heard({
    match: {
      ...baseMatch,
      phase: 'claim',
      turn: 1,
      wallRemaining: 49,
      claimTile: { tile: 89, fromSeat: 1, source: 'discard' },
      legalMoves: [{ type: 'pon', tiles: [myHand[0]!, myHand[1]!] }, { type: 'pass' }],
    },
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { op: 'move', matchId: 'm1', move: { type: 'pass' } });

  // Push a claim window that includes RON -> No Call MUST NOT skip Ron!
  sent.length = 0;
  win.heard({
    match: {
      ...baseMatch,
      phase: 'claim',
      turn: 2,
      wallRemaining: 48,
      claimTile: { tile: 90, fromSeat: 2, source: 'discard' },
      legalMoves: [{ type: 'ron' }, { type: 'pon', tiles: [myHand[0]!, myHand[1]!] }, { type: 'pass' }],
    },
  });
  assert.equal(sent.length, 0, 'No Call never skips Ron');

  // Toggle "Auto Win" ON while Ron is available -> immediately claims Ron!
  const autoWinPill = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-toggle-pill') && e.textContent === 'Auto Win')[0]!;
  autoWinPill.onclick?.();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { op: 'move', matchId: 'm1', move: { type: 'ron' } });

  // Verify corner index badges render on hand and river tiles
  const idxBadges = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-tidx'));
  assert.ok(idxBadges.length >= 16, `expected .mj-tidx badges on hand + river + dora tiles, got ${idxBadges.length}`);
  assert.ok(idxBadges.some(b => b.classList.contains('aka') && b.textContent === '5'), 'Red 5s shows red-five corner badge');

  // Verify HD full-stage layout hooks: .mj-top-bar, .mj-dora-corner, .mj-my-bar, no .mj-nav/.mj-ticker in play, floating .mj-call-dock
  assert.equal(findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-top-bar')).length, 1, 'slim .mj-top-bar rendered');
  assert.equal(findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-dora-corner')).length, 1, '.mj-dora-corner box rendered');
  assert.equal(findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-my-bar')).length, 1, 'compact 2-row .mj-my-bar rendered');
  assert.equal(findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-nav')).length, 0, '.mj-nav hidden during active play');
  assert.equal(findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-ticker')).length, 0, '.mj-ticker removed during active play');
  assert.equal(findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-call-dock')).length, 1, 'floating .mj-call-dock rendered during claim/ron');
  const hdCanvases = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-tile-hd'));
  assert.ok(hdCanvases.length >= 16, `expected HD tile canvases across hand/rivers/dora, got ${hdCanvases.length}`);

  // Verify mahjongTileHD caching, dimensions (95x130 / 130x95 sideways), and stub-context guard
  const { HD_TILE_H, HD_TILE_W, mahjongTileHD } = await import('../client/src/mahjong-tile-hd.ts');
  assert.equal(HD_TILE_W, 95);
  assert.equal(HD_TILE_H, 130);
  const a1 = mahjongTileHD('5m');
  const a2 = mahjongTileHD('5m');
  assert.equal(a1, a2, 'mahjongTileHD caches upright tiles');
  assert.equal(a1.width, 95);
  assert.equal(a1.height, 130);
  assert.equal(a1.classList.contains('mj-tile-hd'), true);
  const side = mahjongTileHD('5m', { sideways: true, highlight: 'gold' });
  assert.notEqual(side, a1, 'different opts produce distinct cached canvas');
  assert.equal(side.width, 130);
  assert.equal(side.height, 95);
  assert.equal(side.classList.contains('sideways'), true);
  const back = mahjongTileHD('back');
  assert.equal(back.width, 95);
  assert.equal(back.height, 130);

  // Verify persistent .mj-fx-layer renders cut-ins for pon / riichi / ron and survives subsequent heard() renders
  const fxLayer = findAll(win.el as unknown as FakeNode, e => e.classList.contains('mj-fx-layer'))[0]!;
  assert.ok(fxLayer, '.mj-fx-layer exists inside MahjongWindow root');

  win.heard({
    match: {
      ...baseMatch,
      lastEvent: { seq: 10, seat: 1, kind: 'pon', tile: 89, fromSeat: 0 },
    },
  });
  let cutin = findAll(fxLayer, e => e.classList.contains('mj-cutin'))[0]!;
  assert.ok(cutin && cutin.classList.contains('tone-pon'), 'PON event renders .mj-cutin.tone-pon in .mj-fx-layer');

  // Subsequent heard() without a newer event MUST NOT wipe the active cut-in!
  win.heard({
    match: {
      ...baseMatch,
      wallRemaining: 47,
      lastEvent: { seq: 10, seat: 1, kind: 'pon', tile: 89, fromSeat: 0 },
    },
  });
  const cutinAfter = findAll(fxLayer, e => e.classList.contains('mj-cutin'))[0]!;
  assert.equal(cutinAfter, cutin, 'active cut-in inside .mj-fx-layer survives subsequent heard() renders');

  win.heard({
    match: {
      ...baseMatch,
      lastEvent: { seq: 11, seat: 2, kind: 'riichi', tile: 90 },
    },
  });
  cutin = findAll(fxLayer, e => e.classList.contains('mj-cutin'))[0]!;
  assert.ok(cutin && cutin.classList.contains('tone-riichi'), 'RIICHI event renders .mj-cutin.tone-riichi');

  win.heard({
    match: {
      ...baseMatch,
      phase: 'round_end',
      lastEvent: { seq: 12, seat: 0, kind: 'ron', tile: 89, fromSeat: 1 },
    },
  });
  cutin = findAll(fxLayer, e => e.classList.contains('mj-cutin'))[0]!;
  assert.ok(cutin && cutin.classList.contains('tone-win'), 'RON event renders .mj-cutin.tone-win');

  win.destroy();
  scope.end();
});

test('tileCornerBadge covers all 34 kinds, 3 red fives, and returns null for back', () => {
  assert.equal(tileCornerBadge('back'), null);
  for (let n = 1; n <= 9; n++) {
    assert.deepEqual(tileCornerBadge(`${n}m` as mahjong.TileCode), { label: String(n), suit: 'm' });
    assert.deepEqual(tileCornerBadge(`${n}p` as mahjong.TileCode), { label: String(n), suit: 'p' });
    assert.deepEqual(tileCornerBadge(`${n}s` as mahjong.TileCode), { label: String(n), suit: 's' });
  }
  assert.deepEqual(tileCornerBadge('0m'), { label: '5', suit: 'm', aka: true });
  assert.deepEqual(tileCornerBadge('0p'), { label: '5', suit: 'p', aka: true });
  assert.deepEqual(tileCornerBadge('0s'), { label: '5', suit: 's', aka: true });
  assert.deepEqual(tileCornerBadge('E'), { label: 'E', suit: 'w' });
  assert.deepEqual(tileCornerBadge('S'), { label: 'S', suit: 'w' });
  assert.deepEqual(tileCornerBadge('W'), { label: 'W', suit: 'w' });
  assert.deepEqual(tileCornerBadge('N'), { label: 'N', suit: 'w' });
  assert.deepEqual(tileCornerBadge('Wh'), { label: 'Wh', suit: 'dw' });
  assert.deepEqual(tileCornerBadge('G'), { label: 'G', suit: 'dg' });
  assert.deepEqual(tileCornerBadge('R'), { label: 'R', suit: 'dr' });
});
