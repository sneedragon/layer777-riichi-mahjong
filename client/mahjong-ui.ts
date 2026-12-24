// Reusable Stage 2 Win Riichi Mahjong client UI (#1610).
// Strictly zero WorldScene / Phaser coupling so both Layer 777 and the standalone mahjong.sevensevenseven.net
// web app can mount this exact window over any MahjongClientTransport.
import {
  mahjong,
  type MahjongActionEvent,
  type MahjongClientCmd,
  type MahjongEloRow,
  type MahjongLobbySummary,
  type MahjongMatchView,
  type MahjongMode,
  type MahjongServerPush,
  type MahjongTableKind,
} from '@bb/shared';
import type { Scope } from './core/scope.ts';
import type { TileRenderOpts } from './mahjongtiles.ts';
import {
  YAKU_VISUAL_GUIDE,
  createTutorialState,
  doraKindsFromIndicators,
  evaluateTenpaiWait,
  kindPlainName,
  renderTutorialView,
  renderYakuExampleStrip,
  scopeIndexedTileById,
  scopeIndexedTileByKind,
  scopeTileHDCanvas,
  setTutorialLesson,
  tilePlainName,
  type LessonNumber,
  type TutorialState,
} from './mahjong-tutorial.ts';
import { sfx } from './sfx.ts';
import { t } from './texts.ts';
import { btn, el } from './ui/kit.ts';
import { Win } from './ui/win.ts';

type MahjongMove = mahjong.MahjongMove;
type Meld = mahjong.Meld;
type TileId = mahjong.TileId;
type TileKind = mahjong.TileKind;
type Wind = mahjong.Wind;

export interface MahjongClientTransport {
  send: (cmd: MahjongClientCmd) => void;
  myHandle: () => string;
}

const WIND_NAMES: Record<Wind, string> = {
  E: 'East',
  S: 'South',
  W: 'West',
  N: 'North',
};

function formatLimit(limit: mahjong.LimitName): string {
  switch (limit) {
    case 'mangan': return 'Mangan';
    case 'haneman': return 'Haneman';
    case 'baiman': return 'Baiman';
    case 'sanbaiman': return 'Sanbaiman';
    case 'yakuman': return 'Yakuman';
    case 'double_yakuman': return 'Double Yakuman';
    case 'triple_yakuman': return 'Triple Yakuman';
    default: return '';
  }
}

interface LastDiscardRef {
  matchId: string;
  handsPlayed: number;
  seat: number;
  index: number;
}

interface SeatBadgeState {
  label: string;
  tone: 'discard' | 'riichi' | 'chi' | 'pon' | 'kan' | 'win';
  tile?: TileId;
  until: number;
}

interface CutinOpts {
  tone: 'round' | 'chi' | 'pon' | 'kan' | 'riichi' | 'win' | 'draw';
  label: string;
  sub: string;
  tile?: TileId;
  stick?: boolean;
  durationMs: number;
}

const COMPASS_ARROWS = ['↓', '→', '↑', '←'] as const;

export class MahjongWindow extends Win {
  i = -1;
  private bodyEl!: HTMLElement;
  private fxLayerEl: HTMLElement | null = null;
  private fxScope: Scope | null = null;
  private feltEl: HTMLElement | null = null;
  private renderScope: Scope | null = null;
  private waitsScope: Scope | null = null;
  private waitsHostEl: HTMLElement | null = null;
  private lastWaitsSig = '';
  private timerFillEl: HTMLElement | null = null;
  private timerSecEl: HTMLElement | null = null;
  private readoutNameEl: HTMLElement | null = null;
  private readoutCountEl: HTMLElement | null = null;
  private tableTileEls: HTMLElement[] = [];
  private handBtnEls = new Map<TileId, HTMLButtonElement>();
  private seatBadgeEls = new Map<number, HTMLElement>();

  private lastEventSeq = 0;
  private seatBadges = new Map<number, SeatBadgeState>();
  private freshDiscardKey = '';
  private lastFeedText = '';
  private feltFlashUntil = 0;

  private tab: 'play' | 'lobbies' | 'tutorial' | 'top' | 'yaku' = 'lobbies';
  private prevTab: 'play' | 'lobbies' | 'tutorial' | 'top' = 'lobbies';
  private tutorialState: TutorialState = createTutorialState(1);
  private lobbies: MahjongLobbySummary[] = [];
  private activeLobbyId: string | null = null;
  private match: MahjongMatchView | null = null;
  private topRows: MahjongEloRow[] = [];
  private myEloRow: MahjongEloRow | null = null;
  private focusStationId: number | undefined;
  private focusKind: MahjongTableKind | undefined;

  private localDeadlineAt = 0;
  private localTotalMs = 20_000;
  private riichiArmed = false;
  private hoverTile: TileId | null = null;
  private pendingCallSub: 'chi' | 'kan' | null = null;
  private lastDiscard: LastDiscardRef | null = null;
  private autoPassCalls = false;
  private autoWin = false;
  private lastAutoActKey = '';
  private notice = '';

  constructor(private transport: MahjongClientTransport, parent?: Scope) {
    let self: MahjongWindow | undefined;
    super(
      {
        cls: 'win mjwin',
        title: () => (self ? self.winTitle() : t('mahjong.title', 'Riichi Mahjong')),
        tools: false,
      },
      parent,
    );
    self = this;
  }

  private winTitle(): string {
    if (this.tab === 'tutorial') {
      return `${t('mahjong.title', 'Riichi Mahjong')} · Tutorial (${this.tutorialState.lesson}/5)`;
    }
    if (this.tab === 'yaku') return t('mahjong.yaku.title', 'Riichi Mahjong · Yaku Guide');
    if (this.tab === 'top') return t('mahjong.top.title', 'Riichi Mahjong · Leaderboard');
    if (this.tab === 'play' && this.match) {
      const rw = WIND_NAMES[this.match.roundWind];
      const rn = this.match.roundNumber + 1;
      const tag = this.match.mySeat < 0
        ? t('mahjong.spectate.tag', 'Spectating')
        : this.match.rated
          ? t('mahjong.rated.tag', 'Rated')
          : t('mahjong.casual.tag', 'Casual');
      return `${t('mahjong.title', 'Riichi Mahjong')} · ${rw} ${rn} (${tag})`;
    }
    return t('mahjong.title', 'Riichi Mahjong');
  }

  hasActiveMatch(): boolean {
    return !!this.match && this.match.phase !== 'match_end' && this.match.mySeat >= 0;
  }

  show(i = -1): void {
    this.i = i;
    this.openLobby();
  }

  close(): void {
    this.closeWin();
  }

  reply(): void {}

  openStation(stationId: number, tableKind: MahjongTableKind): void {
    this.focusStationId = stationId;
    this.focusKind = tableKind;
    this.notice = '';
    if (this.match && this.match.stationId === stationId && this.match.phase !== 'match_end') {
      this.tab = 'play';
    } else {
      this.tab = 'lobbies';
    }
    this.openWin();
    this.transport.send({ op: 'sync', stationId });
  }

  openLobby(): void {
    this.tab = this.match && this.match.phase !== 'match_end' ? 'play' : 'lobbies';
    this.openWin();
    this.transport.send({ op: 'sync' });
  }

  openTutorial(lesson?: LessonNumber): void {
    if (lesson !== undefined) setTutorialLesson(this.tutorialState, lesson);
    if (this.tab !== 'yaku' && this.tab !== 'tutorial') this.prevTab = this.tab;
    this.tab = 'tutorial';
    if (!this.open) this.openWin();
    else this.render();
  }

  openYaku(): void {
    this.prevTab = this.tab === 'yaku' ? 'lobbies' : this.tab;
    this.tab = 'yaku';
    if (!this.open) this.openWin();
    else this.render();
  }

  private clearAutoToggles(): void {
    this.autoPassCalls = false;
    this.autoWin = false;
    this.lastAutoActKey = '';
  }

  private clearMatchFx(): void {
    this.fxScope?.end();
    this.fxScope = null;
    this.fxLayerEl?.replaceChildren();
    this.seatBadges.clear();
    this.seatBadgeEls.clear();
    this.freshDiscardKey = '';
    this.lastFeedText = '';
    this.feltFlashUntil = 0;
  }

  private playCutin(opts: CutinOpts): void {
    if (!this.fxLayerEl) return;
    this.fxScope?.end();
    const fx = (this.fxScope = this.life.child('fx'));
    this.fxLayerEl.replaceChildren();

    const wrap = el(fx, 'div', `mj-cutin tone-${opts.tone}`, '', this.fxLayerEl);
    const ribbon = el(fx, 'div', 'mj-cutin-ribbon', '', wrap);
    const copy = el(fx, 'div', 'mj-cutin-copy', '', ribbon);
    el(fx, 'div', 'mj-cutin-label', opts.label, copy);
    el(fx, 'div', 'mj-cutin-sub', opts.sub, copy);
    if (opts.stick) {
      const stick = el(fx, 'div', 'mj-cutin-stick', '', ribbon);
      el(fx, 'span', 'mj-cutin-stick-dot', '', stick);
      el(fx, 'span', 'mj-cutin-stick-txt', '1,000', stick);
    }
    if (opts.tile !== undefined) {
      const tbox = el(fx, 'div', 'mj-cutin-tile', '', ribbon);
      tbox.append(scopeIndexedTileById(fx, opts.tile, 3, { highlight: 'gold' }));
    }

    this.run?.after(opts.durationMs, () => {
      if (this.fxScope === fx) {
        fx.end();
        this.fxScope = null;
        this.fxLayerEl?.replaceChildren();
      }
    });
  }

  private inferFallbackEvent(prev: MahjongMatchView | null, next: MahjongMatchView): MahjongActionEvent | null {
    if (!prev) return null;
    if (prev.handsPlayed !== next.handsPlayed) {
      return { seq: 0, seat: next.dealer, kind: 'round_start' };
    }
    if (next.phase === 'round_end' && prev.phase !== 'round_end' && next.roundResult) {
      const rr = next.roundResult;
      if (rr.reason === 'ron') {
        const w = rr.winners[0];
        return {
          seq: 0,
          seat: w?.winner ?? next.turn,
          kind: 'ron',
          tile: w?.winTile,
          fromSeat: w?.fromSeat,
        };
      }
      if (rr.reason === 'tsumo') {
        const w = rr.winners[0];
        return {
          seq: 0,
          seat: w?.winner ?? next.turn,
          kind: 'tsumo',
          tile: w?.winTile,
          fromSeat: w?.winner ?? next.turn,
        };
      }
      return { seq: 0, seat: next.turn, kind: 'ryuukyoku' };
    }
    for (let s = 0; s < 4; s++) {
      const nm = next.players[s]!.melds;
      const pm = prev.players[s]!.melds;
      if (nm.length > pm.length) {
        const added = nm[nm.length - 1]!;
        const kind: MahjongActionEvent['kind'] =
          added.type === 'chi' ? 'chi' : added.type === 'pon' ? 'pon' : 'kan';
        return {
          seq: 0,
          seat: s,
          kind,
          tile: added.calledTile ?? added.tiles[0],
          fromSeat: added.fromSeat,
        };
      }
    }
    for (let s = 0; s < 4; s++) {
      if (next.players[s]!.riichi && !prev.players[s]!.riichi) {
        const riv = next.players[s]!.river;
        return {
          seq: 0,
          seat: s,
          kind: next.players[s]!.doubleRiichi ? 'double_riichi' : 'riichi',
          tile: riv[riv.length - 1]?.tile,
        };
      }
    }
    for (let s = 0; s < 4; s++) {
      const nr = next.players[s]!.river;
      const pr = prev.players[s]!.river;
      if (nr.length > pr.length) {
        return {
          seq: 0,
          seat: s,
          kind: 'discard',
          tile: nr[nr.length - 1]!.tile,
        };
      }
    }
    return null;
  }

