#!/usr/bin/env node
// 一次性的视觉检查：临时数据目录 + 真实后端 + Vite + Chromium CDP。
// 截图登录页、树画布、弹窗和管理页，并验证弹窗的焦点与 Esc 行为。
// 只依赖本机 Chromium；截图默认写到 .scratch/visual-check/（已 gitignore）。

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const outDir = process.env.OUT_DIR
  ? path.resolve(process.env.OUT_DIR)
  : path.join(repoRoot, ".scratch", "visual-check");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const keep = process.env.KEEP === "1";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.log("[visual]", ...args);

const FIXTURE = [
  "# 视觉检查",
  "",
  "- [事件 2026-01-05 09:00] 视觉检查",
  "  - [事件 2026-01-05 10:00] 侧栏、标题与树结点",
  "    - [想法 2026-01-05 10:30] 想法结点用暖色底区分",
  "    - [事件 2026-01-05 11:00] 键盘操作：方向键、Enter、F2",
  "  - [事件 2026-01-06 11:00] 弹窗、表单与管理页",
  "  - [事件 2026-01-06 15:00] 搜索结果与保存状态",
  "",
].join("\n");

// 第二篇笔记用来检查侧栏未选中项的悬停高亮。
const SECOND_FIXTURE = ["# 视觉检查二", "", "- [事件 2026-01-07 09:00] 第二篇", ""].join("\n");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function findChromium() {
  const candidates = [process.env.CHROMIUM_BIN, "chromium", "chromium-browser", "google-chrome"].filter(Boolean);
  for (const bin of candidates) {
    const result = spawnSync(bin, ["--version"], { stdio: "ignore" });
    if (result.status === 0) return bin;
  }
  throw new Error("找不到 Chromium；用 CHROMIUM_BIN 指定可执行文件。");
}

function createAdmin(dataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(npm, ["run", "create-admin", "--", "visual"], {
      cwd: repoRoot,
      env: { ...process.env, DATA_DIR: dataDir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error("create-admin 失败（退出码 " + code + "）：\n" + output));
    });
    child.stdin.end("visual123\n");
  });
}

function startService(command, args, env) {
  const child = spawn(command, args, {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  child.on("error", (error) => (output += "\n" + String(error)));
  return { child, output: () => output };
}

function stopService(service) {
  const child = service && service.child;
  if (!child || child.exitCode !== null || !child.pid) return;
  try {
    if (process.platform === "win32") child.kill();
    else process.kill(-child.pid, "SIGTERM");
  } catch {}
  setTimeout(() => {
    try {
      if (process.platform === "win32") child.kill("SIGKILL");
      else process.kill(-child.pid, "SIGKILL");
    } catch {}
  }, 1000).unref();
}

async function waitForHttp(url, timeoutMs, expectOk = true) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok || !expectOk) return response;
      last = "HTTP " + response.status;
    } catch (error) {
      last = String(error);
    }
    await sleep(300);
  }
  throw new Error("等待 " + url + " 超时：" + last);
}

async function connectCdp(port) {
  let tabs = [];
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:" + port + "/json");
      tabs = await response.json();
      if (tabs.some((tab) => tab.type === "page")) break;
    } catch {}
    await sleep(250);
  }
  const page = tabs.find((tab) => tab.type === "page");
  if (!page) throw new Error("Chromium 没有可用的页面目标。");

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let nextId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const entry = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
    else entry.resolve(message.result);
  };
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return { socket, send };
}

async function evaluate(send, expression, awaitPromise = false) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
  if (result.exceptionDetails) {
    throw new Error("页面脚本失败：" + (result.exceptionDetails.text || "unknown error"));
  }
  return result.result.value;
}

async function waitFor(send, expression, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(send, expression)) return;
    await sleep(200);
  }
  throw new Error("等待页面条件超时：" + expression);
}

