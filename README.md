# Layer 777 Riichi Mahjong

Standalone snapshot of the four-player Japanese Riichi Mahjong engine, procedural Canvas 2D tile renderers, table UI, interactive tutorial, and multiplayer service extracted from Layer 777.

## What's Inside

### `shared/`
- **`mahjong.ts`** — Pure, deterministic, zero-dependency TypeScript Riichi Mahjong engine: 136-tile wall with Aka-dora and 14-tile wanpai, Tonpuusen and Hanchan match flow, Chi/Pon/Kan/Riichi/Ron/Tsumo claim windows, all three Furiten rules, Kuikae guard, Shanten/Waits/Ukeire, standard Riichi Yaku + Han/Fu scoring tables, and a yaku-aware defensive bot.
- **`mahjong-net.ts`** — Transport-agnostic wire protocol types and timer constants.

### `client/`
- **`mahjong-tile-hd.ts`** — Anti-aliased procedural Canvas 2D vector tile renderer (`95x130px`, `130x95px` sideways). Zero external image assets and zero OS CJK font dependencies. Reserves a blank top-left corner for clean index badges.
- **`mahjongtiles.ts`** — Crisp procedural pixel-art tile renderer covering all 34 faces, 3 Aka-dora red fives, mini river tiles, and face-down backs.
- **`mahjong-ui.ts` & `ui-mahjong.css`** — Full table UI, call prompts, score overlays, round transitions, and styling.
- **`mahjong-tutorial.ts`** — Interactive step-by-step Riichi Mahjong tutorial.
- **`mahjong.ts`** — Thin world integration wrapper extracted for reference.

### `server/`
- **`mahjong-service.ts`** — Matchmaking, tables, timers, Elo ratings, reconnect grace, and room transport hooks (extracted as reference).
- **`mahjong.ts`** — World station integration wrapper (extracted as reference).

### `test/`
- **`mahjong.test.ts`** — Engine, scoring, yaku, furiten, bot, and pixel tile tests.
- **`mahjong-service.test.ts`** — Service and multiplayer flow tests.
- **`mahjong-tutorial.test.ts`** — Tutorial flow tests.

## Notes

`shared/mahjong.ts` can be dropped directly into any TypeScript/JavaScript project with no dependencies. The procedural tile renderers only need a browser `HTMLCanvasElement` (replace the tiny `rootScope().el('canvas')` helper with `document.createElement('canvas')`). The `server/`, `client/mahjong-ui.ts`, and `test/mahjong-service.test.ts` files are extracted directly from Layer 777 so imports referencing `@bb/shared`, `./core/*`, or game rooms are left in place as reference.

## License

MIT — see [LICENSE](LICENSE).