  private processMatchEvent(prev: MahjongMatchView | null, next: MahjongMatchView | null): void {
    if (!next) {
      this.lastEventSeq = 0;
      this.clearMatchFx();
      return;
    }
    if (prev?.matchId !== next.matchId) {
      this.lastEventSeq = 0;
      this.clearMatchFx();
    }

    let ev: MahjongActionEvent | null = null;
    if (next.lastEvent) {
      if (next.lastEvent.seq > this.lastEventSeq) {
        ev = next.lastEvent;
        this.lastEventSeq = next.lastEvent.seq;
      }
    } else {
      ev = this.inferFallbackEvent(prev, next);
    }
    if (!ev) return;

    const now = performance.now();
    const doraKinds = doraKindsFromIndicators(next.doraIndicators);
    const who = next.seats[ev.seat]?.name || `Seat ${ev.seat + 1}`;
    const wind = WIND_NAMES[mahjong.seatWindOf(next.dealer, ev.seat)];
    const tName = ev.tile !== undefined ? tilePlainName(ev.tile, doraKinds, true) : '';

    if (ev.kind === 'round_start') {
      this.seatBadges.clear();
      this.freshDiscardKey = '';
      const subParts = [`${WIND_NAMES[next.roundWind]} ${next.roundNumber + 1}`];
      if (next.honba > 0) subParts.push(`Honba ${next.honba}`);
      else if (next.riichiSticks > 0) subParts.push(`${next.riichiSticks} Riichi`);
      this.lastFeedText = `Round start: ${subParts.join(' · ')}`;
      this.playCutin({
        tone: 'round',
        label: `${WIND_NAMES[next.roundWind].toUpperCase()} ${next.roundNumber + 1}`,
        sub: next.honba > 0 ? `Honba ${next.honba}` : (next.riichiSticks > 0 ? `${next.riichiSticks} Riichi stick${next.riichiSticks > 1 ? 's' : ''}` : 'Hand Begin'),
        durationMs: 950,
      });
      return;
    }

    if (ev.kind === 'chi' || ev.kind === 'pon' || ev.kind === 'kan') {
      sfx('mjCall');
      const label = ev.kind === 'chi' ? 'CHII!' : ev.kind === 'pon' ? 'PON!' : 'KAN!';
      const verb = ev.kind === 'chi' ? 'Chii' : ev.kind === 'pon' ? 'Pon' : 'Kan';
      this.seatBadges.set(ev.seat, { label, tone: ev.kind, tile: ev.tile, until: now + 2400 });
      this.lastFeedText = `Last: ${who} called ${verb}${tName ? ` on ${tName}` : ''}`;
      this.playCutin({
        tone: ev.kind,
        label,
        sub: `${who} (${wind})`,
        tile: ev.tile,
        durationMs: 1050,
      });
      return;
    }

    if (ev.kind === 'riichi' || ev.kind === 'double_riichi') {
      sfx('mjRiichi');
      const isDouble = ev.kind === 'double_riichi';
      const label = isDouble ? 'DOUBLE RIICHI!' : 'RIICHI!';
      this.seatBadges.set(ev.seat, {
        label: isDouble ? 'W-RIICHI!' : 'RIICHI!',
        tone: 'riichi',
        tile: ev.tile,
        until: now + 2400,
      });
      const rLen = next.players[ev.seat]?.river.length ?? 0;
      if (rLen > 0) this.freshDiscardKey = `${next.matchId}:${next.handsPlayed}:${ev.seat}:${rLen - 1}`;
      this.feltFlashUntil = now + 1250;
      this.lastFeedText = `Last: ${who} declared ${isDouble ? 'Double Riichi' : 'Riichi'}!`;
      this.playCutin({
        tone: 'riichi',
        label,
        sub: `${who} (${wind}) · 1,000 pts`,
        tile: ev.tile,
        stick: true,
        durationMs: 1250,
      });
      return;
    }

    if (ev.kind === 'ron' || ev.kind === 'tsumo') {
      sfx('mjWin');
      const label = ev.kind === 'ron' ? 'RON!' : 'TSUMO!';
      const winTile = ev.tile ?? next.roundResult?.winners[0]?.winTile;
      this.seatBadges.set(ev.seat, { label, tone: 'win', tile: winTile, until: now + 2600 });
      this.lastFeedText = `Last: ${who} won by ${ev.kind === 'ron' ? 'Ron' : 'Tsumo'}!`;
      this.playCutin({
        tone: 'win',
        label,
        sub: `${who} (${wind})`,
        tile: winTile,
        durationMs: 1300,
      });
      return;
    }

    if (ev.kind === 'ryuukyoku') {
      sfx('mjDraw');
      this.lastFeedText = 'Last: Exhaustive draw (Ryuukyoku)';
      this.playCutin({
        tone: 'draw',
        label: 'DRAW',
        sub: 'Exhaustive Draw · Ryuukyoku',
        durationMs: 1050,
      });
      return;
    }

    if (ev.kind === 'discard') {
      sfx('mjTile');
      const rLen = next.players[ev.seat]?.river.length ?? 0;
      if (rLen > 0) {
        this.freshDiscardKey = `${next.matchId}:${next.handsPlayed}:${ev.seat}:${rLen - 1}`;
      }
      this.seatBadges.set(ev.seat, { label: 'Discarded', tone: 'discard', tile: ev.tile, until: now + 2400 });
      this.lastFeedText = `Last: ${who} discarded ${tName || 'a tile'}`;
    }
  }

  private updateLastDiscard(prev: MahjongMatchView | null, next: MahjongMatchView | null): void {
    if (!next || next.phase === 'match_end') {
      this.lastDiscard = null;
      return;
    }
    if (next.phase === 'claim' && next.claimTile?.source === 'discard') {
      const seat = next.claimTile.fromSeat;
      const rLen = next.players[seat]?.river.length ?? 0;
      if (rLen > 0) {
        this.lastDiscard = {
          matchId: next.matchId,
          handsPlayed: next.handsPlayed,
          seat,
          index: rLen - 1,
        };
        return;
      }
    }

    if (
      this.lastDiscard &&
      (this.lastDiscard.matchId !== next.matchId || this.lastDiscard.handsPlayed !== next.handsPlayed)
    ) {
      this.lastDiscard = null;
    }

    if (prev && prev.matchId === next.matchId && prev.handsPlayed === next.handsPlayed) {
      for (let step = 1; step <= 4; step++) {
        const s = (next.turn + 4 - step) % 4;
        const nRiv = next.players[s]!.river;
        const pRiv = prev.players[s]!.river;
        if (nRiv.length > pRiv.length) {
          const lastRt = nRiv[nRiv.length - 1]!;
          this.lastDiscard = lastRt.called
            ? null
            : { matchId: next.matchId, handsPlayed: next.handsPlayed, seat: s, index: nRiv.length - 1 };
          return;
        }
      }
    }

    if (this.lastDiscard) {
      const rt = next.players[this.lastDiscard.seat]?.river[this.lastDiscard.index];
      if (!rt || rt.called) this.lastDiscard = null;
      return;
    }

    // Fallback for initial mid-hand sync: check seat immediately preceding current turn when a wall tile was drawn.
    if (next.players[next.turn]?.hasDraw || next.phase === 'round_end') {
      for (let step = 1; step <= 4; step++) {
        const s = (next.turn + 4 - step) % 4;
        const riv = next.players[s]!.river;
        if (riv.length > 0) {
          const idx = riv.length - 1;
          if (!riv[idx]!.called) {
            this.lastDiscard = { matchId: next.matchId, handsPlayed: next.handsPlayed, seat: s, index: idx };
          }
          break;
        }
      }
    }
  }

  private maybeRunAutoActions(): boolean {
    const m = this.match;
    if (!m || m.mySeat < 0 || (m.phase !== 'turn' && m.phase !== 'claim')) return false;
    const legal = m.legalMoves;
    if (legal.length === 0) return false;

    const stateKey = `${m.matchId}:${m.handsPlayed}:${m.phase}:${m.turn}:${m.wallRemaining}:${m.claimTile?.fromSeat ?? -1}:${m.claimTile?.tile ?? -1}`;
    if (this.lastAutoActKey === stateKey) return false;

    if (this.autoWin) {
      const winMove = legal.find(mv => mv.type === 'tsumo' || mv.type === 'ron');
      if (winMove) {
        this.lastAutoActKey = stateKey;
        this.pendingCallSub = null;
        this.riichiArmed = false;
        this.transport.send({ op: 'move', matchId: m.matchId, move: winMove });
        return true;
      }
    }

    if (this.autoPassCalls && m.phase === 'claim') {
      const passMove = legal.find(mv => mv.type === 'pass');
      const onlyCallMoves =
        !!passMove &&
        legal.some(mv => mv.type !== 'pass') &&
        legal.every(
          mv => mv.type === 'pass' || mv.type === 'chi' || mv.type === 'pon' || mv.type === 'daiminkan',
        );
      if (passMove && onlyCallMoves) {
        this.lastAutoActKey = stateKey;
        this.pendingCallSub = null;
        this.transport.send({ op: 'move', matchId: m.matchId, move: passMove });
        return true;
      }
    }

    return false;
  }

