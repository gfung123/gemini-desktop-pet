import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mapHookPayloadToPetState } from '../integrations/gemini-pet-sync.mjs';
import { runInstaller } from '../integrations/install-agent-sync.mjs';
import { buildAgentGuides } from '../src/pet/agentGuides.ts';

const require = createRequire(import.meta.url);
const { createLocalServer } = require('../electron/localServer.cjs');
const ROOT = path.resolve(import.meta.dirname, '..');

test('mapHookPayloadToPetState maps Claude Code, Codex, Codex notify, and Antigravity events accurately', () => {
  // Claude Code
  const claudeTool = mapHookPayloadToPetState('claude', {
    hook_event_name: 'PreToolUse',
    tool_name: 'Edit',
    tool_input: { file_path: 'src/components/PetWindow.tsx' },
  });
  assert.equal(claudeTool.payload.state, 'working');
  assert.equal(claudeTool.payload.source, 'Claude Code');
  assert.ok(claudeTool.payload.bubbleText.includes('PetWindow.tsx'));
  assert.equal(claudeTool.stdout, null);

  const claudeErr = mapHookPayloadToPetState('claude', {
    hook_event_name: 'PostToolUseFailure',
    tool_name: 'Bash',
  });
  assert.equal(claudeErr.payload.state, 'error');
  assert.equal(claudeErr.payload.expression, 'panicked');

  const claudeStop = mapHookPayloadToPetState('claude', { hook_event_name: 'Stop' });
  assert.equal(claudeStop.payload.state, 'idle');
  assert.equal(claudeStop.payload.expression, 'happy');

  // Codex hooks
  const codexTool = mapHookPayloadToPetState('codex', {
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'npm test' },
  });
  assert.equal(codexTool.payload.state, 'working');
  assert.equal(codexTool.payload.source, 'Codex');
  assert.ok(codexTool.payload.bubbleText.includes('npm test'));

  // Codex notify
  const codexNotify = mapHookPayloadToPetState('codex-notify', {
    type: 'agent-turn-complete',
    'last-assistant-message': 'All tests passing',
  });
  assert.equal(codexNotify.payload.state, 'idle');
  assert.equal(codexNotify.payload.source, 'Codex');
  assert.ok(codexNotify.payload.bubbleText.includes('All tests passing'));

  // Antigravity hooks (must emit valid stdout decision JSON)
  const agyPreTool = mapHookPayloadToPetState('antigravity', {
    hookEventName: 'PreToolUse',
    toolCall: { name: 'run_command', args: { CommandLine: 'pytest' } },
  });
  assert.equal(agyPreTool.payload.state, 'working');
  assert.equal(agyPreTool.payload.source, 'Antigravity');
  assert.deepEqual(agyPreTool.stdout, { decision: 'allow' });

  const agyToolErr = mapHookPayloadToPetState('antigravity', {
    hookEventName: 'PostToolUse',
    toolCall: { name: 'run_command' },
    error: 'exit 1',
  });
  assert.equal(agyToolErr.payload.state, 'error');
  assert.equal(agyToolErr.payload.expression, 'panicked');

  const agyStopErr = mapHookPayloadToPetState('antigravity', {
    hookEventName: 'Stop',
    terminationReason: 'ERROR',
    error: 'Timeout',
  });
  assert.equal(agyStopErr.payload.state, 'error');
  assert.equal(agyStopErr.payload.expression, 'panicked');
  assert.deepEqual(agyStopErr.stdout, { decision: 'stop' });

  const agyStopOk = mapHookPayloadToPetState('antigravity', {
    hookEventName: 'Stop',
    terminationReason: 'NO_TOOL_CALL',
  });
  assert.equal(agyStopOk.payload.state, 'idle');
  assert.deepEqual(agyStopOk.stdout, { decision: 'stop' });
});

