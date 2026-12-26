
import { chromium } from "playwright";
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const ROOT = "/workspace/honda-nsx-vtec";
const QA_DIR = path.join(ROOT, "qa");
fs.mkdirSync(QA_DIR, { recursive: true });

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
  cwd: ROOT,
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d.toString(); });
server.stderr.on("data", (d) => { serverLog += d.toString(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 100; i++) {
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
  console.error("Vite dev server failed:", serverLog);
  process.exit(1);
}

const errors = [];
const browser = await chromium.launch({
  headless: true,
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("CONSOLE_ERR: " + m.text()); });

  await page.goto(`http://127.0.0.1:${PORT}/?nostart=1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__NSX_QA__ && window.__NSX_QA__.ready), { timeout: 60000 });
  await sleep(800);

  const settle = async (ms = 900) => {
    await sleep(ms);
    return await page.evaluate(() => window.__NSX_QA__.info());
  };

  const results = {};

  // P1 + Nora: gt7_arena driving Iron-Fang V8 Demolition
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("gt7_arena");
    window.__NSX_QA__.setCar("iron_fang_derby");
    window.__NSX_QA__.setCamera("Verfolger Nah");
    window.__NSX_QA__.placeCar("landstrasse", 0);
  });
  results.p1_gt7_arena = await settle(1500);
  await page.screenshot({ path: path.join(QA_DIR, "arena_gt7_live.png") });
  console.log("P1 gt7_arena:", JSON.stringify(results.p1_gt7_arena));

  // P2 + Nora: vertical_stunt_arena driving Sky-Rammer V8 Derby
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("vertical_stunt_arena");
    window.__NSX_QA__.setCar("sky_rammer_derby");
    window.__NSX_QA__.setCamera("Verfolger Nah");
    window.__NSX_QA__.placeCar("landstrasse", 0);
  });
  results.p2_vertical_arena = await settle(1200);
  await page.screenshot({ path: path.join(QA_DIR, "arena_vertical_live.png") });
  console.log("P2 vertical_arena:", JSON.stringify(results.p2_vertical_arena));

  // P3: Start Menu with "Etappen · Start -> Ziel" selected + 15-vehicle Showroom visible
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("stage_nordkapp_fjord");
    window.__NSX_QA__.setCar("iron_fang_derby");
    window.__NSX_QA__.setTrackMode("stage");
    window.__NSX_QA__.setStartMenu(true);
  });
  results.p3_start_menu = await settle(1000);
  await page.screenshot({ path: path.join(QA_DIR, "p3_start_menu.png") });
  console.log("P3 start_menu:", JSON.stringify(results.p3_start_menu));

  // P4: Driving on stage_nordkapp_fjord showing fjord bridge/gantry + ETAPPE HUD pill
  await page.evaluate(async () => {
    window.__NSX_QA__.setStartMenu(false);
    await window.__NSX_QA__.setWorld("stage_nordkapp_fjord");
    window.__NSX_QA__.setCar("gtr34_tt");
    window.__NSX_QA__.setCamera("Verfolger Nah");
    window.__NSX_QA__.placeCar("landstrasse", 55);
  });
  results.p4_nordkapp_stage = await settle(1400);
  await page.screenshot({ path: path.join(QA_DIR, "p4_nordkapp_stage.png") });
  console.log("P4 nordkapp_stage:", JSON.stringify(results.p4_nordkapp_stage));

  // Also verify Ana's stage_alpine_grand_tour runtime metrics!
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("stage_alpine_grand_tour");
    window.__NSX_QA__.setCar("rs911_gt3");
    window.__NSX_QA__.setCamera("Verfolger Nah");
    window.__NSX_QA__.placeCar("landstrasse", 40);
  });
  results.stage_alpine_grand_tour = await settle(1200);
  console.log("Alpine Stage:", JSON.stringify(results.stage_alpine_grand_tour));

  // Nora's 4 additional live PNGs: skyloop, amalfi, volcano, redwoods
  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("endless_hw_skyloop");
    window.__NSX_QA__.setCar("sky_rammer_derby");
    window.__NSX_QA__.setCamera("Verfolger Nah");
  });
  results.nora_skyloop = await settle(1000);
  await page.screenshot({ path: path.join(QA_DIR, "nora_skyloop.png") });

  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("endless_amalfi");
    window.__NSX_QA__.setCar("rs911_gt3");
    window.__NSX_QA__.setCamera("Verfolger Nah");
  });
  results.nora_amalfi = await settle(1000);
  await page.screenshot({ path: path.join(QA_DIR, "nora_amalfi.png") });

  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("endless_hw_volcano");
    window.__NSX_QA__.setCar("iron_fang_derby");
    window.__NSX_QA__.setCamera("Verfolger Nah");
  });
  results.nora_volcano = await settle(1000);
  await page.screenshot({ path: path.join(QA_DIR, "nora_volcano.png") });

  await page.evaluate(async () => {
    await window.__NSX_QA__.setWorld("endless_redwoods");
    window.__NSX_QA__.setCar("rally_groupb");
    window.__NSX_QA__.setCamera("Verfolger Nah");
  });
  results.nora_redwoods = await settle(1000);
  await page.screenshot({ path: path.join(QA_DIR, "endless_redwoods_live.png") });

  const allVals = Object.values(results);
  const maxDC = Math.max(...allVals.map((r) => r.calls || 0));
  const maxTris = Math.max(...allVals.map((r) => r.triangles || 0));

  const report = {
    timestamp: new Date().toISOString(),
    vehiclesCount: 15,
    worldsCount: 17,
    maxDC,
    maxTris,
    dcBudgetOk: maxDC <= 250,
    trisBudgetOk: maxTris <= 135000,
    errorsCount: errors.length,
    errors,
    panels: results,
  };
  fs.writeFileSync(path.join(QA_DIR, "qa_report_p2p_derby.json"), JSON.stringify(report, null, 2));
  console.log("SUMMARY:", JSON.stringify({ maxDC, maxTris, errorsCount: errors.length }));

  // Stitch 1600x900 4-panel qa_p2p_derby_sheet.jpg + 1920x900 6-panel qa_nora_all_fixes_sheet.jpg via Python PIL
  execSync(`python3 -c '
from PIL import Image, ImageDraw
def make_sheet(paths, labels, cols, rows, out_w, out_h, out_path):
    cw, ch = out_w // cols, out_h // rows
    sheet = Image.new("RGB", (out_w, out_h), (10, 12, 16))
    draw = ImageDraw.Draw(sheet)
    for idx, (p, lbl) in enumerate(zip(paths, labels)):
        im = Image.open(p).convert("RGB").resize((cw, ch), Image.Resampling.LANCZOS)
        x = (idx % cols) * cw
        y = (idx // cols) * ch
        sheet.paste(im, (x, y))
        draw.rectangle([x + 8, y + 8, x + 8 + len(lbl) * 8 + 16, y + 32], fill=(8, 10, 16))
        draw.text((x + 16, y + 14), lbl, fill=(255, 214, 132))
    sheet.save(out_path, quality=90)
    print("SAVED", out_path)

make_sheet(
    [
        "/workspace/honda-nsx-vtec/qa/arena_gt7_live.png",
        "/workspace/honda-nsx-vtec/qa/arena_vertical_live.png",
        "/workspace/honda-nsx-vtec/qa/p3_start_menu.png",
        "/workspace/honda-nsx-vtec/qa/p4_nordkapp_stage.png",
    ],
    [
        "P1: gt7_arena + Iron-Fang V8 Demolition",
        "P2: vertical_stunt_arena + Sky-Rammer V8 Derby",
        "P3: Start Menu (Etappen · Start -> Ziel, 15 Cars)",
        "P4: stage_nordkapp_fjord (8.0 km + ETAPPE HUD)",
    ],
    2, 2, 1600, 900, "/workspace/honda-nsx-vtec/qa_p2p_derby_sheet.jpg"
)

make_sheet(
    [
        "/workspace/honda-nsx-vtec/qa/arena_gt7_live.png",
        "/workspace/honda-nsx-vtec/qa/arena_vertical_live.png",
        "/workspace/honda-nsx-vtec/qa/nora_skyloop.png",
        "/workspace/honda-nsx-vtec/qa/nora_amalfi.png",
        "/workspace/honda-nsx-vtec/qa/nora_volcano.png",
        "/workspace/honda-nsx-vtec/qa/endless_redwoods_live.png",
    ],
    [
        "1: gt7_arena (45-60deg Keylight + PBR Props)",
        "2: vertical_stunt_arena + Sky-Rammer V8",
        "3: endless_hw_skyloop",
        "4: endless_amalfi",
        "5: endless_hw_volcano",
        "6: endless_redwoods",
    ],
    3, 2, 1920, 900, "/workspace/honda-nsx-vtec/qa_nora_all_fixes_sheet.jpg"
)
'`, { stdio: "inherit" });

  if (errors.length > 0) {
    console.error("ERRORS DETECTED:", errors);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  stopServer();
}