  heard(push: MahjongServerPush): void {
    if (push.lobbies) this.lobbies = push.lobbies;
    if (push.activeLobbyId !== undefined) this.activeLobbyId = push.activeLobbyId;
    if (push.top) this.topRows = push.top;
    if (push.me !== undefined) this.myEloRow = push.me;

    if (push.error) {
      this.notice = this.humanError(push.error);
    } else {
      this.notice = '';
    }

    if (push.match !== undefined) {
      const prevMatch = this.match;
      const wasMatchId = prevMatch?.matchId;
      const wasTurn = prevMatch?.turn;
      const wasPhase = prevMatch?.phase;
      this.match = push.match;
      this.updateLastDiscard(prevMatch, this.match);
      this.processMatchEvent(prevMatch, this.match);

      if (this.match) {
        if (this.match.matchId !== wasMatchId || this.match.phase === 'match_end') {
          this.clearAutoToggles();
        }
        const leftMs = Math.max(0, this.match.deadlineMs - this.match.serverNowMs);
        this.localDeadlineAt = performance.now() + leftMs;
        this.localTotalMs = Math.max(1000, this.match.totalMs);
        if (this.match.matchId !== wasMatchId || this.match.turn !== wasTurn || this.match.phase !== wasPhase) {
          this.riichiArmed = false;
          this.pendingCallSub = null;
          this.hoverTile = null;
        }
        if (this.tab !== 'yaku' && this.tab !== 'top' && this.tab !== 'tutorial') {
          this.tab = 'play';
        }
        this.maybeRunAutoActions();
      } else {
        this.clearAutoToggles();
        if (this.tab === 'play') {
          this.tab = 'lobbies';
        }
      }
    }

    if (this.open) this.render();
  }

  private humanError(code: string): string {
    switch (code) {
      case 'need_4_humans': return t('mahjong.err.need4', 'Rated games need 4 human players seated.');
      case 'full': return t('mahjong.err.full', 'All seats at that table are taken.');
      case 'already_in_match': return t('mahjong.err.busy', "You're already in an active Mahjong match.");
      case 'in_progress': return t('mahjong.err.inprog', 'That table already has a match running.');
      case 'illegal_move': return t('mahjong.err.move', "That tile or call isn't legal right now.");
      default: return t('mahjong.err.generic', "Couldn't complete that action.");
    }
  }

  protected build(): void {
    this.bodyEl = el(this.life, 'div', 'mj-body', '', this.el);
    this.fxLayerEl = el(this.life, 'div', 'mj-fx-layer', '', this.el);
  }

  protected opened(run: Scope): void {
    run.every({ ms: 150 }, () => this.tickTimer(), { hidden: 'pause', name: 'mjclock' });
    this.render();
  }

  protected closed(): void {
    this.renderScope?.end();
    this.renderScope = null;
    this.clearMatchFx();
    this.feltEl = null;
    this.waitsScope = null;
    this.waitsHostEl = null;
    this.lastWaitsSig = '';
    this.timerFillEl = null;
    this.timerSecEl = null;
    this.readoutNameEl = null;
    this.readoutCountEl = null;
    this.tableTileEls = [];
    this.handBtnEls.clear();
    this.hoverTile = null;
    this.pendingCallSub = null;
  }

  protected override escape(): boolean {
    if (this.tab === 'yaku' || this.tab === 'tutorial') {
      this.tab = this.match ? 'play' : (this.prevTab === 'tutorial' ? 'lobbies' : this.prevTab);
      this.render();
      return true;
    }
    if (this.riichiArmed || this.pendingCallSub) {
      this.riichiArmed = false;
      this.pendingCallSub = null;
      this.render();
      return true;
    }
    return false;
  }

  protected override words(): void {
    if (this.open) this.render();
  }

  private tickTimer(): void {
    const now = performance.now();
    if (this.feltEl) {
      this.feltEl.classList.toggle('riichi-pulse', now < this.feltFlashUntil);
    }
    for (const [seatIdx, badge] of [...this.seatBadges.entries()]) {
      if (now >= badge.until) {
        this.seatBadges.delete(seatIdx);
        const node = this.seatBadgeEls.get(seatIdx);
        if (node) {
          node.remove();
          this.seatBadgeEls.delete(seatIdx);
        }
      }
    }
    if (!this.timerFillEl || !this.timerSecEl || !this.match) return;
    if (this.match.phase === 'match_end') {
      this.timerFillEl.style.width = '0%';
      this.timerSecEl.textContent = '0s';
      return;
    }
    const remMs = Math.max(0, this.localDeadlineAt - now);
    const pct = Math.max(0, Math.min(100, (remMs / this.localTotalMs) * 100));
    this.timerFillEl.style.width = `${pct.toFixed(1)}%`;
    this.timerFillEl.classList.toggle('low', remMs <= 5000);
    this.timerSecEl.textContent = `${Math.ceil(remMs / 1000)}s`;
  }

  private startCpuPracticeFromTutorial(): void {
    this.tab = 'lobbies';
    this.focusKind = 'cpu';
    const me = this.transport.myHandle().toLowerCase();
    const waitingCpu = this.lobbies.find(l => l.tableKind === 'cpu' && l.status === 'waiting');
    if (waitingCpu) {
      this.focusStationId = waitingCpu.stationId;
      const isMine = waitingCpu.seats.some(s => !s.isBot && s.handle && s.handle.toLowerCase() === me);
      if (!isMine) {
        this.transport.send({ op: 'join', lobbyId: waitingCpu.lobbyId });
      }
      this.transport.send({ op: 'start', lobbyId: waitingCpu.lobbyId, fillBots: true });
    } else {
      const anyCpu = this.lobbies.find(l => l.tableKind === 'cpu');
      if (anyCpu) this.focusStationId = anyCpu.stationId;
      this.transport.send({ op: 'create', tableKind: 'cpu' });
    }
    this.render();
  }

  private render(): void {
    this.renderScope?.end();
    const own = (this.renderScope = this.life.child('view'));
    this.bodyEl.replaceChildren();
    this.feltEl = null;
    this.waitsScope = null;
    this.waitsHostEl = null;
    this.lastWaitsSig = '';
    this.timerFillEl = null;
    this.timerSecEl = null;
    this.readoutNameEl = null;
    this.readoutCountEl = null;
    this.tableTileEls = [];
    this.handBtnEls.clear();
    this.seatBadgeEls.clear();

    this.el.classList.toggle('mj-playing', this.tab === 'play' && !!this.match);
    this.h2.textContent = this.winTitle();
    if (!(this.tab === 'play' && this.match)) {
      this.renderNav(own);
    }

    if (this.notice) {
      el(own, 'div', 'mj-notice', this.notice, this.bodyEl);
    }

    if (this.tab === 'tutorial') {
      renderTutorialView(own, this.bodyEl, this.tutorialState, {
        onChange: () => this.render(),
        onStartCpuPractice: () => this.startCpuPracticeFromTutorial(),
        onSfx: name => sfx(name),
      });
      return;
    }
    if (this.tab === 'yaku') {
      this.renderYakuSheet(own);
      return;
    }
    if (this.tab === 'top') {
      this.renderLeaderboard(own);
      return;
    }
    if (this.tab === 'play' && this.match) {
      this.renderMatch(own, this.match);
      this.tickTimer();
      return;
    }
    this.renderLobbies(own);
  }

  private renderNav(own: Scope): void {
    const nav = el(own, 'div', 'mj-nav', '', this.bodyEl);
    const tabs = el(own, 'div', 'mj-tabs', '', nav);

    if (this.match) {
      const label = this.match.mySeat >= 0
        ? t('mahjong.tab.table', 'Active Table')
        : t('mahjong.tab.watch', 'Spectating');
      tabs.append(
        btn(
          own,
          label,
          () => {
            sfx('tab');
            this.tab = 'play';
            this.render();
          },
          this.tab === 'play' ? 'mj-tab on' : 'mj-tab',
        ),
      );
    }

    tabs.append(
      btn(
        own,
        t('mahjong.tab.lobbies', 'Tables & Lobbies'),
        () => {
          sfx('tab');
          this.tab = 'lobbies';
          this.transport.send({ op: 'sync' });
          this.render();
        },
        this.tab === 'lobbies' ? 'mj-tab on' : 'mj-tab',
      ),
      btn(
        own,
        'Tutorial',
        () => {
          sfx('tab');
          if (this.tab !== 'yaku' && this.tab !== 'tutorial') this.prevTab = this.tab;
          this.tab = 'tutorial';
          this.render();
        },
        this.tab === 'tutorial' ? 'mj-tab on' : 'mj-tab',
      ),
      btn(
        own,
        t('mahjong.tab.top', 'Leaderboard'),
        () => {
          sfx('tab');
          this.tab = 'top';
          this.transport.send({ op: 'top' });
          this.render();
        },
        this.tab === 'top' ? 'mj-tab on' : 'mj-tab',
      ),
      btn(
        own,
        t('mahjong.tab.rules', 'Rules'),
        () => {
          sfx('tab');
          if (this.tab !== 'yaku' && this.tab !== 'tutorial') this.prevTab = this.tab;
          this.tab = this.tab === 'yaku' ? (this.match ? 'play' : 'lobbies') : 'yaku';
          this.render();
        },
        this.tab === 'yaku' ? 'mj-tab on' : 'mj-tab',
      ),
    );

    const right = el(own, 'div', 'mj-nav-right', '', nav);
    if (this.myEloRow) {
      el(own, 'span', 'mj-pill', `Elo ${this.myEloRow.elo}`, right);
    }
  }

