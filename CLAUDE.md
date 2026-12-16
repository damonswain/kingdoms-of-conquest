# Kingdoms of Conquest — notes for Claude

Single-player medieval RTS. TypeScript + HTML5 Canvas 2D + Web Audio + Vite, no game framework, no backend. Runs at http://localhost:5183.

## Commands

- `npm run dev` — Vite dev server on port 5183 (`.claude/launch.json` config `kingdoms`). Vite refuses a second instance; if one is running, reuse it.
- `npm test` — Vitest (headless tests in `tests/`). `KOC_VERBOSE=1 npx vitest run tests/autopilot.test.ts --disable-console-intercept` prints a minute-by-minute log of a kingdom on full autopilot.
- `npm run bench` — army benchmark (`bench/army.bench.ts`); add `-- --disable-console-intercept` to see output
- `npm run typecheck` — `tsc --noEmit`; keep it clean
- `npm run build` — production build

Run typecheck and tests after every change outside `src/ui` and `src/rendering`; check the browser for UI, graphics and audio changes.

## Architecture

The simulation is headless and deterministic; the browser layer reads it and issues commands.

- `src/core/types.ts` — all state types. `GameState` is plain serialisable data. Fixed tick `TICK = 0.1` s; map 256×256.
- `src/core/game.ts` — `Game` wraps the state and owns *derived* caches. `rebuild()` recreates them; anything not in `GameState` must be rebuildable. `tick()` is the only place time advances.
- `src/core/commands.ts` — every player/AI/advisor action. Returns `''` or an error message. `actor`/`asAutomation()` mark who is issuing commands (see below).
- `src/config/*` — all balance data. Change numbers here, not in systems.
- `src/entities/stats.ts` — effective stats are always derived: `(base × civ + tech) × rank multiplier × global multiplier`. Never store boosted stats.
- `src/combat/volley.ts` — how many arrows a stronghold fires per attack and at whom. The count is always derived from the garrison (`arrowCount`, `buildingArrows`, `volleyInfo` for the HUD); `fireVolley` is the only place building projectiles are created.
- `src/combat/`, `src/healing/`, `src/resources/`, `src/diplomacy/`, `src/pathfinding/`, `src/systems/`, `src/save/` — as named.
- `src/ai/ai.ts` — computer opponents **and the shared planner**: `collect`, `assignGather`, `allocate`, `build`, `findSpot`, `staffFoundations`, `layWallRing`, `threatsNear`, `repairOne`, `staffStrongholds` all take a `Base` context, so the same code plans for AI players and for the human's advisors. Do not write a second economy planner.
- `src/automation/` — the human player's advisors ("Kingdom management"). State is `GameState.auto` (`state.ts`), so it is saved. `index.ts` thinks once per game second and exports the controls (`setSystem`, `assignUnits`, `startCampaign`, …). `budget.ts` is the shared resource manager; `economy.ts`, `production.ts`, `campaign.ts`, `defense.ts`, `research.ts` are the advisors.
- `src/rendering/` — all art is drawn in code with Canvas and cached; there are no image files. `materials.ts` is the shared kit (canvas helpers, colour maths, the `PAL` palette, masonry / timber / roofing / cobbles, doors, windows, props). `buildingArt.ts` draws every building from structural pieces (`hall`, `gable`, `boxTower`, `roundTower`, `curtain`, `gateway`) on two layers: `g` ground (flat, no shadow) and `x` structure. `sprites.ts` is the public API and cache: unit atlases (10 frames × 2 facings, outlined), building sprites with damage and construction stages, each building's cast-shadow sprite, trees, resource nodes, icons. `renderer.ts` paints terrain per chunk with a software shader (cached, two levels of detail), then shadows, then buildings / units / trees sorted by base line, then effects, cloud shadows and fog.
- `src/ui/` — `app.ts` (loop, settings, camera), `input.ts`, `hud.ts`, `menus.ts`, `panels.ts` (dashboard, settings tabs, shortcut editor), `actions.ts` (action registry), `keybinds.ts` (shortcut profiles), `audio.ts` (background song, generated ambience and effects).

## Rules that must keep holding

