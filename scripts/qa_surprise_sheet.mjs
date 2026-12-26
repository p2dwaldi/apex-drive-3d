// Headless-Playwright-QA: 4-Panel Surprise Drop Contact Sheet (2x2) + Telemetry
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "qa_surprise_contact_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_surprise.json");
fs.mkdirSync(PANEL_DIR, { recursive: true });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => resolve(port)); });
    s.on("error", reject);
  });
}

const PORT = await freePort();
const server = spawn("npx", ["vite", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort", "--bypass-lock"], {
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
function stopServer() {
  try { process.kill(-server.pid, "SIGTERM"); } catch { try { server.kill("SIGTERM"); } catch {} }
}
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

// First check Swiss World telemetry baseline so we confirm BOTH worlds <= 250 DC & <= 135k Tris
let before = errors.length;
await open("?qa=1&player=sandro_walder");
await frames(12);
telemetry.swissBaseline = await info();
mark("swissBaseline", before);

// Panel 1: Aether-Vortex X1 3/4 Hero on Obsidian Track under the Giant Ringed Planet!
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("cosmic");
  q.setCar("aether");
  q.placeCar("landstrasse", 0);
  // Orient car front-3/4 toward camera so camera looks directly past car at the Giant Ringed Planet (az ~2.29 rad)
  const sp = q.spawn().landstrasse;
  q.setCarPose(sp[0], sp[2], 2.29 + Math.PI - 0.62);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(0.58, 6.0, 1.02, 48);
});
await frames(20);
const meta = await page.evaluate(() => ({
  aetherSource: window.__NSX_QA__.carSource,
  aetherTriangles: window.__NSX_QA__.carTriangles,
  steeringFallback: window.__NSX_QA__.steeringFallback,
  cosmicStats: window.__NSX_QA__.worldStats,
}));
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "surprise_p1_hero.png") }));
telemetry.panel1_hero = await info();
telemetry.panel1_hero.roadDistance = await roadDist();
mark("panel1_hero", before);

// Panel 2: High-Speed Chase-Cam (>= 180 km/h) through Cosmic Crystal Canyon!
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("cosmic");
  q.setCar("aether");
  q.placeCar("landstrasse", 6);
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.setSpeed(192);
  q.setCamera("Verfolger Nah");
  q.setHudVisible(true);
  q.setTelemetry(false);
});
await page.keyboard.down("w");
await sleep(1200);
await frames(6);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "surprise_p2_chase.png") }));
telemetry.panel2_chase = await info();
telemetry.panel2_chase.roadDistance = await roadDist();
await page.keyboard.up("w");
mark("panel2_chase", before);

// Panel 3: Cockpit View inside Aether-Vortex X1 with turned futuristic Yoke SteeringWheel looking at Ringed Planet!
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("cosmic");
  q.setCar("aether");
  q.placeCar("landstrasse", 14);
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.setSpeed(165);
  q.setCamera("Cockpit");
  q.setHudVisible(true);
  q.setTelemetry(false);
});
await page.keyboard.down("w");
await page.keyboard.down("d");
await sleep(900);
await frames(6);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "surprise_p3_cockpit.png") }));
telemetry.panel3_cockpit = await info();
telemetry.panel3_cockpit.roadDistance = await roadDist();
await page.keyboard.up("d");
await page.keyboard.up("w");
mark("panel3_cockpit", before);

// Panel 4: Formula Red Honda NSX NA2 speeding through Outer-Space World (>= 160 km/h, live Car x World switch!)
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.setWorld("cosmic");
  q.setCar("nsx");
  q.placeCar("landstrasse", 28);
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.setSpeed(176);
  q.setCamera("Verfolger Nah");
  q.setHudVisible(true);
  q.setTelemetry(false);
});
await page.keyboard.down("w");
await sleep(1100);
await frames(6);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "surprise_p4_nsx_cosmic.png") }));
telemetry.panel4_nsx_cosmic = await info();
telemetry.panel4_nsx_cosmic.roadDistance = await roadDist();
await page.keyboard.up("w");
mark("panel4_nsx_cosmic", before);

// Stitch 2x2 Contact Sheet
const b64 = panels.map((p) => `data:image/png;base64,${p.toString("base64")}`);
const sheetPage = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const labels = [
  "1  Aether-Vortex X1 · 3/4 Hero (Kepler-9)",
  "2  Cosmic Crystal Canyon · Chase-Cam (>=180 km/h)",
  "3  Aether-Vortex X1 · Cockpit & Yoke-Lenkrad",
  "4  Formula Red NSX NA2 · Live Switch in Outer Space",
];
await sheetPage.setContent(`<html><body style="margin:0;background:#05070e;display:grid;grid-template-columns:1fr 1fr;gap:6px;width:1600px;height:900px">
${b64.map((s, i) => `<div style="position:relative;overflow:hidden"><img src="${s}" style="width:100%;height:100%;object-fit:cover"><div style="position:absolute;left:12px;top:10px;color:#fff;font:600 18px sans-serif;text-shadow:0 2px 8px #000">${labels[i]}</div></div>`).join("")}
</body></html>`);
await sleep(400);
await sheetPage.screenshot({ path: OUT, type: "jpeg", quality: 92 });

const calls = Object.values(telemetry).map((t) => t.calls);
const tris = Object.values(telemetry).map((t) => t.triangles);
const report = {
  meta,
  port: PORT,
  maxDC: Math.max(...calls),
  maxTris: Math.max(...tris),
  totalConsoleErrors: errors.filter((e) => e.kind === "console").length,
  totalPageErrors: errors.filter((e) => e.kind === "page").length,
  panelErrors,
  telemetry,
};
fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  maxDC: report.maxDC,
  maxTris: report.maxTris,
  consoleErrors: report.totalConsoleErrors,
  pageErrors: report.totalPageErrors,
  swiss: { calls: telemetry.swissBaseline.calls, tris: telemetry.swissBaseline.triangles },
  p1: { calls: telemetry.panel1_hero.calls, tris: telemetry.panel1_hero.triangles, roadDist: telemetry.panel1_hero.roadDistance },
  p2: { calls: telemetry.panel2_chase.calls, tris: telemetry.panel2_chase.triangles, kmh: Math.round(telemetry.panel2_chase.kmh), roadDist: telemetry.panel2_chase.roadDistance },
  p3: { calls: telemetry.panel3_cockpit.calls, tris: telemetry.panel3_cockpit.triangles, kmh: Math.round(telemetry.panel3_cockpit.kmh), steer: Number(telemetry.panel3_cockpit.steerAngle.toFixed(3)) },
  p4: { calls: telemetry.panel4_nsx_cosmic.calls, tris: telemetry.panel4_nsx_cosmic.triangles, kmh: Math.round(telemetry.panel4_nsx_cosmic.kmh), roadDist: telemetry.panel4_nsx_cosmic.roadDistance },
}, null, 2));

await browser.close();
stopServer();
