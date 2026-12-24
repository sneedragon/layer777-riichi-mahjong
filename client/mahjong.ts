// Stack Lounge Riichi Mahjong world layer & station tap handler (#1610):
// 1. MahjongLayer — paints live mini green-felt discard rivers, active turn pip, Riichi sticks & player/CPU names
//    directly onto BOTH Stack Lounge Mahjong tables ('mahjongtable' & 'mahjongcpu') on z: 1.
// 2. MahjongTable — station handler for sitting at open stools and opening the decoupled Stage 2 Win MahjongWindow.
import type Phaser from 'phaser';
import {
  isMahjongStation,
  mahjong,
  mahjongSeats,
  map,
  type MahjongTableWorldView,
  type MahjongWorldMsg,
  type Station,
} from '@bb/shared';
type TileCode = mahjong.TileCode;
import type { Scope } from './core/scope.ts';
import { LIGHT as DEPTH_LIGHT, TAGS } from './depth.ts';
import type { Frame, Layer } from './layer.ts';
import { Lights } from './light.ts';
import { MahjongWindow } from './mahjong-ui.ts';
import { isNight } from './night.ts';
import { WORLD } from './worldfont.ts';

const TABLES = map.stations.filter(isMahjongStation);
// Matches art-src/park/mahjong.js: 78x43 emerald felt at (23, 23), center compass 16x12 at (54, 38) -> felt-local (31, 15)
const FX = 23, FY = 23, FW = 78, FH = 43;

interface ShownMahjongTable {
  sub: Scope;
  canvas: Phaser.Textures.CanvasTexture;
  img: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text;
  key: string;
}

function tilePipColor(code: TileCode): string {
  if (code === 'R' || code.startsWith('0')) return '#d43b4f';
  if (code === 'G' || code.endsWith('s')) return '#2b8a57';
  if (code === 'Wh' || code.endsWith('p')) return '#2d4d8a';
  return '#241d3a';
}

export class MahjongLayer implements Layer {
  readonly name = 'mahjong';
  private tables = new Map<number, MahjongTableWorldView>();
  private shown = new Map<number, ShownMahjongTable>();
  private at = new Map<number, { x: number; y: number }>();

  constructor(private scope: Scope) {
    for (const st of TABLES) {
      const r = st.thing ?? st;
      this.at.set(st.id, { x: r.x + FX, y: r.y + FY });
    }
  }

  view(id: number): MahjongTableWorldView | undefined {
    return this.tables.get(id);
  }

  heard(m: MahjongWorldMsg): void {
    if ('gone' in m) {
      this.tables.delete(m.t);
      this.drop(m.t);
    } else {
      this.tables.set(m.t, m);
    }
  }

  private drop(id: number): void {
    const entry = this.shown.get(id);
    if (entry) {
      this.shown.delete(id);
      entry.sub.end();
    }
  }

  frame(f: Frame): void {
    const night = isNight(), v = f.view;
    for (const st of TABLES) {
      const p = this.at.get(st.id)!, tb = this.tables.get(st.id);
      const on =
        !!tb &&
        (f.me.z ?? 0) === (st.z ?? 0) &&
        p.x + FW > v.x &&
        p.x < v.x + v.width &&
        p.y + FH > v.y - 40 &&
        p.y < v.y + v.height;
      const entry = this.shown.get(st.id);
      if (!on || !tb) {
        if (entry) {
          entry.img.setVisible(false);
          entry.label.setVisible(false);
        }
        continue;
      }
      const key = `${JSON.stringify(tb)}|${night ? 'n' : 'd'}`;
      if (entry?.key === key) {
        entry.img.setVisible(true);
        entry.label.setVisible(true);
        continue;
      }
      this.paint(st, p, tb, key, night);
    }
  }

