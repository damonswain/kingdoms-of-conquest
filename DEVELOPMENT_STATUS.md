# Development status

Last updated: 2026-12-14 (garrisoned archers add arrows to fortresses and castles)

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

## Verified

- `npm run typecheck`: clean. `npm run build`: succeeds.
- `npm test`: **259 tests in 10 files pass** (2026-12-14). `tests/volley.test.ts` (86 tests) covers the occupancy thresholds for both example capacities and the formula for every capacity from 1 to 90, real projectile counts, eligible and ineligible unit types, mixed garrisons, veterans counting once, arrow damage on impact, unchanged rate of fire, target spreading, single targets, soldiers before villagers, neutral and allied civilizations, kill attribution, immediate recalculation (leave, enter, death, upgrade, capacity technology and multiplier), healing while firing, save and load, a save without the new settings, AI castles and AI staffing, every option of the defense advisor's staffing, manual priority, and a 12-castle load test (0.25 ms per tick with all of them full and firing, against 0.16 ms empty). Deliberately breaking the threshold comparison, the auto-release exemption, the manual-release hold, the overkill check, the share cap and the nearest-enemy ordering each made tests fail.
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

- Garrisoned archers: the overkill check looks only at the arrows of the volley being fired, not at arrows already in the air. Auto-release sends healed archers out of a building unless the Defense advisor or the AI stationed them there. Computer opponents man strongholds only while an enemy is near (no standing garrisons), and Easy opponents never do. Selecting an enemy stronghold still shows only its name and health.

- Villagers do not switch to a different resource when theirs runs out, and do not look beyond 40 tiles or into unexplored land; they stand idle with a message instead.

- The campaign advisor is competent, not clever: it marches at the pace of its slowest units, picks the best-scoring known building as its objective, and judges odds by rough strength. Siege escorts are simple guard orders. It defeated an Easy opponent on its own; harder opponents were not tested.
- Automated wall building lays a full palisade ring around the main Town Center (only if you tick it).
- The economy advisor does not build markets, trade or fish, and villagers still pile onto one bush or tree.
- Computer opponents do not use the new campaign logic and still ignore fog when choosing targets (they do share the stronghold-staffing code with the Defense advisor).
- Trees sway in three steps rather than smoothly; there is no separate running animation.
- The top-down ¾ view and procedural art are more detailed than before but are still simple shapes, not painted sprites.
- The music is a single song on repeat: it no longer changes with exploration or battle, and the “Dynamic music” setting was removed with the generated music. Sound effects are synthesised; see the note above about not having been listened to.
- Some ⌘ shortcuts are taken by the browser or macOS. `Esc` and arrow keys cannot be rebound.
- One map; no naval units.

## Recommended next steps

1. Listen to the song against the effects and adjust the default music volume; add more songs if one on repeat wears thin.
2. Play full matches with different advisor combinations; tune campaign retreat odds and economy weights.
3. Spread gatherers across nearby bushes and trees.
4. Let computer opponents use the campaign and defense logic.
5. More maps; smooth tree sway; a run cycle; painted portraits.