  // ==========================================================================
  // 1. Lobbies View (+ Prominent Learn / Refresher Banner)
  // ==========================================================================
  private renderLobbies(own: Scope): void {
    // Prominent Learn / Refresher banner right at the top of Lobbies
    const learnBanner = el(own, 'div', 'mj-learn-banner', '', this.bodyEl);
    const learnCopy = el(own, 'div', 'mj-learn-copy', '', learnBanner);
    el(own, 'span', 'mj-learn-title', 'New to Riichi Mahjong or rusty on Yaku?', learnCopy);
    el(
      own,
      'span',
      'mj-learn-sub',
      'Walk through tiles, Dora, Pon calls, Riichi, and Furiten in 5 quick hands-on steps.',
      learnCopy,
    );
    learnBanner.append(
      btn(
        own,
        'Learn / Refresher',
        () => {
          sfx('click');
          this.openTutorial();
        },
        'mj-btn jade',
      ),
    );

    const me = this.transport.myHandle().toLowerCase();
    const sorted = [...this.lobbies].sort((a, b) => {
      if (this.focusStationId !== undefined) {
        if (a.stationId === this.focusStationId) return -1;
        if (b.stationId === this.focusStationId) return 1;
      }
      if (this.focusKind !== undefined && a.tableKind !== b.tableKind) {
        return a.tableKind === this.focusKind ? -1 : 1;
      }
      return a.tableKind === 'rated' && b.tableKind !== 'rated' ? -1 : 1;
    });

    const grid = el(own, 'div', 'mj-lobby-grid', '', this.bodyEl);
    for (const lob of sorted) {
      const isMine = lob.seats.some(s => !s.isBot && s.handle && s.handle.toLowerCase() === me);
      const card = el(
        own,
        'div',
        isMine || lob.lobbyId === this.activeLobbyId || lob.stationId === this.focusStationId ? 'mj-card active' : 'mj-card',
        '',
        grid,
      );

      const head = el(own, 'div', 'mj-card-head', '', card);
      el(own, 'span', 'mj-card-title', lob.title, head);
      el(
        own,
        'span',
        lob.tableKind === 'rated' ? 'mj-pill' : 'mj-pill casual',
        lob.tableKind === 'rated'
          ? t('mahjong.lobby.rated', '4P Rated · Elo + Uma')
          : t('mahjong.lobby.cpu', '1–3P + CPU · Casual'),
        head,
      );

      // Mode row (Tonpuusen / Hanchan)
      const modeRow = el(own, 'div', 'mj-mode-row', '', card);
      el(
        own,
        'span',
        'mj-seat-elo',
        lob.status === 'playing'
          ? `${t('mahjong.lobby.live', 'Live')} · ${lob.roundLabel ?? 'E1'}`
          : lob.mode === 'hanchan'
            ? t('mahjong.mode.hanchan.desc', 'East + South rounds')
            : t('mahjong.mode.tonpuu.desc', 'East round only'),
        modeRow,
      );

      const seg = el(own, 'div', 'mj-seg', '', modeRow);
      for (const [mKey, mLabel] of [
        ['tonpuusen', t('mahjong.mode.tonpuu', 'Tonpuusen')],
        ['hanchan', t('mahjong.mode.hanchan', 'Hanchan')],
      ] as const) {
        const b = btn(
          own,
          mLabel,
          () => {
            if (lob.status !== 'waiting' || !isMine) return;
            sfx('click');
            this.transport.send({ op: 'mode', lobbyId: lob.lobbyId, mode: mKey as MahjongMode });
          },
          lob.mode === mKey ? 'on' : '',
        );
        if (lob.status !== 'waiting' || !isMine) b.disabled = true;
        seg.append(b);
      }

      // 4 Seat slots
      const seatsGrid = el(own, 'div', 'mj-seats-grid', '', card);
      const windChars: readonly Wind[] = ['E', 'S', 'W', 'N'];
      for (let i = 0; i < 4; i++) {
        const s = lob.seats[i]!;
        const seatMine = !s.isBot && !!s.handle && s.handle.toLowerCase() === me;
        const slot = el(own, 'div', seatMine ? 'mj-seat-slot mine' : 'mj-seat-slot', '', seatsGrid);
        const left = el(own, 'div', 'mj-seat-left', '', slot);
        el(own, 'span', i === 0 ? 'mj-wind-tag east' : 'mj-wind-tag', windChars[i]!, left);
        const whoLabel = s.isBot
          ? s.name || 'MJ-CPU'
          : s.handle
            ? s.name || s.handle
            : t('mahjong.seat.open', 'Open');
        el(own, 'span', 'mj-seat-who', whoLabel, left);

        if (s.elo !== undefined && !s.isBot && s.handle) {
          el(own, 'span', 'mj-seat-elo', String(s.elo), slot);
        } else if (lob.status === 'waiting' && !s.isBot && !s.handle) {
          slot.append(
            btn(
              own,
              t('mahjong.seat.sit', 'Sit'),
              () => {
                sfx('click');
                this.transport.send({ op: 'join', lobbyId: lob.lobbyId, seat: i });
              },
              'mj-btn',
            ),
          );
        } else if (s.isBot) {
          el(own, 'span', 'mj-seat-elo', 'CRT', slot);
        }
      }

      // Card footer actions
      const foot = el(own, 'div', 'mj-card-foot', '', card);
      const humanCount = lob.seats.filter(s => !s.isBot && !!s.handle).length;
      if (lob.status === 'playing' && lob.matchId) {
        el(own, 'span', 'mj-seat-elo', t('mahjong.lobby.inplay', 'Match in progress'), foot);
        foot.append(
          btn(
            own,
            isMine ? t('mahjong.lobby.rejoin', 'Open table') : t('mahjong.lobby.watch', 'Spectate'),
            () => {
              sfx('click');
              if (isMine) {
                this.tab = 'play';
                this.transport.send({ op: 'sync', matchId: lob.matchId! });
              } else {
                this.transport.send({ op: 'watch', matchId: lob.matchId! });
              }
            },
            'mj-btn primary',
          ),
        );
      } else {
        el(
          own,
          'span',
          'mj-seat-elo',
          lob.tableKind === 'rated'
            ? `${humanCount}/4 ${t('mahjong.lobby.seated', 'seated · 0 stars')}`
            : `${humanCount}/3 ${t('mahjong.lobby.humans', 'humans + CPU')}`,
          foot,
        );
        const actions = el(own, 'div', 'mj-nav-right', '', foot);
        if (isMine) {
          actions.append(
            btn(
              own,
              t('mahjong.lobby.leave', 'Stand up'),
              () => {
                sfx('click');
                this.transport.send({ op: 'leave', lobbyId: lob.lobbyId });
              },
              'mj-btn',
            ),
          );
        }
        if (lob.tableKind === 'cpu') {
          actions.append(
            btn(
              own,
              t('mahjong.lobby.startbots', 'Start with bots'),
              () => {
                sfx('click');
                if (!isMine) {
                  this.transport.send({ op: 'join', lobbyId: lob.lobbyId });
                }
                this.transport.send({ op: 'start', lobbyId: lob.lobbyId, fillBots: true });
              },
              'mj-btn jade',
            ),
          );
        } else {
          const startBtn = btn(
            own,
            humanCount >= 4
              ? t('mahjong.lobby.start', 'Start rated')
              : isMine
                ? t('mahjong.lobby.waiting', 'Waiting for 4')
                : t('mahjong.lobby.join', 'Join lobby'),
            () => {
              sfx('click');
              if (humanCount >= 4 && isMine) {
                this.transport.send({ op: 'start', lobbyId: lob.lobbyId });
              } else if (!isMine) {
                this.transport.send({ op: 'join', lobbyId: lob.lobbyId });
              }
            },
            'mj-btn primary',
          );
          if (isMine && humanCount < 4) startBtn.disabled = true;
          actions.append(startBtn);
        }
      }
    }

    // Extra lobby creation strip for parallel online rooms (cross-play ready)
    const extra = el(own, 'div', 'mj-card-foot', '', this.bodyEl);
    el(own, 'span', 'mj-seat-elo', t('mahjong.lobby.note', 'Zero stars wagered. Rated matches require 4 human players.'), extra);
    const createBtns = el(own, 'div', 'mj-nav-right', '', extra);
    createBtns.append(
      btn(
        own,
        t('mahjong.lobby.newrated', '+ Rated room'),
        () => {
          sfx('click');
          this.transport.send({ op: 'create', tableKind: 'rated' });
        },
        'mj-btn',
      ),
      btn(
        own,
        t('mahjong.lobby.newcpu', '+ CPU practice'),
        () => {
          sfx('click');
          this.transport.send({ op: 'create', tableKind: 'cpu' });
        },
        'mj-btn',
      ),
    );
  }

  // ==========================================================================
  // 2. Leaderboard View (4-Player Riichi Elo + Uma)
  // ==========================================================================
  private renderLeaderboard(own: Scope): void {
    const card = el(own, 'div', 'mj-card', '', this.bodyEl);
    const head = el(own, 'div', 'mj-card-head', '', card);
    el(own, 'span', 'mj-card-title', t('mahjong.top.heading', 'Stack Lounge Riichi Standings'), head);
    el(own, 'span', 'mj-pill', t('mahjong.top.uma', '4P Elo · Uma +15/+5/-5/-15'), head);

    if (this.topRows.length === 0) {
      el(own, 'p', 'mj-seat-elo', t('mahjong.top.empty', 'No rated 4-player matches finished yet. Gather four players at the east table to set the first rating.'), card);
      return;
    }

    const me = this.transport.myHandle().toLowerCase();
    const tbl = el(own, 'table', 'mj-table', '', card);
    const thead = el(own, 'thead', '', '', tbl);
    const hr = el(own, 'tr', '', '', thead);
    el(own, 'th', '', '#', hr);
    el(own, 'th', '', t('mahjong.top.player', 'Player'), hr);
    el(own, 'th', 'num', 'Elo', hr);
    el(own, 'th', 'num', t('mahjong.top.firsts', '1st'), hr);
    el(own, 'th', 'num', t('mahjong.top.games', 'Games'), hr);
    el(own, 'th', 'num', t('mahjong.top.avg', 'Avg'), hr);

    const tbody = el(own, 'tbody', '', '', tbl);
    for (const r of this.topRows) {
      const tr = el(own, 'tr', r.handle.toLowerCase() === me ? 'mine' : '', '', tbody);
      el(own, 'td', 'num', String(r.rank), tr);
      el(own, 'td', '', r.name, tr);
      el(own, 'td', 'num', String(r.elo), tr);
      el(own, 'td', 'num', String(r.firsts), tr);
      el(own, 'td', 'num', String(r.games), tr);
      el(own, 'td', 'num', r.avgRank.toFixed(2), tr);
    }
  }

  // ==========================================================================
  // 3. Visual Yaku Cheat Sheet View (Beginner Essentials + Real Pixel Hands)
  // ==========================================================================
  private renderYakuSheet(own: Scope): void {
    const wrap = el(own, 'div', 'mj-yaku-sheet', '', this.bodyEl);
    const topBar = el(own, 'div', 'mj-card-foot', '', wrap);
    el(
      own,
      'span',
      'mj-seat-elo',
      t('mahjong.yaku.intro', 'You need at least 1 Yaku to win a hand. Dora & Red Fives add bonus Han on top, not a Yaku by themselves.'),
      topBar,
    );
    const topBtns = el(own, 'div', 'mj-nav-right', '', topBar);
    topBtns.append(
      btn(
        own,
        'Interactive Tutorial',
        () => {
          sfx('tab');
          this.tab = 'tutorial';
          this.render();
        },
        'mj-btn jade',
      ),
      btn(
        own,
        t('mahjong.yaku.back', 'Back'),
        () => {
          sfx('tab');
          this.tab = this.match ? 'play' : (this.prevTab === 'tutorial' ? 'lobbies' : this.prevTab);
          this.render();
        },
        'mj-btn primary',
      ),
    );

    for (const grp of YAKU_VISUAL_GUIDE) {
      const box = el(
        own,
        'div',
        grp.essential ? 'mj-yaku-group essential' : 'mj-yaku-group',
        '',
        wrap,
      );
      const gHead = el(own, 'div', 'mj-yaku-ghead', '', box);
      el(own, 'div', 'mj-yaku-gtitle', grp.group, gHead);
      if (grp.subtitle) {
        el(own, 'div', 'mj-yaku-gsub', grp.subtitle, gHead);
      }
      for (const item of grp.items) {
        const row = el(own, 'div', 'mj-yaku-card', '', box);
        const meta = el(own, 'div', 'mj-yaku-item', '', row);
        el(own, 'span', 'mj-yaku-name', item.name, meta);
        el(own, 'span', 'mj-yaku-desc', item.desc, meta);
        el(own, 'span', 'mj-yaku-tag', item.tag, meta);
        renderYakuExampleStrip(own, row, item);
      }
    }
  }

