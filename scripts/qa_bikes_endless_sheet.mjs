// Headless-Playwright-QA: 2 Bikes x 2 Endless Chunked Tracks (2x2 Contact Sheet + Full Telemetry)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "qa_bikes_endless_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_bikes_endless.json");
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

async function frames(n = 18) {
  await page.evaluate((n) => new Promise((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
}
const info = () => page.evaluate(() => {
  const q = window.__NSX_QA__.info();
  const d = window.__DBG__;
  return {
    ...q,
    roadDistance: +d.world.roadDistance(d.phys.pos.x, d.phys.pos.z).d.toFixed(4),
    bodyRollDeg: +(d.phys.bodyRoll * 180 / Math.PI).toFixed(1),
    handlebarYawDeg: d.rig.handlebar ? +(d.rig.handlebar.rotation.y * 180 / Math.PI).toFixed(1) : null,
  };
});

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

// Panel 1: MX 450 Enduro leaning into a turn on Endlos · Wald-Enduro (Chase-Cam, >= 90 km/h)
let before = errors.length;
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  await q.setWorld("endless_enduro");
  q.setCar("mx450");
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.placeCar("landstrasse", 90);
  q.setSpeed(104);
  q.setSteer(-0.28);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(14);
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setFrozen(true);
  q.setSpeed(102);
  q.setSteer(-0.30);
});
await frames(16);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "bikes_p1_mx450_enduro.png") }),
  label: "P1 · MX 450 Enduro · Endlos Wald-Enduro (Chase-Cam + Schraeglage)",
});
telemetry.panel1_mx450_enduro = await info();
mark("panel1_mx450_enduro", before);

// Panel 2: MX 450 Enduro · Handlebar Cockpit View looking over the turning handlebars down the rainy forest trail
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setFrozen(true);
  q.setSpeed(96);
  q.setSteer(0.24);
  q.setHudVisible(true);
  q.setCamera("Cockpit");
});
await frames(18);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "bikes_p2_mx450_cockpit.png") }),
  label: "P2 · MX 450 Enduro · Handlebar Cockpit (Regen-Waldtrail)",
});
telemetry.panel2_mx450_cockpit = await info();
mark("panel2_mx450_cockpit", before);

// Panel 3: V-Twin 1800 Cruiser cruising Endlos · Nacht-Highway (Hero/Chase-Cam with glowing streetlights & wet reflections)
before = errors.length;
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  await q.setWorld("endless_street");
  q.setCar("cruiser");
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.placeCar("landstrasse", 140);
  q.setSpeed(118);
  q.setSteer(0.18);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(14);
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setFrozen(true);
  q.setSpeed(116);
  q.setSteer(0.16);
});
await frames(18);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "bikes_p3_cruiser_night.png") }),
  label: "P3 · V-Twin 1800 Cruiser · Endlos Nacht-Highway (Laternen & Nasse Reflexe)",
});
telemetry.panel3_cruiser_night = await info();
mark("panel3_cruiser_night", before);

// Panel 4: Rocket Bunny NSX v6 blasting at >= 180 km/h down Endlos · Nacht-Highway
before = errors.length;
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  await q.setWorld("endless_street");
  q.setCar("nsx");
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.placeCar("landstrasse", 280);
  q.setSpeed(198);
  q.setSteer(-0.08);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(18);
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setFrozen(true);
  q.setSpeed(196);
});
await frames(16);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "bikes_p4_nsx_night.png") }),
  label: "P4 · NA2 3.2L Coupe · Endlos Nacht-Highway (>= 180 km/h)",
});
telemetry.panel4_nsx_night = await info();
mark("panel4_nsx_night", before);

// Matrix & chunk-streaming verification across endless worlds + bikes
const matrix = [];
const combos = [
  ["endless_enduro", "mx450", 120],
  ["endless_enduro", "cruiser", 180],
  ["endless_enduro", "nsx", 240],
  ["endless_enduro", "civic", 300],
  ["endless_street", "cruiser", 160],
  ["endless_street", "mx450", 260],
  ["endless_street", "nsx", 360],
  ["endless_street", "prelude", 440],
  ["swiss", "mx450", 16],
  ["swiss", "cruiser", 24],
];
for (const [w, c, off] of combos) {
  await page.evaluate(async ([w, c, off]) => {
    const q = window.__NSX_QA__;
    await q.setWorld(w);
    q.setCar(c);
    q.setFrozen(true);
    q.placeCar("landstrasse", off);
    q.setCamera("Verfolger Nah");
  }, [w, c, off]);
  await frames(5);
  const inf = await info();
  matrix.push({
    world: inf.world,
    car: inf.car,
    rallyMode: inf.rallyMode,
    calls: inf.calls,
    triangles: inf.triangles,
    roadDistance: inf.roadDistance,
    z: +inf.z.toFixed(1),
  });
}

// Stitch 2x2 contact sheet (2560x1440 JPEG)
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
    ctx.fillStyle = "rgba(8, 12, 18, 0.74)";
    ctx.fillRect(x + 16, y + 16, 820, 40);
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
  panels: Object.fromEntries(Object.entries(telemetry).map(([k, v]) => [k, {
    world: v.world, car: v.car, camera: v.camera, kmh: +v.kmh.toFixed(1),
    bodyRollDeg: v.bodyRollDeg, handlebarYawDeg: v.handlebarYawDeg,
    calls: v.calls, triangles: v.triangles, roadDistance: v.roadDistance,
  }])),
}, null, 2));
if (report.totalConsoleErrors > 0 || report.totalPageErrors > 0) process.exit(2);
