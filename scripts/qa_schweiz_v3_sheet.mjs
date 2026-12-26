// Headless-Playwright-QA: Level 1 Schweiz v3 mit Rocket Bunny NSX v6 (2x2 Contact Sheet + Telemetrie)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "qa_schweiz_v3_contact_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_schweiz_v3.json");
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

async function open(urlPath) {
  await page.goto(`http://127.0.0.1:${PORT}/${urlPath}`, { waitUntil: "load", timeout: 60000 });
  await page.waitForFunction(() => window.__NSX_QA__ && window.__NSX_QA__.ready, null, { timeout: 60000 });
  await sleep(700);
}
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

await open("?qa=1");
await frames(12);
const meta = await page.evaluate(() => ({
  carSource: window.__NSX_QA__.carSource,
  carTriangles: window.__NSX_QA__.carTriangles,
  steeringFallback: window.__NSX_QA__.steeringFallback,
  worldStats: window.__NSX_QA__.worldStats,
  village: window.__NSX_QA__.village(),
}));

// Panel 1: Hero 3/4 nahe am Doerfli
let before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("swiss"); q.setCar("nsx");
  q.placeCar("landstrasse", 6);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(-0.52, 5.6, 1.06, 42);
});
await frames(20);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "schweiz_v3_p1_hero.png") }));
telemetry.panel1_hero = await info();
telemetry.panel1_hero.roadDistance = await roadDist();
mark("panel1_hero", before);

// Panel 2: Verfolger Nah >= 180 km/h
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("swiss"); q.setCar("nsx");
  q.placeCar("landstrasse", 6);
  q.setFrozen(false); q.setRoadFollow(true); q.setSpeed(215);
  q.setCamera("Verfolger Nah");
  q.setHudVisible(true); q.setTelemetry(false);
});
await page.keyboard.down("w");
await sleep(1200);
await frames(6);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "schweiz_v3_p2_chase.png") }));
telemetry.panel2_chase = await info();
telemetry.panel2_chase.roadDistance = await roadDist();
await page.keyboard.up("w");
mark("panel2_chase", before);

// Panel 3: Cockpit mit eingeschlagenem Lenkrad
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("swiss"); q.setCar("nsx");
  q.placeCar("landstrasse", 14);
  q.setFrozen(false); q.setRoadFollow(true); q.setSpeed(165);
  q.setCamera("Cockpit");
  q.setHudVisible(true); q.setTelemetry(false);
});
await page.keyboard.down("w");
await page.keyboard.down("d");
await sleep(900);
await frames(6);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "schweiz_v3_p3_cockpit.png") }));
telemetry.panel3_cockpit = await info();
telemetry.panel3_cockpit.roadDistance = await roadDist();
telemetry.panel3_cockpit.steerSpin = await page.evaluate(() => {
  const sw = window.__DBG__.rig.steeringWheel;
  return { quat: sw.quaternion.toArray().map((v) => +v.toFixed(4)), hasSpinChild: !!sw.getObjectByName("SteeringWheel_Spin") };
});
await page.keyboard.up("d");
await page.keyboard.up("w");
mark("panel3_cockpit", before);

// Panel 4: Motorhaube
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("swiss"); q.setCar("nsx");
  q.placeCar("landstrasse", 28);
  q.setFrozen(false); q.setRoadFollow(true); q.setSpeed(176);
  q.setCamera("Motorhaube");
  q.setHudVisible(true); q.setTelemetry(false);
});
await page.keyboard.down("w");
await sleep(1100);
await frames(6);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "schweiz_v3_p4_hood.png") }));
telemetry.panel4_hood = await info();
telemetry.panel4_hood.roadDistance = await roadDist();
await page.keyboard.up("w");
mark("panel4_hood", before);

// Kepler-9 Kontrolle (Kosmetik-Politur + Budget)
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("cosmic"); q.setCar("aether");
  q.placeCar("landstrasse", 6);
  q.setFrozen(false); q.setRoadFollow(true); q.setSpeed(185);
  q.setCamera("Verfolger Nah");
  q.setHudVisible(true);
});
await page.keyboard.down("w");
await sleep(1000);
await frames(6);
await page.screenshot({ path: path.join(PANEL_DIR, "schweiz_v3_cosmic_check.png") });
telemetry.cosmic_check = await info();
telemetry.cosmic_check.roadDistance = await roadDist();
await page.keyboard.up("w");
await page.evaluate(() => { window.__NSX_QA__.setCamera("Cockpit"); });
await page.keyboard.down("w");
await sleep(700);
await frames(6);
await page.screenshot({ path: path.join(PANEL_DIR, "schweiz_v3_cosmic_cockpit.png") });
telemetry.cosmic_cockpit = await info();
await page.keyboard.up("w");
mark("cosmic", before);

const b64 = panels.map((p) => `data:image/png;base64,${p.toString("base64")}`);
const sheetPage = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const labels = [
  "1  Rocket Bunny NSX v6 · Hero 3/4 (Doerfli & Alpen)",
  "2  Verfolger Nah · Schweizer Landstrasse (>=180 km/h)",
  "3  Cockpit · Lenkrad eingeschlagen",
  "4  Motorhaube · Blick ueber die Formula-Red-Haube",
];
await sheetPage.setContent(`<html><body style="margin:0;background:#05070e;display:grid;grid-template-columns:1fr 1fr;gap:6px;width:1600px;height:900px">
${b64.map((s, i) => `<div style="position:relative;overflow:hidden"><img src="${s}" style="width:100%;height:100%;object-fit:cover"><div style="position:absolute;left:12px;top:10px;color:#fff;font:600 18px sans-serif;text-shadow:0 2px 8px #000">${labels[i]}</div></div>`).join("")}
</body></html>`);
await sleep(400);
await sheetPage.screenshot({ path: OUT, type: "jpeg", quality: 92 });

const calls = Object.values(telemetry).map((t) => t.calls);
const tris = Object.values(telemetry).map((t) => t.triangles);
const report = {
  meta, port: PORT,
  maxDC: Math.max(...calls), maxTris: Math.max(...tris),
  totalConsoleErrors: errors.filter((e) => e.kind === "console").length,
  totalPageErrors: errors.filter((e) => e.kind === "page").length,
  panelErrors, telemetry,
};
fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2));
const brief = {};
for (const [k, t] of Object.entries(telemetry)) brief[k] = { calls: t.calls, tris: t.triangles, kmh: Math.round(t.kmh), steer: +t.steerAngle.toFixed(3), road: t.roadDistance, cam: t.camera, world: t.world };
console.log(JSON.stringify({ meta, maxDC: report.maxDC, maxTris: report.maxTris, consoleErrors: report.totalConsoleErrors, pageErrors: report.totalPageErrors, brief, spin: telemetry.panel3_cockpit.steerSpin }, null, 2));
await browser.close();
stopServer();