test('localServer tracks agent source/default expression, auto-resets via ttlSec, and resets on interrupt', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-agent-ttl-'));
  fs.writeFileSync(path.join(tmpDir, 'index.html'), '<html>ok</html>');
  const events = [];
  const server = createLocalServer({
    distDir: tmpDir,
    preferredPort: 0,
    onPetEvent: (ev) => events.push(ev),
    sidecarClient: {
      getStatus: async () => ({ status: 'ok', ready: true }),
      reloadCookies: async () => ({ status: 'ok', ready: true }),
      sendChat: async () => ({ ok: true, status: 200, data: { reply: 'ok', emotion: 'happy' } }),
      resetChat: async () => ({ ok: true }),
    },
  });

  try {
    const { origin } = await server.start();

    // Send working state with short TTL (0.12s) and omitted expression -> defaults to focused
    const res = await fetch(`${origin}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'working', source: 'Antigravity', bubbleText: '建置中…', ttlSec: 0.12 }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.agent.state, 'working');
    assert.equal(data.agent.expression, 'focused');
    assert.equal(data.agent.source, 'Antigravity');

    const statusDuring = await (await fetch(`${origin}/api/agent/status`)).json();
    assert.equal(statusDuring.state, 'working');
    assert.equal(statusDuring.source, 'Antigravity');
    assert.ok(Array.isArray(statusDuring.expressions));

    // Wait for TTL auto-reset back to idle
    await new Promise((r) => setTimeout(r, 200));
    const statusAfter = await (await fetch(`${origin}/api/agent/status`)).json();
    assert.equal(statusAfter.state, 'idle');
    assert.equal(statusAfter.source, null);
    assert.ok(events.some((e) => e.type === 'agent:state' && e.agent.state === 'idle'));

    // Explicit interrupt with resetState clears active state immediately
    await fetch(`${origin}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'thinking', source: 'Codex', ttlSec: 60 }),
    });
    const intrRes = await fetch(`${origin}/api/agent/interrupt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resetState: true }),
    });
    assert.equal(intrRes.status, 200);
    const intrData = await intrRes.json();
    assert.equal(intrData.agent.state, 'idle');
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('gemini-pet-mcp.mjs handles stdio MCP initialize, tools/list, and pet_set_state against localServer', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-mcp-test-'));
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

  let child = null;
  try {
    const { origin } = await server.start();
    const mcpPath = path.join(ROOT, 'integrations', 'gemini-pet-mcp.mjs');
    child = spawn(process.execPath, [mcpPath], {
      env: { ...process.env, GEMINI_PET_URL: origin, GEMINI_PET_SOURCE: 'Codex' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const pending = new Map();
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        const resolver = pending.get(msg.id);
        if (resolver) {
          pending.delete(msg.id);
          resolver(msg);
        }
      }
    });

    const rpc = (id, method, params) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 3000);
        pending.set(id, (msg) => {
          clearTimeout(t);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    const init = await rpc(1, 'initialize', {});
    assert.equal(init.result.serverInfo.name, 'gemini-desktop-pet');

    const list = await rpc(2, 'tools/list', {});
    const toolNames = list.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, ['pet_get_status', 'pet_set_state', 'pet_perform', 'pet_reset']);

    const callSet = await rpc(3, 'tools/call', {
      name: 'pet_set_state',
      arguments: { state: 'working', bubbleText: 'MCP 測試中' },
    });
    assert.equal(callSet.result.isError, false);
    const setPayload = JSON.parse(callSet.result.content[0].text);
    assert.equal(setPayload.agent.state, 'working');
    assert.equal(setPayload.agent.source, 'Codex');

    const callReset = await rpc(4, 'tools/call', { name: 'pet_reset', arguments: {} });
    assert.equal(callReset.result.isError, false);
    const resetPayload = JSON.parse(callReset.result.content[0].text);
    assert.equal(resetPayload.agent.state, 'idle');
  } finally {
    if (child && !child.killed) child.kill();
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('install-agent-sync merges and cleanly uninstalls configs for opencode, claude, codex, and antigravity', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-install-'));
  const integrationsDir = path.join(ROOT, 'integrations');
  try {
    // Seed existing user configs to prove merge preserves unrelated keys
    fs.mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, '.claude', 'settings.json'),
      JSON.stringify({ theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo keep-me' }] }] } }, null, 2)
    );
    fs.mkdirSync(path.join(fakeHome, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'model = "gpt-5"\n');
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config'), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, '.gemini', 'config', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { existing: { command: 'echo' } } }, null, 2)
    );

    const installed = runInstaller({
      targets: ['all'],
      homeDir: fakeHome,
      integrationsDir,
      petUrl: 'http://127.0.0.1:18995',
    });
    assert.equal(installed.length, 4);

    // OpenCode
    const ocCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, '.config', 'opencode', 'opencode.json'), 'utf8'));
    assert.ok(ocCfg.plugins.some((p) => p.includes('gemini-pet-sync')));
    assert.ok(ocCfg.mcp.servers['gemini-pet']);
    assert.equal(fs.existsSync(path.join(fakeHome, '.config', 'opencode', 'plugins', 'gemini-pet-sync', 'index.js')), true);

    // Claude Code preserved existing theme & Stop hook
    const claudeCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', 'settings.json'), 'utf8'));
    assert.equal(claudeCfg.theme, 'dark');
    assert.equal(claudeCfg.hooks.Stop.length, 2);
    assert.equal(fs.existsSync(path.join(fakeHome, '.claude', 'settings.json.gemini-pet.bak')), true);

    // Codex preserved model and appended hooks + notify + mcp
    const codexToml = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexToml.includes('model = "gpt-5"'));
    assert.ok(codexToml.includes('[mcp_servers.gemini_pet]'));
    assert.ok(codexToml.includes('codex-notify'));
    const codexHooks = JSON.parse(fs.readFileSync(path.join(fakeHome, '.codex', 'hooks.json'), 'utf8'));
    assert.ok(codexHooks.hooks.PreToolUse.length === 1);

    // Antigravity created hooks.json with exact schema & preserved existing MCP server
    const agyHooks = JSON.parse(fs.readFileSync(path.join(fakeHome, '.gemini', 'config', 'hooks.json'), 'utf8'));
    assert.equal(agyHooks['gemini-pet-sync'].enabled, true);
    assert.equal(agyHooks['gemini-pet-sync'].PreInvocation[0].type, 'command');
    assert.equal(agyHooks['gemini-pet-sync'].PreToolUse[0].matcher, '*');
    const agyMcp = JSON.parse(fs.readFileSync(path.join(fakeHome, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.ok(agyMcp.mcpServers.existing);
    assert.ok(agyMcp.mcpServers['gemini-pet']);

    // Uninstall cleans up Gemini Pet entries while preserving user settings
    runInstaller({
      targets: ['all'],
      homeDir: fakeHome,
      integrationsDir,
      uninstall: true,
    });
    const claudeAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', 'settings.json'), 'utf8'));
    assert.equal(claudeAfter.theme, 'dark');
    assert.equal(claudeAfter.hooks.Stop.length, 1);
    const codexAfter = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexAfter.includes('model = "gpt-5"'));
    assert.equal(codexAfter.includes('gemini_pet'), false);
    const agyMcpAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.ok(agyMcpAfter.mcpServers.existing);
    assert.equal(agyMcpAfter.mcpServers['gemini-pet'], undefined);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('buildAgentGuides includes OpenCode, Claude Code, Codex, Antigravity, and HTTP guides', () => {
  const guides = buildAgentGuides('http://127.0.0.1:19001', 'C:\\Apps\\Gemini Pet\\resources\\integrations');
  const ids = guides.map((g) => g.id);
  assert.deepEqual(ids, ['opencode', 'claude', 'codex', 'antigravity', 'http']);
  for (const g of guides) {
    assert.ok(g.steps.length >= 3);
    assert.ok(g.quickInstallCmd && g.quickInstallCmd.includes('--url http://127.0.0.1:19001'));
  }
});
