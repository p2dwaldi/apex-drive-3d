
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
function stopServer() { try { process.kill(-server.pid, "SIGTERM"); } catch { try { server.kill("SIGTERM"); } catch {} } }
if (!up) { stopServer(); console.error("vite failed", serverLog); process.exit(1); }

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

  const shots = [
    ["vertical_stunt_arena", "sky_rammer_derby", "qa/arena_vertical_live.png"],
    ["endless_redwoods", "rally_groupb", "qa/endless_redwoods_live.png"],
    ["stage_nordkapp_fjord", "nordic_regera", "qa/stage_nordkapp_live.png"],
    ["stage_alpine_grand_tour", "nordic_gemera", "qa/stage_alpine_live.png"],
  ];
  const results = {};
  for (const [world, car, file] of shots) {
    await page.evaluate(async ([w, c]) => {
      window.__NSX_QA__.setStartMenu(false);
      await window.__NSX_QA__.setWorld(w);
      window.__NSX_QA__.setCar(c);
      window.__NSX_QA__.setCamera("Verfolger Nah");
      window.__NSX_QA__.placeCar("landstrasse", w === "stage_nordkapp_fjord" ? 55 : 0);
    }, [world, car]);
    await sleep(1600);
    results[world] = await page.evaluate(() => window.__NSX_QA__.info());
    await page.screenshot({ path: path.join(ROOT, file) });
    console.log(world, JSON.stringify(results[world]));
  }
  const vals = Object.values(results);
  const maxDC = Math.max(...vals.map((r) => r.calls || 0));
  const maxTris = Math.max(...vals.map((r) => r.triangles || 0));
  const report = { maxDC, maxTris, errorsCount: errors.length, errors, panels: results, vehicles: 17, worlds: 17 };
  fs.writeFileSync(path.join(QA_DIR, "qa_report_final_3polish.json"), JSON.stringify(report, null, 2));
  console.log("SUMMARY", JSON.stringify({ maxDC, maxTris, errorsCount: errors.length }));

  execSync(`python3 -c '
from PIL import Image, ImageDraw
paths = [
  "/workspace/honda-nsx-vtec/qa/arena_vertical_live.png",
  "/workspace/honda-nsx-vtec/qa/endless_redwoods_live.png",
  "/workspace/honda-nsx-vtec/qa/stage_nordkapp_live.png",
  "/workspace/honda-nsx-vtec/qa/stage_alpine_live.png",
]
labels = [
  "P1: vertical_stunt_arena + Sky-Rammer V8",
  "P2: endless_redwoods",
  "P3: stage_nordkapp_fjord + Nordic Regera Megacar",
  "P4: stage_alpine_grand_tour + Nordic Gemera Mega-GT",
]
sheet = Image.new("RGB", (1600, 900), (10, 12, 16))
draw = ImageDraw.Draw(sheet)
for i, (p, lbl) in enumerate(zip(paths, labels)):
    im = Image.open(p).convert("RGB").resize((800, 450), Image.Resampling.LANCZOS)
    x = (i % 2) * 800
    y = (i // 2) * 450
    sheet.paste(im, (x, y))
    draw.rectangle([x + 8, y + 8, x + 18 + len(lbl) * 7, y + 32], fill=(8, 10, 16))
    draw.text((x + 14, y + 13), lbl, fill=(255, 214, 132))
sheet.save("/workspace/honda-nsx-vtec/qa_final_3polish_sheet.jpg", quality=90)
print("SAVED sheet")
'`, { stdio: "inherit" });
  if (errors.length) process.exitCode = 1;
} finally {
  await browser.close();
  stopServer();
}
