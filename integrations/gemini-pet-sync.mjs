#!/usr/bin/env node
/**
 * Gemini Pet External AI Agent Sync CLI & Universal Hook Adapter (Zero-Dependency).
 *
 * Supports:
 *   1. Direct CLI mode:
 *      node gemini-pet-sync.mjs --source codex --state working --text "正在編譯專案…"
 *   2. Lifecycle Hook mode (reads JSON from stdin, never blocks agent, exits 0):
 *      node gemini-pet-sync.mjs --hook claude
 *      node gemini-pet-sync.mjs --hook codex
 *      node gemini-pet-sync.mjs --hook antigravity
 *      node gemini-pet-sync.mjs --hook codex-notify "<json-arg>"
 *   3. Connection probe:
 *      node gemini-pet-sync.mjs --probe
 *
 * Environment variables:
 *   GEMINI_PET_URL      Base URL of Gemini Pet (default: http://127.0.0.1:18995)
 *   GEMINI_PET_TIMEOUT  HTTP timeout in ms (default: 800)
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_URL = 'http://127.0.0.1:18995';
const DEFAULT_TIMEOUT_MS = 800;

const VALID_STATES = new Set(['idle', 'listening', 'thinking', 'speaking', 'working', 'error']);
const VALID_EXPRESSIONS = new Set([
  'default',
  'happy',
  'focused',
  'amused',
  'sleepy',
  'shy',
  'surprised',
  'smug',
  'drowsy',
  'cozy',
  'curious',
  'panicked',
  'proud',
]);

function truncate(text, maxLen = 72) {
  const s = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function summarizeToolName(rawName, rawInput) {
  const name = String(rawName || '').trim();
  const lower = name.toLowerCase();
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const filePath =
    input.file_path || input.filePath || input.path || input.TargetFile || input.AbsolutePath || '';
  const baseName = filePath ? path.basename(String(filePath)) : '';
  const command = input.command || input.CommandLine || input.cmd || '';

  if (/(bash|shell|powershell|run_command|exec|terminal)/i.test(lower)) {
    const shortCmd = truncate(command, 28);
    return shortCmd ? `執行指令：${shortCmd}` : '正在執行終端機指令…';
  }
  if (/(edit|write|replace|patch|multi_replace)/i.test(lower)) {
    return baseName ? `正在編輯 ${baseName}` : '正在修改程式碼…';
  }
  if (/(read|view_file|grep|glob|find|search|list_dir)/i.test(lower)) {
    return baseName ? `正在閱讀 ${baseName}` : '正在搜尋與閱讀程式碼…';
  }
  if (/(web|fetch|browser)/i.test(lower)) {
    return '正在查閱網路與文件…';
  }
  if (/(test|pytest|vitest|jest)/i.test(lower)) {
    return '正在執行測試…';
  }
  return name ? `正在使用工具：${truncate(name, 26)}` : '正在處理任務…';
}

/**
 * Pure parser for CLI arguments.
 */
export function parseCliArgs(argv) {
  const opts = {
    hook: null,
    source: null,
    state: null,
    expression: null,
    text: null,
    ttl: null,
    url: (process.env.GEMINI_PET_URL || process.env.AGENT_DRIVER_URL || DEFAULT_URL).replace(/\/+$/, ''),
    timeoutMs: Number(process.env.GEMINI_PET_TIMEOUT || DEFAULT_TIMEOUT_MS),
    probe: false,
    clearBubble: false,
    positional: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => (i + 1 < argv.length ? argv[++i] : '');
    if (arg === '--hook' || arg === '-H') {
      opts.hook = next().trim().toLowerCase();
    } else if (arg === '--source' || arg === '-S') {
      opts.source = next().trim();
    } else if (arg === '--state' || arg === '-s') {
      opts.state = next().trim().toLowerCase();
    } else if (arg === '--expression' || arg === '-e') {
      opts.expression = next().trim().toLowerCase();
    } else if (arg === '--text' || arg === '--bubble' || arg === '-t') {
      opts.text = next();
    } else if (arg === '--ttl') {
      const n = Number(next());
      if (Number.isFinite(n)) opts.ttl = n;
    } else if (arg === '--url' || arg === '-u') {
      opts.url = next().replace(/\/+$/, '') || DEFAULT_URL;
    } else if (arg === '--timeout') {
      const n = Number(next());
      if (Number.isFinite(n) && n > 0) opts.timeoutMs = n;
    } else if (arg === '--probe' || arg === '--status') {
      opts.probe = true;
    } else if (arg === '--clear-bubble') {
      opts.clearBubble = true;
    } else {
      opts.positional.push(arg);
    }
  }

  return opts;
}

