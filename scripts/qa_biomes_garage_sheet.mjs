// Headless-Playwright-QA: Multi-Car x Multi-Biome + Auto Rally-Kit Showcase (2x2 Contact Sheet + Full Matrix Telemetry)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "qa_biomes_garage_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_biomes_garage.json");
fs.mkdirSync(PANEL_DIR, { recursive: true });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => resolve(port)); });
    s.on("error", reject);
  });
}
const PORT = await freePort();
const server = spawn("npx", ["vite", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], detached: true,
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d.toString(); });
server.stderr.on("data", (d) => { serverLog += d.toString(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.status === 200) { up = true; break; } } catch {}
  if (server.exitCode !== null) break;
  await sleep(250);
}
function stopServer() { try { process.kill(-server.pid, "SIGTERM"); } catch { try { server.kill("SIGTERM"); } catch {} } }
if (!up) { stopServer(); console.error("vite failed", serverLog); process.exit(1); }

const browser = await chromium.launch({
  executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on("console", (m) => { if (m.type() === "error") errors.push({ kind: "console", text: m.text() }); });
page.on("pageerror", (e) => errors.push({ kind: "page", text: e.message }));

await page.goto(`http://127.0.0.1:${PORT}/?qa=1`, { waitUntil: "load", timeout: 60000 });
await page.waitForFunction(() => window.__NSX_QA__ && window.__NSX_QA__.ready, null, { timeout: 60000 });
await sleep(700);

async function frames(n = 16) {
  await page.evaluate((n) => new Promise((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
}
const info = () => page.evaluate(() => window.__NSX_QA__.info());
const roadDist = () => page.evaluate(() => { const d = window.__DBG__; return d.world.roadDistance(d.phys.pos.x, d.phys.pos.z).d; });

const panels = [];
const telemetry = {};
const panelErrors = {};
function mark(name, before) {
  const slice = errors.slice(before);
  panelErrors[name] = {
    consoleErrors: slice.filter((e) => e.kind === "console").length,
    pageErrors: slice.filter((e) => e.kind === "page").length,
    messages: slice.map((e) => e.text),
  };
}

// Panel 1: EK9 1.6L Hatch (Championship White) in Wueste · Canyon-Pass with Offroad-Stollen & Rally-Lift
let before = errors.length;
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  await q.setWorld("desert");
  q.setCar("civic");
  q.placeCar("landstrasse", 18);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(-0.58, 5.2, 1.15, 42);
});
await frames(22);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "biomes_p1_civic_desert.png") }),
  label: "P1 · EK9 1.6L Hatch · Wueste Canyon-Pass (Offroad-Stollen + Lift)",
});
telemetry.panel1_civic_desert = await info();
telemetry.panel1_civic_desert.roadDistance = await roadDist();
mark("panel1_civic_desert", before);

// Panel 2: BB6 2.2L Coupe (Sapphire Blue) in Dschungel · Regenwald with Offroad-Stollen & coastal ocean
before = errors.length;
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  await q.setWorld("jungle");
  q.setCar("prelude");
  q.placeCar("landstrasse", 24);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(0.56, 5.5, 1.22, 42);
});
await frames(22);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "biomes_p2_prelude_jungle.png") }),
  label: "P2 · BB6 2.2L Coupe · Dschungel Regenwald (Offroad-Stollen + Ozean)",
});
telemetry.panel2_prelude_jungle = await info();
telemetry.panel2_prelude_jungle.roadDistance = await roadDist();
mark("panel2_prelude_jungle", before);

// Panel 3: NA2 3.2L Coupe (Formula Red) in Arktis · Gletscherpass with Winter-Iis-Spikes & Polarlicht
before = errors.length;
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  await q.setWorld("arctic");
  q.setCar("nsx");
  q.placeCar("landstrasse", 16);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(-0.54, 5.6, 1.18, 44);
});
await frames(22);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "biomes_p3_nsx_arctic.png") }),
  label: "P3 · NA2 3.2L Coupe · Arktis Gletscherpass (Iis-Spikes + Polarlicht)",
});
telemetry.panel3_nsx_arctic = await info();
telemetry.panel3_nsx_arctic.roadDistance = await roadDist();
mark("panel3_nsx_arctic", before);

