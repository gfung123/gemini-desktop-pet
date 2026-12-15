#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP Server for Gemini Desktop Pet.
 *
 * Bridges Coding Agents (OpenCode, Claude Code, Codex CLI, Google Antigravity, Cursor)
 * to the local Gemini Pet loopback API (`http://127.0.0.1:18995/api/agent/*`).
 *
 * Environment:
 *   GEMINI_PET_URL     Base URL of Gemini Pet (default: http://127.0.0.1:18995)
 *   GEMINI_PET_SOURCE  Label shown on Gemini Pet's status bubble (default: AI Agent)
 */

import readline from 'node:readline';

const BASE_URL = (
  process.env.GEMINI_PET_URL ||
  process.env.AGENT_DRIVER_URL ||
  'http://127.0.0.1:18995'
).replace(/\/+$/, '');

const DEFAULT_SOURCE = (process.env.GEMINI_PET_SOURCE || 'AI Agent').trim() || 'AI Agent';

const SERVER_INFO = {
  name: 'gemini-desktop-pet',
  version: '1.3.0',
};
const PROTOCOL_VERSION = '2024-11-05';

const SERVER_INSTRUCTIONS =
  'You are connected to the user’s Gemini Live2D Desktop Pet. Call pet_set_state when starting major tasks (state="thinking" or "working" with a short bubbleText matching the user’s language), when hitting errors (state="error"), and when finishing (state="idle", expression="happy"). Keep bubbleText concise (<= 36 chars).';

const TOOLS = [
  {
    name: 'pet_get_status',
    description:
      'Inspect Gemini Desktop Pet connection status, current semantic state, active expression, and supported states/expressions.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'pet_set_state',
    description:
      'Sync the AI agent working state to Gemini Desktop Pet with optional expression, short status bubble text, source name, and auto-idle timeout.',
    inputSchema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          enum: ['idle', 'listening', 'thinking', 'speaking', 'working', 'error'],
          description: 'Semantic working state of the agent.',
        },
        expression: {
          type: 'string',
          enum: ['default', 'happy', 'focused', 'amused', 'sleepy', 'shy', 'surprised', 'smug', 'drowsy', 'cozy', 'curious', 'panicked', 'proud'],
          description: 'Optional Live2D expression preset.',
        },
        bubbleText: {
          type: 'string',
          description: 'Optional concise status message shown in Gemini Pet speech bubble.',
        },
        source: {
          type: 'string',
          description: 'Optional tool label displayed as a badge (e.g. OpenCode, Codex, Antigravity, Claude Code).',
        },
        ttlSec: {
          type: 'number',
          description: 'Auto-return to idle after N seconds if no further updates arrive (default 90; 0 disables for idle).',
        },
      },
      required: ['state'],
    },
  },
  {
    name: 'pet_perform',
    description:
      'Play a short expressive performance clip on Gemini Desktop Pet (speech viseme lip-sync, expression, bubble text, or keyframes).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['queue', 'interrupt'] },
        expression: {
          type: 'string',
          enum: ['default', 'happy', 'focused', 'amused', 'sleepy', 'shy', 'surprised', 'smug', 'drowsy', 'cozy', 'curious', 'panicked', 'proud'],
        },
        bubbleText: { type: 'string' },
        source: { type: 'string' },
        speech: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            rate: { type: 'number' },
            durationSec: { type: 'number' },
          },
        },
        durationSec: { type: 'number' },
      },
    },
  },
  {
    name: 'pet_reset',
    description:
      'Immediately interrupt any running performance clip and reset Gemini Desktop Pet back to idle.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

function writeResponse(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function callPetBridge(method, pathname, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${BASE_URL}${pathname}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    return { ok: res.ok, status: res.status, data: parsed };
  } finally {
    clearTimeout(timer);
  }
}

async function executeTool(name, args) {
  const safeArgs = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'pet_get_status':
      return callPetBridge('GET', '/api/agent/status');
    case 'pet_set_state':
      return callPetBridge('POST', '/api/agent/state', {
        source: DEFAULT_SOURCE,
        ...safeArgs,
      });
    case 'pet_perform':
      return callPetBridge('POST', '/api/agent/perform', {
        source: DEFAULT_SOURCE,
        ...safeArgs,
      });
    case 'pet_reset':
      return callPetBridge('POST', '/api/agent/interrupt', { resetState: true });
    default:
      return { ok: false, status: 400, data: { error: `Unknown tool: ${name}` } };
  }
}

async function handleRequest(msg) {
  const { id, method, params } = msg;

  if (id === undefined || id === null) {
    return;
  }

  if (method === 'initialize') {
    writeResponse({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: SERVER_INSTRUCTIONS,
      },
    });
    return;
  }

  if (method === 'ping') {
    writeResponse({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    writeResponse({
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments;
    try {
      const outcome = await executeTool(toolName, toolArgs);
      writeResponse({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(outcome.data, null, 2) }],
          isError: !outcome.ok,
        },
      });
    } catch (err) {
      writeResponse({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                error: `Gemini Pet is unreachable at ${BASE_URL}. Make sure Gemini Pet is running. (${
                  err instanceof Error ? err.message : String(err)
                })`,
              }),
            },
          ],
          isError: true,
        },
      });
    }
    return;
  }

  writeResponse({
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${String(method)}`,
    },
  });
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeResponse({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
    return;
  }
  void handleRequest(parsed);
});
