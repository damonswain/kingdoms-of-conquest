// Playtest script: lays out unit strips on one page for inspection (not part of the game).
// node tools/playtest.mjs --script tools/unit-sheet.js --out <dir> [--size 1280x1600]
// window.__sheet = { types, strips, ranks, scale } may be set by editing below.
const sp = await T.imp('rendering/sprites.ts');
const want = window.__sheetOpts ?? {};
const types = want.types ?? ['villager', 'swordsman', 'spearman', 'pikeman', 'archer', 'crossbowman', 'knight', 'scout', 'lightCavalry', 'berserker', 'monk', 'ram', 'catapult'];
const strips = want.strips ?? ['base', 'attack', 'death'];
const scale = want.scale ?? 2;
const cv = document.createElement('canvas');
const dpr = devicePixelRatio;
cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
cv.style.cssText = `position:fixed;left:0;top:0;width:${innerWidth}px;height:${innerHeight}px;z-index:99999;background:#6b9a4e`;
document.body.appendChild(cv);
const x = cv.getContext('2d');
x.fillStyle = '#6b9a4e'; x.fillRect(0, 0, cv.width, cv.height);
x.imageSmoothingEnabled = true;
const rows = [];
for (const t of types) for (const st of strips) rows.push([t, st, '', t === 'swordsman' ? 3 : t === 'knight' ? 2 : 0]);
if (want.work !== false) for (const st of ['w:chop', 'w:mine', 'w:hoe', 'w:build', 'w:pick']) rows.push(['villager', st, '', 0]);
let py = 4 * dpr, page = 0;
const clear = () => { x.fillStyle = '#6b9a4e'; x.fillRect(0, 0, cv.width, cv.height); py = 4 * dpr; };
for (const [t, st, tool, rank] of rows) {
  const g = sp.unitGeom(t), img = sp.unitStrip(t, '#2f62c9', rank, st, tool, true);
  const h = g.h * scale * dpr;
  if (py + h > cv.height) { await T.sleep(50); await T.shot((want.name ?? 'sheet') + '-' + page++); clear(); }
  x.drawImage(img, 4 * dpr, py, img.width * scale * dpr / 2, img.height * scale * dpr / 2);
  x.fillStyle = '#fff'; x.font = `${10 * dpr}px sans-serif`; x.fillText(`${t} ${st} r${rank}`, 4 * dpr, py + 10 * dpr);
  py += h + 2 * dpr;
}
await T.sleep(50);
await T.shot((want.name ?? 'sheet') + '-' + page);
