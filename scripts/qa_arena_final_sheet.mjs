// Headless-Playwright-QA: Final GT7 Arena + 4 New Endless Worlds + Vertical Arena Showcase
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_SHEET = path.join(ROOT, "qa_arena_final_sheet.jpg");
const PANEL_DIR = path.join(ROOT, "qa");
const REPORT_OUT = path.join(PANEL_DIR, "qa_report_arena_final.json");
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
await sleep(1400);

async function frames(n = 16) {
  await page.evaluate((n) => new Promise((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
}

const info = () => page.evaluate(() => {
  const q = window.__NSX_QA__.info();
  const arenaEl = document.getElementById("arenaBadge");
  return {
    ...q,
    arenaBadgeVisible: arenaEl ? getComputedStyle(arenaEl).display !== "none" : false,
    arenaBadgeText: arenaEl ? arenaEl.textContent : "",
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
      ctx.fillRect(x + 16, y + 16, 840, 38);
      ctx.fillStyle = "#f4f7fc";
      ctx.font = "bold 19px sans-serif";
      ctx.fillText(items[i].label, x + 28, y + 42);
    }
    return c.toDataURL("image/jpeg", 0.90).split(",")[1];
  }, items.map((p) => ({ b64: p.buf.toString("base64"), label: p.label })));
  fs.writeFileSync(outPath, Buffer.from(b64, "base64"));
}

const panels = [];
const telemetry = [];

try {
  await page.evaluate(async () => {
    window.__NSX_QA__.setHudVisible(true);
    window.__NSX_QA__.setCamera("Chase");
  });

  // P1: Rocket Bunny NSX v6 inside GT7 Stunt & Destruction Arena (diagonal hero view of X-Cross ramps, Pit-Lane Gantry, grandstands, AI rivals & destructible props)
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("gt7_arena");
    window.__NSX_QA__.setCar("nsx");
    window.__NSX_QA__.setCamera("Chase");
    window.__NSX_QA__.setFrozen(false);
    window.__NSX_QA__.setPose(-26, 26, Math.PI * 0.76);
    window.__NSX_QA__.setSpeed(96);
    window.__NSX_QA__.setSteer(0.04);
  });
  await sleep(900);
  await frames(18);
  await page.evaluate(() => {
    // Re-center crisp shot toward X-Cross ramps & Pit-Lane Gantry after AI & props update
    window.__NSX_QA__.setPose(-22, 22, Math.PI * 0.75);
    window.__NSX_QA__.setSpeed(112);
    window.__NSX_QA__.setSteer(0.05);
    window.__NSX_QA__.setFrozen(true);
  });
  await frames(8);
  const p1Info = await info();
  const p1Buf = await page.screenshot({ path: path.join(PANEL_DIR, "arena_final_p1_gt7_arena.png") });
  panels.push({ buf: p1Buf, label: `P1: GT7 Stunt & Destruction Arena · NA2 3.2L Coupe | DC ${p1Info.calls} | Tris ${p1Info.triangles.toLocaleString("de-CH")}` });
  telemetry.push({ panel: "P1_gt7_arena", ...p1Info });

  // P2: V10 Apex-GT Concept blasting on Endlos · Sky-Loop Canyon (dead-center on orange track!)
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("endless_hw_skyloop");
    window.__NSX_QA__.setCar("apex_v10");
    window.__NSX_QA__.setCamera("Chase");
    window.__NSX_QA__.setRoadFollow(true);
    window.__NSX_QA__.setFrozen(false);
    window.__NSX_QA__.placeCar("landstrasse", 60);
    window.__NSX_QA__.setSpeed(192);
    window.__NSX_QA__.setFrozen(true);
  });
  await sleep(350);
  await frames(16);
  const p2Info = await info();
  const p2Buf = await page.screenshot({ path: path.join(PANEL_DIR, "arena_final_p2_skyloop.png") });
  panels.push({ buf: p2Buf, label: `P2: Endlos · Sky-Loop Canyon · V10 Apex-GT | DC ${p2Info.calls} | Tris ${p2Info.triangles.toLocaleString("de-CH")}` });
  telemetry.push({ panel: "P2_endless_hw_skyloop", ...p2Info });

  // P3: RS-911 Track-GT3 cruising Endlos · Amalfi Kueste (clean sunset coastline, zero glare!)
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("endless_amalfi");
    window.__NSX_QA__.setCar("rs911_gt3");
    window.__NSX_QA__.setCamera("Chase");
    window.__NSX_QA__.setRoadFollow(true);
    window.__NSX_QA__.setFrozen(false);
    window.__NSX_QA__.placeCar("landstrasse", 85);
    window.__NSX_QA__.setSpeed(156);
    window.__NSX_QA__.setFrozen(true);
  });
  await sleep(350);
  await frames(16);
  const p3Info = await info();
  const p3Buf = await page.screenshot({ path: path.join(PANEL_DIR, "arena_final_p3_amalfi.png") });
  panels.push({ buf: p3Buf, label: `P3: Endlos · Amalfi Kueste · RS-911 Track-GT3 | DC ${p3Info.calls} | Tris ${p3Info.triangles.toLocaleString("de-CH")}` });
  telemetry.push({ panel: "P3_endless_amalfi", ...p3Info });

  // P4: GT-R34 Twin-Turbo carving Endlos · Volcano Magma (dead-center on elevated magma bridge!)
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("endless_hw_volcano");
    window.__NSX_QA__.setCar("gtr34_tt");
    window.__NSX_QA__.setCamera("Chase");
    window.__NSX_QA__.setRoadFollow(true);
    window.__NSX_QA__.setFrozen(false);
    window.__NSX_QA__.placeCar("landstrasse", 70);
    window.__NSX_QA__.setSpeed(178);
    window.__NSX_QA__.setFrozen(true);
  });
  await sleep(350);
  await frames(16);
  const p4Info = await info();
  const p4Buf = await page.screenshot({ path: path.join(PANEL_DIR, "arena_final_p4_volcano.png") });
  panels.push({ buf: p4Buf, label: `P4: Endlos · Volcano Magma · GT-R34 Twin-Turbo | DC ${p4Info.calls} | Tris ${p4Info.triangles.toLocaleString("de-CH")}` });
  telemetry.push({ panel: "P4_endless_hw_volcano", ...p4Info });

  // Extra runtime telemetry verification for Redwoods & Vertical Sky-Stunt Arena
  for (const [wid, car] of [["endless_redwoods", "baja_4x4"], ["vertical_stunt_arena", "lemans_lmh"]]) {
    await page.evaluate(async ([w, c]) => {
      await window.__NSX_QA__.setWorld(w);
      window.__NSX_QA__.setCar(c);
      window.__NSX_QA__.setCamera("Chase");
      window.__NSX_QA__.setSpeed(130);
    }, [wid, car]);
    await sleep(300);
    await frames(16);
    const extraInfo = await info();
    telemetry.push({ panel: `EXTRA_${wid}`, ...extraInfo });
  }

  await stitchSheet(panels, OUT_SHEET);

  const maxDC = Math.max(...telemetry.map((t) => t.calls));
  const maxTris = Math.max(...telemetry.map((t) => t.triangles));
  const report = {
    timestamp: new Date().toISOString(),
    sheet: OUT_SHEET,
    maxDC,
    maxTris,
    dcPass: maxDC <= 250,
    trisPass: maxTris <= 135000,
    errorCount: errors.length,
    errors,
    telemetry,
  };
  fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ maxDC, maxTris, dcPass: report.dcPass, trisPass: report.trisPass, errorCount: errors.length, telemetry: telemetry.map(t => ({ panel: t.panel, world: t.world, car: t.car, calls: t.calls, triangles: t.triangles, kmh: Math.round(t.kmh), arenaBadgeVisible: t.arenaBadgeVisible, arenaBadgeText: t.arenaBadgeText })) }, null, 2));
  if (errors.length > 0) console.error("ERRORS:", errors);
} finally {
  await browser.close();
  stopServer();
}
