import { chromium } from "playwright";
import { spawn } from "node:child_process";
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch("http://127.0.0.1:" + PORT + "/"); if (r.status === 200) { up = true; break; } } catch {}
  if (server.exitCode !== null) break;
  await sleep(250);
}
function stopServer() { try { process.kill(-server.pid, "SIGTERM"); } catch {} }
if (!up) { stopServer(); console.error("vite failed"); process.exit(1); }

const errors = [];
const browser = await chromium.launch({
  headless: true,
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("CONSOLE_ERR: " + m.text()); });
await page.goto("http://127.0.0.1:" + PORT + "/?nostart=1", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => Boolean(window.__NSX_QA__ && window.__NSX_QA__.ready), { timeout: 60000 });
await sleep(600);

async function setup(world, car, place) {
  await page.evaluate(async ([w, c, p]) => {
    window.__NSX_QA__.setStartMenu(false);
    await window.__NSX_QA__.setWorld(w);
    window.__NSX_QA__.setCar(c);
    window.__NSX_QA__.setCamera("Verfolger Nah");
    window.__NSX_QA__.placeCar("landstrasse", p);
  }, [world, car, place]);
  await sleep(900);
}

async function boostSpeed(targetMs) {
  await page.evaluate((ms) => {
    const phys = window.__DBG__.phys;
    const h = phys.heading;
    phys.speed = ms;
    phys.vx = Math.sin(h) * ms;
    phys.vz = Math.cos(h) * ms;
  }, targetMs);
}

const results = {};

// P1 Regera nitrous
await setup("stage_nordkapp_fjord", "nordic_regera", 55);
await page.keyboard.down("KeyW");
await boostSpeed(78);
await page.keyboard.down("ShiftLeft");
for (let i = 0; i < 8; i++) { await boostSpeed(82); await sleep(180); }
results.p1 = await page.evaluate(() => {
  const info = window.__NSX_QA__.info();
  const bar = document.querySelector("#n2oBar");
  const fill = document.querySelector("#n2oFill");
  let flames = 0;
  window.__DBG__.scene.traverse((o) => {
    if (o.name === "VFX_N2O_OuterCones" || o.name === "VFX_N2O_InnerCones") {
      if (o.visible) flames++;
    }
  });
  return { ...info, flames, n2oDisplay: bar ? getComputedStyle(bar).display : "missing", n2oWidth: fill ? fill.style.width : "" };
});
await page.screenshot({ path: path.join(QA_DIR, "vfx_p1_regera_n2o.png") });
await page.keyboard.up("ShiftLeft");
await page.keyboard.up("KeyW");
console.log("P1", JSON.stringify(results.p1));

// P2 Iron-Fang drift arena
await setup("gt7_arena", "iron_fang_derby", 0);
await page.keyboard.down("KeyW");
await boostSpeed(28);
await page.keyboard.down("Space");
await page.keyboard.down("KeyD");
await page.keyboard.down("ShiftLeft");
for (let i = 0; i < 6; i++) { await sleep(220); }
results.p2 = await page.evaluate(() => window.__NSX_QA__.info());
await page.screenshot({ path: path.join(QA_DIR, "vfx_p2_ironfang_drift.png") });
await page.keyboard.up("ShiftLeft");
await page.keyboard.up("Space");
await page.keyboard.up("KeyD");
await page.keyboard.up("KeyW");
console.log("P2", JSON.stringify(results.p2));

// P3 alpine start gantry
await setup("stage_alpine_grand_tour", "nordic_gemera", 0);
results.p3 = await page.evaluate(() => window.__NSX_QA__.info());
await page.screenshot({ path: path.join(ROOT, "qa/stage_alpine_live.png") });
console.log("P3", JSON.stringify(results.p3));

// P4 tokyo rain night
await setup("endless_tokyo", "nsx", 0);
await page.keyboard.down("KeyW");
await boostSpeed(32);
await page.keyboard.down("KeyS");
await sleep(700);
results.p4 = await page.evaluate(() => window.__NSX_QA__.info());
await page.screenshot({ path: path.join(QA_DIR, "vfx_p4_tokyo_rain.png") });
await page.keyboard.up("KeyS");
await page.keyboard.up("KeyW");
console.log("P4", JSON.stringify(results.p4));

const vals = Object.values(results);
const maxDC = Math.max(...vals.map((r) => r.calls || 0));
const maxTris = Math.max(...vals.map((r) => r.triangles || 0));
const report = { maxDC, maxTris, errorsCount: errors.length, errors, panels: results, vehicles: 17, worlds: 17 };
fs.writeFileSync(path.join(QA_DIR, "qa_report_vfx_nitrous.json"), JSON.stringify(report, null, 2));

const { execSync } = await import("node:child_process");
execSync("python3 - << 'PY'\nfrom PIL import Image, ImageDraw, ImageFont\nROOT='/workspace/honda-nsx-vtec'\nfiles=[\n ('qa/vfx_p1_regera_n2o.png','P1 nordic_regera · Nitrous N2O'),\n ('qa/vfx_p2_ironfang_drift.png','P2 gt7_arena · Iron-Fang Drift'),\n ('qa/stage_alpine_live.png','P3 stage_alpine_grand_tour · Start Gantry'),\n ('qa/vfx_p4_tokyo_rain.png','P4 endless_tokyo · Regen Nacht'),\n]\nsheet=Image.new('RGB',(1600,900),(8,10,14))\ndraw=ImageDraw.Draw(sheet)\ntry:\n font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 18)\nexcept Exception:\n font=ImageFont.load_default()\nfor i,(f,label) in enumerate(files):\n im=Image.open(ROOT+'/'+f).convert('RGB').resize((800,450))\n x=(i%2)*800; y=(i//2)*450\n sheet.paste(im,(x,y))\n draw.rectangle((x+8,y+8,x+8+len(label)*9,y+32), fill=(8,10,14))\n draw.text((x+12,y+10), label, fill=(235,240,246), font=font)\nsheet.save(ROOT+'/qa_vfx_nitrous_sheet.jpg', quality=90)\nprint('sheet', sheet.size)\nPY", { cwd: ROOT, stdio: "inherit" });
console.log("SUMMARY", JSON.stringify({ maxDC, maxTris, errorsCount: errors.length, errors }));
await browser.close();
stopServer();
