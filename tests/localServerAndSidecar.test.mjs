import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import WebSocket from 'ws';

const require = createRequire(import.meta.url);
const { createSettingsStore } = require('../electron/settingsStore.cjs');
const { createSidecarManager } = require('../electron/sidecarManager.cjs');
const { createLocalServer } = require('../electron/localServer.cjs');
const { applyWin32FramelessStyle } = require('../electron/win32Frameless.cjs');

test('settingsStore loads defaults, merges partial patches, and persists to disk', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-settings-'));
  const file = path.join(tmpDir, 'settings.json');
  try {
    const store = createSettingsStore(file);
    const initial = store.load();
    assert.equal(initial.openAtLogin, false);
    assert.equal(initial.ttsEnabled, false);
    assert.ok(initial.systemPrompt.includes('[emotion:'));

    const updated = store.save({ openAtLogin: true, ttsRate: 1.2 });
    assert.equal(updated.openAtLogin, true);
    assert.equal(updated.ttsRate, 1.2);
    assert.equal(updated.ttsEnabled, false);

    const reloaded = createSettingsStore(file).load();
    assert.equal(reloaded.openAtLogin, true);
    assert.equal(reloaded.ttsRate, 1.2);
    assert.equal(reloaded.gazeMode, 'auto');
    assert.equal(reloaded.idleRoutinesEnabled, true);

    // Legacy settings.json missing gazeMode/idleRoutinesEnabled + invalid gazeMode sanitization
    fs.writeFileSync(
      file,
      JSON.stringify({ openAtLogin: false, ttsEnabled: true, ttsRate: 1.15, gazeMode: 'bogus', systemPrompt: 'custom' }),
      'utf8'
    );
    const migrated = createSettingsStore(file).load();
    assert.equal(migrated.gazeMode, 'auto');
    assert.equal(migrated.idleRoutinesEnabled, true);
    assert.equal(migrated.ttsRate, 1.15);
    assert.equal(migrated.systemPrompt, 'custom');

    // Valid gazeMode and idleRoutinesEnabled persist
    const store2 = createSettingsStore(file);
    store2.save({ gazeMode: 'autonomous', idleRoutinesEnabled: false });
    const reloaded2 = createSettingsStore(file).load();
    assert.equal(reloaded2.gazeMode, 'autonomous');
    assert.equal(reloaded2.idleRoutinesEnabled, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('localServer falls back to ephemeral port when preferredPort is busy', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-dist-'));
  fs.writeFileSync(path.join(tmpDir, 'index.html'), '<html>ok</html>');

  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busyPort = blocker.address().port;

  const server = createLocalServer({
    distDir: tmpDir,
    preferredPort: busyPort,
    sidecarClient: {
      getStatus: async () => ({ status: 'ok', ready: false, error_code: 'not_logged_in' }),
      reloadCookies: async () => ({ status: 'ok', ready: false }),
      sendChat: async () => ({ ok: false, status: 401, data: { error_code: 'auth_required' } }),
      resetChat: async () => ({ ok: true }),
    },
  });

  try {
    const info = await server.start();
    assert.notEqual(info.port, busyPort);
    assert.ok(info.port > 0);
    const res = await fetch(`${info.origin}/`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<html>ok</html>');
  } finally {
    await server.stop();
    await new Promise((resolve) => blocker.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('localServer proxies chat with pet events and relays agent state over WS with loopback guard', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-srv-'));
  fs.writeFileSync(path.join(tmpDir, 'index.html'), '<html>pet</html>');
  const petEvents = [];
  let failAuth = false;

  const server = createLocalServer({
    distDir: tmpDir,
    preferredPort: 0,
    onPetEvent: (ev) => petEvents.push(ev),
    sidecarClient: {
      getStatus: async () => ({ status: 'ok', ready: !failAuth, error_code: failAuth ? 'not_logged_in' : null }),
      reloadCookies: async () => ({ status: 'ok', ready: true, error_code: null }),
      sendChat: async (message) => {
        if (failAuth) {
          return { ok: false, status: 401, data: { error_code: 'auth_required', detail: 'expired' } };
        }
        return {
          ok: true,
          status: 200,
          data: { reply: `收到：${message}`, emotion: 'happy', session_turns: 1 },
        };
      },
      resetChat: async () => ({ ok: true }),
    },
  });

  try {
    const { port, origin } = await server.start();

    // Connect mock Pet WS client
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/agent-driver?role=pet`);
    const wsMessages = [];
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    ws.on('message', (buf) => wsMessages.push(JSON.parse(buf.toString('utf8'))));

    // 1. Chat send triggers thinking -> speaking petEvents
    const chatRes = await fetch(`${origin}/api/chat/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '早安' }),
    });
    assert.equal(chatRes.status, 200);
    const chatData = await chatRes.json();
    assert.equal(chatData.emotion, 'happy');
    assert.equal(chatData.reply, '收到：早安');
    assert.equal(petEvents[0].type, 'chat:thinking');
    assert.equal(petEvents[1].type, 'chat:reply');
    assert.equal(petEvents[1].emotion, 'happy');

    // 2. Auth expiry returns 401 auth_required
    failAuth = true;
    const expiredRes = await fetch(`${origin}/api/chat/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '還在嗎' }),
    });
    assert.equal(expiredRes.status, 401);
    assert.equal((await expiredRes.json()).error_code, 'auth_required');

    // 3. Agent state endpoint relays to WS + emits pet bubble event
    const stateRes = await fetch(`${origin}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'working', expression: 'focused', bubbleText: '編譯中…' }),
    });
    assert.equal(stateRes.status, 200);
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(wsMessages.some((m) => m.type === 'state' && m.payload.state === 'working'));
    assert.ok(petEvents.some((e) => e.type === 'agent:bubble' && e.text === '編譯中…'));

    // 3b. Default expressions for error (panicked) and listening (curious)
    const errStateRes = await fetch(`${origin}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'error' }),
    });
    assert.equal(errStateRes.status, 200);
    assert.equal((await errStateRes.json()).agent.expression, 'panicked');

    const listenStateRes = await fetch(`${origin}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'listening' }),
    });
    assert.equal(listenStateRes.status, 200);
    assert.equal((await listenStateRes.json()).agent.expression, 'curious');

    // 3c. Late-connecting WS client immediately receives current non-idle agent state
    const lateWs = new WebSocket(`ws://127.0.0.1:${port}/ws/agent-driver?role=pet`);
    const lateMsgs = [];
    lateWs.on('message', (buf) => lateMsgs.push(JSON.parse(buf.toString('utf8'))));
    await new Promise((resolve, reject) => {
      lateWs.once('open', resolve);
      lateWs.once('error', reject);
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      lateMsgs.some((m) => m.type === 'state' && m.payload.state === 'listening' && m.payload.expression === 'curious'),
      'Late-connecting WS pet must hydrate current active agent state'
    );
    lateWs.close();

    // 4. Non-loopback Origin is rejected with 403
    const evilRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/agent/state',
          method: 'POST',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: 'https://evil.example.com',
            'Content-Type': 'application/json',
          },
        },
        (res) => resolve(res.statusCode)
      );
      req.on('error', reject);
      req.end(JSON.stringify({ state: 'idle' }));
    });
    assert.equal(evilRes, 403);

    ws.close();
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sidecarManager starts child HTTP service, enforces bearer token, and leaves zero orphan PID on stop', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-sidecar-'));
  const mockScript = path.join(tmpDir, 'mock-sidecar.cjs');
  fs.writeFileSync(
    mockScript,
    `
const http = require('node:http');
const portArg = process.argv.find((a) => a.startsWith('--port='));
const port = Number(portArg ? portArg.split('=')[1] : process.argv[process.argv.indexOf('--port') + 1]);
const token = process.env.SIDECAR_TOKEN || '';
const server = http.createServer((req, res) => {
  if (req.headers.authorization !== 'Bearer ' + token) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: 'unauthorized' }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (req.url === '/health') {
    res.end(JSON.stringify({ status: 'ok', ready: true, cookie_source: 'mock', error_code: null }));
    return;
  }
  if (req.url === '/chat') {
    res.end(JSON.stringify({ reply: '哈囉！', emotion: 'happy', session_turns: 1 }));
    return;
  }
  res.end(JSON.stringify({ ok: true }));
});
server.listen(port, '127.0.0.1');
`
  );

  const mgr = createSidecarManager({
    command: process.execPath,
    baseArgs: [mockScript],
  });

  try {
    await mgr.start();
    const pid = mgr.getPid();
    assert.ok(pid && pid > 0);
    const status = await mgr.getStatus();
    assert.equal(status.ready, true);
    const chat = await mgr.sendChat('hi', 'sys');
    assert.equal(chat.ok, true);
    assert.equal(chat.data.reply, '哈囉！');

    await mgr.stop();
    // Confirm process is genuinely gone
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    assert.equal(alive, false, 'Sidecar child PID must not remain alive after stop()');
  } finally {
    await mgr.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sidecarManager handles missing binary safely, avoids stop-during-start race, and restarts on reloadCookies', async () => {
  // 1. Missing binary must not crash process with unhandled error event
  const badMgr = createSidecarManager({
    command: 'C:\\nonexistent\\definitely-missing-gemini-sidecar.exe',
    baseArgs: [],
    startupTimeoutMs: 1000,
  });
  const badStatus = await badMgr.start();
  assert.equal(badStatus.ready, false);
  await badMgr.stop();

  // 2. Calling stop() while start() is awaiting port must not spawn an orphan
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-race-'));
  const mockScript = path.join(tmpDir, 'mock-sidecar-race.cjs');
  fs.writeFileSync(
    mockScript,
    `
const http = require('node:http');
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const token = process.env.SIDECAR_TOKEN || '';
// Spam >16KB to stdout to prove parent does not deadlock on unread stdout pipe
process.stdout.write('x'.repeat(20000) + '\\n');
http.createServer((req, res) => {
  if (req.headers.authorization !== 'Bearer ' + token) { res.writeHead(401); res.end('{}'); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok', ready: true, error_code: null }));
}).listen(port, '127.0.0.1');
`
  );
  const raceMgr = createSidecarManager({ command: process.execPath, baseArgs: [mockScript] });
  try {
    const startPromise = raceMgr.start();
    await raceMgr.stop();
    await startPromise;
    assert.equal(raceMgr.getPid(), null, 'No child PID may survive stop() during start()');

    // 3. reloadCookies() recovers by restarting stopped sidecar
    const recovered = await raceMgr.reloadCookies();
    assert.equal(recovered.ready, true);
    assert.ok(raceMgr.getPid() > 0);
  } finally {
    await raceMgr.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('localServer blocks cross-port localhost Origin CSRF and fails closed on missing Host', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-csrf-'));
  fs.writeFileSync(path.join(tmpDir, 'index.html'), '<html>ok</html>');
  const server = createLocalServer({
    distDir: tmpDir,
    preferredPort: 0,
    sidecarClient: {
      getStatus: async () => ({ status: 'ok', ready: true }),
      reloadCookies: async () => ({ status: 'ok', ready: true }),
      sendChat: async () => ({ ok: true, status: 200, data: { reply: 'ok', emotion: 'happy' } }),
      resetChat: async () => ({ ok: true }),
    },
  });
  try {
    const { port } = await server.start();
    // Cross-port localhost Origin must be rejected (403)
    const crossPortStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/chat/send',
          method: 'POST',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: 'http://localhost:3000',
            'Content-Type': 'text/plain',
          },
        },
        (res) => resolve(res.statusCode)
      );
      req.on('error', reject);
      req.end(JSON.stringify({ message: 'csrf' }));
    });
    assert.equal(crossPortStatus, 403, 'Cross-port localhost Origin must be rejected');

    // Missing Host header fails closed
    const { isAuthorizedLoopback } = require('../electron/localServer.cjs');
    assert.equal(
      isAuthorizedLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }, port),
      false,
      'Missing Host header must fail closed'
    );
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('firefoxLauncher resolves installed Firefox executable path', () => {
  const { resolveFirefoxExecutable } = require('../electron/firefoxLauncher.cjs');
  const found = resolveFirefoxExecutable({
    env: { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' },
    existsSync: (p) => p === 'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
  });
  assert.equal(found, 'C:\\Program Files\\Mozilla Firefox\\firefox.exe');

  const missing = resolveFirefoxExecutable({
    env: {},
    existsSync: () => false,
  });
  assert.equal(missing, null);
});

test('win32Frameless strips caption/border styles without disabling DWM NC rendering and main.cjs avoids setShape', () => {
  const dwmCalls = [];
  let styleVal = 0x14cf0000; // WS_VISIBLE | WS_CLIPSIBLINGS | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU
  let exStyleVal = 0x00040008; // WS_EX_APPWINDOW | WS_EX_TOPMOST
  let setWindowPosCalls = 0;

  const mockWin32 = {
    GetWindowLongW: (_hwnd, idx) => (idx === -16 ? styleVal : exStyleVal),
    SetWindowLongW: (_hwnd, idx, val) => {
      if (idx === -16) styleVal = val >>> 0;
      else exStyleVal = val >>> 0;
      return 0;
    },
    DwmSetWindowAttribute: (_hwnd, attr, val) => {
      dwmCalls.push({ attr, val });
      return 0;
    },
    SetWindowPos: () => {
      setWindowPosCalls += 1;
      return true;
    },
  };

  const fakeBuf = Buffer.alloc(8);
  fakeBuf.writeBigUInt64LE(0x123456n, 0);
  const mockWin = {
    isDestroyed: () => false,
    getNativeWindowHandle: () => fakeBuf,
  };

  const changed = applyWin32FramelessStyle(mockWin32, mockWin, true);
  assert.equal(changed, true);
  assert.equal((styleVal & 0x00cf0000) >>> 0, 0, 'All caption/border/frame style bits must be stripped');
  assert.equal((styleVal & 0x80000000) >>> 0, 0x80000000, 'WS_POPUP must be set');
  assert.equal((exStyleVal & 0x00040000) >>> 0, 0, 'WS_EX_APPWINDOW must be cleared');
  assert.equal((exStyleVal & 0x08000080) >>> 0, 0x08000080, 'WS_EX_TOOLWINDOW and WS_EX_NOACTIVATE must be set');
  assert.equal(dwmCalls.some((c) => c.attr === 2), false, 'Must NEVER set DWMNCRP_DISABLED (attr 2) which triggers classic GDI title bar');
  assert.equal(dwmCalls.some((c) => c.attr === 33), true, 'Should disable DWM rounded corners (attr 33)');
  assert.equal(dwmCalls.some((c) => c.attr === 34), true, 'Should set DWM border color none (attr 34)');
  assert.equal(setWindowPosCalls, 1);

  // Second call when already clean with forceDwm=false should be a no-op
  const changedAgain = applyWin32FramelessStyle(mockWin32, mockWin, false);
  assert.equal(changedAgain, false);
  assert.equal(setWindowPosCalls, 1);

  // main.cjs must not call setShape / applyWindowShape, petWin must use empty title and omit backgroundMaterial
  const mainSrc = fs.readFileSync(path.join(import.meta.dirname, '..', 'electron', 'main.cjs'), 'utf8');
  assert.equal(mainSrc.includes('.setShape('), false, 'main.cjs must not call setShape on Win32 frameless transparent window');
  assert.equal(mainSrc.includes('applyWindowShape'), false, 'main.cjs must not contain dangling applyWindowShape calls');
  assert.ok(/petWin\s*=\s*new BrowserWindow\([\s\S]*?title:\s*''/.test(mainSrc), 'petWin should use empty title string');
  const petWinBlock = mainSrc.match(/petWin\s*=\s*new BrowserWindow\(\{[\s\S]*?\}\);/)?.[0] || '';
  assert.equal(petWinBlock.includes('backgroundMaterial'), false, 'petWin should not pass backgroundMaterial on transparent frameless window');

  // Electron version must include the #47386/#48378 frameless transparent titlebar fixes (not 35.5-35.7)
  const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));
  const electronSpec = String(pkg.devDependencies?.electron || '');
  const major = Number((electronSpec.match(/(\d+)\./) || [])[1] || 0);
  assert.ok(major >= 38, `Electron major version must be >= 38 to avoid Win32 transparent titlebar regression #46882 (got ${electronSpec})`);
});
