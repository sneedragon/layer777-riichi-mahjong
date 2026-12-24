// High-definition anti-aliased vector Riichi Mahjong tile renderer (95x130px, 130x95px sideways).
// Pure Canvas 2D vector geometry (zero OS CJK font dependency, zero external image assets).
// Reserves a blank ivory top-left corner (x: 0..34, y: 0..34) so corner index badges NEVER overlap ink.
// Uses rootScope({}, 'mahjongtiles-hd').el('canvas') to stay clean under core-lint.
import { mahjong } from '@bb/shared';
import { rootScope } from './core/scope.ts';
import type { TileFace, TileRenderOpts } from './mahjongtiles.ts';

export const HD_TILE_W = 95;
export const HD_TILE_H = 130;

const dom = rootScope({}, 'mahjongtiles-hd');
const hdCache = new Map<string, HTMLCanvasElement>();

const INK_OUTLINE = '#241d36';
const INK_KANJI = '#1a2030';
const CRIMSON = '#c11d2b';
const CRIMSON_BRIGHT = '#e02636';
const CRIMSON_DARK = '#8c121e';
const NAVY = '#184499';
const NAVY_BRIGHT = '#2d68cc';
const NAVY_DARK = '#0f2b66';
const EMERALD = '#0d7a47';
const EMERALD_BRIGHT = '#22a866';
const EMERALD_DARK = '#074f2d';
const TEAL = '#12718f';
const TEAL_BRIGHT = '#2899bc';
const GOLD = '#e3a21a';
const GOLD_HI = '#ffde70';

const RIM_COLORS: Record<'gold' | 'jade' | 'danger', { stroke: string; wash: string }> = {
  gold: { stroke: '#ffd24c', wash: 'rgba(255, 214, 89, 0.14)' },
  jade: { stroke: '#4ce090', wash: 'rgba(76, 224, 144, 0.14)' },
  danger: { stroke: '#ff6478', wash: 'rgba(240, 88, 108, 0.16)' },
};

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function strokeLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  w: number,
  color: string,
): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

function strokePoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly (readonly [number, number])[],
  w: number,
  color: string,
  close = false,
): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]![0], pts[i]![1]);
  if (close) ctx.closePath();
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

// ============================================================================
// Tile 3D Ceramic Shell (Upright 95 x 130)
// ============================================================================

function drawCeramicBack(ctx: CanvasRenderingContext2D): void {
  // Outer dark outline
  roundRectPath(ctx, 1, 1, HD_TILE_W - 2, HD_TILE_H - 2, 11);
  ctx.fillStyle = INK_OUTLINE;
  ctx.fill();

  // Bottom ivory ceramic underside ledge
  roundRectPath(ctx, 3.5, 108, HD_TILE_W - 7, 18.5, 7);
  const boneGrad = ctx.createLinearGradient(0, 108, 0, 127);
  boneGrad.addColorStop(0, '#cfc2a6');
  boneGrad.addColorStop(0.35, '#f2ead8');
  boneGrad.addColorStop(1, '#c9ba9c');
  ctx.fillStyle = boneGrad;
  ctx.fill();

  // Main glossy jade ceramic back
  roundRectPath(ctx, 3.5, 3.5, HD_TILE_W - 7, 109.5, 8.5);
  const jadeGrad = ctx.createLinearGradient(0, 3.5, HD_TILE_W, 113);
  jadeGrad.addColorStop(0, '#36a86e');
  jadeGrad.addColorStop(0.45, '#1f7a4d');
  jadeGrad.addColorStop(1, '#114d30');
  ctx.fillStyle = jadeGrad;
  ctx.fill();

  // Top-left gloss highlight sweep
  ctx.save();
  roundRectPath(ctx, 5, 5, HD_TILE_W - 10, 106, 7);
  ctx.clip();
  const gloss = ctx.createLinearGradient(0, 0, 72, 72);
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  gloss.addColorStop(0.45, 'rgba(255, 255, 255, 0.04)');
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, HD_TILE_W, 115);
  ctx.restore();

  // Subtle corner inner trim frame
  roundRectPath(ctx, 11, 11, HD_TILE_W - 22, 94.5, 5.5);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(180, 245, 206, 0.42)';
  ctx.stroke();

  roundRectPath(ctx, 15, 15, HD_TILE_W - 30, 86.5, 3.5);
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(255, 224, 128, 0.28)';
  ctx.stroke();

  // Center gold diamond emblem
  const cx = HD_TILE_W / 2;
  const cy = 58.25;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 11);
  ctx.lineTo(cx + 8.5, cy);
  ctx.lineTo(cx, cy + 11);
  ctx.lineTo(cx - 8.5, cy);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 214, 102, 0.52)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(11, 56, 34, 0.45)';
  ctx.stroke();
}