async function screenshot(send, name) {
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const file = path.join(outDir, name + ".png");
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  log("截图", file);
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(path.join(os.homedir(), ".cache"), { recursive: true });

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tree-note-visual-data-"));
  fs.mkdirSync(path.join(repoRoot, ".scratch", "visual-chrome"), { recursive: true });
  const chromeProfile = fs.mkdtempSync(path.join(repoRoot, ".scratch", "visual-chrome", "run-"));
  let backend = null;
  let vite = null;
  let chrome = null;
  let cdp = null;

  try {
    log("临时数据目录", dataDir);
    await createAdmin(dataDir);

    // 新数据目录里的第一个用户 id 是 1。
    const userDir = path.join(dataDir, "users", "1");
    fs.mkdirSync(userDir, { recursive: true });
    fs.writeFileSync(path.join(userDir, "视觉检查.md"), FIXTURE);
    fs.writeFileSync(path.join(userDir, "视觉检查二.md"), SECOND_FIXTURE);

    const apiPort = await getFreePort();
    const vitePort = await getFreePort();
    const cdpPort = await getFreePort();

    backend = startService(npx, ["--no-install", "tsx", "src/server/index.ts"], {
      DATA_DIR: dataDir,
      PORT: String(apiPort),
    });
    vite = startService(npx, ["--no-install", "vite", "--port", String(vitePort), "--strictPort"], {
      API_PORT: String(apiPort),
    });

    const baseUrl = "http://127.0.0.1:" + vitePort;
    await waitForHttp(baseUrl + "/", 30000);
    await waitForHttp("http://127.0.0.1:" + apiPort + "/api/me", 30000, false);

    const chromium = findChromium();
    chrome = startService(
      chromium,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        "--remote-debugging-port=" + cdpPort,
        "--user-data-dir=" + chromeProfile,
        "--window-size=1440,1000",
        "about:blank",
      ],
      {},
    );

    cdp = await connectCdp(cdpPort);
    const send = cdp.send;
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "light" }],
    });

    await send("Page.navigate", { url: baseUrl });
    await waitFor(send, "document.readyState === 'complete'");
    await waitFor(send, "!!document.querySelector('form')");
    await screenshot(send, "login");

    const loginStatus = await evaluate(
      send,
      "fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'visual',password:'visual123'})}).then(r=>r.status)",
      true,
    );
    if (loginStatus !== 200) throw new Error("登录失败：HTTP " + loginStatus);

    await send("Page.navigate", { url: baseUrl });
    await waitFor(send, "document.querySelectorAll('aside ul li').length === 2");
    await evaluate(
      send,
      "(() => { const button = document.querySelector('aside ul li button'); if (!button) return false; button.click(); return true; })()",
    );
    await waitFor(send, "document.querySelectorAll('.node').length > 0");
    await screenshot(send, "canvas");

    // 侧栏未选中的笔记：鼠标移上去要有高亮，移开恢复。
    const row = await evaluate(
      send,
      "(() => { const li = document.querySelectorAll('aside ul li')[1]; const r = li.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, bg: getComputedStyle(li).backgroundColor }; })()",
    );
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: row.x, y: row.y, buttons: 0 });
    await sleep(200);
    const hoveredBg = await evaluate(
      send,
      "getComputedStyle(document.querySelectorAll('aside ul li')[1]).backgroundColor",
    );
    if (hoveredBg === row.bg) throw new Error("侧栏笔记悬停时没有高亮：" + hoveredBg);
    await screenshot(send, "sidebar-hover");
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: row.x, y: row.y + 400, buttons: 0 });
    await sleep(200);
    const restoredBg = await evaluate(
      send,
      "getComputedStyle(document.querySelectorAll('aside ul li')[1]).backgroundColor",
    );
    if (restoredBg !== row.bg) throw new Error("鼠标移开后侧栏高亮没有消失：" + restoredBg);

    await evaluate(
      send,
      "(() => { const node = document.querySelectorAll('.node')[1]; if (!node) return false; node.click(); return true; })()",
    );
    await waitFor(send, "!!document.querySelector('.node.selected')");
    await screenshot(send, "selected");

    // 双击进入编辑时，两下短按都不应该闪出长按高亮。
    const hit = await evaluate(
      send,
      "(() => { const node = document.querySelectorAll('.node')[1]; const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 16 }; })()",
    );
    const mouse = (type, clickCount) =>
      send("Input.dispatchMouseEvent", {
        type,
        x: hit.x,
        y: hit.y,
        button: "left",
        buttons: type === "mousePressed" ? 1 : 0,
        clickCount,
      });
    for (const clickCount of [1, 2]) {
      await mouse("mousePressed", clickCount);
      await sleep(90);
      if (await evaluate(send, "!!document.querySelector('.node.holding')")) {
        throw new Error("按下 " + clickCount + " 次时闪出了长按高亮");
      }
      await mouse("mouseReleased", clickCount);
      await sleep(60);
    }
    await waitFor(send, "!!document.querySelector('.node-editor')");
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    await waitFor(send, "!document.querySelector('.node-editor')");

    // 长按：结点应出现高亮环。
    await mouse("mousePressed", 1);
    await sleep(240);
    await waitFor(send, "!!document.querySelector('.node.holding')");
    await screenshot(send, "holding");
    await mouse("mouseReleased", 1);
    // 松手时可能已经进入拖动并给出「未找到插入位置」的提示，等它消失再做后续截图。
    await waitFor(send, "!document.querySelector('.hint')", 5000);

    await evaluate(
      send,
      "(() => { const button = [...document.querySelectorAll('aside button')].find((item) => item.textContent.includes('新建笔记')); if (!button) return false; button.click(); return true; })()",
    );
    await waitFor(send, "!!document.querySelector('[data-slot=dialog-content]')");
    const focused = await evaluate(send, "document.activeElement && document.activeElement.id");
    if (focused !== "new-note-title") throw new Error("新建笔记弹窗没有聚焦标题输入框：" + focused);
    await screenshot(send, "dialog");

    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    await waitFor(send, "!document.querySelector('[data-slot=dialog-content]')");

    await evaluate(
      send,
      "(() => { const button = [...document.querySelectorAll('aside button')].find((item) => item.textContent.trim() === '管理'); if (!button) return false; button.click(); return true; })()",
    );
    await waitFor(send, "!!document.querySelector('table')");
    await screenshot(send, "admin");

    log("完成，截图在", outDir);
  } catch (error) {
    console.error("[visual] 失败：", error);
    if (vite) console.error("[visual] vite 输出：\n" + vite.output().slice(-1500));
    if (backend) console.error("[visual] server 输出：\n" + backend.output().slice(-1500));
    if (chrome) console.error("[visual] chromium 输出：\n" + chrome.output().slice(-1500));
    process.exitCode = 1;
  } finally {
    if (cdp) {
      try {
        cdp.socket.close();
      } catch {}
    }
    stopService(chrome);
    stopService(backend);
    stopService(vite);
    await sleep(1200);
    if (keep) {
      log("保留临时数据", dataDir, chromeProfile);
    } else {
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {}
      try {
        fs.rmSync(chromeProfile, { recursive: true, force: true });
      } catch {}
    }
  }
}

await main();
process.exit(process.exitCode || 0);