/**
 * Maps hook payloads from Claude Code, Codex CLI, Codex notify, or Google Antigravity
 * into Gemini Pet `/api/agent/state` payloads and optional stdout JSON required by the host.
 */
export function mapHookPayloadToPetState(adapter, rawPayload) {
  const data = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};

  if (adapter === 'claude') {
    const ev = String(data.hook_event_name || data.event || '').trim();
    const source = 'Claude Code';
    if (ev === 'SessionStart') {
      return {
        payload: { state: 'listening', expression: 'happy', source, bubbleText: 'Claude Code 已連線，隨時待命 ✨', ttlSec: 15 },
        stdout: null,
      };
    }
    if (ev === 'UserPromptSubmit') {
      return {
        payload: { state: 'thinking', expression: 'focused', source, bubbleText: '收到新需求，正在思考方案…', ttlSec: 120 },
        stdout: null,
      };
    }
    if (ev === 'PreToolUse') {
      return {
        payload: {
          state: 'working',
          expression: 'focused',
          source,
          bubbleText: summarizeToolName(data.tool_name, data.tool_input),
          ttlSec: 120,
        },
        stdout: null,
      };
    }
    if (ev === 'PostToolUse') {
      return {
        payload: {
          state: 'thinking',
          expression: 'focused',
          source,
          bubbleText: '整理工具結果中…',
          ttlSec: 90,
        },
        stdout: null,
      };
    }
    if (ev === 'PostToolUseFailure' || ev === 'StopFailure') {
      return {
        payload: {
          state: 'error',
          expression: 'surprised',
          source,
          bubbleText: data.tool_name ? `${data.tool_name} 執行出錯了！` : '執行遇到錯誤，檢查中…',
          ttlSec: 25,
        },
        stdout: null,
      };
    }
    if (ev === 'Stop' || ev === 'SessionEnd' || ev === 'Interrupt') {
      return {
        payload: {
          state: 'idle',
          expression: 'happy',
          source,
          bubbleText: ev === 'Interrupt' ? '已暫停本次任務' : '這輪任務完成囉 ✨',
          ttlSec: 0,
        },
        stdout: null,
      };
    }
    return { payload: null, stdout: null };
  }

  if (adapter === 'codex') {
    const ev = String(data.hook_event_name || data.hookEventName || data.event || '').trim();
    const source = 'Codex';
    if (ev === 'SessionStart') {
      return {
        payload: { state: 'listening', expression: 'happy', source, bubbleText: 'Codex 已啟動，準備開工 ✨', ttlSec: 15 },
        stdout: null,
      };
    }
    if (ev === 'UserPromptSubmit' || ev === 'PreModelRequest') {
      return {
        payload: { state: 'thinking', expression: 'focused', source, bubbleText: 'Codex 正在思考與規劃中…', ttlSec: 120 },
        stdout: null,
      };
    }
    if (ev === 'PreToolUse') {
      const toolName = data.tool_name || data.toolName || data.toolCall?.name;
      const toolInput = data.tool_input || data.toolInput || data.toolCall?.args;
      return {
        payload: {
          state: 'working',
          expression: 'focused',
          source,
          bubbleText: summarizeToolName(toolName, toolInput),
          ttlSec: 120,
        },
        stdout: null,
      };
    }
    if (ev === 'PermissionRequest') {
      return {
        payload: { state: 'listening', expression: 'surprised', source, bubbleText: '等待你的權限確認喔！', ttlSec: 90 },
        stdout: null,
      };
    }
    if (ev === 'PostToolUse') {
      return {
        payload: { state: 'thinking', expression: 'focused', source, bubbleText: '分析執行結果中…', ttlSec: 90 },
        stdout: null,
      };
    }
    if (ev === 'Stop' || ev === 'SessionEnd' || ev === 'Interrupt') {
      return {
        payload: {
          state: 'idle',
          expression: 'happy',
          source,
          bubbleText: ev === 'Interrupt' ? 'Codex 已中止執行' : 'Codex 完成這輪工作囉 ✨',
          ttlSec: 0,
        },
        stdout: null,
      };
    }
    return { payload: null, stdout: null };
  }

  if (adapter === 'codex-notify') {
    const source = 'Codex';
    const msg = truncate(data['last-assistant-message'] || data.last_assistant_message || '', 48);
    return {
      payload: {
        state: 'idle',
        expression: 'happy',
        source,
        bubbleText: msg ? `完成：${msg}` : 'Codex 回覆完成囉 ✨',
        ttlSec: 0,
      },
      stdout: null,
    };
  }

  if (adapter === 'antigravity') {
    const ev = String(data.hookEventName || data.hook_event_name || data.event || '').trim();
    const source = 'Antigravity';

    if (ev === 'SessionStart') {
      return {
        payload: { state: 'listening', expression: 'happy', source, bubbleText: 'Antigravity 已就緒 ✨', ttlSec: 15 },
        stdout: {},
      };
    }
    if (ev === 'PreInvocation') {
      return {
        payload: { state: 'thinking', expression: 'focused', source, bubbleText: 'Antigravity 深度推理中…', ttlSec: 120 },
        stdout: {},
      };
    }
    if (ev === 'PreToolUse') {
      const toolName = data.toolCall?.name || data.tool_name;
      const toolArgs = data.toolCall?.args || data.tool_input;
      return {
        payload: {
          state: 'working',
          expression: 'focused',
          source,
          bubbleText: summarizeToolName(toolName, toolArgs),
          ttlSec: 120,
        },
        stdout: { decision: 'allow' },
      };
    }
    if (ev === 'PostToolUse') {
      const hasErr = typeof data.error === 'string' && data.error.trim().length > 0;
      return {
        payload: hasErr
          ? {
              state: 'error',
              expression: 'surprised',
              source,
              bubbleText: `工具出錯：${truncate(data.toolCall?.name || data.error, 32)}`,
              ttlSec: 25,
            }
          : {
              state: 'thinking',
              expression: 'focused',
              source,
              bubbleText: '正在檢視工具回傳…',
              ttlSec: 90,
            },
        stdout: {},
      };
    }
    if (ev === 'PostInvocation') {
      return {
        payload: { state: 'speaking', expression: 'happy', source, bubbleText: '正在整理回覆…', ttlSec: 30 },
        stdout: {},
      };
    }
    if (ev === 'Stop') {
      const reason = String(data.terminationReason || '').toUpperCase();
      const isErr = reason === 'ERROR' || Boolean(data.error && String(data.error).trim());
      return {
        payload: isErr
          ? { state: 'error', expression: 'surprised', source, bubbleText: 'Antigravity 執行發生錯誤', ttlSec: 25 }
          : {
              state: 'idle',
              expression: 'happy',
              source,
              bubbleText: reason === 'USER_CANCELED' ? '已取消目前任務' : 'Antigravity 任務完成 ✨',
              ttlSec: 0,
            },
        stdout: { decision: 'stop' },
      };
    }
    return { payload: null, stdout: {} };
  }

  return { payload: null, stdout: null };
}