function drawCeramicFront(ctx: CanvasRenderingContext2D, aka: boolean): void {
  // Outer crisp dark outline shell
  roundRectPath(ctx, 1, 1, HD_TILE_W - 2, HD_TILE_H - 2, 11);
  ctx.fillStyle = INK_OUTLINE;
  ctx.fill();

  // Bottom jade-green ceramic base lip (visible 3D depth)
  roundRectPath(ctx, 3.5, 110, HD_TILE_W - 7, 16.5, 7);
  const jadeLip = ctx.createLinearGradient(0, 114, 0, 127);
  jadeLip.addColorStop(0, '#3ca86e');
  jadeLip.addColorStop(0.45, '#1f7448');
  jadeLip.addColorStop(1, '#124a2d');
  ctx.fillStyle = jadeLip;
  ctx.fill();

  // Warm bone ivory edge crease above jade lip
  roundRectPath(ctx, 3.5, 104, HD_TILE_W - 7, 15.5, 6);
  const boneGrad = ctx.createLinearGradient(0, 108, 0, 119.5);
  boneGrad.addColorStop(0, '#d5c7ab');
  boneGrad.addColorStop(0.5, '#ede3ce');
  boneGrad.addColorStop(1, '#c8b899');
  ctx.fillStyle = boneGrad;
  ctx.fill();

  // Primary warm ivory tile face (y: 3.5 .. 112.5)
  roundRectPath(ctx, 3.5, 3.5, HD_TILE_W - 7, 109, 8.5);
  const faceGrad = ctx.createLinearGradient(0, 3.5, 0, 112.5);
  faceGrad.addColorStop(0, '#fffefa');
  faceGrad.addColorStop(0.7, '#faf5e8');
  faceGrad.addColorStop(1, '#ece3cc');
  ctx.fillStyle = faceGrad;
  ctx.fill();

  // Subtle top & left ceramic specular bevel highlight
  roundRectPath(ctx, 5, 5, HD_TILE_W - 10, 106, 7);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = aka ? 'rgba(208, 36, 52, 0.38)' : 'rgba(255, 255, 255, 0.9)';
  ctx.stroke();

  // Thin shadow crease separating face from bone edge
  strokeLine(ctx, 9, 112.5, HD_TILE_W - 9, 112.5, 1.5, 'rgba(130, 112, 84, 0.36)');
}

function drawAkaJewel(ctx: CanvasRenderingContext2D): void {
  const cx = 83;
  const cy = 10.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 5.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(224, 38, 54, 0.24)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = CRIMSON_BRIGHT;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = '#ffdf78';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx - 1.0, cy - 1.0, 1.1, 0, Math.PI * 2);
  ctx.fillStyle = '#fff5d0';
  ctx.fill();
}

// ============================================================================
// Manzu (Characters): Numeral in x: 38..84, y: 10..48 + Crimson 萬 in x: 16..80, y: 54..107
// ============================================================================

function drawManNumeral(ctx: CanvasRenderingContext2D, rank: number, color: string): void {
  const w = 5.4;
  switch (rank) {
    case 1:
      strokeLine(ctx, 40, 29, 82, 28, 7.2, color);
      break;
    case 2:
      strokeLine(ctx, 44, 19, 77, 19, 6.2, color);
      strokeLine(ctx, 39, 38, 83, 38, 6.6, color);
      break;
    case 3:
      strokeLine(ctx, 41, 16, 81, 16, 5.5, color);
      strokeLine(ctx, 45, 29, 77, 29, 5.2, color);
      strokeLine(ctx, 39, 42, 83, 42, 5.8, color);
      break;
    case 4:
      // Outer box
      strokePoly(ctx, [[41, 15], [81, 15], [78, 43], [44, 43]], w, color, true);
      // Inner left sweep & right drop-hook
      ctx.beginPath();
      ctx.moveTo(55, 16);
      ctx.quadraticCurveTo(54, 30, 46, 36);
      ctx.lineWidth = 4.6;
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.stroke();
      strokePoly(ctx, [[66, 16], [66, 31], [75, 31]], 4.6, color);
      break;
    case 5:
      strokeLine(ctx, 42, 15, 79, 15, w, color);
      strokeLine(ctx, 60, 15, 53, 42, w, color);
      strokePoly(ctx, [[44, 28], [74, 28], [72, 42]], w, color);
      strokeLine(ctx, 39, 43, 83, 43, 5.8, color);
      break;
    case 6:
      strokeLine(ctx, 61, 11, 61, 20, 6.2, color);
      strokeLine(ctx, 39, 21, 83, 21, 5.8, color);
      strokeLine(ctx, 52, 29, 41, 44, 6.0, color);
      strokeLine(ctx, 69, 29, 81, 44, 6.0, color);
      break;
    case 7:
      strokeLine(ctx, 39, 26, 82, 21, 5.8, color);
      strokePoly(ctx, [[56, 12], [56, 38], [60, 43], [76, 43], [79, 34]], 5.6, color);
      break;
    case 8:
      ctx.beginPath();
      ctx.moveTo(54, 15);
      ctx.quadraticCurveTo(51, 31, 40, 43);
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(64, 14);
      ctx.quadraticCurveTo(68, 32, 82, 43);
      ctx.lineWidth = 6.4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.stroke();
      break;
    case 9:
      ctx.beginPath();
      ctx.moveTo(55, 11);
      ctx.quadraticCurveTo(54, 34, 39, 44);
      ctx.lineWidth = 5.4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.stroke();
      strokePoly(ctx, [[41, 22], [72, 22], [69, 38], [73, 43], [81, 43], [82, 35]], 5.2, color);
      break;
  }
}

