#!/usr/bin/env node
// Headless playtest: serves THIS checkout, opens it in a headless Chromium, stages repeatable
// scenes (fixed seeds), and writes screenshots plus measurements. No dependencies beyond Vite.
//
//   node tools/playtest.mjs --out <dir>                     every scene
//   node tools/playtest.mjs --out <dir> --scenes town,units some scenes (names below)
//   node tools/playtest.mjs --out <dir> --script my.js      your own scene: the body of an async
//                                                           function (T); see SCENES for examples
//   node tools/playtest.mjs --compare <before> <after> --out <dir>   side-by-side pictures
//
// Options: --size 1280x800  --dpr 2
// Draw times are JavaScript time per frame in a headless browser: compare them with each other
// (same machine, same run conditions), never with a real window.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const OUT = resolve(opt('out', join(tmpdir(), 'koc-playtest')));
const [VW, VH] = opt('size', '1280x800').split('x').map(Number);
const DPR = Number(opt('dpr', '2'));
mkdirSync(OUT, { recursive: true });

function findBrowser() {
  if (process.env.CHROME) return process.env.CHROME;
  const pw = join(homedir(), 'Library/Caches/ms-playwright');
  if (existsSync(pw)) for (const d of readdirSync(pw).filter((x) => x.startsWith('chromium_headless_shell')).sort().reverse()) {
    for (const sub of readdirSync(join(pw, d))) for (const bin of ['chrome-headless-shell', 'headless_shell']) { const p = join(pw, d, sub, bin); if (existsSync(p)) return p; }
  }
  const c = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(c)) return c;
  throw new Error('No Chromium found. Set CHROME=/path/to/browser.');
}

// ------------------------------------------------------------------ scenes (run inside the page)
/** Helpers available to every scene as T. */
const PAGE_LIB = `
window.__T = await (async () => {
  const imp = (p) => import('/src/' + p);
  const [setup, defaults, factory, stats, commands, auto, garrison, bcfg, ucfg] = await Promise.all(['core/setup.ts','config/gameDefaults.ts','entities/factory.ts','entities/stats.ts','core/commands.ts','automation/index.ts','healing/garrison.ts','config/buildings.ts','config/units.ts'].map(imp));
  const app = window.__app, T = { app, imp, setup, defaults, factory, stats, commands, auto, garrison, BUILDINGS: bcfg.BUILDINGS, UNITS: ucfg.UNITS };
  T.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Start a game. mut(settings) may change anything first. */
  T.start = (mut, seed = 4242) => { const s = defaults.defaultSettings(); s.players = s.players.slice(0, 2); mut && mut(s); const g = setup.createGame(s, seed); app.startGame(g); app.paused = true; T.g = g; const dev = document.querySelector('#dev'); if (dev) dev.style.display = 'none'; return g; };
  /** Advance the simulation by game seconds without waiting. */
  T.run = async (sec) => { const n = Math.round(sec * 10); let ms = 0, worst = 0; for (let i = 0; i < n; i++) { const t = performance.now(); T.g.tick(); const d = performance.now() - t; ms += d; if (d > worst) worst = d; T.g.events.length = 0; if (i % 600 === 599) await T.sleep(0); } return { avgTick: +(ms / Math.max(1, n)).toFixed(3), worstTick: +worst.toFixed(1) }; };
  T.put = (type, x, y, owner = 0) => { const g = T.g; if (!factory.canPlace(g, type, x, y, owner)) return null; const b = factory.spawnBuilding(g, type, owner, x, y, true); b.hp = stats.buildingMaxHp(g, b); return b; };
  T.unit = (type, owner, x, y, kills = 0) => { const f = T.g.nearestFree(x, y, owner, 12) || { x, y }; return factory.spawnUnit(T.g, type, owner, f.x, f.y, kills); };
  T.look = (x, y, zoom = 1) => { app.cam.zoom = zoom; app.centerOn(x, y); };
  /** First clear w x h tiles of grass or road. */
  T.clear = (w, h) => { const g = T.g; for (let y = 16; y < 240 - h; y += 2) for (let x = 16; x < 240 - w; x += 2) { let ok = true; for (let dy = 0; dy < h && ok; dy++) for (let dx = 0; dx < w; dx++) { const i = (y + dy) * 256 + x + dx; if (g.map.terrain[i] > 1 || g.s.treeKind[i] || g.tileB[i] || g.tileNode[i]) { ok = false; break; } } if (ok) return { x, y }; } return null; };
  T.battlefield = () => T.start((s) => { s.mode = 'battlefield'; s.fog = false; s.dev.noAi = true; }, 99);
  /** A settlement with every building, joined walls and a farm belt. Returns its top-left corner. */
  T.town = (civ = 'english') => { const g = T.start((s) => { s.mode = 'battlefield'; s.fog = false; s.dev.noAi = true; s.players[0].civ = civ; if (s.players[1].civ === civ) s.players[1].civ = 'english'; }, 99); const c = T.clear(34, 28), ox = c.x + 4, oy = c.y + 5; const lay = [['castle',0,0],['fortress',6,1],['watchtower',11,2],['townCenter',0,7],['house',6,8],['house',9,8],['mill',12,8],['farm',15,6],['farm',15,10],['farm',19,6],['farm',19,10],['barracks',0,14],['archeryRange',4,14],['stable',8,14],['blacksmith',12,14],['market',0,19],['monastery',4,19],['siegeWorkshop',8,19],['lumberCamp',12,20],['miningCamp',15,20]]; T.failed = lay.filter(([t, dx, dy]) => !T.put(t, ox + dx, oy + dy)).map((x) => x[0]); for (let i = 0; i < 9; i++) T.put(i === 4 ? 'gate' : 'stoneWall', ox - 3 + i, oy - 3); for (let i = 1; i < 9; i++) T.put(i === 5 ? 'gate' : 'stoneWall', ox - 3, oy - 3 + i); for (let i = 0; i < 6; i++) T.put('palisade', ox + 8 + i, oy - 3); for (let i = 1; i < 5; i++) T.put('palisade', ox + 13, oy - 3 + i); return { x: ox, y: oy }; };
  /** Let the page draw live for a moment and measure it. */
  T.measure = async (frames = 60) => { const v = []; for (let i = 0; i < frames; i++) { await new Promise((r) => requestAnimationFrame(r)); v.push(app.renderer.drawMs); } v.sort((a, b) => a - b); return { draw: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2), drawP95: +v[Math.floor(v.length * 0.95)].toFixed(2), onScreen: app.renderer.drawn }; };
  T.shot = (name, extra) => window.__shot(name, extra);
  return T;
})();`;

