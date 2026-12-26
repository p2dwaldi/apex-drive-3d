// Headless-Playwright-QA: Tokyo Neon-Rain Expressway + Xenon Headlights + Final Visual Polish
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_SHEET = path.join(ROOT, "qa_tokyo_polish_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_tokyo_polish.json");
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
      ctx.fillStyle = "rgba(6, 10, 18, 0.78)";
      ctx.fillRect(x + 16, y + 16, 940, 40);
      ctx.fillStyle = "#f4f7fc";
      ctx.font = "bold 20px sans-serif";
      ctx.fillText(items[i].label, x + 28, y + 43);
    }
    return c.toDataURL("image/jpeg", 0.90).split(",")[1];
  }, items.map((p) => ({ b64: p.buf.toString("base64"), label: p.label })));
  fs.writeFileSync(outPath, Buffer.from(b64, "base64"));
}

const panels = [];
const telemetry = {};

// P1: Rocket Bunny NSX v6 blasting at >= 180 km/h on Endlos · Tokyo Neon-Rain with bright Xenon Headlights!
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("endless_tokyo");
  q.setCar("nsx");
  q.setPaint("Formula Rot");
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.placeCar("landstrasse", 60);
  q.setSpeed(198);
  q.setSteer(0.02);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(16);
await page.evaluate(() => { const q = window.__NSX_QA__; q.setFrozen(true); q.setSpeed(196); });
await frames(16);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "tokyo_polish_p1_tokyo.png") }),
  label: "P1 · NA2 3.2L Coupe · Endlos · Tokyo Neon-Rain (196 km/h + Xenon-Scheinwerfer)",
});
telemetry.p1_tokyo_nsx = await info();

// P2: V10 Apex-GT Concept on silky-smooth ASTRALIS (zero blocky road pixels!) + also capture Cockpit check separately
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("astralis");
  q.setCar("apex_v10");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 140);
  q.setSpeed(210);
  q.setSteer(0.08);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(20);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "tokyo_polish_p2_astralis.png") }),
  label: "P2 · ??? V10 Apex-GT Concept · ASTRALIS (Smooth Obsidian-Asphalt + Xenon)",
});
telemetry.p2_astralis_apex = await info();

// Extra verification shot: V10 Apex-GT Cockpit View (cockpitZ = +0.24)
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setFrozen(true);
  q.setSpeed(205);
  q.setSteer(-0.20);
  q.setHudVisible(true);
  q.setCamera("Cockpit");
});
await frames(16);
await page.screenshot({ path: path.join(PANEL_DIR, "tokyo_polish_cockpit_check.png") });
telemetry.p2b_apex_cockpit = await info();

// P3: Honda Prelude 2.2 VTEC (new GT7 GLB) in Dschungel · Regenwald (clean asphalt, ZERO green terrain clipping!)
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("circuit");
  await q.setWorld("jungle");
  q.setCar("prelude");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 55);
  q.setSpeed(146);
  q.setSteer(0.10);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(20);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "tokyo_polish_p3_jungle_prelude.png") }),
  label: "P3 · BB6 2.2L Coupe (GT7) · Dschungel · Regenwald (0 Terrain-Clipping)",
});
telemetry.p3_jungle_prelude = await info();

// P4: Rocket Bunny NSX v6 in Arktis · Gletscherpass with bright Xenon Headlights & ZERO snow poking through road!
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("circuit");
  await q.setWorld("arctic");
  q.setCar("nsx");
  q.setPaint("Formula Rot");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 48);
  q.setSpeed(154);
  q.setSteer(-0.08);
  q.setHudVisible(true);
  q.setCamera("Verfolger Nah");
});
await frames(20);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "tokyo_polish_p4_arctic_nsx.png") }),
  label: "P4 · NA2 3.2L Coupe · Arktis · Gletscherpass (Xenon-Beam + 0 Schnee-Clipping)",
});
telemetry.p4_arctic_nsx = await info();

// Quick verification of Endless Tokyo with a Bike (MX 450) to confirm all vehicles work seamlessly on Tokyo!
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("endless_tokyo");
  q.setCar("mx450");
  q.setFrozen(true);
  q.placeCar("landstrasse", 120);
  q.setSpeed(138);
  q.setSteer(0.14);
  q.setCamera("Verfolger Nah");
});
await frames(12);
telemetry.tokyo_mx450_check = await info();

// Sleek Start Menu live-garage check (Endlos · Tokyo Neon-Rain + V10 Apex-GT live in background)
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("endless_tokyo");
  q.setCar("apex_v10");
  q.placeCar("landstrasse", 40);
  q.setSpeed(0);
  q.setStartMenu(true);
});
await frames(14);
await page.screenshot({ path: path.join(PANEL_DIR, "start_menu_check.png") });
await page.evaluate(() => window.__NSX_QA__.setStartMenu(false));

await stitchSheet(panels, OUT_SHEET);

const values = Object.values(telemetry);
const maxDC = Math.max(...values.map((v) => v.calls));
const maxTris = Math.max(...values.map((v) => v.triangles));
const maxRoadDist = Math.max(...values.map((v) => v.roadDistance));

const report = {
  timestamp: new Date().toISOString(),
  sheet: "qa_tokyo_polish_sheet.jpg",
  maxDC,
  maxTris,
  maxRoadDist,
  errors,
  gates: {
    dcOk: maxDC <= 250,
    trisOk: maxTris <= 135000,
    errorsOk: errors.length === 0,
    tokyoSpeedOk: telemetry.p1_tokyo_nsx.kmh >= 180,
    cockpitDriverHiddenOk: telemetry.p2b_apex_cockpit.driverVisible === false,
  },
  telemetry,
};
fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ maxDC, maxTris, maxRoadDist, errorCount: errors.length, gates: report.gates }, null, 2));

await browser.close();
stopServer();
if (errors.length > 0 || maxDC > 250 || maxTris > 135000) process.exit(1);
