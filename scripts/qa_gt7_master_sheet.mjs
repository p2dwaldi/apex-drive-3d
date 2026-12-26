// Headless-Playwright-QA: Grand GT7 / FH5 4K-HDR Master Overhaul + ASTRALIS & V10 Apex-GT Reveal
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_ASTRALIS = path.join(ROOT, "qa_astralis_reveal_sheet.jpg");
const OUT_BIOMES = path.join(ROOT, "qa_gt7_biomes_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_gt7_master.json");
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
const info = () => page.evaluate(() => {
  const q = window.__NSX_QA__.info();
  const d = window.__DBG__;
  return {
    ...q,
    roadDistance: +d.world.roadDistance(d.phys.pos.x, d.phys.pos.z).d.toFixed(4),
  };
});

async function stitchSheet(items, outPath) {
  const b64 = await page.evaluate(async (items) => {
    const c = document.createElement("canvas");
    c.width = 2560; c.height = 1440;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#080b12";
    ctx.fillRect(0, 0, c.width, c.height);
    const pos = [[0, 0], [1280, 0], [0, 720], [1280, 720]];
    for (let i = 0; i < items.length; i++) {
      const img = new Image();
      img.src = "data:image/png;base64," + items[i].b64;
      await new Promise((r, j) => { img.onload = r; img.onerror = j; });
      const [x, y] = pos[i];
      ctx.drawImage(img, x, y, 1280, 720);
      ctx.fillStyle = "rgba(6, 10, 18, 0.76)";
      ctx.fillRect(x + 16, y + 16, 880, 40);
      ctx.fillStyle = "#f4f7fc";
      ctx.font = "bold 20px sans-serif";
      ctx.fillText(items[i].label, x + 28, y + 43);
    }
    return c.toDataURL("image/jpeg", 0.90).split(",")[1];
  }, items.map((p) => ({ b64: p.buf.toString("base64"), label: p.label })));
  fs.writeFileSync(outPath, Buffer.from(b64, "base64"));
}

const astralisPanels = [];
const biomePanels = [];
const telemetry = {};

// =========================================================================
// SHEET 1: LUNA'S GRAND SECRET REVEAL (ASTRALIS + V10 Apex-GT Concept)
// =========================================================================

// P1: V10 Apex-GT Concept Hero 3/4 on ASTRALIS under spiral galaxy, supernova & prism ring portals
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("circuit");
  await q.setWorld("astralis");
  q.setCar("apex_v10");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 38);
  q.setSpeed(0);
  q.setSteer(-0.18);
  q.setHudVisible(false);
  q.setShowcase(-0.58, 5.2, 1.48, 40);
});
await frames(22);
astralisPanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "astralis_p1_apex_hero.png") }),
  label: "P1 · ??? V10 Apex-GT Concept · ASTRALIS Hero 3/4 (Galaxie & Prismen-Portale)",
});
telemetry.astralis_p1_hero = await info();

// P2: V10 Apex-GT Concept blasting at >= 200 km/h through counter-rotating golden/cyan Astrolabe rings
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.placeCar("landstrasse", 140);
  q.setSpeed(214);
  q.setSteer(0.06);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(16);
await page.evaluate(() => { const q = window.__NSX_QA__; q.setFrozen(true); q.setSpeed(212); });
await frames(14);
astralisPanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "astralis_p2_apex_speed.png") }),
  label: "P2 · ??? V10 Apex-GT Concept · ASTRALIS (>= 200 km/h durch Astrolabium-Ringe)",
});
telemetry.astralis_p2_speed = await info();

// P3: V10 Apex-GT Concept Cockpit View (turning steering wheel, glowing gauges, driver hidden!)
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setFrozen(true);
  q.setSpeed(205);
  q.setSteer(-0.24);
  q.setHudVisible(true);
  q.setCamera("Cockpit");
});
await frames(18);
astralisPanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "astralis_p3_apex_cockpit.png") }),
  label: "P3 · ??? V10 Apex-GT Concept · Cockpit (Lenkrad eingeschlagen, Fahrer ausgeblendet)",
});
telemetry.astralis_p3_cockpit = await info();

// P4: Formula Red Rocket Bunny NSX v6 blasting through ASTRALIS (>= 185 km/h) with Start/Finish Gate!
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("circuit");
  q.setCar("nsx");
  q.setPaint("Formula Rot");
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.placeCar("landstrasse", -6);
  q.setSpeed(194);
  q.setSteer(0.04);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(12);
await page.evaluate(() => { const q = window.__NSX_QA__; q.setFrozen(true); q.setSpeed(192); });
await frames(14);
astralisPanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "astralis_p4_nsx_gate.png") }),
  label: "P4 · NA2 3.2L Coupe · ASTRALIS Rundstrecke mit Start/Ziel-Bogen (>= 185 km/h)",
});
telemetry.astralis_p4_nsx_gate = await info();