  // ==========================================================================
  // 4. Spatial Green-Felt 4-Seat Play & Live Spectate View
  // ==========================================================================
  private renderMatch(own: Scope, m: MahjongMatchView): void {
    const now = performance.now();
    const felt = (this.feltEl = el(own, 'div', now < this.feltFlashUntil ? 'mj-felt riichi-pulse' : 'mj-felt', '', this.bodyEl));
    const isSpectator = m.mySeat < 0;
    const baseSeat = isSpectator ? 0 : m.mySeat;
    const rightSeat = (baseSeat + 1) % 4;
    const topSeat = (baseSeat + 2) % 4;
    const leftSeat = (baseSeat + 3) % 4;
    const doraKinds = doraKindsFromIndicators(m.doraIndicators);

    // Slim Mahjong Soul–style Top Felt Bar: Dora Corner Box + Across Seat Plaque + Compact Micro-Pills
    const topBar = el(own, 'div', 'mj-top-bar', '', felt);
    this.renderDoraCorner(own, topBar, m);
    this.renderOpponentBar(own, topBar, m, topSeat, 'Across', 'mj-area-across');
    const topActs = el(own, 'div', 'mj-top-actions', '', topBar);
    topActs.append(
      btn(
        own,
        'Tables',
        () => {
          sfx('tab');
          this.tab = 'lobbies';
          this.transport.send({ op: 'sync' });
          this.render();
        },
        'mj-micro-pill',
      ),
      btn(
        own,
        t('mahjong.tab.rules', 'Rules'),
        () => {
          sfx('tab');
          this.prevTab = 'play';
          this.tab = 'yaku';
          this.render();
        },
        'mj-micro-pill',
      ),
    );
    if (isSpectator) {
      topActs.append(
        btn(
          own,
          t('mahjong.leave.match', 'Leave'),
          () => {
            sfx('click');
            this.transport.send({ op: 'unwatch' });
            this.match = null;
            this.clearMatchFx();
            this.tab = 'lobbies';
            this.render();
          },
          'mj-micro-pill leave',
        ),
      );
    } else if (m.phase !== 'match_end') {
      topActs.append(
        btn(
          own,
          t('mahjong.leave.match', 'Leave'),
          () => {
            sfx('click');
            this.clearAutoToggles();
            this.transport.send({ op: 'leave', matchId: m.matchId });
          },
          'mj-micro-pill leave',
        ),
      );
    }

    if (isSpectator) {
      const sbar = el(own, 'div', 'mj-spec-bar', '', felt);
      el(
        own,
        'span',
        '',
        t('mahjong.spectate.banner', 'Spectating live table — closed hands remain hidden.'),
        sbar,
      );
    }

    // Spatial Mahjong-Soul 4-seat table grid (generous emerald felt arena)
    const tableGrid = el(own, 'div', 'mj-table-grid', '', felt);
    this.renderOpponentBar(own, tableGrid, m, leftSeat, 'Left', 'mj-area-sleft');
    this.renderRiver(own, tableGrid, m, leftSeat, 'mj-area-rleft');
    this.renderRiver(own, tableGrid, m, topSeat, 'mj-area-rtop');
    this.renderCompass(own, tableGrid, m, [baseSeat, rightSeat, topSeat, leftSeat], 'mj-area-compass');
    this.renderRiver(own, tableGrid, m, baseSeat, 'mj-area-rbot');
    this.renderRiver(own, tableGrid, m, rightSeat, 'mj-area-rright');
    this.renderOpponentBar(own, tableGrid, m, rightSeat, 'Right', 'mj-area-sright');

    // Bottom Seat (Your 2-row Hand Dock + Floating Call Dock)
    if (isSpectator) {
      this.renderOpponentBar(own, felt, m, baseSeat, 'South/Bottom', 'mj-area-sbot');
    } else {
      this.renderMyZone(own, felt, m, baseSeat, doraKinds);
    }

    // Round End / Match End modal overlay (never shifts table layout height!)
    if (m.phase === 'round_end' || m.phase === 'match_end') {
      const backdrop = el(own, 'div', 'mj-result-backdrop', '', felt);
      this.renderRoundOrMatchResult(own, backdrop, m);
    }
  }

  private renderDoraCorner(own: Scope, parent: HTMLElement, m: MahjongMatchView): void {
    const corner = el(own, 'div', 'mj-dora-corner', '', parent);
    const labelCol = el(own, 'div', 'mj-dora-corner-head', '', corner);
    el(own, 'span', 'mj-dora-corner-lbl', 'DORA', labelCol);

    const indStrip = el(own, 'div', 'mj-dora-tiles', '', corner);
    for (let i = 0; i < m.doraTotalSlots; i++) {
      const ind = m.doraIndicators[i];
      if (ind !== undefined) {
        const slot = el(own, 'span', 'mj-meld-slot', '', indStrip);
        slot.title = `Indicator: ${tilePlainName(ind)}`;
        slot.append(scopeIndexedTileById(own, ind, 2));
        this.registerTableTile(slot, ind);
      } else {
        const backSlot = el(own, 'span', 'mj-dora-back-slot', '', indStrip);
        backSlot.append(scopeTileHDCanvas(own, 'back'));
      }
    }

    if (m.doraIndicators.length > 0) {
      el(own, 'span', 'mj-dora-corner-arrow', '→', corner);
      const actualStrip = el(own, 'div', 'mj-dora-tiles actual', '', corner);
      for (const ind of m.doraIndicators) {
        const dk = mahjong.doraFromIndicator(mahjong.kindOf(ind));
        const wrap = el(own, 'span', 'mj-dora-actual-tile', '', actualStrip);
        wrap.title = `Actual Dora: ${kindPlainName(dk)} (+1 Han)`;
        wrap.append(scopeIndexedTileByKind(own, dk, 2, { highlight: 'gold' }));
      }
    }
  }

  private registerTableTile(node: HTMLElement, tileId: TileId): void {
    node.dataset.mjKind = String(mahjong.kindOf(tileId));
    this.tableTileEls.push(node);
  }

  private renderOpponentBar(
    own: Scope,
    parent: HTMLElement,
    m: MahjongMatchView,
    seatIdx: number,
    posLabel: string,
    areaCls: string,
  ): void {
    const info = m.seats[seatIdx]!;
    const pv = m.players[seatIdx]!;
    const wind = mahjong.seatWindOf(m.dealer, seatIdx);
    const isTurn = (m.phase === 'turn' || m.phase === 'claim') && m.turn === seatIdx;

    const bar = el(
      own,
      'div',
      `${isTurn ? 'mj-seat-bar turn' : 'mj-seat-bar'} ${areaCls}`,
      '',
      parent,
    );
    const topRow = el(own, 'div', 'mj-seat-top', '', bar);
    const meta = el(own, 'div', 'mj-seat-meta', '', topRow);
    el(own, 'span', wind === 'E' ? 'mj-wind-tag east' : 'mj-wind-tag', wind, meta);
    el(own, 'span', 'mj-pos-tag', posLabel, meta);
    el(own, 'span', 'mj-seat-name', info.name || posLabel, meta);
    if (pv.riichi) {
      el(own, 'span', 'mj-riichi-pip', pv.doubleRiichi ? 'W-RIICHI' : 'RIICHI', meta);
    }
    if (isTurn) {
      el(own, 'span', 'mj-turn-pill', 'TURN', meta);
    }
    const badge = this.seatBadges.get(seatIdx);
    if (badge && performance.now() < badge.until) {
      const bEl = el(own, 'div', `mj-seat-badge tone-${badge.tone}`, '', topRow);
      el(own, 'span', 'mj-seat-badge-lbl', badge.label, bEl);
      if (badge.tile !== undefined) {
        bEl.append(scopeIndexedTileById(own, badge.tile, 2));
      }
      this.seatBadgeEls.set(seatIdx, bEl);
    }
    el(own, 'span', 'mj-seat-score', m.scores[seatIdx]!.toLocaleString(), topRow);

    const tilesRow = el(own, 'div', 'mj-seat-tiles-row', '', bar);
    const backs = el(own, 'div', 'mj-backs-strip', '', tilesRow);
    if (pv.hand && pv.hand.length > 0) {
      for (const tid of pv.hand) {
        const slot = el(own, 'span', 'mj-meld-slot', '', backs);
        slot.append(scopeIndexedTileById(own, tid, 2));
        this.registerTableTile(slot, tid);
      }
    } else {
      for (let i = 0; i < pv.handCount; i++) {
        const cv = scopeTileHDCanvas(own, 'back');
        if (pv.hasDraw && i === pv.handCount - 1) cv.classList.add('draw-gap');
        backs.append(cv);
      }
    }
    if (pv.melds.length > 0) {
      this.renderMelds(own, tilesRow, pv.melds);
    }
  }

  private renderCompass(
    own: Scope,
    parent: HTMLElement,
    m: MahjongMatchView,
    relSeats: readonly [number, number, number, number],
    areaCls: string,
  ): void {
    const box = el(own, 'div', `mj-compass ${areaCls}`, '', parent);

    const top = el(own, 'div', 'mj-compass-top', '', box);
    el(own, 'span', 'mj-round-badge', `${WIND_NAMES[m.roundWind]} ${m.roundNumber + 1}`, top);
    el(own, 'span', 'mj-wall-count', `${t('mahjong.wall', 'Wall')} ${m.wallRemaining}`, top);

    const sticks = el(own, 'div', 'mj-sticks-row', '', box);
    el(own, 'span', 'mj-stick-chip', `${t('mahjong.honba', 'Honba')} ${m.honba}`, sticks);
    el(own, 'span', 'mj-stick-chip', `${t('mahjong.riichisticks', 'Riichi')} ${m.riichiSticks}`, sticks);

    // 4 Seat wind + score quadrants (2x2) with directional active turn arrow
    const scGrid = el(own, 'div', 'mj-compass-scores', '', box);
    relSeats.forEach((sIdx, relPos) => {
      const w = mahjong.seatWindOf(m.dealer, sIdx);
      const on = (m.phase === 'turn' || m.phase === 'claim') && m.turn === sIdx;
      const cell = el(own, 'div', on ? 'mj-cscore on' : 'mj-cscore', '', scGrid);
      el(own, 'span', 'mj-cscore-w', on ? `${COMPASS_ARROWS[relPos]!} ${w}` : w, cell);
      el(own, 'span', 'mj-cscore-n', m.scores[sIdx]!.toLocaleString(), cell);
    });

    // Live ticking timer bar
    const tw = el(own, 'div', 'mj-timer-wrap', '', box);
    const track = el(own, 'div', 'mj-timer-track', '', tw);
    this.timerFillEl = el(own, 'div', 'mj-timer-fill', '', track);
    this.timerSecEl = el(own, 'span', 'mj-timer-sec', '', tw);
  }

