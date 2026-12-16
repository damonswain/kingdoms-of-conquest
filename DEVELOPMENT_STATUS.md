# Development status

Last updated: 2026-12-16 (three development cycles: graphics, animation, mechanics, AI, performance, QA)

## Three development cycles, 2026-12-15 to 2026-12-16

Specialist agents worked in separate worktrees; each branch was reviewed on screenshots and numbers, merged, tested and compared with the build before it. Tags: `cycle-0` (start), `cycle-1`, `cycle-2`, `cycle-3`. The loop is described in `tools/DEV_LOOP.md`.

| | cycle-0 | cycle-3 |
|---|---|---|
| Automated tests | 290 | 361 |
| Simulation, 2,000 units | 18.7 ms per tick | about 9.4 ms |
| Soldiers overlapping, 300-unit battle | 60 % | about 5 % |
| Hard opponent at 20 minutes (villagers / soldiers) | 31 / 23 | 47 / 37 |
| Villagers sharing a tile while gathering | 84 % | 7 % |
| Unit sheets with clipped figures | 57 of 86 | 0 of 262 |
| AI takes a walled castle held by 20 archers | 0 of 5 | 4 of 5 |

**Graphics.** Seamless terrain with crisp grass, packed roads, yards and paths, shallows and natural shores; hand-worked fields of four crops; dense woods; solid buildings with side walls and real roofs, a look per age, four house plans, castles that dominate and differ by civilization; construction that follows the building's outline; fires anchored to roofs; ruins; restyled panels.

**Units.** Whole riders (they were cut off at the top), five distinct work motions, an eight-frame walk, gallop, wind-up and follow-through for every weapon, falls, flinches, arcs and debris; civilization-specific kit; rank shown by gear; hidden units drawn as silhouettes.

**Play.** Fair but much stronger opponents with distinct personalities, massed attacks, sieges and proper endings; armies that keep their spacing and march together; economy advisor reaches distant deposits; builders resume their work; grouped battle messages; building control groups; `J` to the last attack.

**Bugs fixed.** Villagers trapped by the bell when a Town Center falls; loaded saves drifting from the original (house bonus, fog, last alarm, path cache); conquest campaigns that never finished; the cut-off garrison list and its jumping scroll position; control groups filling with the dead; **armies parking in a dead end on very long marches** (the route search gave up early; in the game since the first version); units stuck for good in small pockets between trees and rocks.

**Tried and dropped.** Cart ruts (looked like outlines when zoomed out), strict worker caps per tree (25 % less wood), pushing blocked soldiers straight in (overlap rose to 25 %), a rewritten A* inner loop (slower).

## Working

From the first version: new game setup with presets and validation, Conquest and Endless sandbox, one handcrafted 256×256 map with fog of war, four resources with renewable sources, 19 building types, three ages, technology tree, four civilizations, individual soldiers with linear veteran ranks, garrison healing, automatic retreat, combat with counters and formations, AI opponents, diplomacy, Hall of Heroes, statistics, save/load, speeds 0.5×–5×, developer panel.

Added in Update 2:

- **Kingdom management**: six independent advisors (economy, army production, military campaign, defense, research, age advancement) with a dashboard, live status, a shared resource manager with player-ranked priorities, manual / automated / overridden unit control, presets (save, load, export, import), and a top-bar indicator. Stored in saved games.
- **Action registry and shortcuts**: 200 actions; per-context bindings for every key with modifiers; conflict handling; profiles (Classic RTS, Minimal, custom) with duplicate / rename / export / import / restore; stored in the browser, independent of saves.
- **Interface**: bottom HUD about a sixth of the window (was roughly 240 px fixed), three compact panels, tabs instead of taller panels, panels fold away when nothing is selected, hide/show shortcut, adjustable size / scale / opacity / minimap, compact mode, full battlefield mode, collapsible messages and a message log, richer tooltips.
- **Quality of life**: repeat production, multi-building selection with shared orders, Shift-click ×5 and Ctrl/⌘-click large batches, rally modes (join army, defense or a control group), quick save.
- **Graphics**: sharp rendering on Retina displays; shaded terrain with blended, non-grid borders, flowers, stones, reeds, worn ground under buildings; nine tree shapes drawn per frame with wind sway; buildings in three-quarter view with per-civilization materials, flags, chimney smoke, turning windmill sails, three construction stages and two damage states; unit atlases with walk, attack, work and fallen frames, tools and carried resources for villagers; soft shadows; smoothed fog; particles; Low / Medium / High presets.
- **Audio**: the background song “Building a Kingdom” (a bundled MP3, 3 min 10 s, repeating with a 4-second pause; added 2026-12-13 in place of the generated music, whose code is kept in `backups/audio-with-generated-music.ts`), a short generated flourish on victory or defeat, wind / leaves / water / birds / farm / village ambience that follows the camera, work and combat sounds with voice limiting, five volume controls.