const SCENES = {
  menu: `await T.sleep(400); await T.shot('menu');`,
  start: `T.start((s) => { s.fog = true; }); T.app.paused = false; await T.sleep(1500); await T.shot('start', await T.measure(30));`,
  town: `const o = T.town(); T.app.paused = false; T.look(o.x + 9, o.y + 9, 1); await T.sleep(1500); await T.shot('town', { ...(await T.measure()), failed: T.failed }); T.look(o.x + 4, o.y + 2.5, 2); await T.sleep(900); await T.shot('town-castle'); T.look(o.x + 6, o.y + 16, 2); await T.sleep(900); await T.shot('town-close');`,
  civs: `for (const c of ['french', 'hre', 'vikings']) { const o = T.town(c); T.app.paused = false; T.look(o.x + 8, o.y + 8, 1.2); await T.sleep(1200); await T.shot('civ-' + c); }`,
  units: `const g = T.battlefield(), c = T.clear(26, 20); const types = ['villager','militia','swordsman','heavySwordsman','spearman','pikeman','archer','crossbowman','longbowman','lightCavalry','knight','scout','monk','ram','catapult','royalKnight','imperialSwordsman','berserker']; types.forEach((t, i) => { for (let r = 0; r < 4; r++) { const u = T.unit(t, i % 2, c.x + 3 + (i % 6) * 3.6 + (r % 2) * 1.5, c.y + 3 + ((i / 6) | 0) * 5 + ((r / 2) | 0) * 2, [0, 25, 50, 100][r]); u.stance = 'passive'; } }); T.app.paused = false; T.look(c.x + 12.5, c.y + 9, 1.7); await T.sleep(1200); await T.shot('units', await T.measure());`,
  work: `const g = T.start((s) => { s.fog = false; s.dev.noAi = true; s.startVillagers = 12; }); T.auto.setSystem(g, 'eco', true); await T.run(150); const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter'); T.app.paused = false; T.look(tc.x + 2, tc.y + 3, 1.3); await T.sleep(1500); await T.shot('work', await T.measure()); const v = g.s.units.find((u) => u.owner === 0 && u.order && u.order.t === 'gather' && u.order.phase === 1 && u.order.kind === 'wood') || g.s.units.find((u) => u.owner === 0 && u.order && u.order.t === 'gather'); if (v) { T.look(v.x, v.y, 2.2); await T.sleep(700); await T.shot('work-close'); }`,
  nature: `T.battlefield(); const g = T.g; let best = null; for (let y = 14; y < 242; y += 3) for (let x = 18; x < 238; x += 3) { let t = 0, m = 0, w = 0; for (let dy = -8; dy <= 8; dy += 2) for (let dx = -13; dx <= 13; dx += 2) { const i = (y + dy) * 256 + x + dx; if (g.s.treeKind[i] === 1) t++; const k = g.map.terrain[i]; if (k === 4) m++; if (k === 2) w++; } const sc = Math.min(t, 30) + Math.min(m, 20) * 1.4 + Math.min(w, 18) * 1.4; if (!best || sc > best.sc) best = { sc, x, y }; } T.app.paused = false; T.look(best.x, best.y, 1); await T.sleep(1500); await T.shot('nature', await T.measure()); T.look(128, 128, 1.2); await T.sleep(1200); await T.shot('water'); T.look(best.x, best.y, 0.5); await T.sleep(1500); await T.shot('far', await T.measure());`,
  battle: `const g = T.battlefield(), c = T.clear(30, 24), bx = c.x + 15, by = c.y + 12; const MIX = ['swordsman','spearman','archer','knight','crossbowman','lightCavalry']; const ids = [[], []]; for (let s = 0; s < 2; s++) for (let i = 0; i < 150; i++) ids[s].push(T.unit(MIX[i % 6], s, bx + (s ? 8 : -8) + ((i % 10) - 5) * 0.7, by + (((i / 10) | 0) - 7) * 0.8, (i % 10) * 12).id); T.commands.orderMove(g, ids[0], bx, by, false, true); T.commands.orderMove(g, ids[1], bx, by, false, true); const sim = await T.run(6); T.app.paused = false; T.look(bx, by, 1.3); await T.sleep(1500); await T.shot('battle', { ...(await T.measure()), ...sim });`,
  siege: `const o = T.town(), g = T.g; const castle = g.s.buildings.find((b) => b.type === 'castle' && b.owner === 0 && b.x === o.x); for (let i = 0; i < 30; i++) T.garrison.enterGarrison(g, T.unit('archer', 0, castle.x - 1, castle.y - 1), castle); const foe = []; for (let i = 0; i < 24; i++) foe.push(T.unit(['ram','catapult','heavySwordsman','knight'][i % 4], 1, o.x + 2 + (i % 8), o.y + 5 + ((i / 8) | 0)).id); T.commands.orderAttack(g, foe, castle.id); castle.hp *= 0.6; await T.run(5); T.app.paused = false; T.look(o.x + 4, o.y + 3, 1.7); await T.sleep(900); await T.shot('siege', await T.measure(30));`,
  hud: `const g = T.start((s) => { s.fog = false; s.dev.noAi = true; s.startRes = { food: 900, wood: 900, gold: 600, stone: 500 }; }); const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter'); T.app.paused = false; T.app.select([tc.id]); await T.sleep(700); await T.shot('hud-towncenter'); T.app.select(g.s.units.filter((u) => u.owner === 0 && u.type === 'villager').map((u) => u.id)); await T.sleep(500); await T.shot('hud-villagers');`,
  match: `const g = T.start((s) => { s.fog = false; s.players[1].difficulty = 'hard'; }); const A = g.s.auto; A.eco.vilTarget = 45; A.eco.autoResearch = true; A.army.autoBuildings = true; A.army.autoResearch = true; A.army.joinArmy = true; for (const s of ['eco','army','age','research','defense']) T.auto.setSystem(g, s, true); const log = []; for (const m of [5, 10, 15, 20]) { const sim = await T.run(300); const side = (p) => ({ age: g.s.players[p].age, vil: g.s.units.filter((u) => u.owner === p && u.type === 'villager').length, mil: g.s.units.filter((u) => u.owner === p && T.UNITS[u.type].military).length, bld: g.s.buildings.filter((b) => b.owner === p).length, kills: g.s.players[p].stats.kills }); log.push({ min: m, you: side(0), ai: side(1), idle: g.s.units.filter((u) => u.owner === 0 && u.type === 'villager' && !u.order && !u.inside).length, ...sim }); const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter'); if ((m === 10 || m === 20) && tc) { T.app.paused = false; T.look(tc.x + 2, tc.y + 2, 0.9); await T.sleep(1200); await T.shot('match-' + m + 'min', await T.measure(40)); const e = g.s.buildings.find((b) => b.owner === 1 && b.type === 'townCenter'); if (e) { T.look(e.x + 2, e.y + 2, 0.9); await T.sleep(1200); await T.shot('match-ai-' + m + 'min'); } T.app.paused = true; } } await T.shot('match-end', { log, outcome: g.s.outcome });`,
};