await stitchSheet(astralisPanels, OUT_ASTRALIS);

// =========================================================================
// SHEET 2: FH5 / GT7 BIOME OVERHAUL PROOF
// =========================================================================

// P1: Schweiz · Bergstrasse (Rocket Bunny NSX v6 — 0 white mountain-base strip, sunbeams, 3-stage wet asphalt, driver visible!)
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("circuit");
  await q.setWorld("swiss");
  q.setMood("Alpentag");
  q.setCar("nsx");
  q.setPaint("Formula Rot");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 42);
  q.setSpeed(156);
  q.setSteer(-0.10);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(22);
biomePanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "gt7_p1_swiss.png") }),
  label: "P1 · Schweiz · Bergstrasse (GT7 Clearcoat, 3-Stufen-Naesse, 0 Bergfuss-Streifen)",
});
telemetry.gt7_p1_swiss = await info();

// P2: Dschungel · Regenwald (dense palms, giant ferns, mossy boulders & sunbeams right along road!)
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("jungle");
  q.setCar("nsx");
  q.setFrozen(true);
  q.placeCar("landstrasse", 55);
  q.setSpeed(148);
  q.setSteer(0.12);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(22);
biomePanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "gt7_p2_jungle.png") }),
  label: "P2 · Dschungel · Regenwald (Dichte Palmen, Farne, Moos-Felsen & Sonnenstrahlen)",
});
telemetry.gt7_p2_jungle = await info();

// P3: Wueste · Canyon-Pass (razor-sharp 48x48 PBR sand, red-rock mesas & Rally Stollen!)
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("desert");
  q.setCar("nsx");
  q.setFrozen(true);
  q.placeCar("landstrasse", 65);
  q.setSpeed(164);
  q.setSteer(-0.08);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(22);
biomePanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "gt7_p3_desert.png") }),
  label: "P3 · Wueste · Canyon-Pass (Scharfer PBR-Sand, Red-Rock-Mesas & Rally-Stollen)",
});
telemetry.gt7_p3_desert = await info();

// P4: Arktis · Gletscherpass (craggy glacier cliff rocks, crisp snow relief, silky aurora & Rally Spikes!)
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("arctic");
  q.setCar("nsx");
  q.setFrozen(true);
  q.placeCar("landstrasse", 48);
  q.setSpeed(152);
  q.setSteer(0.10);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(22);
biomePanels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "gt7_p4_arctic.png") }),
  label: "P4 · Arktis · Gletscherpass (Zerklueftete Felsen, Polarlicht & Eis-Spikes)",
});
telemetry.gt7_p4_arctic = await info();

await stitchSheet(biomePanels, OUT_BIOMES);

// Also verify Endlos Wald-Enduro & Endlos Nacht-Highway + Bikes + Driver telemetry in matrix
const matrix = [];
const checks = [
  ["endless_enduro", "mx450", 90],
  ["endless_street", "cruiser", 140],
  ["astralis", "apex_v10", 60],
  ["swiss", "apex_v10", 20],
];
for (const [w, c, off] of checks) {
  await page.evaluate(async ([w, c, off]) => {
    const q = window.__NSX_QA__;
    await q.setWorld(w);
    q.setCar(c);
    q.setFrozen(true);
    q.placeCar("landstrasse", off);
    q.setCamera("Verfolger Nah");
  }, [w, c, off]);
  await frames(6);
  const inf = await info();
  matrix.push({
    world: inf.world,
    car: inf.car,
    rallyMode: inf.rallyMode,
    driverVisible: inf.driverVisible,
    calls: inf.calls,
    triangles: inf.triangles,
    roadDistance: inf.roadDistance,
  });
}

const allSamples = [...Object.values(telemetry), ...matrix];
const maxDC = Math.max(...allSamples.map((s) => s.calls));
const maxTris = Math.max(...allSamples.map((s) => s.triangles));
const maxRoadDist = Math.max(...allSamples.map((s) => s.roadDistance));

const report = {
  generatedAt: new Date().toISOString(),
  sheets: { astralis: OUT_ASTRALIS, biomes: OUT_BIOMES },
  maxDC,
  maxTris,
  maxRoadDist,
  totalConsoleErrors: errors.filter((e) => e.kind === "console").length,
  totalPageErrors: errors.filter((e) => e.kind === "page").length,
  errors,
  panels: telemetry,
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
    driverVisible: v.driverVisible, rallyMode: v.rallyMode,
    calls: v.calls, triangles: v.triangles, roadDistance: v.roadDistance,
  }])),
  matrix,
}, null, 2));
if (report.totalConsoleErrors > 0 || report.totalPageErrors > 0) process.exit(2);
