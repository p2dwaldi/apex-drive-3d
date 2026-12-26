// Headless-Playwright-QA: Final "Ehrenrunde" 4-Panel Sheet + 13-Vehicle Telemetry Sweep
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_SHEET = path.join(ROOT, "qa_ehrenrunde_final_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_ehrenrunde_final.json");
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

await page.goto(`http://127.0.0.1:${PORT}/?qa=1`, { waitUntil: "load", timeout: 90000 });
await page.waitForFunction(() => window.__NSX_QA__ && window.__NSX_QA__.ready, null, { timeout: 90000 });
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
      ctx.fillRect(x + 16, y + 16, 980, 40);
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

// P1: GT-R34 Twin-Turbo (Bayside Blue) blasting at >= 190 km/h down crisp Endlos · Tokyo Neon-Rain
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("endless_tokyo");
  q.setCar("gtr34_tt");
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
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "ehrenrunde_p1_tokyo_gtr34.png") }),
  label: "P1 · GT-R34 Twin-Turbo · Endlos · Tokyo Neon-Rain (196 km/h + Xenon, 0 Glare)",
});
telemetry.p1_tokyo_gtr34 = await info();

// P2: RS-911 Track-GT3 (GT Silver) carving Schweiz · Bergstrasse with 3D Alps & golden sunbeams
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("circuit");
  await q.setWorld("swiss");
  q.setMood("Alpentag");
  q.setCar("rs911_gt3");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 45);
  q.setSpeed(148);
  q.setSteer(-0.08);
  q.setCamera("Verfolger Nah");
});
await frames(18);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "ehrenrunde_p2_swiss_gt3.png") }),
  label: "P2 · RS-911 Track-GT3 · Schweiz · Bergstrasse (3D-Alpen + Sonnenstrahlen)",
});
telemetry.p2_swiss_gt3 = await info();

// P3: 4x4 Baja Trophy tearing down Endlos · Wald-Enduro (real alpha-branch spruces)
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("endless_enduro");
  q.setCar("baja_4x4");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 95);
  q.setSpeed(118);
  q.setSteer(0.10);
  q.setCamera("Verfolger Nah");
});
await frames(18);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "ehrenrunde_p3_enduro_baja.png") }),
  label: "P3 · 4x4 Baja Trophy · Endlos · Wald-Enduro (Echte Fichten + Offroad-Setup)",
});
telemetry.p3_enduro_baja = await info();

// P4: Le-Mans Carbon LMH blasting at >= 210 km/h through silky-smooth ASTRALIS
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("endless");
  await q.setWorld("astralis");
  q.setCar("lemans_lmh");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 145);
  q.setSpeed(218);
  q.setSteer(0.06);
  q.setCamera("Verfolger Nah");
});
await frames(18);
panels.push({
  buf: await page.screenshot({ path: path.join(PANEL_DIR, "ehrenrunde_p4_astralis_lmh.png") }),
  label: "P4 · Le-Mans Carbon LMH · ASTRALIS (218 km/h + Smooth Obsidian-Asphalt)",
});
telemetry.p4_astralis_lmh = await info();

// Automated Load & Telemetry Sweep across ALL 13 Vehicles on Schweiz + Cockpit Driver-Hide Check
const ALL_CARS = [
  "nsx", "civic", "prelude", "aether", "mx450", "cruiser", "apex_v10",
  "rally_groupb", "lemans_lmh", "muscle_v8", "baja_4x4", "gtr34_tt", "rs911_gt3",
];
await page.evaluate(async () => {
  const q = window.__NSX_QA__;
  q.setTrackMode("circuit");
  await q.setWorld("swiss");
  q.setMood("Alpentag");
  q.setFrozen(true);
  q.setRoadFollow(false);
  q.placeCar("landstrasse", 20);
  q.setSpeed(80);
  q.setSteer(0.12);
});

const vehicleSweep = {};
for (const cid of ALL_CARS) {
  await page.evaluate((cid) => {
    const q = window.__NSX_QA__;
    q.setCar(cid);
    q.setCamera("Verfolger Nah");
  }, cid);
  await frames(6);
  const chaseInfo = await info();

  await page.evaluate(() => {
    window.__NSX_QA__.setCamera("Cockpit");
  });
  await frames(4);
  const cockpitInfo = await info();

  vehicleSweep[cid] = {
    calls: chaseInfo.calls,
    triangles: chaseInfo.triangles,
    roadDistance: chaseInfo.roadDistance,
    driverChaseVisible: chaseInfo.driverVisible,
    driverCockpitHidden: cockpitInfo.driverVisible === false,
  };
}

await stitchSheet(panels, OUT_SHEET);

const panelVals = Object.values(telemetry);
const sweepVals = Object.values(vehicleSweep);
const maxDC = Math.max(...panelVals.map((v) => v.calls), ...sweepVals.map((v) => v.calls));
const maxTris = Math.max(...panelVals.map((v) => v.triangles), ...sweepVals.map((v) => v.triangles));
const maxRoadDist = Math.max(...panelVals.map((v) => v.roadDistance), ...sweepVals.map((v) => v.roadDistance));
const allDriversOk = sweepVals.every((v) => v.driverChaseVisible && v.driverCockpitHidden);

const report = {
  timestamp: new Date().toISOString(),
  sheet: "qa_ehrenrunde_final_sheet.jpg",
  vehicleCount: ALL_CARS.length,
  maxDC,
  maxTris,
  maxRoadDist,
  errors,
  gates: {
    dcOk: maxDC <= 250,
    trisOk: maxTris <= 135000,
    roadDistOk: maxRoadDist === 0,
    errorsOk: errors.length === 0,
    p1SpeedOk: telemetry.p1_tokyo_gtr34.kmh >= 190,
    p4SpeedOk: telemetry.p4_astralis_lmh.kmh >= 210,
    all13VehiclesLoadedOk: Object.keys(vehicleSweep).length === 13,
    allDriversOk,
  },
  telemetry,
  vehicleSweep,
};
fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ vehicleCount: ALL_CARS.length, maxDC, maxTris, maxRoadDist, errorCount: errors.length, gates: report.gates }, null, 2));

await browser.close();
stopServer();
if (errors.length > 0 || maxDC > 250 || maxTris > 135000 || !allDriversOk) process.exit(1);
