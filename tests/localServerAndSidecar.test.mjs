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
