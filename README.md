# Kingdoms of Conquest

A single-player medieval real-time strategy game that runs entirely in your browser, offline, on your Mac.
Original code, original graphics drawn entirely in code (no image files), and generated sound effects. The background music is the song “Building a Kingdom”, supplied by the game's owner and stored in `src/assets/music/`.

## Play in your browser

The latest version is online at **https://kingdoms-of-conquest.vercel.app** — nothing to install. It is rebuilt automatically whenever the `main` branch changes. Saved games and settings are kept in the browser you play in.

## Get the game

To run it on your own computer instead (works offline):

You need [Node.js](https://nodejs.org) 18 or newer. Then either download the ZIP from the green **Code** button on https://github.com/damonswain/kingdoms-of-conquest and unzip it, or clone it:

```bash
git clone https://github.com/damonswain/kingdoms-of-conquest.git
cd kingdoms-of-conquest
```

To pick up a newer version later, run `git pull` in that folder (or download the ZIP again). Saved games stay in your browser.

## Play

On a Mac, double-click **`launch.command`** in Finder (from a downloaded ZIP, macOS may ask you to right-click → Open the first time). The first run installs dependencies (internet needed once); after that it works offline. Your browser opens at **http://localhost:5183**.

Or from a terminal:

```bash
npm install
npm start
```

| Command | What it does |
| --- | --- |
| `npm start` | Start the game and open the browser |
| `npm run dev` | Start the server without opening a browser |
| `npm test` | Run the automated tests |
| `npm run bench` | Run the large-army simulation benchmark |
| `npm run build` | Production build into `dist/` (`npm run preview` serves it) |
| `npm run typecheck` | TypeScript check |

Requires Node.js 18 or newer. There is no backend, account, database server or paid service.
If `npm start` says another Vite process is already running, the game is already up — just open http://localhost:5183.

## What makes it different

- **Every soldier is an individual** with a name, lifetime kills and a rank. 25 kills → Bronze, 50 → Silver, 100 → Gold, with exactly 2×, 3× and 4× the health and attack of the *base* unit (linear, never compounding). Promotion keeps the current health percentage. Kills, name and rank survive unit-line upgrades.
- **Strongholds heal.** Garrison soldiers in a Castle (2 %/s, 30 units), Fortress (1.5 %/s, 20), Town Center (1 %/s, 15) or Watchtower (0.5 %/s, 5).
- **The town bell.** Under attack, select a Town Center and press *Ring bell* (`B`). Your villagers within 24 tiles drop their work and run inside, and every five of them add an arrow to the Town Center's fire (up to four arrows with the 15 it holds). Press it again for the all clear and they go back to exactly what they were doing.
- **Archers man the walls.** A Fortress or Castle fires one arrow when empty and one more for each quarter of its garrison filled with archers, crossbowmen or longbowmen: up to five arrows per attack, spread over nearby enemies. Watchtowers always fire one. See *Garrisoned archers* below.
- **Your towns age with you.** Thatch and timber in the Dark Age, timber framing on stone in the Feudal Age, stone and tile in the Castle Age, in each civilization's own style. Soldiers differ by civilization too.
- **Opponents with character.** Aggressive ones raid early, defensive ones wall in, expansionists settle new land. They mass before attacking, bring rams to castles and finish what they have won, all without free resources.
- **Kingdom management.** Hand the economy, army production, a military campaign, defense, research and age advancement to advisors — each one separately, at any time. They use your resources and obey every rule you do.
- **No population cap** and **renewable resources**: trees regrow, gold and stone deposits reappear, wildlife repopulates, berries regrow, farms reseed.
- Four civilizations, three ages, up to three AI opponents (five personalities, four difficulties), diplomacy, tribute and trade, Hall of Heroes, statistics, multi-slot saves.

## Kingdom management (automation)

Open **Kingdom** in the top bar (or press `O`). Every advisor is **off in a new game**. Each card has a switch, a live status line, and a *Configure* section. The six lights beside the resource counters (E A C D R ⇧) show at a glance what is switched on.

**Economy** — switch it on and it trains villagers up to the target you set, gives every idle villager work, balances gatherers across food, wood, gold and stone, builds farms, mills, drop-off camps and houses, repairs buildings, and looks for new deposits when one runs out.
- *Resource allocation*: "Automatic balancing" adapts to your age and to what the other advisors are waiting for. Or pick a preset (Balanced, Rapid expansion, Military production, Castle construction, Food / Wood / Gold / Stone priority) or **Custom** percentages — with Food 40 / Wood 30 / Gold 20 / Stone 10 and 100 gatherers you get about 40 / 30 / 20 / 10.
- *Target* and *Maximum villagers* limit only the advisor. There is no population cap and you can always train more yourself.
- *Minimum reserves*: the advisor will not spend a stockpile below its reserve.

**Army production** — say what army you want and it trains towards it and replaces the fallen (wounded and garrisoned soldiers still count).
- *Target army size*: a number per unit, e.g. 50 Archers, 30 Knights, 20 Pikemen.
- *Percentage composition*: an army size and a share per unit.
- *Continuous production*: keep training the chosen units with no ceiling.
- Presets (Balanced, Archer-, Cavalry-, Infantry-heavy, Defensive, Siege) fill the table for you; change any number and it becomes Custom. Per-unit priority, maximum simultaneous orders, minimum reserves, an army rally point, and optional permissions to build military buildings, research upgrades and replace losses.

**Military campaign** — choose **one** enemy, a strategy (Balanced assault, Economic disruption, Siege campaign, Military suppression, Defensive counterattack, Full conquest, Harassment), how aggressive to be, a minimum army size, whether to send reinforcements and when to retreat; then *Start campaign*.
- The army is whichever soldiers you assign: select them and use **Advisors → To army**, or the buttons in the campaign card. Tick *Newly trained units join the automated army* under Army production to feed it automatically.
- It assembles, marches as one body, fights, pulls back to heal when overwhelmed and returns when reinforced. It only attacks the enemy you chose and stops at once if that civilization stops being at war with you. Pause, resume, cancel or retarget at any time.
- **Protect veteran soldiers** pulls wounded soldiers out to the nearest friendly stronghold with room, and sends them back when healed. Thresholds per rank (defaults 15 / 25 / 35 / 45 %) apply only to automated soldiers; your own retreat rules in Settings are separate.

**Defense** — defenders you assign hold their posts, meet intruders near your buildings or in areas you mark on the map, then return. Villagers can take cover during a raid and fortifications are repaired. Building towers, walls, a fortress or a castle is **off unless you tick it**.

- **Staff defensive buildings** (off by default) stations archers in your fortresses and castles so they fire more arrows. You choose the target archer occupancy (25, 50, 75 or 100 %), whether castles or fortresses are filled first, the largest share of your archers that may be stationed, and whether they come out again when the threat has gone (otherwise they stay as a standing garrison). It uses archers assigned to the defense, plus idle unassigned archers if idle soldiers may help. Archers you garrison yourself count towards the target and are never sent out; if you release stationed archers by hand, the advisor leaves that building alone for two minutes.

**Research** and **Age advancement** — choose which kinds of technology may be researched and in what order, and whether to advance to the Feudal and Castle Ages (never beyond).

**Shared resources** — at the bottom of the dashboard, rank who gets resources first (emergency defense, villagers, economy, age advancement, military, research, optional expansion). A higher line that is saving for something keeps lower lines from spending it.

**You stay in charge**
- A unit you order yourself obeys you; by default it returns to its advisor when your order is finished (changeable).
- Select units → **Advisors** tab → *Manual* reserves them for you: advisors never touch them. *To advisors / To army / To defense / To economy* assign them; *Unassign* clears it.
- *Pause all automation*, *Resume* and *Disable all* take effect immediately. Automation settings and running campaigns are stored in saved games; settings can also be saved, loaded, exported and imported as presets.

## Controls

Mouse: left-click / drag selects (a box prefers soldiers; with no units in it, buildings of one kind) · double-click selects all of that type on screen · Shift-click adds or removes (also buildings of the same kind, so they share orders) · right-click moves, attacks, gathers, builds, repairs, garrisons or sets a rally point · Shift + right-click queues · wheel zooms · middle-drag, arrow keys or screen edges scroll · `Esc` cancels / opens the menu.

Training buttons: click for one, **Shift-click for five**, **Ctrl/⌘-click for a large batch** (size in Settings → Interface). *Repeat* keeps a building producing the same unit while you can pay for it. With several buildings selected, orders are spread over the shortest queues.

### Keyboard shortcuts are yours to define

**Settings → Keyboard shortcuts** lists every key A–Z (plus numbers, function keys, Space, Tab and others, each with Shift / Ctrl / ⌥ / ⌘ variants). Pick an action for a key from a searchable list, or leave it unassigned.

- **Contexts**: the same key can do different things depending on the selection — Global, Villager, Military unit, Town Center, Military building, Economic building, Defensive building, Garrison, Automation, Camera, Developer. Example (Classic profile): `F` builds a farm with a villager selected, cycles formation with soldiers selected, and releases healed soldiers with a stronghold selected.
- **Priority**: Military unit → Villager → Garrison → the building's context → Automation → Camera → Developer → Global. The first context that has the key wins.
- Construction shortcuts go straight to placement. If something is unavailable you are told why ("No villager selected", "Requires the Castle Age", "Insufficient wood").
- **Profiles**: Classic RTS and Minimal are built in; duplicate, rename, export, import, restore defaults, or reset single keys. Profiles are stored in the browser and are never changed by loading a saved game.
- `Esc` and the arrow keys are fixed. Some ⌘ combinations belong to the browser or macOS and never reach the game; the editor warns about the usual ones.

Classic defaults worth knowing: `Space` pause · `=`/`-` speed · `O` Kingdom management · `Tab` hide/show the HUD · `,` next idle villager · `.` all idle villagers · `M` all soldiers · `U` wounded soldiers · `T`/`C` cycle Town Centers / castles · `Ctrl` or `⌥` + number assign a group, number selects it · soldiers: `A` attack-move, `S` stop, `D` hold, `P` patrol, `G` guard, `R` retreat, `I` garrison · villagers: `B`/`V`/`X` build tabs, `F` farm, `E` house, `L` lumber camp, `N` mining camp, `M` mill, `K` barracks, `W` palisade, `T` watchtower, `C` castle, `R` repair. *How to play* in the menu lists your current profile.

## Interface, graphics and audio settings

**Settings → Interface**: HUD height (automatic, about a sixth of the window, or fixed), minimap size, interface scale, opacity, compact icon-only buttons, fold the panels away when nothing is selected, full battlefield mode, collapsed messages.
**Settings → Graphics**: Low / Medium / High presets, plus sharp (Retina) rendering, shadows, environmental animation, particles, terrain detail, unit animation, fog smoothing, veteran effects, health bars.

The look: stone castles built up in layers (rear wall and roofed towers, a stepped keep, a gatehouse and round towers in front), fortresses, watchtowers with timber galleries, walls that join up along their length and at corners, and timber, stone or turf buildings in each civilization's own style with tiled, slated, thatched or turf roofs. Buildings throw shadows, land is trodden bare around a settlement, forests mix eleven kinds of tree, mountains are fields of crags, and soldiers are outlined so they stand out at any zoom. Shadows, cloud shadows and the other environmental animations can each be switched off.
**Settings → Audio**: master, music, environment, combat and interface volumes, and mute. All settings are remembered between sessions.

The background music is one song, “Building a Kingdom”, which starts on your first click or key press and repeats with a few seconds of quiet between plays; it pauses when muted or when the music volume is zero and resumes where it stopped. To use a different song, replace `src/assets/music/building-a-kingdom.mp3` (and `SONG_TITLE` in `src/ui/audio.ts`). Ambience and sound effects are generated on your computer while you play. Nothing is downloaded, so the game works offline.

## Garrisoned archers

Every defensive building fires one arrow per attack. A Fortress or Castle adds arrows according to how much of its garrison capacity is filled with archers:

| Archers ÷ garrison capacity | Arrows per attack | Fortress (20) | Castle (30) |
|---|---:|---:|---:|
| under 25 % | 1 | 0–4 archers | 0–7 |
| 25 % | 2 | 5 | 8 |
| 50 % | 3 | 10 | 15 |
| 75 % | 4 | 15 | 23 |
| 100 % | 5 | 20 | 30 |

- Archers, Crossbowmen and Longbowmen count. Villagers, infantry, cavalry and monks do not, so a castle holding 15 archers and 15 knights fires three arrows.
- The Town Center is the exception: it is crewed by villagers, not archers. It fires one arrow plus one for every five villagers inside (5 → 2 arrows, 10 → 3, 15 → 4; with Great Halls it holds 22 and reaches the maximum of 5 at 20). Soldiers inside a Town Center add nothing. If the Town Center is full when the bell rings, the remaining villagers make for another stronghold within the bell's reach, or stay at work if there is none.
- The capacity is the real one, including the Great Halls technology and the custom-game capacity multiplier: a castle that holds 45 needs 12, 23, 34 and 45 archers.
- Each arrow is a real projectile with the building's normal damage (civilization and technology bonuses included). The attack range and the time between attacks do not change.
- A volley spreads over the nearest enemies, soldiers before villagers, and does not waste arrows on an enemy the earlier arrows should finish. A lone enemy receives all of them.
- A Gold archer counts as one archer, arrows are not stronger for veterans, and kills go to the building — archers do not earn promotions from inside. They do keep healing.
- The count is worked out from the garrison each time, so it changes the moment an archer enters, leaves or is upgraded.
- Select the building to see garrison, archers, occupancy, arrows now and at most, damage per arrow and per attack, and how many more archers the next arrow needs. Hover the readout for the full explanation.
- Computer opponents follow the same rules. Normal, Hard and Expert opponents send archers into a threatened fortress or castle and bring them out again afterwards.
- Auto-release still sends healed soldiers out, including archers you garrisoned by hand — leave it off on a building you want manned. Archers stationed by the Defense advisor or by the AI stay.

The rules are settings (`src/config/garrison.ts`, saved with each game): base and maximum arrows per building, the occupancy thresholds, which unit types count (`garrisonFire` in `src/config/units.ts` sets the default), villagers per arrow at the Town Center and the bell's reach, the damage of extra arrows, whether volleys spread over several targets, and an option — off by default — for veteran archers to strengthen their extra arrow. The maximum arrows, extra-arrow damage, spreading and the veteran option are also under *New game → Advanced settings → Combat*.

## Custom games, developer mode and saves

**New game** offers presets (Classic, Epic Wars, Heroic Kingdoms, Peaceful Builder, Hardcore) and Advanced settings with validation and *Restore defaults*. The AI gets no free resources; the optional "AI resource bonus" is 1× by default.

**Developer mode**: tick it under *Advanced settings → Sandbox and extras*, or start **Test battlefield**. The developer tools (backtick key by default) spawn units and battles, set kills to 24/25/49/50/99/100, change health, advance ages, reveal the map, trigger regeneration, show frame and tick timings, and open a **sprite gallery**.

**Saves** live in the browser's IndexedDB. The game autosaves every five game minutes; `Ctrl+S` quick-saves; *Export to file* makes a backup. Saves from before the automation update still load (advisors start switched off), and saves from before garrisoned archers load with the default arrow rules.

## Good to know in play

- `J` jumps to the last place you were attacked.
- `Ctrl` + number stores units **or buildings** in a control group, so one key can select your barracks.
- **Attack-move** keeps a mixed army together and puts it in ranks on arrival. A plain right-click sends everyone at full speed.
- Villagers go back to their old work after building, and spread out over nearby trees, bushes and rocks.
- Units behind buildings or trees show as a soft shape in their owner's colour.
- Up close, rank shows in a soldier's gear: bronze metal, a white crest for silver, plume and halo for gold. Zoomed out, or when selected, you see chevrons.

## Changing the game

Balance data is plain TypeScript in `src/config/`. See `CLAUDE.md` for the architecture and `DEVELOPMENT_STATUS.md` for what is finished, measured and still missing. A copy of the project from before Update 2 is in `backups/before-update-2.tar.gz`, and the source and tests from before garrisoned archers are in `backups/before-garrison-volleys/`.