  private paint(st: Station, p: { x: number; y: number }, tb: MahjongTableWorldView, key: string, night: boolean): void {
    let entry = this.shown.get(st.id);
    if (!entry) {
      const sub = this.scope.child(`mj-${st.id}`);
      const texKey = `mj-${st.id}`;
      const canvas = sub.canvas(texKey, FW, FH);
      const z = st.z ?? 0;
      const img = Lights.floorOf(sub.add.image(p.x, p.y, texKey).setOrigin(0, 0).setDepth(DEPTH_LIGHT.p0_2), z);
      const r = st.thing ?? st;
      const label = Lights.floorOf(
        sub.add
          .text(Math.round(r.x + r.w / 2), r.y - 38, '', {
            fontFamily: WORLD,
            fontSize: '9px',
            fontStyle: 'bold',
            color: '#241d3a',
            stroke: '#ffffff',
            strokeThickness: 3,
            resolution: 4,
          })
          .setOrigin(0.5, 0)
          .setDepth(TAGS.p4),
        z,
      );
      entry = { sub, canvas, img, label, key: '' };
      this.shown.set(st.id, entry);
    }
    entry.key = key;
    entry.img.setVisible(true);

    const g = entry.canvas.context;
    g.clearRect(0, 0, FW, FH);

    if (tb.status === 'playing') {
      const ivory = night ? '#d9d3c4' : '#fbf8ee';
      const turnGold = '#ffd659';

      // Highlight active seat edge on center compass (felt-local 31..47, 15..27)
      g.fillStyle = turnGold;
      if (tb.turn === 0) g.fillRect(45, 18, 2, 6);      // East (right)
      else if (tb.turn === 1) g.fillRect(36, 25, 6, 2); // South (bottom)
      else if (tb.turn === 2) g.fillRect(31, 18, 2, 6); // West (left)
      else if (tb.turn === 3) g.fillRect(36, 15, 6, 2); // North (top)

      const drawMiniTile = (x: number, y: number, code: TileCode, sideways: boolean) => {
        const tw = sideways ? 4 : 3;
        const th = sideways ? 3 : 4;
        g.fillStyle = '#241d3a';
        g.fillRect(x - 1, y - 1, tw + 2, th + 2);
        g.fillStyle = ivory;
        g.fillRect(x, y, tw, th);
        g.fillStyle = tilePipColor(code);
        g.fillRect(x + 1, y + 1, 1, Math.min(2, th - 1));
      };

      // Seat 1 (South / bottom river): y = 30..39, x = 26..52
      tb.seats[1]?.river.slice(0, 12).forEach((rt, i) => {
        const col = i % 6, row = Math.floor(i / 6);
        drawMiniTile(27 + col * 4, 30 + row * 5, rt.code, rt.riichi);
      });
      // Seat 3 (North / top river): y = 4..12, x = 26..52
      tb.seats[3]?.river.slice(0, 12).forEach((rt, i) => {
        const col = i % 6, row = Math.floor(i / 6);
        drawMiniTile(47 - col * 4, 9 - row * 5, rt.code, rt.riichi);
      });
      // Seat 2 (West / left river): x = 11..21, y = 11..31
      tb.seats[2]?.river.slice(0, 10).forEach((rt, i) => {
        const col = Math.floor(i / 5), row = i % 5;
        drawMiniTile(18 - col * 5, 11 + row * 5, rt.code, rt.riichi);
      });
      // Seat 0 (East / right river): x = 56..66, y = 11..31
      tb.seats[0]?.river.slice(0, 10).forEach((rt, i) => {
        const col = Math.floor(i / 5), row = i % 5;
        drawMiniTile(56 + col * 5, 29 - row * 5, rt.code, rt.riichi);
      });

      // Riichi 1000-pt sticks around center compass
      g.fillStyle = '#fbf8ee';
      if (tb.seats[1]?.riichi) { g.fillRect(36, 28, 6, 1); g.fillStyle = '#d43b4f'; g.fillRect(39, 28, 1, 1); g.fillStyle = '#fbf8ee'; }
      if (tb.seats[3]?.riichi) { g.fillRect(36, 13, 6, 1); g.fillStyle = '#d43b4f'; g.fillRect(39, 13, 1, 1); g.fillStyle = '#fbf8ee'; }
      if (tb.seats[2]?.riichi) { g.fillRect(29, 18, 1, 6); g.fillStyle = '#d43b4f'; g.fillRect(29, 21, 1, 1); g.fillStyle = '#fbf8ee'; }
      if (tb.seats[0]?.riichi) { g.fillRect(48, 18, 1, 6); g.fillStyle = '#d43b4f'; g.fillRect(48, 21, 1, 1); }
    }

    entry.canvas.refresh();

    const names = tb.seats.map(s => s.name).filter(Boolean);
    const prefix =
      tb.status === 'playing' && tb.roundWind !== undefined && tb.roundNumber !== undefined
        ? `${tb.roundWind}${tb.roundNumber + 1} · `
        : '';
    entry.label.setVisible(true).setText(`${prefix}${names.slice(0, 4).join(' · ')}`);
  }
}

export class MahjongTable {
  i = -1;
  readonly open = false;

  constructor(
    private win: MahjongWindow,
    private shutAll: () => void,
    private sit: (st: Station) => 'at' | 'sat' | 'full',
  ) {}

  show(i: number): void {
    const st = map.stations[i];
    if (!st) return;
    this.i = i;
    const tableKind = st.kind === 'mahjongcpu' ? 'cpu' : 'rated';
    if (!this.win.hasActiveMatch()) {
      this.sit(st);
    }
    this.shutAll();
    this.win.openStation(st.id, tableKind);
  }

  close(): void {}
  reply(): void {}
  label(): string | undefined {
    return undefined;
  }
}

export { MahjongWindow, mahjongSeats };
