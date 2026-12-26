import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

const ROOT = "/workspace/honda-nsx-vtec";
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => resolve(port)); });
    s.on("error", reject);
  });
}
const PORT = await freePort();
const server = spawn("npx", ["vite", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], detached: true,
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 80; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.status === 200) { up = true; break; } } catch {}
  await sleep(250);
}
function stop() { try { process.kill(-server.pid, "SIGTERM"); } catch {} }
if (!up) { stop(); console.error("preview failed"); process.exit(1); }

const browser = await chromium.launch({
  executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:${PORT}/?qa=1`, { waitUntil: "load", timeout: 60000 });
await page.waitForFunction(() => window.__NSX_QA__ && window.__NSX_QA__.ready, null, { timeout: 60000 });
await sleep(800);

const shots = [];
async function snap(name, setup) {
  await page.evaluate(setup);
  await page.evaluate(() => new Promise((res) => { let i = 0; const f = () => (++i >= 18 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  const info = await page.evaluate(() => window.__NSX_QA__.info());
  const extra = await page.evaluate(() => {
    const q = window.__NSX_QA__;
    let alps = 0, transmission = 0;
    const scene = window.__DBG__?.scene;
    scene?.traverse?.((o) => {
      if (o.name === "DistantRaymarchedAlps" && o.visible) alps++;
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) if (m && m.transmission > 0) transmission++;
    });
    return { worldStats: q.worldStats, alpsMeshes: alps, transmissionMats: transmission, carSource: q.carSource };
  });
  shots.push({ name, info, extra });
}

await snap("hero", () => {
  const q = window.__NSX_QA__;
  q.setWorld("swiss"); q.setCar("nsx");
  q.placeCar("doerfli", 0);
  q.setFrozen(true);
  q.setHudVisible(false);
  q.setShowcase(0.62, 6.4, 1.25, 42);
});
await snap("chase", () => {
  const q = window.__NSX_QA__;
  q.setFrozen(false);
  q.setWorld("swiss"); q.setCar("nsx");
  q.placeCar("landstrasse", 6);
});
await page.keyboard.down("w");
await sleep(1400);
await snap("chase_speed", () => {});
await page.keyboard.up("w");

await snap("cosmic", () => {
  const q = window.__NSX_QA__;
  q.setWorld("cosmic"); q.setCar("aether");
  q.placeCar("landstrasse", 6);
});

const maxDC = Math.max(...shots.map((s) => s.info.calls));
const maxTris = Math.max(...shots.map((s) => s.info.triangles));
const out = {
  source: "dist preview",
  port: PORT,
  maxDC,
  maxTris,
  errors,
  shots: shots.map((s) => ({
    name: s.name,
    calls: s.info.calls,
    triangles: s.info.triangles,
    world: s.info.world,
    car: s.info.car,
    kmh: s.info.kmh,
    camera: s.info.camera,
    mood: s.info.mood,
    roadDistance: s.info.roadDistance,
    alpsMeshes: s.extra.alpsMeshes,
    transmissionMats: s.extra.transmissionMats,
    worldStats: s.extra.worldStats,
    carSource: s.extra.carSource,
  })),
};
fs.writeFileSync(ROOT + "/qa/qa_dist_schweiz_v3.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await browser.close();
stop();