Added 2026-12-14 — **garrisoned archers**:

- Fortresses and castles fire 1 arrow plus one for each occupancy threshold (25 / 50 / 75 / 100 % of the real garrison capacity) reached by eligible archers inside, up to 5; watchtowers and Town Centers stay at 1. Rules in `src/combat/volley.ts`, settings in `settings.garrison.volley` (`src/config/garrison.ts`), eligibility from `garrisonFire` in `src/config/units.ts`. The count is derived from the garrison every time, never stored.
- Each arrow is its own projectile from a different point of the building at a slightly different speed, with normal building damage; the reload is unchanged. Volleys spread over the nearest enemies (soldiers first) and skip enemies that earlier arrows of the same volley should kill.
- HUD readout on the selected stronghold (archers, occupancy bar with threshold marks, arrows now / most, damage, next arrow) with a tooltip; in-game help and building tooltips updated.
- Computer opponents: Normal, Hard and Expert station archers in a threatened fortress or castle and release them when it is quiet (`staffStrongholds` in `src/ai/ai.ts`, shared with the player's advisor). Easy never does.
- Defense advisor: optional **Staff defensive buildings** (off by default) with target occupancy, castle / fortress preference, maximum share of archers, and release-when-quiet or standing garrison.
- New-game Advanced settings: maximum arrows per building, extra-arrow damage, spreading on/off, veteran option (off).

Added 2026-12-14 — **the town bell**:

- *Ring bell* at a Town Center (button on its first tab, `B` with it selected, action `tc.bell`; also works with nothing selected, on the Town Center nearest the last alarm). The owner's villagers within `settings.garrison.bellRadius` (24 tiles) run inside; overflow goes to another stronghold in reach. Each remembers its order, queue and advisor state (`u.bell`), and *All clear* (the same button) releases them and restores it. A manual order or a manual release drops a villager from the bell. Commands: `ringBell` / `allClear` in `src/core/commands.ts`.
- The Town Center fires one arrow plus one per five villagers inside (`settings.garrison.volley.villagersPerArrow`, maximum 5; four with its normal capacity of 15). It is crewed by villagers only: archers add nothing there and are never stationed in it. Computer opponents get the same arrows whenever their villagers shelter.
- HUD: the Town Center shows villagers inside, an occupancy bar with a mark at each five, arrows now and at most, and what the next arrow needs; rings spread from the tower while the bell is rung; a three-stroke bell sound (generated).
- `tests/bell.test.ts` (31 tests): the arrow counts, real projectiles, soldiers not counting, castles unaffected, Great Halls, AI Town Centers, who answers the bell and who does not, the reach setting, the all clear restoring each villager's exact job with the economy advisor running, overflow, ringing twice, manual orders and releases, save and load, an older save, and the action and hotkey. Breaking the per-five rule, the villager-only rule, the restore, the radius and the manual-release rule each made tests fail. Checked in the browser: 11 villagers answered, the Town Center fired three arrows with ten inside, and after the all clear all ten were back at work. The bell sound has not been listened to.

Added 2026-12-14 — **visual upgrade pass** (all art is still original and drawn in code; no image files, nothing copied from other games):

- **Buildings** redrawn from shared materials (coursed masonry with uneven blocks, timber framing, tile / slate / thatch / turf roofing, cobbles) and structural pieces (hall, gabled wing, square and round towers, curtain wall, gateway). The castle is layered back to front: rear wall and roofed round towers, a stepped keep with a turret, side wall-walks, then the front curtain, gatehouse and two great round towers. The fortress has a keep inside four turrets; the watchtower has a battered base, a timber gallery and a pointed roof. Town Center, monastery (a chapel with its gable to the front), barracks and siege workshop gained gabled wings. Farms have ridged rows of green and ripe grain. Each civilization keeps its own walls, roofs and trim; owners show in banners, flags, shutters and awnings.
- **Walls** join up: stone walls and palisades have east-west, north-south and corner pieces picked from their neighbours; gates are small gatehouses.
- **Shadows**: every building casts a shadow made from its own silhouette, drawn in a pass before any building. Trees and units throw theirs to the same side.
- **Terrain**: richer grass (dry meadow and lush regions, blade grain, darker clumps, shrubs), scattered bare earth, pebbly dirt, ground trodden bare for two tiles around buildings, and mountains drawn as clusters of faceted crags (large inside a range, boulders at its edge) instead of triangles.
- **Trees and resources**: eleven tree kinds (oaks, beech, apple, birch, three conifers, poplar, golden ash) with layered, shaded foliage and taller trunks; gold is a rock pile with bright seams and nuggets; stone is pale quarry rock with dressed blocks; fuller berry bushes.
- **Units**: a dark outline around every frame, shaded torsos and limbs, faces, belts, better horses (shaded barrel, head, hooves, bridle), and an idle breathing frame. Veterans add a hem, buckle, shield boss and saddle trim in their rank metal on top of the existing helmets, pauldrons, capes, plumes and Gold halo; faction colour stays on tunic, shield and caparison.
- **Atmosphere**: softer fog edges with a cool veil over explored land, and slow cloud shadows (part of the environmental-animation setting).

### How the visuals are made

| Part | How it is drawn | Cached? | Easy to change | Performance-sensitive |
|---|---|---|---|---|
| Ground (grass, dirt, sand, rock, water) | Software shader per 16×16-tile chunk, `genBase` in `renderer.ts` | Yes, per chunk, two levels of detail | Colours and noise in `genBase` | Only when a chunk is first painted (budgeted per frame) |
| Ground details (tufts, flowers, shrubs, stones, crags, bridges) | Canvas shapes on the chunk, `decor` / `crag` | With the chunk | Yes | No |
| Buildings | Canvas shapes, `buildingArt.ts` from `materials.ts` | Yes, per type / civilization / colour / damage / wall piece | Yes: one `case` per building | No (one image per building per frame) |
| Building shadows | Sheared silhouette of the structure layer, `sprites.ts` | Yes | `SHADOW_SHEAR`, `SHADOW_FLAT` | One extra image per building |
| Flags, smoke, windmill sails, fire | Canvas shapes every frame, `renderer.ts` | No | Yes | Small; skipped when zoomed far out |
| Units | Canvas shapes into atlases, `drawMan` / `drawHorse` / `drawSiege` in `sprites.ts` | Yes, per type / colour / rank / tool | `LOOKS` table and the draw functions | **Yes**: one image per unit per frame; never draw shapes per unit |
| Trees | Canvas shapes, `treeSprite` | Yes, per kind and sway step | Yes | **Yes** up close (one image per tree per frame); baked into chunks when zoomed out |
| Resource nodes | Canvas shapes, `nodeSprite` | Yes | Yes | No |
| Fog of war | One texel per tile, blurred, scaled up | Until visibility changes | `updateFog` | Rebuilt only when the fog changes |
| Minimap | Pixels from terrain, plus rectangles | Base every 3 s | Palette in `drawMinimap` | No |

## Verified

- `npm run typecheck`: clean. `npm run build`: succeeds.
- `npm test`: **290 tests in 11 files pass** (2026-12-14, after the town bell; 259 before it). `tests/volley.test.ts` (86 tests) covers the occupancy thresholds for both example capacities and the formula for every capacity from 1 to 90, real projectile counts, eligible and ineligible unit types, mixed garrisons, veterans counting once, arrow damage on impact, unchanged rate of fire, target spreading, single targets, soldiers before villagers, neutral and allied civilizations, kill attribution, immediate recalculation (leave, enter, death, upgrade, capacity technology and multiplier), healing while firing, save and load, a save without the new settings, AI castles and AI staffing, every option of the defense advisor's staffing, manual priority, and a 12-castle load test (0.25 ms per tick with all of them full and firing, against 0.16 ms empty). Deliberately breaking the threshold comparison, the auto-release exemption, the manual-release hold, the overkill check, the share cap and the nearest-enemy ordering each made tests fail.
- Visual upgrade, checked in the browser on 2026-12-14 at 1280×860 and 2× pixel density: every building for all four civilizations, three construction stages and two damage states, all wall pieces joined in a run with a corner and a gate, every unit type at all four ranks, a forest, mountains, gold and stone, zoom 0.5× / 1× / 2.6×, a new game with fog and the economy advisor building, and a 1,000-unit battle; no console errors. Drawing cost measured before and after on the same scenes: settlement 1.65 → 1.69 ms per frame, forest 0.87 → 0.91 ms, zoomed out 0.26 → 0.23 ms, battle 6.08 ms with 855 units on screen → 6.84 ms with 979 (about 7 µs per unit both times). Typecheck, all 259 tests and the production build pass; the script grew from 389 to 419 kB.
- Checked in the browser on 2026-12-14 (test battlefield): a full castle loosing five separate arrows at five knights; the HUD readout and tooltip at 0, 10, 18 and 30 archers; the watchtower line; the Staff defensive buildings controls; the advisor sending 10 of 21 archers into the castle nearest the enemy and returning them to their posts afterwards; the new Advanced settings rows; no console errors; 60 fps. Not checked in the browser: a computer opponent doing it in a real match (headless test only), and the volley sound, which like all audio has not been listened to.
- Before that: **173 tests in 9 files.** `tests/gathering.test.ts` (added 2026-12-13) covers the gatherer fixes below, including 21-minute runs of 24 villagers on four maps with no villager idle or stalled.
- Earlier suites: New in this update: the resource manager (priorities, reservations, reserves), economy automation (villager targets, custom allocation, depleted deposits, permissions), manual overrides and manual units, pause / disable, army production in all three modes, replacement rules, unit-line upgrades, reserves versus the age advisor, research and age limits, campaign start / targeting / diplomacy halt / retarget / minimum size, veteran protection, defense response and return to posts, marked areas, repeat production, shared orders, rally modes, save/load of automation and a version-1 save migration, hotkey profiles, contexts, conflicts, persistence, and action behaviour (including "farm shortcut goes straight to placement"). `tests/autopilot.test.ts` runs a kingdom entirely on advisors for 40 game minutes against an Easy opponent: it reached the Castle Age at 14 minutes and defeated the opponent at about 27, and its resource ledger balanced exactly (stock = start + gathered − spent).
- Checked by hand in the browser: compact HUD at 1024×768, 1440×900 and 1920×1080; tabs; tooltips; Shift-click batches; hide HUD; farm shortcut → placement; shortcut editor (assign, fall-through hints, persistence, restore); Kingdom dashboard (switches, live status, economy and campaign forms, starting a campaign); advisors building a town and training an army; settings tabs; save and load with automation; loading a save made before this update; sprite gallery for every unit, rank, building and civilization; a 100-Gold-veteran army; battles of about 200, 1,100 and 1,900 units.
- Audio was checked by measurement only. The song was measured in a running game on 2026-12-13: it starts on the first click, its position advances in real time, signal reaches the music channel (peak 0.11 at the default 30% volume, 0.96 at 100%, no clipping), mute and zero volume pause it, it resumes where it stopped, and after the end it restarts about 4 seconds later. Sound effects were measured the same way earlier. **Nobody has listened to any of it through speakers.**

Not checked by hand: a full match played to the end with the mouse, every strategy of the campaign advisor in a real game, defensive wall building in the browser, preset export/import through the file dialog, Safari and Firefox.

## Performance (measured 2026-12-12, this Mac)

Headless simulation, mixed armies fighting, cost per 0.1 s tick (`npm run bench`):

| Units | Average | 95th percentile | Worst |
| ---: | ---: | ---: | ---: |
| 100 | 0.32 ms | 0.79 ms | 5.4 ms |
| 250 | 0.75 ms | 1.5 ms | 3.1 ms |
| 500 | 1.9 ms | 3.9 ms | 5.5 ms |
| 1,000 | 6.3 ms | 13.1 ms | 14.1 ms |
| 2,000 | 17.5 ms | 31.9 ms | 34.7 ms |

The budget is 100 ms per tick at 1× speed and 20 ms at 5×. Automation adds one think per game second and did not change these figures measurably.

In the browser (embedded preview pane, 1440×900 at 2× pixel density, High graphics), JavaScript time per frame: about 1.6 ms drawing with 200 units, 3.2 ms with 1,100 units on screen, 5.8 ms with 1,900. That pane never exceeded about 30 frames per second in these tests regardless of settings — it held 30 fps at 1,900 units — so true frame rates in a normal browser window were not measured. "No population cap" still does not mean unlimited performance.

## Fixed 2026-12-13: villagers stopping

Villagers used to stop cutting wood and mining on their own. Four causes, all in `src/resources/gathering.ts` and `src/systems/movement.ts`:

- **Off-centre arrival.** The pathfinder delivers a unit to any tile touching its target, but the work check wanted it within 1.25 tiles of the centre. A villager nudged to the far side of that tile was told "arrived" and "too far" at once and went idle (or, at a drop-off or building site, stood there for good). Arrival is now "my tile touches it" everywhere (`touching` in `core/game.ts`).
- **Short, straight-line replacement search.** When a tree or deposit ran out the villager looked 16–18 tiles around the old one in a straight line, so it quit when the nearby copse was gone and could pick trees it could not walk to. It now floods outward over walkable ground from where it stands (`findReachableSource`), up to 40 tiles, explored land only for the human.
- **Sealed in by regrowth.** Trees growing back behind a wood cutter could box it in with a full load. It now fells the tree in its way (`exitTree`, gather phase 3) and carries on.
- **Wobbling against an obstacle.** `moveDirect` slid past the target's row, then back, every tick, which never counted as stuck. The slide no longer overshoots.

A villager now goes idle only when nothing of that resource is left within reach (it first delivers what it is carrying, and the player gets a message), or when there is no drop-off.

## Known limitations

- Visuals: the art is drawn in code in an oblique view on a square grid, not painted or isometric; that projection is now the largest remaining difference from the owner's reference pictures. Roofs over deep blocks lean so steeply that the far slope is hardly seen; round towers and the mill are still drawn front-on. Damage has two steps plus fire.
- The Aggressive personality is the weakest at Hard (0 wins, 3 draws, 2 losses against Balanced). Expert is only slightly ahead of Hard.
- The player's advisors lose to Hard and Expert opponents (4 of 5 QA matches): the default army target of 40 and 6 parallel orders are too low against armies of 90 and more, while thousands of resources sit unused.
- The campaign status text flickers between "Recovering" and "Waiting for reinforcements".
- The first frame after starting or loading a game takes 400-500 ms, and an autosave drops a frame (about 29 ms).
- Very large battles use about 160 MB for unit pictures while on screen; it is released afterwards.
- Not checked: audio, Safari and Firefox, mouse-driven play over a full match, frame rate in a normal window.

- Town bell: a bell does not ring itself and the all clear is never automatic. Computer opponents do not ring a bell as such; the Hard and Expert ones already send villagers to shelter, which earns the same arrows.
- Garrisoned archers: the overkill check looks only at the arrows of the volley being fired, not at arrows already in the air. Auto-release sends healed archers out of a building unless the Defense advisor or the AI stationed them there. Computer opponents man strongholds only while an enemy is near (no standing garrisons), and Easy opponents never do. Selecting an enemy stronghold still shows only its name and health.

- Villagers do not switch to a different resource when theirs runs out, and do not look beyond 40 tiles or into unexplored land; they stand idle with a message instead.

- The campaign advisor is competent, not clever: it marches at the pace of its slowest units, picks the best-scoring known building as its objective, and judges odds by rough strength. Siege escorts are simple guard orders. It defeated an Easy opponent on its own; harder opponents were not tested.
- Automated wall building lays a full palisade ring around the main Town Center (only if you tick it).
- The economy advisor does not fish..
- Computer opponents do not use the new campaign logic and still ignore fog when choosing targets (they do share the stronghold-staffing code with the Defense advisor).
- Trees sway in three steps rather than smoothly.
- The music is a single song on repeat: it no longer changes with exploration or battle, and the “Dynamic music” setting was removed with the generated music. Sound effects are synthesised; see the note above about not having been listened to.
- Some ⌘ shortcuts are taken by the browser or macOS. `Esc` and arrow keys cannot be rebound.
- One map; no naval units.

## Recommended next steps

After the three cycles, in order of effect: (1) decide on an isometric view, the one large step left towards the reference pictures; (2) let the advisors scale the army to what they can afford; (3) a second and third map, since every match is on the same one; (4) an Aggressive personality that can win at Hard; (5) sound review by ear; (6) start-up and autosave hitches.

1. Listen to the song against the effects and adjust the default music volume; add more songs if one on repeat wears thin.
2. Play full matches with different advisor combinations; tune campaign retreat odds and economy weights.
3. Smooth tree sway; painted portraits.