- Rank thresholds 25/50/100 and multipliers exactly 1/2/3/4× base health and attack; promotion preserves health percentage (`applyRank`).
- Only the unit landing the killing blow gets the kill; buildings never do. Unit-line upgrades go through `convertUnitType`.
- Human is always player 0; wildlife has owner −1. No population cap. AI receives no hidden resources.
- **Automation never cheats and never overrides the player.** Advisors act only through `commands.ts` inside `asAutomation()`, pay normal costs, and gate every purchase through `c.afford(cost, category)` (the budget). `u.manual` units are never touched; a manual order sets `u.ovr` and advisors leave the unit alone until it is cleared. The player's own retreat rules (`player.retreat`) are separate from the advisors' veteran protection (`auto.campaign.vetThresholds`).
- A campaign attacks only `auto.campaign.target` and halts when `g.hostile(0, target)` is false. `combat.acquire` filters targets for soldiers with `job === 'front'`.
- Advisors for the human respect fog: resource searches take `c.seen` (the explored mask) and objectives use `b.seen`.
- **Every player action goes through the action registry** (`src/ui/actions.ts`): id, name, contexts, default keys, `check` (returns a reason string when unavailable) and `run`. HUD buttons and hotkeys both call `App.act(id)`. Never hardcode a key in `input.ts`; add an action. `Esc` and arrow keys are the only fixed keys.
- New state fields: add to `GameState`, default them in `setup.ts`, and handle old saves in `migrate()` (`src/save/serialize.ts`). `SAVE_VERSION` is 2 (v1 lacked `auto`; `normalizeAuto` fills it in).
- A villager has "arrived" when its tile touches the target (`touching()` in `core/game.ts`), which is exactly the pathfinder's reach-1 goal. Never test arrival with a distance to the centre: the two disagree at tile edges and the villager stops for good. Gather order phases: 0 walk to source, 1 work, 2 deliver, 3 cut a way out of regrown trees. Replacement sources come from `findReachableSource` (walkable, explored for the human, within `GATHER_RANGE`).
- Garrisoned archers add arrows, never speed, range or per-arrow damage: 1 + one per occupancy threshold reached (`settings.garrison.volley`), archers ÷ the real `garrisonCapacity`. Never store the arrow count. Eligibility is `settings.garrison.volley.eligible` (default: units with `garrisonFire` in `config/units.ts`); every archer counts once whatever its rank, and building projectiles stay `fromBuilding` so nobody inside earns kills.
- The Town Center is crewed by villagers: `settings.garrison.volley.villagersPerArrow` (5) gives it one extra arrow per five villagers inside, and `volleyCapable` is false for it so archers are never stationed there. `ringBell` / `allClear` (`core/commands.ts`, action `tc.bell`) send nearby villagers in and back; `u.bell` holds what each returns to and is dropped by any manual order or manual release, and `b.bell` is the Town Center's rung state.
- `u.station` marks an archer stationed in a stronghold by `staffStrongholds` (`ai/ai.ts`, used by the AI and by the Defense advisor's "Staff defensive buildings", which is off by default). Only stationed archers are ever released by it; stationed archers are exempt from auto-release; a manual order clears the mark, and a manual release sets `b.staffHold` so the advisor keeps away for `STAFF_HOLD` seconds.
- Use `g.rand()` inside the simulation, never `Math.random()`.
- Do not add UI for features that do not work.
- Rendering: never set `imageSmoothingQuality = 'high'` on the main canvas (it cost a 10× frame-rate drop). Sprites are cached; do not draw complex shapes per frame per unit.
- Art conventions: 32 logical pixels per tile, sprites stored at 2× (`S`). Light comes from the upper left: right-hand faces are shaded and shadows fall to the right. Buildings are seen from the front and slightly above with a slice of the right-hand side; `BTOP` (56) is the headroom above the footprint. Use `hash()` for texture, never `Math.random()`, so sprites are identical every time. Flat things (yards, paving, fields) go on the ground layer, or they will cast a shadow.
- Building shadows are separate sprites drawn in one pass before any building (`buildingShadow`, `SHADOW_PAD`), so a shadow lies on the ground and never on a neighbour. Stone walls and palisades have three pieces chosen from their neighbours each frame (`wallVariant`: `h`, `v`, `x`).
- Changing `UFRAMES`, `UCELL`, `BTOP` or the tree sprite size affects the renderer and the sprite gallery; they read the exported constants (`UFEET`, `TREE_FOOT`), so change those, not numbers in `renderer.ts`.
- Ambience and sound effects are synthesised. The only audio file is the owner's background song, `src/assets/music/building-a-kingdom.mp3`, imported in `audio.ts` so Vite bundles it; never load audio from the network, so the game stays offline. The song pauses rather than plays silently when muted, hidden or at zero volume.

## Testing

`tests/helpers.ts` builds a quiet two-player world (`testGame`), advances time (`run(g, seconds)`) and spawns units/buildings. `tests/hotkeys.test.ts` shows how to drive the action registry with a fake app and no DOM. In the browser `window.__game` and `window.__app` expose the running game; the developer panel has a sprite gallery.
