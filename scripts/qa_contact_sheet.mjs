// Headless-Playwright-QA v2: 6-Panel Contact Sheet (3x2) + Telemetrie (DEV-Server)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "qa_nsx_v2_contact_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
fs.mkdirSync(PANEL_DIR, { recursive: true });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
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
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/`);
    if (r.status === 200) { up = true; break; }
  } catch {}
  if (server.exitCode !== null) break;
  await sleep(250);
}
function stopServer() {
  try { process.kill(-server.pid, "SIGTERM"); } catch { try { server.kill("SIGTERM"); } catch {} }
}
if (!up) {
  stopServer();
  console.error("vite dev server did not start on", PORT, serverLog);
  process.exit(1);
}

const browser = await chromium.launch({
  executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on("console", (m) => { if (m.type() === "error") errors.push({ kind: "console", text: m.text() }); });
page.on("pageerror", (e) => errors.push({ kind: "page", text: e.message }));

async function open(qa) {
  await page.goto(`http://127.0.0.1:${PORT}/?qa=${qa}&player=sandro_walder`, { waitUntil: "load", timeout: 60000 });
  await page.waitForFunction(() => window.__NSX_QA__ && window.__NSX_QA__.ready, null, { timeout: 60000 });
  await sleep(700);
}
async function frames(n = 16) {
  await page.evaluate((n) => new Promise((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
}
const info = () => page.evaluate(() => window.__NSX_QA__.info());
const roadDist = () => page.evaluate(() => {
  const d = window.__DBG__;
  return d.world.roadDistance(d.phys.pos.x, d.phys.pos.z).d;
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

// Panel 1: NSX NA2 Coupe 3/4 Hero Close-Up (Alpentag)
let before = errors.length;
await open(1);
const meta = await page.evaluate(() => ({
  carSource: window.__NSX_QA__.carSource,
  carTriangles: window.__NSX_QA__.carTriangles,
  assets: window.__NSX_QA__.assets,
  env: window.__NSX_QA__.envSource,
  world: window.__NSX_QA__.worldStats,
  steeringFallback: window.__NSX_QA__.steeringFallback,
}));
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.placeCar("landstrasse");
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(0.68, 6.0, 1.42, 36);
});
await frames(20);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "panel1_hero_v2.png") }));
telemetry.panel1 = await info();
telemetry.panel1.roadDistance = await roadDist();
mark("panel1", before);

// Panel 2: Landstrasse / Verfolger Nah (Alpentag)
before = errors.length;
await open(2);
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.placeCar("landstrasse", 8);
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.setSpeed(115);
  q.setCamera("Verfolger Nah");
  q.setHudVisible(true);
  q.setTelemetry(false);
});
await page.keyboard.down("w");
await sleep(1600);
await frames(4);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "panel2_chase_v2.png") }));
telemetry.panel2 = await info();
telemetry.panel2.roadDistance = await roadDist();
await page.keyboard.up("w");
mark("panel2", before);

// Panel 3: Fahrt durchs Doerfli (Goldener Abend) bei >= 70 km/h
before = errors.length;
await open(3);
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.placeCar("doerfli", -28);
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.setSpeed(82);
  q.setCamera("Verfolger Fern");
  q.setHudVisible(true);
  q.setTelemetry(false);
});
await page.keyboard.down("w");
await sleep(1100);
await frames(4);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "panel3_doerfli_v2.png") }));
telemetry.panel3 = await info();
telemetry.panel3.roadDistance = await roadDist();
await page.keyboard.up("w");
mark("panel3", before);

// Panel 4: Abendregen Shader-Spiegelung (NSX im Bild, Ruecklichter & Regen)
before = errors.length;
await open(4);
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.placeCar("doerfli", -6);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(Math.PI + 0.52, 7.2, 1.75, 40);
});
await frames(20);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "panel4_rain_v2.png") }));
telemetry.panel4 = await info();
telemetry.panel4.roadDistance = await roadDist();
mark("panel4", before);

// Panel 5: Cockpit / Lenkrad-Ansicht mit sichtbar eingeschlagenem Lenkrad
before = errors.length;
await open(1);
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.placeCar("landstrasse", 14);
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.setSpeed(92);
  q.setCamera("Cockpit");
  q.setHudVisible(true);
  q.setTelemetry(false);
});
await page.keyboard.down("w");
await page.keyboard.down("d");
await sleep(900);
await frames(4);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "panel_cockpit_v2.png") }));
telemetry.panel5_cockpit = await info();
telemetry.panel5_cockpit.roadDistance = await roadDist();
await page.keyboard.up("d");
await page.keyboard.up("w");
mark("panel5_cockpit", before);

// Panel 6: Motorhaube (Hood-Cam)
before = errors.length;
await page.evaluate(() => {
  const q = window.__NSX_QA__;
  q.placeCar("landstrasse", 22);
  q.setFrozen(false);
  q.setRoadFollow(true);
  q.setSpeed(110);
  q.setCamera("Motorhaube");
  q.setHudVisible(true);
  q.setTelemetry(false);
});
await page.keyboard.down("w");
await sleep(800);
await frames(4);
panels.push(await page.screenshot({ path: path.join(PANEL_DIR, "panel6_hood_v2.png") }));
telemetry.panel6_hood = await info();
telemetry.panel6_hood.roadDistance = await roadDist();
await page.keyboard.up("w");
mark("panel6_hood", before);

const b64 = panels.map((p) => `data:image/png;base64,${p.toString("base64")}`);
const sheetPage = await browser.newPage({ viewport: { width: 1920, height: 760 } });
const labels = [
  "1  NSX NA2 Coupe 3/4 Hero",
  "2  Landstrasse / Verfolger Nah",
  "3  Fahrt durchs Doerfli (Goldener Abend)",
  "4  Abendregen Shader-Spiegelung",
  "5  Cockpit / Lenkrad (eingeschlagen)",
  "6  Motorhaube (Hood-Cam)",
];
await sheetPage.setContent(`<html><body style="margin:0;background:#000;display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;width:1920px;height:760px">
${b64.map((s, i) => `<div style="position:relative;overflow:hidden"><img src="${s}" style="width:100%;height:100%;object-fit:cover"><div style="position:absolute;left:10px;top:8px;color:#fff;font:600 18px sans-serif;text-shadow:0 2px 6px #000">${labels[i]}</div></div>`).join("")}
</body></html>`);
await sleep(400);
await sheetPage.screenshot({ path: OUT, type: "jpeg", quality: 92 });

const calls = Object.values(telemetry).map((t) => t.calls);
const tris = Object.values(telemetry).map((t) => t.triangles);
const report = {
  meta,
  port: PORT,
  telemetry,
  panelErrors,
  summary: {
    maxDC: Math.max(...calls),
    maxTris: Math.max(...tris),
    consoleErrors: errors.filter((e) => e.kind === "console").length,
    pageErrors: errors.filter((e) => e.kind === "page").length,
  },
  errors,
};
fs.writeFileSync(path.join(PANEL_DIR, "qa_report_v2.json"), JSON.stringify(report, null, 2));
console.log("SUMMARY:", JSON.stringify(report.summary));
for (const [k, v] of Object.entries(telemetry)) {
  console.log(k, "DC:", v.calls, "Tris:", v.triangles, "kmh:", Math.round(v.kmh), "road:", Number(v.roadDistance).toFixed(2), "steer:", Number(v.steerAngle).toFixed(3), v.camera, v.mood);
}
console.log("META:", JSON.stringify(meta));
await browser.close();
stopServer();
process.exit(0);