// Panel 4: BB6 2.2L Coupe in polished Schweiz · Bergstrasse (Nora P3 checks: zero white horizon gap, spruces, boulders)
before = errors.length;
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  await q.setWorld("swiss");
  q.setCar("prelude");
  q.placeCar("landstrasse", 10);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(-0.50, 5.6, 1.10, 42);
});
await frames(22);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "biomes_p4_prelude_swiss.png") }),
  label: "P4 · BB6 2.2L Coupe · Schweiz Bergstrasse (P3 Polish: Alpe, Fichte, Granit)",
});
telemetry.panel4_prelude_swiss = await info();
telemetry.panel4_prelude_swiss.roadDistance = await roadDist();
mark("panel4_prelude_swiss", before);

// Full 5 worlds x 4 cars matrix budget & error audit
const matrix = [];
const allWorlds = ["swiss", "desert", "jungle", "arctic", "cosmic"];
const allCars = ["nsx", "civic", "prelude", "aether"];
for (const w of allWorlds) {
  await page.evaluate(async (worldName) => { await window.__NSX_QA__.setWorld(worldName); }, w);
  for (const c of allCars) {
    await page.evaluate((carName) => {
      const q = window.__NSX_QA__;
      q.setCar(carName);
      q.placeCar("landstrasse", 8);
      q.setCamera("Verfolger Nah");
    }, c);
    await frames(4);
    const inf = await info();
    const rd = await roadDist();
    matrix.push({
      world: inf.world,
      car: inf.car,
      rallyMode: inf.rallyMode,
      calls: inf.calls,
      triangles: inf.triangles,
      roadDistance: +rd.toFixed(4),
    });
  }
}

// Stitch 2x2 contact sheet via Playwright canvas (high-res 2560x1440 JPEG)
const sheetB64 = await page.evaluate(async (items) => {
  const c = document.createElement("canvas");
  c.width = 2560; c.height = 1440;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, c.width, c.height);
  const pos = [[0, 0], [1280, 0], [0, 720], [1280, 720]];
  for (let i = 0; i < items.length; i++) {
    const img = new Image();
    img.src = "data:image/png;base64," + items[i].b64;
    await new Promise((r, j) => { img.onload = r; img.onerror = j; });
    const [x, y] = pos[i];
    ctx.drawImage(img, x, y, 1280, 720);
    ctx.fillStyle = "rgba(8, 12, 18, 0.72)";
    ctx.fillRect(x + 16, y + 16, 780, 40);
    ctx.fillStyle = "#f2f6fc";
    ctx.font = "bold 21px sans-serif";
    ctx.fillText(items[i].label, x + 28, y + 43);
  }
  return c.toDataURL("image/jpeg", 0.90).split(",")[1];
}, panels.map((p) => ({ b64: p.buf.toString("base64"), label: p.label })));
fs.writeFileSync(OUT, Buffer.from(sheetB64, "base64"));

const allSamples = [...Object.values(telemetry), ...matrix];
const maxDC = Math.max(...allSamples.map((s) => s.calls));
const maxTris = Math.max(...allSamples.map((s) => s.triangles));
const maxRoadDist = Math.max(...allSamples.map((s) => s.roadDistance));

const report = {
  generatedAt: new Date().toISOString(),
  sheetPath: OUT,
  maxDC,
  maxTris,
  maxRoadDist,
  totalConsoleErrors: errors.filter((e) => e.kind === "console").length,
  totalPageErrors: errors.filter((e) => e.kind === "page").length,
  errors,
  panels: telemetry,
  panelErrors,
  matrix,
};
fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2));

await browser.close();
stopServer();
console.log(JSON.stringify({
  maxDC,
  maxTris,
  maxRoadDist,
  totalConsoleErrors: report.totalConsoleErrors,
  totalPageErrors: report.totalPageErrors,
  panels: Object.fromEntries(Object.entries(telemetry).map(([k, v]) => [k, { world: v.world, car: v.car, rallyMode: v.rallyMode, calls: v.calls, triangles: v.triangles, roadDistance: +v.roadDistance.toFixed(4) }])),
}, null, 2));
if (report.totalConsoleErrors > 0 || report.totalPageErrors > 0) process.exit(2);
