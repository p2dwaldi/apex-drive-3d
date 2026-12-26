
import { chromium } from "playwright";
import { spawn } from "node:child_process";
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
const server = spawn("npx", ["vite", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort", "--bypass-lock"], { cwd: ROOT, stdio: ["ignore","pipe","pipe"], detached: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 120; i++) { try { const r = await fetch("http://127.0.0.1:" + PORT + "/"); if (r.status === 200) { up = true; break; } } catch {} await sleep(250); }
function stopServer() { try { process.kill(-server.pid, "SIGTERM"); } catch {} }
const browser = await chromium.launch({ headless: true, executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto("http://127.0.0.1:" + PORT + "/?nostart=1", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => Boolean(window.__NSX_QA__ && window.__NSX_QA__.ready), { timeout: 60000 });
await page.evaluate(async () => {
  window.__NSX_QA__.setStartMenu(false);
  await window.__NSX_QA__.setWorld("stage_nordkapp_fjord");
  window.__NSX_QA__.setCar("nordic_regera");
  window.__NSX_QA__.setCamera("Verfolger Nah");
  window.__NSX_QA__.placeCar("landstrasse", 55);
});
await sleep(1800);

// Hide water, screenshot
await page.evaluate(() => {
  const scene = window.__DBG__.scene;
  scene.traverse((o) => {
    if (o.isMesh && o.material && o.material.color && o.material.color.getHexString() === "082c3a") o.visible = false;
  });
});
await sleep(400);
await page.screenshot({ path: ROOT + "/qa/nordkapp_nowater.png" });

await page.evaluate(() => {
  const scene = window.__DBG__.scene;
  scene.traverse((o) => {
    if (o.isMesh && o.material && o.material.color && o.material.color.getHexString() === "082c3a") { o.visible = true; o.material.color.setHex(0xff00ff); o.material.emissive && o.material.emissive.setHex(0xff00ff); }
  });
});
await sleep(400);
await page.screenshot({ path: ROOT + "/qa/nordkapp_watermagenta.png" });

const bounds = await page.evaluate(() => {
  const scene = window.__DBG__.scene;
  const out = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    let vis = o.visible; let p = o.parent; while (p && vis) { if (!p.visible) vis = false; p = p.parent; }
    if (!vis) return;
    const g = o.geometry;
    if (!g) return;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    if (!bb) return;
    o.updateWorldMatrix(true, false);
    const min = bb.min.clone().applyMatrix4(o.matrixWorld);
    const max = bb.max.clone().applyMatrix4(o.matrixWorld);
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    out.push({
      name: o.name || o.parent?.name || "",
      parent: o.parent?.name || "",
      color: m.color ? m.color.getHexString() : m.type,
      min: [min.x, min.y, min.z].map(v => +v.toFixed(1)),
      max: [max.x, max.y, max.z].map(v => +v.toFixed(1)),
    });
  });
  return out.filter(r => r.min[0] < -8 || r.max[0] < -5);
});
console.log(JSON.stringify(bounds, null, 1));
await browser.close();
stopServer();