function drawManChar(ctx: CanvasRenderingContext2D): void {
  const c = CRIMSON;
  // Grass radical 艹
  strokeLine(ctx, 18, 59, 77, 59, 5.2, c);
  strokeLine(ctx, 34, 53, 34, 65, 4.8, c);
  strokeLine(ctx, 61, 53, 61, 65, 4.8, c);

  // Upper box 日/田
  strokePoly(ctx, [[26, 68], [70, 68], [68, 82], [28, 82]], 4.4, c, true);
  strokeLine(ctx, 27, 75, 69, 75, 3.8, c);

  // Lower enclosure 禺/内
  strokePoly(ctx, [[20, 88], [76, 88], [74, 105], [66, 103]], 4.8, c);
  strokeLine(ctx, 20, 88, 20, 106, 4.8, c);

  // Center spine down into bottom hook
  strokeLine(ctx, 48, 68, 48, 98, 4.6, c);
  strokeLine(ctx, 33, 100, 61, 95, 4.4, c);
  strokeLine(ctx, 57, 90, 65, 101, 4.2, c);
}

function drawManzu(ctx: CanvasRenderingContext2D, rank: number, aka: boolean): void {
  if (aka) {
    ctx.save();
    ctx.translate(-2, 2.5);
    drawManNumeral(ctx, rank, CRIMSON_BRIGHT);
    ctx.restore();
  } else {
    drawManNumeral(ctx, rank, INK_KANJI);
  }
  drawManChar(ctx);
  if (aka) drawAkaJewel(ctx);
}

// ============================================================================
// Pinzu (Dots / Concentric Coin Medallions): inside x: 12..84, y: 36..109
// ============================================================================

function drawPinCoin(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  palette: 'navy' | 'red' | 'jade',
  akaHighlight = false,
): void {
  const outer = palette === 'red' ? CRIMSON_DARK : palette === 'jade' ? EMERALD_DARK : NAVY_DARK;
  const main = palette === 'red' ? (akaHighlight ? CRIMSON_BRIGHT : CRIMSON) : palette === 'jade' ? EMERALD : NAVY;
  const bright = palette === 'red' ? '#f05060' : palette === 'jade' ? EMERALD_BRIGHT : NAVY_BRIGHT;

  // Outer rim shadow
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = outer;
  ctx.fill();

  // Main ring body
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.87, 0, Math.PI * 2);
  ctx.fillStyle = main;
  ctx.fill();

  // Bright inner ring highlight
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(1.2, r * 0.14);
  ctx.strokeStyle = akaHighlight ? GOLD_HI : '#fbf8ee';
  ctx.stroke();

  if (akaHighlight) {
    // Double ring highlight for red 5 pinzu
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.1, r * 0.11);
    ctx.strokeStyle = '#fff9e6';
    ctx.stroke();
  } else {
    // Inner colored disc + white petal cutout marks
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = bright;
    ctx.fill();

    // 4 subtle flower spokes
    if (r >= 9.5) {
      ctx.lineWidth = Math.max(1.1, r * 0.11);
      ctx.strokeStyle = 'rgba(255, 253, 244, 0.72)';
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r * 0.25, cy + Math.sin(a) * r * 0.25);
        ctx.lineTo(cx + Math.cos(a) * r * 0.52, cy + Math.sin(a) * r * 0.52);
        ctx.stroke();
      }
    }
  }

  // Center jewel dot
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1.6, r * 0.2), 0, Math.PI * 2);
  ctx.fillStyle = palette === 'red' ? '#fff4d4' : '#ffffff';
  ctx.fill();
}

