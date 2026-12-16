// Playtest script: scans every unit atlas for opaque pixels on the cell borders (clipped art)
// and reports atlas memory. Run: node tools/playtest.mjs --script tools/atlas-check.js --out <dir>
// Result in report.json under "atlas-check".
const sp = await T.imp('rendering/sprites.ts');
const cfg = await T.imp('config/units.ts');
const types = Object.keys(cfg.UNITS);
const color = '#c8372d';
const tools = ['hatchet', 'pick', 'hoe', 'hammer', 'basket', 'huntspear'];
const bad = [];
let checked = 0, cells = 0;
const bytesBy = {};
/** list of [name, canvas, cellW, cellH] in device pixels */
const sheets = [];
if (sp.unitStrip) {
  for (const t of types) for (let r = 0; r < 4; r++) for (const a of sp.STRIPS) {
    if (a.startsWith('w:') && t !== 'villager') continue;
    const g = sp.unitGeom(t);
    sheets.push([`${t} r${r} ${a}`, sp.unitStrip(t, color, r, a, '', false), g.w * 2, g.h * 2]);
  }
  for (const tool of ['huntspear']) for (const a of ['base', 'attack']) { const g = sp.unitGeom('villager'); sheets.push([`villager ${tool} ${a}`, sp.unitStrip('villager', color, 0, a, tool, false), g.w * 2, g.h * 2]); }
} else {
  for (const t of types) for (let r = 0; r < 4; r++) sheets.push([`${t} r${r}`, sp.unitAtlas(t, color, r, '', false), sp.UCELL * 2, sp.UCELL * 2]);
  for (const tool of tools) sheets.push([`villager ${tool}`, sp.unitAtlas('villager', color, 0, tool, false), sp.UCELL * 2, sp.UCELL * 2]);
}
for (const [name, cv, cw, ch] of sheets) {
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, W = cv.width;
  const fails = [];
  for (let cy = 0; cy + ch <= cv.height; cy += ch) for (let cx = 0; cx + cw <= W; cx += cw) {
    cells++;
    let hit = '';
    const a = (x, y) => d[(y * W + x) * 4 + 3];
    for (let i = 0; i < cw && !hit; i++) { if (a(cx + i, cy) > 24) hit = 'top'; else if (a(cx + i, cy + ch - 1) > 24) hit = 'bottom'; }
    for (let j = 0; j < ch && !hit; j++) { if (a(cx, cy + j) > 24) hit = 'left'; else if (a(cx + cw - 1, cy + j) > 24) hit = 'right'; }
    if (hit) fails.push(`f${cx / cw}${cy ? 'L' : ''}:${hit}`);
  }
  checked++;
  bytesBy[name] = cv.width * cv.height * 4;
  if (fails.length) bad.push(name + ' ' + fails.join(','));
}
const per = Object.values(bytesBy);
// tightest box around everything drawn, per cell size (device pixels from the cell's top-left)
const ext = {};
for (const [name, cv, cw, ch] of sheets) {
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, W = cv.width, key = cw / 2 + 'x' + ch / 2;
  const e = ext[key] ?? (ext[key] = { x0: 1e9, y0: 1e9, x1: -1, y1: -1 });
  for (let y = 0; y < cv.height; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 24) { const cx = (x % cw) / 2, cy = (y % ch) / 2; if (cx < e.x0) e.x0 = cx; if (cx > e.x1) e.x1 = cx; if (cy < e.y0) e.y0 = cy; if (cy > e.y1) e.y1 = cy; }
}
return { sheets: checked, cells, clipped: bad.length, bad: bad.slice(0, 80), bytesMin: Math.min(...per), bytesMax: Math.max(...per), bytesTotal: per.reduce((a, b) => a + b, 0), ext };