async function readStdinText(timeoutMs = 250) {
  if (process.stdin.isTTY) return '';
  return new Promise((resolve) => {
    const chunks = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    process.stdin.resume();
  });
}

async function postPetState(baseUrl, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, timeoutMs || DEFAULT_TIMEOUT_MS));
  try {
    const res = await fetch(`${baseUrl}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function probePetStatus(baseUrl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs || 1500));
  try {
    const res = await fetch(`${baseUrl}/api/agent/status`, { signal: controller.signal });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    return res.ok;
  } catch (err) {
    console.error(`無法連線至 Gemini Pet (${baseUrl})：${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.probe) {
    const ok = await probePetStatus(opts.url, Math.max(1500, opts.timeoutMs));
    process.exit(ok ? 0 : 1);
  }

  if (opts.hook) {
    let rawJsonText = '';
    if (opts.hook === 'codex-notify' && opts.positional.length > 0) {
      rawJsonText = opts.positional[opts.positional.length - 1];
    } else {
      rawJsonText = await readStdinText();
      if (!rawJsonText.trim() && opts.positional.length > 0) {
        rawJsonText = opts.positional[opts.positional.length - 1];
      }
    }

    let parsed = {};
    if (rawJsonText.trim()) {
      try {
        parsed = JSON.parse(rawJsonText);
      } catch {
        parsed = {};
      }
    }

    const mapped = mapHookPayloadToPetState(opts.hook, parsed);
    if (mapped.payload) {
      if (opts.source) mapped.payload.source = opts.source;
      if (opts.ttl !== null) mapped.payload.ttlSec = opts.ttl;
      await postPetState(opts.url, mapped.payload, opts.timeoutMs);
    }
    if (mapped.stdout !== null) {
      process.stdout.write(`${JSON.stringify(mapped.stdout)}\n`);
    }
    process.exit(0);
  }

  // Direct CLI mode
  const state = opts.state && VALID_STATES.has(opts.state) ? opts.state : 'working';
  const payload = {
    state,
    ...(opts.expression && VALID_EXPRESSIONS.has(opts.expression) ? { expression: opts.expression } : {}),
    ...(opts.source ? { source: opts.source } : {}),
    ...(opts.text !== null ? { bubbleText: opts.text } : {}),
    ...(opts.ttl !== null ? { ttlSec: opts.ttl } : {}),
    ...(opts.clearBubble ? { clearBubble: true } : {}),
  };

  await postPetState(opts.url, payload, opts.timeoutMs);
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  main().catch(() => {
    process.exit(0);
  });
}