function drawPin1Medallion(ctx: CanvasRenderingContext2D): void {
  const cx = 47.5;
  const cy = 72.5;

  // Deep navy outer wheel
  ctx.beginPath();
  ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  ctx.fillStyle = NAVY_DARK;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, 31.2, 0, Math.PI * 2);
  ctx.fillStyle = NAVY;
  ctx.fill();

  // 8 ivory scalloped petal lobes around the outer ring
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * 21.2, cy + Math.sin(a) * 21.2, 6.8, 0, Math.PI * 2);
    ctx.fillStyle = '#fbf8ee';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * 21.2, cy + Math.sin(a) * 21.2, 3.9, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? EMERALD : NAVY_BRIGHT;
    ctx.fill();
  }

  // Inner ivory ring
  ctx.beginPath();
  ctx.arc(cx, cy, 17, 0, Math.PI * 2);
  ctx.fillStyle = '#fffdf5';
  ctx.fill();

  // Vivid crimson lotus core
  ctx.beginPath();
  ctx.arc(cx, cy, 14.5, 0, Math.PI * 2);
  ctx.fillStyle = CRIMSON;
  ctx.fill();

  // 6 gold lotus petals
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.ellipse(
      cx + Math.cos(a) * 8.2,
      cy + Math.sin(a) * 8.2,
      4.5,
      2.6,
      a,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = GOLD_HI;
    ctx.fill();
  }

  // Center ruby/gold eye
  ctx.beginPath();
  ctx.arc(cx, cy, 5.2, 0, Math.PI * 2);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 2.7, 0, Math.PI * 2);
  ctx.fillStyle = CRIMSON_DARK;
  ctx.fill();
}

function drawPinzu(ctx: CanvasRenderingContext2D, rank: number, aka: boolean): void {
  if (rank === 1) {
    drawPin1Medallion(ctx);
    return;
  }
  if (rank === 2) {
    drawPinCoin(ctx, 47.5, 53, 17, 'navy');
    drawPinCoin(ctx, 47.5, 91.5, 17, 'navy');
  } else if (rank === 3) {
    drawPinCoin(ctx, 25, 50, 13.8, 'navy');
    drawPinCoin(ctx, 47.5, 72.5, 13.8, 'red');
    drawPinCoin(ctx, 70, 95, 13.8, 'navy');
  } else if (rank === 4) {
    drawPinCoin(ctx, 27.5, 52.5, 14.8, 'navy');
    drawPinCoin(ctx, 67.5, 52.5, 14.8, 'navy');
    drawPinCoin(ctx, 27.5, 92, 14.8, 'navy');
    drawPinCoin(ctx, 67.5, 92, 14.8, 'navy');
  } else if (rank === 5) {
    const outer = aka ? 'red' : 'navy';
    drawPinCoin(ctx, 24, 49.5, 12.6, outer, aka);
    drawPinCoin(ctx, 71, 49.5, 12.6, outer, aka);
    drawPinCoin(ctx, 47.5, 72.5, 13.0, 'red', aka);
    drawPinCoin(ctx, 24, 95.5, 12.6, outer, aka);
    drawPinCoin(ctx, 71, 95.5, 12.6, outer, aka);
    if (aka) drawAkaJewel(ctx);
  } else if (rank === 6) {
    drawPinCoin(ctx, 28, 47.5, 11.4, 'jade');
    drawPinCoin(ctx, 67, 47.5, 11.4, 'jade');
    drawPinCoin(ctx, 28, 73, 11.4, 'red');
    drawPinCoin(ctx, 67, 73, 11.4, 'red');
    drawPinCoin(ctx, 28, 97.5, 11.4, 'red');
    drawPinCoin(ctx, 67, 97.5, 11.4, 'red');
  } else if (rank === 7) {
    drawPinCoin(ctx, 23, 46, 9.8, 'jade');
    drawPinCoin(ctx, 47.5, 53.5, 9.8, 'jade');
    drawPinCoin(ctx, 72, 61, 9.8, 'jade');
    drawPinCoin(ctx, 28.5, 78, 10.6, 'red');
    drawPinCoin(ctx, 66.5, 78, 10.6, 'red');
    drawPinCoin(ctx, 28.5, 99, 10.6, 'red');
    drawPinCoin(ctx, 66.5, 99, 10.6, 'red');
  } else if (rank === 8) {
    for (const y of [45.5, 63.5, 81.5, 99.5]) {
      drawPinCoin(ctx, 30, y, 9.2, 'navy');
      drawPinCoin(ctx, 65, y, 9.2, 'navy');
    }
  } else if (rank === 9) {
    for (const x of [22.5, 47.5, 72.5]) {
      drawPinCoin(ctx, x, 48, 10.6, 'navy');
      drawPinCoin(ctx, x, 72.5, 10.6, 'red');
      drawPinCoin(ctx, x, 97, 10.6, 'jade');
    }
  }
}