// ------------------------------------------------------------------ browser plumbing (CDP)
class Page {
  constructor(ws) { this.ws = ws; this.id = 0; this.wait = new Map(); this.on = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { const w = this.wait.get(d.id); this.wait.delete(d.id); d.error ? w[1](new Error(d.error.message)) : w[0](d.result); } else this.on.get(d.method)?.(d.params); }; }
  send(method, params = {}) { return new Promise((a, b) => { const id = ++this.id; this.wait.set(id, [a, b]); this.ws.send(JSON.stringify({ id, method, params })); }); }
}
async function launch() {
  const dir = mkdtempSync(join(tmpdir(), 'koc-chrome-'));
  const proc = spawn(findBrowser(), ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((ok, no) => { let s = ''; const to = setTimeout(() => no(new Error('browser did not start: ' + s)), 20000); proc.stderr.on('data', (d) => { s += d; const m = /ws:\/\/[^:]+:(\d+)\//.exec(s); if (m) { clearTimeout(to); ok(m[1]); } }); });
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  return { page: new Page(ws), close: async () => { proc.kill(); await new Promise((r) => proc.once('exit', r)); rmSync(dir, { recursive: true, force: true }); } };
}
const size = (page, w, h, dpr) => page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
async function png(page, file) { const r = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(file, Buffer.from(r.data, 'base64')); }
async function goto(page, url) { const done = new Promise((r) => page.on.set('Page.loadEventFired', r)); await page.send('Page.navigate', { url }); await done; }

// ------------------------------------------------------------------ main
const { page, close } = await launch();
let server = null, failed = false;
try {
  await page.send('Page.enable'); await page.send('Runtime.enable');
  const ci = args.indexOf('--compare');
  if (ci >= 0) {
    const [a, b] = [resolve(args[ci + 1]), resolve(args[ci + 2])];
    for (const f of readdirSync(b).filter((x) => x.endsWith('.png') && existsSync(join(a, x)))) {
      const img = (d, t) => `<figure><figcaption>${t}</figcaption><img src="data:image/png;base64,${readFileSync(join(d, f)).toString('base64')}"></figure>`;
      const html = join(tmpdir(), `koc-compare-${process.pid}.html`);
      writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#1b1510;color:#f2e6c8;font:600 18px Georgia;display:flex;gap:8px;padding:8px}figure{margin:0;flex:1}img{width:100%;display:block}figcaption{padding:4px 2px 8px}</style>${img(a, 'Before')}${img(b, 'After')}`);
      await size(page, 1640, Math.round((812 / VW) * VH) + 56, 1.5);
      await goto(page, 'file://' + html); await png(page, join(OUT, f)); rmSync(html);
    }
    console.log('wrote', OUT);
  } else {
    server = await createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.ts'), cacheDir: mkdtempSync(join(tmpdir(), 'koc-vite-')), logLevel: 'error', server: { port: 5300 + (process.pid % 600), strictPort: false, hmr: false, watch: null } });
    await server.listen();
    const url = server.resolvedUrls.local[0];
    const report = {}, errors = [];
    page.on.set('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
    page.on.set('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args.map((x) => x.value ?? x.description).join(' ')); });
    await page.send('Runtime.addBinding', { name: '__shotReq' });
    page.on.set('Runtime.bindingCalled', async (p) => {
      const { name, extra } = JSON.parse(p.payload);
      try { await png(page, join(OUT, name + '.png')); } catch (e) { errors.push(String(e)); }
      report[name] = extra ?? {};
      await page.send('Runtime.evaluate', { expression: `window.__shotDone()` });
    });
    await size(page, VW, VH, DPR);
    const script = opt('script');
    const todo = script ? { [basename(script).replace(/\.\w+$/, '')]: readFileSync(resolve(script), 'utf8') } : Object.fromEntries(Object.entries(SCENES).filter(([k]) => !opt('scenes') || opt('scenes').split(',').includes(k)));
    for (const [name, body] of Object.entries(todo)) {
      await goto(page, url);
      const t0 = Date.now();
      const expr = `(async () => { for (let i = 0; i < 100 && !window.__app; i++) await new Promise((r) => setTimeout(r, 50)); window.__shot = (name, extra) => new Promise((r) => { window.__shotDone = r; window.__shotReq(JSON.stringify({ name, extra })); }); ${PAGE_LIB}\n const T = window.__T; ${body}\n })()`;
      const r = await page.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) { failed = true; errors.push(`scene ${name}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`); }
      else if (r.result?.value !== undefined) report[name] = { ...(report[name] ?? {}), result: r.result.value };
      console.log(`${name.padEnd(8)} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }
    report.errors = errors;
    writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
    console.log(JSON.stringify(report));
    if (errors.length) failed = true;
  }
} finally { await server?.close(); await close(); }
process.exit(failed ? 1 : 0);