  private renderRiver(
    own: Scope,
    parent: HTMLElement,
    m: MahjongMatchView,
    seatIdx: number,
    areaCls: string,
  ): void {
    const pv = m.players[seatIdx]!;
    const w = mahjong.seatWindOf(m.dealer, seatIdx);
    const info = m.seats[seatIdx]!;
    const rbox = el(own, 'div', `mj-river-box ${areaCls}`, '', parent);
    const tag = el(own, 'div', 'mj-river-tag', '', rbox);
    el(own, 'span', '', `${w} · ${info.name || 'Seat'}`, tag);
    if (pv.river.length > 0) el(own, 'span', '', String(pv.river.length), tag);

    const grid = el(own, 'div', 'mj-river-grid', '', rbox);
    pv.river.forEach((rt, idx) => {
      const isLastDiscard =
        !rt.called &&
        ((m.phase === 'claim' &&
          m.claimTile?.source === 'discard' &&
          m.claimTile.fromSeat === seatIdx &&
          idx === pv.river.length - 1) ||
          (this.lastDiscard !== null &&
            this.lastDiscard.seat === seatIdx &&
            this.lastDiscard.index === idx));

      const isFreshDiscard =
        this.freshDiscardKey !== '' &&
        this.freshDiscardKey === `${m.matchId}:${m.handsPlayed}:${seatIdx}:${idx}`;
      const slotCls = [
        'mj-river-slot',
        isLastDiscard ? 'last-discard' : '',
        isFreshDiscard ? 'just-discarded' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const slot = el(own, 'span', slotCls, '', grid);
      slot.title = tilePlainName(rt.tile);
      const face = scopeIndexedTileById(own, rt.tile, 2, {
        sideways: rt.riichi,
        dim: rt.tsumogiri && !isLastDiscard ? 0.12 : 0,
        ...(isLastDiscard ? { highlight: 'gold' } : {}),
      });
      if (rt.called) face.classList.add('called');
      slot.append(face);
      if (!rt.called) {
        this.registerTableTile(slot, rt.tile);
      }
    });
  }

  private renderMelds(own: Scope, parent: HTMLElement, melds: readonly Meld[]): void {
    const wrap = el(own, 'div', 'mj-melds', '', parent);
    for (const meld of melds) {
      const mbox = el(own, 'div', 'mj-meld', '', wrap);
      if (meld.type === 'ankan') {
        // Closed Kan: [back] [face] [face] [back]
        mbox.append(scopeTileHDCanvas(own, 'back'));
        for (const tid of [meld.tiles[1]!, meld.tiles[2]!]) {
          const slot = el(own, 'span', 'mj-meld-slot', '', mbox);
          slot.title = tilePlainName(tid);
          slot.append(scopeIndexedTileById(own, tid, 2));
          this.registerTableTile(slot, tid);
        }
        mbox.append(scopeTileHDCanvas(own, 'back'));
      } else {
        let rotatedMarked = false;
        for (const tid of meld.tiles) {
          const sideways = !rotatedMarked && meld.calledTile === tid;
          if (sideways) rotatedMarked = true;
          const slot = el(own, 'span', 'mj-meld-slot', '', mbox);
          slot.title = tilePlainName(tid);
          slot.append(scopeIndexedTileById(own, tid, 2, { sideways }));
          this.registerTableTile(slot, tid);
        }
      }
    }
  }

  private computeDiscardWaitsPreview(
    m: MahjongMatchView,
    seatIdx: number,
    candidateDiscard: TileId | null,
  ): {
    closed13: TileId[];
    waits: TileKind[];
    furiten: boolean;
  } {
    const pv = m.players[seatIdx]!;
    const hand = pv.hand ?? [];
    if (hand.length % 3 === 1) {
      return { closed13: hand, waits: pv.waits ?? [], furiten: !!pv.furiten };
    }
    if (candidateDiscard === null || hand.length % 3 !== 2) {
      return { closed13: [], waits: pv.waits ?? [], furiten: !!pv.furiten };
    }
    const rem = [...hand];
    const idx = rem.indexOf(candidateDiscard);
    if (idx >= 0) rem.splice(idx, 1);
    const meldCounts = new Array<number>(34).fill(0);
    for (const meld of pv.melds) for (const tid of meld.tiles) meldCounts[tid >> 2]!++;
    const waits = mahjong.getWaits(mahjong.countsOfTiles(rem), pv.melds.length, meldCounts);
    if (waits.length === 0) return { closed13: rem, waits: [], furiten: false };
    const discardKinds = new Set<TileKind>(pv.river.map(r => mahjong.kindOf(r.tile)));
    discardKinds.add(mahjong.kindOf(candidateDiscard));
    const furiten = !!pv.furiten || waits.some(wk => discardKinds.has(wk));
    return { closed13: rem, waits, furiten };
  }

  private countVisibleKind(m: MahjongMatchView, seatIdx: number, kind: TileKind): number {
    let seen = 0;
    const myHand = m.players[seatIdx]?.hand;
    if (myHand) for (const tid of myHand) if ((tid >> 2) === kind) seen++;
    for (const ind of m.doraIndicators) if ((ind >> 2) === kind) seen++;
    for (const p of m.players) {
      for (const meld of p.melds) for (const tid of meld.tiles) if ((tid >> 2) === kind) seen++;
      for (const rt of p.river) if (!rt.called && (rt.tile >> 2) === kind) seen++;
    }
    return seen;
  }

  private buildTurnPrompt(
    m: MahjongMatchView,
    mySeat: number,
    doraKinds: ReadonlySet<TileKind>,
  ): { text: string; tone: 'turn' | 'riichi' | 'claim' | 'wait' } {
    const legal = m.legalMoves;
    if (m.phase === 'claim') {
      if (legal.length > 0 && m.claimTile) {
        const who = m.seats[m.claimTile.fromSeat]?.name || `Seat ${m.claimTile.fromSeat + 1}`;
        const tName = tilePlainName(m.claimTile.tile, doraKinds, true);
        return {
          text:
            m.claimTile.source === 'discard'
              ? `${who} discarded ${tName} — Call or Pass`
              : `${who} declared Kan on ${tName} — Call or Pass`,
          tone: 'claim',
        };
      }
      const who = m.seats[m.turn]?.name || `Seat ${m.turn + 1}`;
      const wind = WIND_NAMES[mahjong.seatWindOf(m.dealer, m.turn)];
      return { text: `Waiting for ${who} (${wind})...`, tone: 'wait' };
    }

    if (m.phase === 'turn') {
      if (m.turn === mySeat) {
        if (this.riichiArmed) {
          return { text: 'Pick a gold tile to declare Riichi', tone: 'riichi' };
        }
        return { text: 'Your turn — click a tile to discard', tone: 'turn' };
      }
      const who = m.seats[m.turn]?.name || `Seat ${m.turn + 1}`;
      const wind = WIND_NAMES[mahjong.seatWindOf(m.dealer, m.turn)];
      return { text: `Waiting for ${who} (${wind})...`, tone: 'wait' };
    }

    if (m.phase === 'round_end') {
      return { text: 'Hand complete — review the score or start the next hand', tone: 'wait' };
    }
    return { text: 'Match complete', tone: 'wait' };
  }

  // Lightweight zero-flicker update for tile readout chip, table river/meld same-kind highlights, and Tenpai waits preview.
  private applyInspectedTile(
    tid: TileId | null,
    m: MahjongMatchView,
    mySeat: number,
    doraKinds: ReadonlySet<TileKind>,
    riichiTiles: ReadonlySet<TileId>,
  ): void {
    this.hoverTile = tid;
    for (const [id, btnEl] of this.handBtnEls) {
      btnEl.classList.toggle('sel', tid !== null && id === tid);
    }

    const fallbackClaim = m.phase === 'claim' && m.claimTile ? m.claimTile.tile : null;
    const inspectId = tid ?? fallbackClaim;

    if (this.readoutNameEl && this.readoutCountEl) {
      if (inspectId !== null) {
        const k = mahjong.kindOf(inspectId);
        const seen = this.countVisibleKind(m, mySeat, k);
        this.readoutNameEl.textContent = tilePlainName(inspectId, doraKinds, true);
        this.readoutCountEl.textContent = `${seen}/4 seen`;
        this.readoutNameEl.parentElement?.classList.add('active');
      } else {
        this.readoutNameEl.textContent = 'Hover a tile';
        this.readoutCountEl.textContent = '';
        this.readoutNameEl.parentElement?.classList.remove('active');
      }
    }

    const targetKind = inspectId !== null ? String(mahjong.kindOf(inspectId)) : '';
    for (const node of this.tableTileEls) {
      node.classList.toggle('mj-match-hl', targetKind !== '' && node.dataset.mjKind === targetKind);
    }

    this.updateWaitsBar(m, mySeat, riichiTiles);
  }

  private updateWaitsBar(
    m: MahjongMatchView,
    mySeat: number,
    riichiTiles: ReadonlySet<TileId>,
  ): void {
    if (!this.renderScope || !this.waitsHostEl) return;
    const pv = m.players[mySeat]!;
    const hand = pv.hand ?? [];
    let candidate: TileId | null = null;
    if (hand.length % 3 === 2) {
      if (this.hoverTile !== null && hand.includes(this.hoverTile)) {
        candidate = this.hoverTile;
      } else if (this.riichiArmed && riichiTiles.size > 0) {
        candidate = [...riichiTiles][0]!;
      }
    }

    const preview = this.computeDiscardWaitsPreview(m, mySeat, candidate);
    const effectiveRiichi =
      pv.riichi ||
      this.riichiArmed ||
      (candidate !== null && riichiTiles.has(candidate) && pv.melds.every(md => !mahjong.isMeldOpen(md)) && false);
    const sig = `${preview.furiten ? 1 : 0}:${effectiveRiichi ? 1 : 0}:${preview.waits.join(',')}:${preview.closed13.join(',')}`;
    if (sig === this.lastWaitsSig) return;
    this.lastWaitsSig = sig;

    this.waitsScope?.end();
    const wOwn = (this.waitsScope = this.renderScope.child('waits'));
    this.waitsHostEl.replaceChildren();

    if (preview.furiten) {
      el(wOwn, 'span', 'mj-furiten-badge', t('mahjong.furiten', 'FURITEN · Tsumo only'), this.waitsHostEl);
    }
    if (preview.waits.length > 0) {
      const wind = mahjong.seatWindOf(m.dealer, mySeat);
      const wbar = el(wOwn, 'div', 'mj-waits-bar', '', this.waitsHostEl);
      el(wOwn, 'span', '', `${t('mahjong.waits', 'Tenpai waits')}:`, wbar);
      for (const wk of preview.waits) {
        const leftCount = Math.max(0, 4 - this.countVisibleKind(m, mySeat, wk));
        const has13 = preview.closed13.length + pv.melds.length * 3 === 13;
        const ev = has13
          ? evaluateTenpaiWait(preview.closed13, pv.melds, wk, {
              seatWind: wind,
              roundWind: m.roundWind,
              riichi: pv.riichi || this.riichiArmed,
              doubleRiichi: pv.doubleRiichi,
              doraIndicators: m.doraIndicators,
            })
          : null;

        const ronOk = ev ? ev.ronValid : true;
        const chip = el(wOwn, 'span', ronOk ? 'mj-wait-chip ok' : 'mj-wait-chip no-yaku', '', wbar);
        chip.title = ev
          ? ev.ronValid
            ? `${kindPlainName(wk)} — ${ev.ronYakuman ? 'Yakuman' : `${ev.ronHan} Han`} (${leftCount} left)`
            : ev.tsumoValid
              ? `${kindPlainName(wk)} — No Yaku on Ron (can only win by Tsumo or Riichi)`
              : `${kindPlainName(wk)} — No Yaku (0 Han)`
          : `${kindPlainName(wk)} (${leftCount} left)`;
        chip.append(scopeIndexedTileByKind(wOwn, wk, 2, { highlight: ronOk ? 'jade' : 'danger' }));
        el(wOwn, 'span', 'mj-wait-cnt', `×${leftCount}`, chip);
        if (ev) {
          el(
            wOwn,
            'span',
            ronOk ? 'mj-wait-yaku ok' : 'mj-wait-yaku warn',
            ronOk ? (ev.ronYakuman ? 'Yakuman' : `${ev.ronHan} Han`) : 'No Yaku',
            chip,
          );
        }
      }
    }
  }

  private renderMyZone(
    own: Scope,
    parent: HTMLElement,
    m: MahjongMatchView,
    mySeat: number,
    doraKinds: ReadonlySet<TileKind>,
  ): void {
    const pv = m.players[mySeat]!;
    const info = m.seats[mySeat]!;
    const wind = mahjong.seatWindOf(m.dealer, mySeat);
    const legal = m.legalMoves;
    const isMyAction = legal.length > 0 && (m.phase === 'turn' || m.phase === 'claim');

    const zone = el(own, 'div', isMyAction ? 'mj-my-zone turn' : 'mj-my-zone', '', parent);

    // 2-row compact bottom seat dock (.mj-my-bar + .mj-hand-row) + floating .mj-call-dock above it
    const myBar = el(own, 'div', 'mj-my-bar', '', zone);
    const barLeft = el(own, 'div', 'mj-my-bar-left', '', myBar);
    el(own, 'span', wind === 'E' ? 'mj-wind-tag east' : 'mj-wind-tag', wind, barLeft);
    el(own, 'span', 'mj-seat-name', `${info.name} (${t('mahjong.you', 'You')})`, barLeft);
    if (pv.riichi) el(own, 'span', 'mj-riichi-pip', pv.doubleRiichi ? 'W-RIICHI' : 'RIICHI', barLeft);
    el(own, 'span', 'mj-seat-score', m.scores[mySeat]!.toLocaleString(), barLeft);
    this.waitsHostEl = el(own, 'div', 'mj-seat-meta mj-waits-host', '', barLeft);

    const barRight = el(own, 'div', 'mj-my-bar-right', '', myBar);
    const promptInfo = this.buildTurnPrompt(m, mySeat, doraKinds);
    el(own, 'div', `mj-prompt-banner ${promptInfo.tone}`, promptInfo.text, barRight);

    const readoutChip = el(own, 'div', 'mj-tile-readout', '', barRight);
    this.readoutNameEl = el(own, 'span', 'mj-readout-name', '', readoutChip);
    this.readoutCountEl = el(own, 'span', 'mj-readout-count', '', readoutChip);

    if (m.phase !== 'match_end') {
      const noCallBtn = btn(
        own,
        'No Call',
        () => {
          sfx('click');
          this.autoPassCalls = !this.autoPassCalls;
          if (this.autoPassCalls) this.maybeRunAutoActions();
          this.render();
        },
        this.autoPassCalls ? 'mj-toggle-pill on' : 'mj-toggle-pill',
      );
      noCallBtn.title = 'Auto-pass Chi, Pon, and open Kan prompts (never skips Ron or Tsumo)';
      noCallBtn.setAttribute('aria-pressed', String(this.autoPassCalls));

      const autoWinBtn = btn(
        own,
        'Auto Win',
        () => {
          sfx('click');
          this.autoWin = !this.autoWin;
          if (this.autoWin) this.maybeRunAutoActions();
          this.render();
        },
        this.autoWin ? 'mj-toggle-pill mj-win-pill on' : 'mj-toggle-pill mj-win-pill',
      );
      autoWinBtn.title = 'Automatically claim Ron or Tsumo as soon as a winning tile appears';
      autoWinBtn.setAttribute('aria-pressed', String(this.autoWin));

      barRight.append(noCallBtn, autoWinBtn);
    }

    // Legal Riichi discard set + legal normal discard set
    const riichiTiles = new Set<TileId>(
      legal.filter((mv): mv is { type: 'riichi'; tile: TileId } => mv.type === 'riichi').map(mv => mv.tile),
    );
    const discardTiles = new Set<TileId>(
      legal.filter((mv): mv is { type: 'discard'; tile: TileId } => mv.type === 'discard').map(mv => mv.tile),
    );

    const hasDockActions = legal.some(mv => mv.type !== 'discard');
    if (hasDockActions) {
      const dock = el(own, 'div', 'mj-call-dock', '', zone);

      // Floating sub-picker for multiple Chi or multiple Kan choices directly above call dock
      if (this.pendingCallSub === 'chi') {
        const chiMoves = legal.filter((mv): mv is { type: 'chi'; tiles: [TileId, TileId] } => mv.type === 'chi');
        const subRow = el(own, 'div', 'mj-actions mj-subpicker', '', dock);
        for (const cm of chiMoves) {
          const b = own.el('button');
          b.className = 'mj-act-btn mj-subpick-btn';
          b.title = `Chi with ${tilePlainName(cm.tiles[0], doraKinds)} + ${tilePlainName(cm.tiles[1], doraKinds)}`;
          el(own, 'span', 'mj-subpick-lbl', 'Chi', b);
          if (m.claimTile) {
            b.append(scopeIndexedTileById(own, m.claimTile.tile, 2, { sideways: true, highlight: 'gold' }));
          }
          b.append(scopeIndexedTileById(own, cm.tiles[0], 2), scopeIndexedTileById(own, cm.tiles[1], 2));
          b.onclick = () => {
            sfx('click');
            this.pendingCallSub = null;
            this.transport.send({ op: 'move', matchId: m.matchId, move: cm });
          };
          subRow.append(b);
        }
      } else if (this.pendingCallSub === 'kan') {
        const kanMoves = legal.filter(
          (mv): mv is { type: 'ankan'; kind: TileKind } | { type: 'kakan'; tile: TileId } | { type: 'daiminkan' } =>
            mv.type === 'ankan' || mv.type === 'kakan' || mv.type === 'daiminkan',
        );
        const subRow = el(own, 'div', 'mj-actions mj-subpicker', '', dock);
        for (const km of kanMoves) {
          const b = own.el('button');
          b.className = 'mj-act-btn mj-subpick-btn';
          el(own, 'span', 'mj-subpick-lbl', 'Kan', b);
          if (km.type === 'ankan') {
            b.title = `Closed Kan: ${kindPlainName(km.kind)}`;
            b.append(scopeIndexedTileByKind(own, km.kind, 2, { highlight: 'gold' }));
          } else if (km.type === 'kakan') {
            b.title = `Added Kan: ${tilePlainName(km.tile, doraKinds)}`;
            b.append(scopeIndexedTileById(own, km.tile, 2, { highlight: 'gold' }));
          } else if (m.claimTile) {
            b.title = `Open Kan: ${tilePlainName(m.claimTile.tile, doraKinds)}`;
            b.append(scopeIndexedTileById(own, m.claimTile.tile, 2, { highlight: 'gold' }));
          }
          b.onclick = () => {
            sfx('click');
            this.pendingCallSub = null;
            this.transport.send({ op: 'move', matchId: m.matchId, move: km });
          };
          subRow.append(b);
        }
      }

      if (m.claimTile && m.phase === 'claim') {
        const claimBox = el(own, 'div', 'mj-dock-claim', '', dock);
        el(own, 'span', 'mj-dock-claim-lbl', `${t('mahjong.claim.on', 'Call on')}:`, claimBox);
        claimBox.append(scopeIndexedTileById(own, m.claimTile.tile, 2, { highlight: 'gold' }));
      }

      this.renderActionButtons(own, dock, m, legal, riichiTiles);
    }

    // Closed Hand + Separated Drawn Tile + Melds
    const handRow = el(own, 'div', 'mj-hand-row', '', zone);
    const handWrap = el(own, 'div', 'mj-hand-tiles', '', handRow);

    own.on(handWrap, 'pointerleave', () => {
      if (this.hoverTile !== null) {
        this.applyInspectedTile(null, m, mySeat, doraKinds, riichiTiles);
      }
    });

    const hand = pv.hand ?? [];
    const drawnId = pv.drawnTile ?? null;
    const sortedBase: TileId[] = [];
    let separatedDraw: TileId | null = null;
    for (const tid of hand) {
      if (drawnId !== null && tid === drawnId && separatedDraw === null) {
        separatedDraw = tid;
      } else {
        sortedBase.push(tid);
      }
    }
    const orderedTiles = separatedDraw !== null ? [...sortedBase, separatedDraw] : sortedBase;

    orderedTiles.forEach((tid, idx) => {
      const isSeparated = separatedDraw !== null && idx === orderedTiles.length - 1;
      const canRiichiTile = riichiTiles.has(tid);
      const canDiscardTile = this.riichiArmed ? canRiichiTile : discardTiles.has(tid);
      const canAct = m.phase === 'turn' && m.turn === mySeat && canDiscardTile;
      const hasDora = mahjong.isAka(tid, true) || doraKinds.has(mahjong.kindOf(tid));

      const highlight: TileRenderOpts['highlight'] =
        this.riichiArmed && canRiichiTile
          ? 'gold'
          : !this.riichiArmed && canRiichiTile && m.phase === 'turn' && m.turn === mySeat
            ? 'gold'
            : undefined;

      const tb = own.el('button');
      tb.type = 'button';
      tb.className = [
        'mj-tile-btn',
        isSeparated ? 'drawn' : '',
        canRiichiTile && m.phase === 'turn' && m.turn === mySeat ? 'riichi-ok' : '',
        m.phase === 'turn' && m.turn === mySeat && !canDiscardTile ? 'locked' : '',
        !canAct ? 'inactive' : '',
        hasDora ? 'has-dora' : '',
      ]
        .filter(Boolean)
        .join(' ');
      tb.setAttribute('aria-disabled', String(!canAct));
      tb.title = tilePlainName(tid, doraKinds, true);
      tb.append(scopeIndexedTileById(own, tid, 3, { ...(highlight ? { highlight } : {}) }));
      if (hasDora) {
        el(own, 'span', 'mj-dora-pip', '', tb);
      }
      this.handBtnEls.set(tid, tb);

      // Zero full-DOM re-render on hover or focus!
      own.on(tb, 'pointerenter', () => {
        if (this.hoverTile !== tid) {
          this.applyInspectedTile(tid, m, mySeat, doraKinds, riichiTiles);
        }
      });
      own.on(tb, 'focus', () => {
        if (this.hoverTile !== tid) {
          this.applyInspectedTile(tid, m, mySeat, doraKinds, riichiTiles);
        }
      });

      tb.onclick = () => {
        if (!canAct) {
          // On touch/waiting turns, tapping a tile toggles inspection & same-tile river highlights.
          this.applyInspectedTile(this.hoverTile === tid ? null : tid, m, mySeat, doraKinds, riichiTiles);
          return;
        }
        sfx('click');
        const move: MahjongMove = this.riichiArmed
          ? { type: 'riichi', tile: tid }
          : { type: 'discard', tile: tid };
        this.riichiArmed = false;
        this.hoverTile = null;
        this.transport.send({ op: 'move', matchId: m.matchId, move });
      };
      handWrap.append(tb);
    });

    if (pv.melds.length > 0) {
      this.renderMelds(own, handRow, pv.melds);
    }

    // Initialize readout, table highlights, and Tenpai waits strip without re-rendering
    this.applyInspectedTile(
      this.hoverTile !== null && hand.includes(this.hoverTile) ? this.hoverTile : null,
      m,
      mySeat,
      doraKinds,
      riichiTiles,
    );
  }

  private renderActionButtons(
    own: Scope,
    parent: HTMLElement,
    m: MahjongMatchView,
    legal: readonly MahjongMove[],
    riichiTiles: ReadonlySet<TileId>,
  ): void {
    const acts = el(own, 'div', 'mj-actions', '', parent);

    const tsumo = legal.find(mv => mv.type === 'tsumo');
    if (tsumo) {
      acts.append(
        btn(
          own,
          t('mahjong.act.tsumo', 'Tsumo'),
          () => {
            sfx('click');
            this.transport.send({ op: 'move', matchId: m.matchId, move: tsumo });
          },
          'mj-act-btn mj-win-act',
        ),
      );
    }

    const ron = legal.find(mv => mv.type === 'ron');
    if (ron) {
      acts.append(
        btn(
          own,
          t('mahjong.act.ron', 'Ron'),
          () => {
            sfx('click');
            this.transport.send({ op: 'move', matchId: m.matchId, move: ron });
          },
          'mj-act-btn mj-win-act',
        ),
      );
    }

    if (riichiTiles.size > 0) {
      acts.append(
        btn(
          own,
          this.riichiArmed ? t('mahjong.act.riichi.cancel', 'Cancel Riichi') : t('mahjong.act.riichi', 'Riichi'),
          () => {
            sfx('click');
            this.riichiArmed = !this.riichiArmed;
            this.render();
          },
          this.riichiArmed ? 'mj-act-btn riichi on' : 'mj-act-btn riichi',
        ),
      );
    }

    const ponMoves = legal.filter((mv): mv is { type: 'pon'; tiles: [TileId, TileId] } => mv.type === 'pon');
    if (ponMoves.length > 0) {
      // Prefer keeping Aka-dora inside the Pon meld automatically
      const bestPon =
        ponMoves.find(pm => mahjong.isAka(pm.tiles[0]) || mahjong.isAka(pm.tiles[1])) ?? ponMoves[0]!;
      acts.append(
        btn(
          own,
          t('mahjong.act.pon', 'Pon'),
          () => {
            sfx('click');
            this.transport.send({ op: 'move', matchId: m.matchId, move: bestPon });
          },
          'mj-act-btn',
        ),
      );
    }

    const chiMoves = legal.filter((mv): mv is { type: 'chi'; tiles: [TileId, TileId] } => mv.type === 'chi');
    if (chiMoves.length > 0) {
      acts.append(
        btn(
          own,
          t('mahjong.act.chi', 'Chi'),
          () => {
            sfx('click');
            if (chiMoves.length === 1) {
              this.transport.send({ op: 'move', matchId: m.matchId, move: chiMoves[0]! });
            } else {
              this.pendingCallSub = this.pendingCallSub === 'chi' ? null : 'chi';
              this.render();
            }
          },
          'mj-act-btn',
        ),
      );
    }

    const kanMoves = legal.filter(
      mv => mv.type === 'ankan' || mv.type === 'kakan' || mv.type === 'daiminkan',
    );
    if (kanMoves.length > 0) {
      acts.append(
        btn(
          own,
          t('mahjong.act.kan', 'Kan'),
          () => {
            sfx('click');
            if (kanMoves.length === 1) {
              this.transport.send({ op: 'move', matchId: m.matchId, move: kanMoves[0]! });
            } else {
              this.pendingCallSub = this.pendingCallSub === 'kan' ? null : 'kan';
              this.render();
            }
          },
          'mj-act-btn',
        ),
      );
    }

    const kyuushu = legal.find(mv => mv.type === 'kyuushu');
    if (kyuushu) {
      acts.append(
        btn(
          own,
          t('mahjong.act.kyuushu', 'Draw (9-term)'),
          () => {
            sfx('click');
            this.transport.send({ op: 'move', matchId: m.matchId, move: kyuushu });
          },
          'mj-act-btn',
        ),
      );
    }

    const pass = legal.find(mv => mv.type === 'pass');
    if (pass) {
      acts.append(
        btn(
          own,
          t('mahjong.act.pass', 'Pass'),
          () => {
            sfx('click');
            this.pendingCallSub = null;
            this.transport.send({ op: 'move', matchId: m.matchId, move: pass });
          },
          'mj-act-btn pass',
        ),
      );
    }
  }

  private renderRoundOrMatchResult(own: Scope, parent: HTMLElement, m: MahjongMatchView): void {
    const box = el(own, 'div', 'mj-result-box', '', parent);
    const head = el(own, 'div', 'mj-result-head', '', box);

    const rr = m.roundResult;
    let headline = t('mahjong.res.matchend', 'Match complete');
    if (rr) {
      if (rr.reason === 'tsumo' || rr.reason === 'ron') {
        const names = rr.winners.map(w => m.seats[w.winner]?.name || `Seat ${w.winner + 1}`).join(' & ');
        headline = `${names} — ${rr.reason === 'tsumo' ? 'Tsumo' : 'Ron'}`;
      } else if (rr.reason === 'ryuukyoku') {
        headline = t('mahjong.res.draw', 'Exhaustive draw (Ryuukyoku)');
      } else {
        headline = t('mahjong.res.abort', 'Abortive draw');
      }
    }
    el(own, 'span', 'mj-result-title', headline, head);

    if (m.phase === 'round_end' && m.mySeat >= 0) {
      head.append(
        btn(
          own,
          t('mahjong.res.next', 'Next hand'),
          () => {
            sfx('click');
            this.transport.send({ op: 'next', matchId: m.matchId });
          },
          'mj-btn jade',
        ),
      );
    } else if (m.phase === 'match_end') {
      head.append(
        btn(
          own,
          t('mahjong.res.back', 'Back to lobbies'),
          () => {
            sfx('click');
            this.clearAutoToggles();
            this.clearMatchFx();
            this.match = null;
            this.tab = 'lobbies';
            this.transport.send({ op: 'sync' });
            this.render();
          },
          'mj-btn primary',
        ),
      );
    }

    if (rr && rr.winners.length > 0) {
      for (const w of rr.winners) {
        const chips = el(own, 'div', 'mj-yaku-chips', '', box);
        for (const y of w.score.yaku) {
          el(own, 'span', 'mj-yaku-chip', y.yakuman ? y.name : `${y.name} (${y.han})`, chips);
        }
        if (w.score.dora > 0) el(own, 'span', 'mj-yaku-chip', `Dora ${w.score.dora}`, chips);
        if (w.score.akaDora > 0) el(own, 'span', 'mj-yaku-chip', `Red Five ${w.score.akaDora}`, chips);
        if (w.score.uraDora > 0) el(own, 'span', 'mj-yaku-chip', `Ura Dora ${w.score.uraDora}`, chips);

        const lim = formatLimit(w.score.limit);
        const scoreLine = `${w.score.han} Han · ${w.score.fu} Fu${lim ? ` · ${lim}` : ''} · +${w.score.payout.total.toLocaleString()} pts`;
        el(own, 'div', 'mj-result-scoreline', scoreLine, box);
      }
    }

    // Score & Elo deltas
    const deltas = el(own, 'div', 'mj-deltas-grid', '', box);
    const order = m.phase === 'match_end' ? m.rankings : [0, 1, 2, 3];
    order.forEach((sIdx, rankPos) => {
      const row = el(own, 'div', 'mj-delta-row', '', deltas);
      const sName = m.seats[sIdx]?.name || `Seat ${sIdx + 1}`;
      const prefix = m.phase === 'match_end' ? `#${rankPos + 1} ` : '';
      el(own, 'span', '', `${prefix}${sName}`, row);

      const dPts = rr ? rr.scoreChanges[sIdx]! : 0;
      const eloDelta = m.phase === 'match_end' && m.eloChanges ? m.eloChanges[sIdx]! : null;
      const rightTxt =
        m.phase === 'match_end'
          ? `${m.scores[sIdx]!.toLocaleString()}${eloDelta !== null ? ` (${eloDelta >= 0 ? '+' : ''}${eloDelta} Elo)` : ''}`
          : `${dPts >= 0 ? '+' : ''}${dPts.toLocaleString()}`;
      el(
        own,
        'span',
        (eloDelta !== null ? eloDelta >= 0 : dPts >= 0) ? 'mj-delta-pos' : 'mj-delta-neg',
        rightTxt,
        row,
      );
    });
  }
}