// ============================================================================
// Souzu (Bamboo): 1s Sparrow/Peacock + 2s..9s segmented bamboo sticks inside x: 12..84, y: 36..109
// ============================================================================

function drawBambooStick(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y1: number,
  y2: number,
  w: number,
  palette: 'jade' | 'red' | 'teal',
  akaBand = false,
): void {
  const dark = palette === 'red' ? CRIMSON_DARK : palette === 'teal' ? '#0b4b5f' : EMERALD_DARK;
  const body = palette === 'red' ? (akaBand ? CRIMSON_BRIGHT : CRIMSON) : palette === 'teal' ? TEAL : EMERALD;
  const hi = palette === 'red' ? '#ff6f7c' : palette === 'teal' ? TEAL_BRIGHT : EMERALD_BRIGHT;

  const h = y2 - y1;
  const x = cx - w / 2;

  // Outer shadow pill
  roundRectPath(ctx, x, y1, w, h, w * 0.44);
  ctx.fillStyle = dark;
  ctx.fill();

  // Inner saturated bamboo shaft
  roundRectPath(ctx, x + 1.1, y1 + 1.1, w - 2.2, h - 2.2, (w - 2.2) * 0.42);
  ctx.fillStyle = body;
  ctx.fill();

  // Subtle vertical specular highlight stripe
  roundRectPath(ctx, x + w * 0.24, y1 + 2.2, Math.max(1.4, w * 0.22), h - 4.4, w * 0.15);
  ctx.fillStyle = hi;
  ctx.fill();

  // Central bamboo node collar (ivory notch, or gold collar for red-5)
  const my = (y1 + y2) / 2;
  const nodeH = Math.max(3, Math.min(5, h * 0.14));
  roundRectPath(ctx, x - 0.8, my - nodeH / 2, w + 1.6, nodeH, nodeH / 2);
  ctx.fillStyle = akaBand ? GOLD_HI : '#faf5e8';
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = dark;
  ctx.stroke();

  // Top & bottom subtle end rings
  if (h >= 22) {
    strokeLine(ctx, x + 1.5, y1 + 4, x + w - 1.5, y1 + 4, 1.3, 'rgba(255,253,242,0.55)');
    strokeLine(ctx, x + 1.5, y2 - 4, x + w - 1.5, y2 - 4, 1.3, 'rgba(255,253,242,0.55)');
  }
}

function drawSou1Bird(ctx: CanvasRenderingContext2D): void {
  // Bamboo perch branch at bottom
  strokeLine(ctx, 18, 99, 78, 93, 4.4, EMERALD_DARK);
  strokeLine(ctx, 18, 98.5, 78, 92.5, 2.2, EMERALD_BRIGHT);

  // Flowing peacock tail feathers (fanning right/down)
  const feathers: readonly [number, number, string][] = [
    [68, 72, EMERALD],
    [74, 82, TEAL],
    [70, 96, EMERALD_DARK],
    [58, 104, EMERALD],
  ];
  for (const [fx, fy, col] of feathers) {
    ctx.beginPath();
    ctx.moveTo(46, 78);
    ctx.quadraticCurveTo((46 + fx) / 2 + 6, (78 + fy) / 2 - 4, fx, fy);
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.strokeStyle = col;
    ctx.stroke();
    // Tail eye dot
    ctx.beginPath();
    ctx.arc(fx, fy, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(fx, fy, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = CRIMSON;
    ctx.fill();
  }

  // Legs clutching branch
  strokeLine(ctx, 37, 84, 34, 96, 2.8, GOLD);
  strokeLine(ctx, 45, 84, 46, 95, 2.8, GOLD);

  // Bird torso (emerald oval)
  ctx.beginPath();
  ctx.ellipse(41, 72, 16, 19, -0.25, 0, Math.PI * 2);
  ctx.fillStyle = EMERALD_DARK;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(40, 71, 14, 17, -0.25, 0, Math.PI * 2);
  ctx.fillStyle = EMERALD;
  ctx.fill();

  // Crimson breast wing patch
  ctx.beginPath();
  ctx.ellipse(44, 72, 8.5, 11.5, -0.3, 0, Math.PI * 2);
  ctx.fillStyle = CRIMSON;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(45, 70, 4.5, 6.5, -0.3, 0, Math.PI * 2);
  ctx.fillStyle = CRIMSON_BRIGHT;
  ctx.fill();

  // Head & neck
  ctx.beginPath();
  ctx.arc(38, 51, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = EMERALD_DARK;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(38, 51, 8.8, 0, Math.PI * 2);
  ctx.fillStyle = TEAL;
  ctx.fill();

  // Crimson head crest
  ctx.beginPath();
  ctx.moveTo(39, 43);
  ctx.quadraticCurveTo(46, 35, 53, 39);
  ctx.quadraticCurveTo(48, 46, 42, 46);
  ctx.closePath();
  ctx.fillStyle = CRIMSON_BRIGHT;
  ctx.fill();

  // Warm gold beak (facing left)
  ctx.beginPath();
  ctx.moveTo(30, 49);
  ctx.lineTo(17, 52.5);
  ctx.lineTo(30, 56);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#7a4d06';
  ctx.stroke();

  // Bright eye
  ctx.beginPath();
  ctx.arc(35.5, 50, 3.0, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(34.8, 50, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = INK_KANJI;
  ctx.fill();
}

function drawSouzu(ctx: CanvasRenderingContext2D, rank: number, aka: boolean): void {
  if (rank === 1) {
    drawSou1Bird(ctx);
    return;
  }
  if (rank === 2) {
    drawBambooStick(ctx, 47.5, 36.5, 70, 14.5, 'jade');
    drawBambooStick(ctx, 47.5, 74, 107.5, 14.5, 'jade');
  } else if (rank === 3) {
    drawBambooStick(ctx, 47.5, 36.5, 70, 13.5, 'jade');
    drawBambooStick(ctx, 30, 74, 107.5, 13.5, 'jade');
    drawBambooStick(ctx, 65, 74, 107.5, 13.5, 'jade');
  } else if (rank === 4) {
    drawBambooStick(ctx, 29, 36.5, 70, 13.5, 'jade');
    drawBambooStick(ctx, 66, 36.5, 70, 13.5, 'jade');
    drawBambooStick(ctx, 29, 74, 107.5, 13.5, 'jade');
    drawBambooStick(ctx, 66, 74, 107.5, 13.5, 'jade');
  } else if (rank === 5) {
    const outer: 'jade' | 'red' = aka ? 'red' : 'jade';
    drawBambooStick(ctx, 22, 36.5, 70, 12.0, outer, aka);
    drawBambooStick(ctx, 73, 36.5, 70, 12.0, outer, aka);
    drawBambooStick(ctx, 47.5, 54, 90, 12.4, 'red', aka);
    drawBambooStick(ctx, 22, 74, 107.5, 12.0, outer, aka);
    drawBambooStick(ctx, 73, 74, 107.5, 12.0, outer, aka);
    if (aka) drawAkaJewel(ctx);
  } else if (rank === 6) {
    for (const x of [22.5, 47.5, 72.5]) {
      drawBambooStick(ctx, x, 36.5, 70, 11.8, 'jade');
      drawBambooStick(ctx, x, 74, 107.5, 11.8, 'jade');
    }
  } else if (rank === 7) {
    drawBambooStick(ctx, 47.5, 36, 57, 11.0, 'red');
    for (const x of [22.5, 47.5, 72.5]) {
      drawBambooStick(ctx, x, 61, 82.5, 11.0, 'jade');
      drawBambooStick(ctx, x, 86.5, 108, 11.0, 'jade');
    }
  } else if (rank === 8) {
    // 3 top emerald, 2 mid blue-teal accents, 3 bottom emerald
    for (const x of [22.5, 47.5, 72.5]) {
      drawBambooStick(ctx, x, 36, 57.5, 11.0, 'jade');
      drawBambooStick(ctx, x, 86.5, 108, 11.0, 'jade');
    }
    drawBambooStick(ctx, 35, 61.5, 83, 11.6, 'teal');
    drawBambooStick(ctx, 60, 61.5, 83, 11.6, 'teal');
  } else if (rank === 9) {
    for (const yPair of [
      [36, 57.5],
      [61.5, 83],
      [86.5, 108],
    ] as const) {
      drawBambooStick(ctx, 22.5, yPair[0], yPair[1], 10.8, 'jade');
      drawBambooStick(ctx, 47.5, yPair[0], yPair[1], 10.8, 'red');
      drawBambooStick(ctx, 72.5, yPair[0], yPair[1], 10.8, 'jade');
    }
  }
}

// ============================================================================
// Honors: Winds (東 南 西 北) & Dragons (Wh, G 發, R 中) — strictly y >= 36!
// ============================================================================

function drawWind(ctx: CanvasRenderingContext2D, face: 'E' | 'S' | 'W' | 'N'): void {
  const c = INK_KANJI;
  if (face === 'E') {
    // 東
    strokeLine(ctx, 23, 47, 72, 47, 6.2, c);
    strokePoly(ctx, [[27, 56], [68, 56], [68, 79], [27, 79]], 5.6, c, true);
    strokeLine(ctx, 27, 67.5, 68, 67.5, 5.0, c);
    strokeLine(ctx, 47.5, 38, 47.5, 105, 6.4, c);
    ctx.beginPath();
    ctx.moveTo(46, 79);
    ctx.quadraticCurveTo(36, 94, 19, 103);
    ctx.lineWidth = 6.0;
    ctx.lineCap = 'round';
    ctx.strokeStyle = c;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(49, 79);
    ctx.quadraticCurveTo(59, 94, 76, 103);
    ctx.lineWidth = 6.0;
    ctx.lineCap = 'round';
    ctx.strokeStyle = c;
    ctx.stroke();
  } else if (face === 'S') {
    // 南
    strokeLine(ctx, 22, 46, 73, 46, 6.0, c);
    strokeLine(ctx, 47.5, 37.5, 47.5, 56, 6.0, c);
    strokePoly(ctx, [[22, 57], [73, 57], [73, 104], [65, 101]], 5.8, c);
    strokeLine(ctx, 22, 57, 22, 104, 5.8, c);
    strokeLine(ctx, 36, 62, 40, 70, 4.4, c);
    strokeLine(ctx, 59, 62, 55, 70, 4.4, c);
    strokeLine(ctx, 31, 73, 64, 73, 5.0, c);
    strokeLine(ctx, 30, 86, 65, 86, 5.2, c);
    strokeLine(ctx, 47.5, 73, 47.5, 102, 5.4, c);
  } else if (face === 'W') {
    // 西
    strokeLine(ctx, 19, 44, 76, 44, 6.8, c);
    strokePoly(ctx, [[22, 60], [73, 60], [73, 101], [22, 101]], 6.0, c, true);
    ctx.beginPath();
    ctx.moveTo(39, 45);
    ctx.lineTo(39, 67);
    ctx.quadraticCurveTo(37, 81, 29, 86);
    ctx.lineWidth = 5.4;
    ctx.lineCap = 'round';
    ctx.strokeStyle = c;
    ctx.stroke();
    strokePoly(ctx, [[56, 45], [56, 76], [68, 76]], 5.4, c);
  } else {
    // 北
    strokeLine(ctx, 37, 41, 37, 89, 6.6, c);
    strokeLine(ctx, 20, 64, 37, 64, 6.0, c);
    strokeLine(ctx, 18, 96, 39, 85, 6.4, c);
    ctx.beginPath();
    ctx.moveTo(57, 40);
    ctx.lineTo(57, 92);
    ctx.quadraticCurveTo(57, 101, 66, 101);
    ctx.lineTo(75, 101);
    ctx.lineTo(78, 88);
    ctx.lineWidth = 6.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = c;
    ctx.stroke();
    strokeLine(ctx, 77, 54, 57, 68, 6.2, c);
  }
}

function drawWhiteDragon(ctx: CanvasRenderingContext2D): void {
  // Subtle recessed ivory plate inside double cobalt/slate frame
  roundRectPath(ctx, 19, 41, 57, 62, 6);
  ctx.fillStyle = '#edf1f8';
  ctx.fill();

  // Outer beveled cobalt/slate frame
  roundRectPath(ctx, 18, 40, 59, 64, 6.5);
  ctx.lineWidth = 4.8;
  ctx.strokeStyle = '#2d4a7a';
  ctx.stroke();

  // Inner sharp frame highlight
  roundRectPath(ctx, 25, 47, 45, 50, 3);
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = '#6283b8';
  ctx.stroke();

  // Corner beveled ticks for traditional Haku ceramic look
  const ticks: readonly [number, number, number, number][] = [
    [18, 40, 26, 48],
    [77, 40, 69, 48],
    [18, 104, 26, 96],
    [77, 104, 69, 96],
  ];
  for (const [x1, y1, x2, y2] of ticks) {
    strokeLine(ctx, x1, y1, x2, y2, 2.2, '#2d4a7a');
  }
}

function drawGreenDragon(ctx: CanvasRenderingContext2D): void {
  // Bold emerald 發
  const c = EMERALD;
  // Top radical 癶
  strokePoly(ctx, [[22, 43], [41, 43], [21, 63]], 5.4, c);
  strokeLine(ctx, 24, 50, 30, 55, 4.4, c);
  strokeLine(ctx, 51, 42, 76, 63, 5.4, c);
  strokeLine(ctx, 66, 41, 58, 49, 4.6, c);
  strokeLine(ctx, 74, 48, 65, 55, 4.4, c);

  // Lower horizontal bars
  strokeLine(ctx, 32, 62, 63, 62, 5.4, c);
  strokeLine(ctx, 21, 77, 74, 77, 5.6, c);

  // Left sweep leg
  ctx.beginPath();
  ctx.moveTo(41, 63);
  ctx.lineTo(40, 79);
  ctx.quadraticCurveTo(37, 96, 21, 104);
  ctx.lineWidth = 5.8;
  ctx.lineCap = 'round';
  ctx.strokeStyle = c;
  ctx.stroke();

  // Right L-hook leg
  ctx.beginPath();
  ctx.moveTo(55, 63);
  ctx.lineTo(55, 96);
  ctx.quadraticCurveTo(55, 103, 63, 103);
  ctx.lineTo(74, 103);
  ctx.lineTo(76, 93);
  ctx.lineWidth = 5.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = c;
  ctx.stroke();
}

function drawRedDragon(ctx: CanvasRenderingContext2D): void {
  // Bold crimson 中
  const c = CRIMSON;
  strokePoly(ctx, [[22, 53], [73, 53], [71, 82], [24, 82]], 7.4, c, true);
  strokeLine(ctx, 47.5, 37.5, 47.5, 105.5, 8.0, c);
}

// ============================================================================
// Master Renderer & Cache
// ============================================================================

function drawUprightTile(ctx: CanvasRenderingContext2D, face: TileFace, opts: TileRenderOpts): void {
  if (face === 'back') {
    drawCeramicBack(ctx);
  } else {
    const isAka = face.length === 2 && face[0] === '0';
    drawCeramicFront(ctx, isAka);

    if (face === 'E' || face === 'S' || face === 'W' || face === 'N') {
      drawWind(ctx, face);
    } else if (face === 'Wh') {
      drawWhiteDragon(ctx);
    } else if (face === 'G') {
      drawGreenDragon(ctx);
    } else if (face === 'R') {
      drawRedDragon(ctx);
    } else if (face.length === 2) {
      const suit = face[1]!;
      const d = Number(face[0]!);
      const rank = d === 0 ? 5 : d;
      if (suit === 'm') drawManzu(ctx, rank, isAka);
      else if (suit === 'p') drawPinzu(ctx, rank, isAka);
      else if (suit === 's') drawSouzu(ctx, rank, isAka);
    }
  }

  // Highlight rim (gold / jade / danger) — keeps ivory clean and readable
  if (opts.highlight) {
    const rim = RIM_COLORS[opts.highlight];
    roundRectPath(ctx, 3.5, 3.5, HD_TILE_W - 7, HD_TILE_H - 7, 9);
    ctx.fillStyle = rim.wash;
    ctx.fill();
    roundRectPath(ctx, 2.5, 2.5, HD_TILE_W - 5, HD_TILE_H - 5, 10);
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = rim.stroke;
    ctx.stroke();
  }

  // Subtle dusk dim overlay (e.g. tsumogiri discards)
  const dim = opts.dim ?? 0;
  if (dim > 0) {
    roundRectPath(ctx, 2, 2, HD_TILE_W - 4, HD_TILE_H - 4, 10);
    ctx.fillStyle = `rgba(28, 22, 48, ${Math.min(0.7, dim * 1.4).toFixed(2)})`;
    ctx.fill();
  }
}

export function mahjongTileHD(face: TileFace, opts: TileRenderOpts = {}): HTMLCanvasElement {
  const sideways = !!opts.sideways;
  const dim = opts.dim ?? 0;
  const hl = opts.highlight ?? '';
  const key = `${face}:${sideways ? 1 : 0}:${dim.toFixed(2)}:${hl}`;
  const hit = hdCache.get(key);
  if (hit) return hit;

  const cv = dom.el('canvas');
  cv.width = sideways ? HD_TILE_H : HD_TILE_W;
  cv.height = sideways ? HD_TILE_W : HD_TILE_H;
  cv.className = sideways ? 'mj-tile mj-tile-hd sideways' : 'mj-tile mj-tile-hd';

  const ctx = cv.getContext('2d');
  if (ctx && typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function') {
    if (sideways) {
      ctx.save();
      ctx.translate(0, HD_TILE_W);
      ctx.rotate(-Math.PI / 2);
      drawUprightTile(ctx, face, opts);
      ctx.restore();
    } else {
      drawUprightTile(ctx, face, opts);
    }
  }

  hdCache.set(key, cv);
  return cv;
}

export function mahjongTileHDById(id: mahjong.TileId, akaDora = true, opts: TileRenderOpts = {}): HTMLCanvasElement {
  return mahjongTileHD(mahjong.tileCode(id, akaDora), opts);
}
