'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { WebSocketServer } = require('ws');
const { DEFAULT_LOCALE, resolveLocale, t } = require('./i18n.cjs');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const WS_OPEN = 1;
const VALID_AGENT_STATES = new Set(['idle', 'listening', 'thinking', 'speaking', 'working', 'error']);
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
const DEFAULT_EXPRESSION_BY_STATE = Object.freeze({
  idle: 'default',
  listening: 'curious',
  thinking: 'focused',
  speaking: 'happy',
  working: 'focused',
  error: 'panicked',
});
const DEFAULT_AGENT_TTL_SEC = 90;
const MAX_AGENT_TTL_SEC = 3600;

function isLoopbackAddress(addr) {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isLoopbackHostHeader(hostHeader, expectedPort) {
  if (!hostHeader) return false;
  const host = String(hostHeader).trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end <= 0) return false;
    const hostname = host.slice(0, end + 1);
    if (!LOOPBACK_HOSTS.has(hostname)) return false;
    const rest = host.slice(end + 1);
    if (expectedPort && rest && rest !== `:${expectedPort}`) return false;
    return true;
  }
  const parts = host.split(':');
  if (!LOOPBACK_HOSTS.has(parts[0])) return false;
  if (expectedPort && parts[1] && Number(parts[1]) !== expectedPort) return false;
  return true;
}

function isAllowedOrigin(origin, expectedPort, extraAllowedOrigins) {
  // Non-browser local callers (curl, scripts, Electron main) omit Origin
  if (!origin) return true;
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const normalized = `${u.protocol}//${u.host.toLowerCase()}`;
    if (extraAllowedOrigins && extraAllowedOrigins.has(normalized)) return true;
    if (!LOOPBACK_HOSTS.has(u.hostname.toLowerCase())) return false;
    if (expectedPort) {
      const originPort = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
      return originPort === expectedPort;
    }
    return true;
  } catch {
    return false;
  }
}

function isAuthorizedLoopback(req, expectedPort, extraAllowedOrigins) {
  return (
    isLoopbackAddress(req.socket?.remoteAddress) &&
    isLoopbackHostHeader(req.headers?.host, expectedPort) &&
    isAllowedOrigin(req.headers?.origin, expectedPort, extraAllowedOrigins)
  );
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function listenLoopback(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve(actualPort);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

function createLocalServer(options) {
  const {
    distDir,
    preferredPort = 18995,
    sidecarClient,
    onPetEvent = () => {},
    getSystemPrompt = () => '',
    getLocale = () => DEFAULT_LOCALE,
    allowedOrigins = [],
  } = options || {};

  const extraOrigins = new Set(
    (Array.isArray(allowedOrigins) ? allowedOrigins : [])
      .filter((o) => typeof o === 'string' && o.trim())
      .map((o) => o.trim().toLowerCase().replace(/\/+$/, ''))
  );
  const resolvedDist = path.resolve(distDir);
  const wsClients = new Map();
  let httpServer = null;
  let wss = null;
  let activePort = 0;
  let agentIdleTimer = null;
  let agentState = {
    state: 'idle',
    expression: 'default',
    source: null,
    bubbleText: '',
    updatedAt: null,
    ttlSec: 0,
  };

  function getAgentSnapshot() {
    return { ...agentState };
  }

  function clearAgentIdleTimer() {
    if (agentIdleTimer) {
      clearTimeout(agentIdleTimer);
      agentIdleTimer = null;
    }
  }

  function applyAgentStateUpdate(input) {
    const rawState = typeof input?.state === 'string' ? input.state.trim().toLowerCase() : 'idle';
    const state = VALID_AGENT_STATES.has(rawState) ? rawState : 'idle';
    const rawExpr = typeof input?.expression === 'string' ? input.expression.trim().toLowerCase() : '';
    const expression = VALID_EXPRESSIONS.has(rawExpr)
      ? rawExpr
      : DEFAULT_EXPRESSION_BY_STATE[state] || 'default';
    const source =
      typeof input?.source === 'string' && input.source.trim()
        ? input.source.trim().slice(0, 48)
        : state === 'idle'
          ? null
          : agentState.source;
    const bubbleKey = typeof input?.bubbleKey === 'string' ? input.bubbleKey.trim() : '';
    const bubbleParams =
      input?.bubbleParams && typeof input.bubbleParams === 'object' ? input.bubbleParams : undefined;
    const translatedBubble = bubbleKey ? t(getLocale(), bubbleKey, bubbleParams) : '';
    const hasResolvedKey = Boolean(bubbleKey && translatedBubble && translatedBubble !== bubbleKey);
    const hasBubbleField = typeof input?.bubbleText === 'string';
    const rawBubble = hasResolvedKey
      ? translatedBubble
      : hasBubbleField
        ? input.bubbleText
        : '';
    const bubbleText = rawBubble.trim().slice(0, 200);
    const rawTtl =
      typeof input?.ttlSec === 'number'
        ? input.ttlSec
        : typeof input?.timeoutSec === 'number'
          ? input.timeoutSec
          : state === 'idle'
            ? 0
            : DEFAULT_AGENT_TTL_SEC;
    const ttlSec =
      state === 'idle' || !Number.isFinite(rawTtl)
        ? 0
        : Math.max(0, Math.min(MAX_AGENT_TTL_SEC, rawTtl));

    const requestId =
      typeof input?.requestId === 'string' && input.requestId.trim()
        ? input.requestId.trim()
        : `req_${crypto.randomUUID().slice(0, 8)}`;

    clearAgentIdleTimer();

    agentState = {
      state,
      expression,
      source,
      bubbleText,
      updatedAt: Date.now(),
      ttlSec,
    };

    const delivered = relayToAgentClients({
      type: 'state',
      requestId,
      payload: {
        requestId,
        state,
        expression,
        params: input?.params,
        props: input?.props,
      },
    });

    onPetEvent({
      type: 'agent:state',
      agent: getAgentSnapshot(),
    });

    if (bubbleText) {
      const durationMs =
        typeof input?.durationMs === 'number' && Number.isFinite(input.durationMs)
          ? Math.max(1200, Math.min(30000, input.durationMs))
          : state === 'idle'
            ? 4200
            : Math.min(15000, Math.max(6000, ttlSec > 0 ? ttlSec * 1000 : 8000));
      onPetEvent({
        type: 'agent:bubble',
        text: bubbleText,
        state,
        expression,
        source,
        durationMs,
      });
    } else if (state === 'idle' || input?.clearBubble) {
      onPetEvent({
        type: 'agent:bubble',
        text: '',
        state,
        expression,
        source,
        durationMs: 0,
      });
    }

    if (state !== 'idle' && ttlSec > 0) {
      agentIdleTimer = setTimeout(() => {
        agentIdleTimer = null;
        applyAgentStateUpdate({
          state: 'idle',
          expression: 'default',
          source: null,
          clearBubble: true,
        });
      }, Math.round(ttlSec * 1000));
      if (typeof agentIdleTimer.unref === 'function') {
        agentIdleTimer.unref();
      }
    }

    return { requestId, delivered, agent: getAgentSnapshot() };
  }

  function relayToAgentClients(msg) {
    const encoded = JSON.stringify(msg);
    let delivered = 0;
    for (const client of wsClients.values()) {
      if (client.ws.readyState === WS_OPEN) {
        try {
          client.ws.send(encoded);
          delivered++;
        } catch {
          // ignore closed socket
        }
      }
    }
    return delivered;
  }

  function handleStatic(req, res, urlPath) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }
    let rel = '';
    try {
      rel = decodeURIComponent(urlPath.replace(/^\/+/, ''));
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    if (!rel) rel = 'index.html';
    const target = path.resolve(resolvedDist, rel);
    if (!target.startsWith(resolvedDist + path.sep) && target !== resolvedDist) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    let filePath = target;
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const fallback = path.join(resolvedDist, 'index.html');
      if (!fs.existsSync(fallback)) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      filePath = fallback;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      if (!res.writableEnded) {
        res.end();
      }
    });
    stream.pipe(res);
  }

  async function handleRequest(req, res) {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${activePort || preferredPort || 80}`);
    const urlPath = reqUrl.pathname;

    if (urlPath.startsWith('/api/')) {
      if (!isAuthorizedLoopback(req, activePort, extraOrigins)) {
        sendJson(res, 403, { ok: false, error: 'Loopback access only' });
        return;
      }

      if (urlPath === '/api/chat/status' && req.method === 'GET') {
        const st = await sidecarClient.getStatus();
        sendJson(res, 200, st);
        return;
      }

      if (urlPath === '/api/chat/reload-cookies' && req.method === 'POST') {
        const st = await sidecarClient.reloadCookies();
        onPetEvent({ type: 'chat:status', status: st });
        sendJson(res, 200, st);
        return;
      }

      if (urlPath === '/api/chat/reset' && req.method === 'POST') {
        const out = await sidecarClient.resetChat();
        sendJson(res, 200, out);
        return;
      }

      if (urlPath === '/api/chat/send' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
          return;
        }
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!message) {
          sendJson(res, 400, { ok: false, error: 'Empty message' });
          return;
        }
        const systemPrompt =
          typeof body.systemPrompt === 'string' && body.systemPrompt.trim()
            ? body.systemPrompt
            : getSystemPrompt();

        onPetEvent({ type: 'chat:thinking', message });
        const result = await sidecarClient.sendChat(message, systemPrompt);
        if (result.ok) {
          onPetEvent({
            type: 'chat:reply',
            reply: result.data?.reply || '',
            emotion: result.data?.emotion || 'default',
            sessionTurns: result.data?.session_turns || 1,
          });
          sendJson(res, 200, result.data);
        } else if (result.status === 401) {
          onPetEvent({ type: 'chat:auth-required', detail: result.data?.detail || '' });
          sendJson(res, 401, result.data);
        } else {
          onPetEvent({ type: 'chat:error', detail: result.data?.detail || result.data?.error || 'Request failed' });
          sendJson(res, result.status || 502, result.data);
        }
        return;
      }

      if (urlPath === '/api/agent/status' && req.method === 'GET') {
        const clients = [...wsClients.values()].map((c) => ({
          id: c.id,
          role: c.role,
          characterId: c.capabilities?.characterId || 'gemini',
        }));
        const snapshot = getAgentSnapshot();
        sendJson(res, 200, {
          ok: true,
          port: activePort,
          locale: resolveLocale(getLocale()),
          connectedClients: clients.length,
          primary: clients[0]?.id || null,
          characterId: 'gemini',
          availableCharacters: ['gemini'],
          states: [...VALID_AGENT_STATES],
          expressions: [...VALID_EXPRESSIONS],
          state: snapshot.state,
          expression: snapshot.expression,
          source: snapshot.source,
          bubbleText: snapshot.bubbleText,
          updatedAt: snapshot.updatedAt,
          agent: snapshot,
          clients,
        });
        return;
      }

      if (urlPath === '/api/agent/state' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
          return;
        }
        const outcome = applyAgentStateUpdate(body);
        sendJson(res, 200, {
          ok: true,
          requestId: outcome.requestId,
          delivered: outcome.delivered,
          agent: outcome.agent,
        });
        return;
      }

      if (urlPath === '/api/agent/perform' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
          return;
        }
        const requestId = typeof body.requestId === 'string' ? body.requestId : `req_${crypto.randomUUID().slice(0, 8)}`;
        const mode = body.mode === 'interrupt' ? 'interrupt' : 'queue';
        const delivered = relayToAgentClients({
          type: 'perform',
          requestId,
          mode,
          payload: { ...body, requestId, mode },
          allowAudio: body.allowAudio !== false,
          allowRecord: false,
        });
        if (typeof body.bubbleText === 'string' && body.bubbleText.trim()) {
          onPetEvent({
            type: 'agent:bubble',
            text: body.bubbleText.trim().slice(0, 200),
            state: 'speaking',
            expression: typeof body.expression === 'string' ? body.expression : 'happy',
            source: typeof body.source === 'string' ? body.source.trim().slice(0, 48) : agentState.source,
            durationMs: 6000,
          });
        }
        sendJson(res, 200, { ok: true, requestId, delivered });
        return;
      }

      if (urlPath === '/api/agent/interrupt' && req.method === 'POST') {
        let body = {};
        try {
          body = await readJsonBody(req);
        } catch {
          // optional body
        }
        const requestId = typeof body.requestId === 'string' ? body.requestId : `req_${crypto.randomUUID().slice(0, 8)}`;
        const resetState = Boolean(body.resetState);
        const delivered = relayToAgentClients({
          type: 'interrupt',
          requestId,
          resetState,
        });
        if (resetState) {
          clearAgentIdleTimer();
          agentState = {
            state: 'idle',
            expression: 'default',
            source: null,
            bubbleText: '',
            updatedAt: Date.now(),
            ttlSec: 0,
          };
          onPetEvent({ type: 'agent:state', agent: getAgentSnapshot() });
          onPetEvent({ type: 'agent:bubble', text: '', state: 'idle', expression: 'default', durationMs: 0 });
        }
        sendJson(res, 200, { ok: true, requestId, delivered, agent: getAgentSnapshot() });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not Found' });
      return;
    }

    handleStatic(req, res, urlPath);
  }

  async function start() {
    httpServer = http.createServer((req, res) => {
      handleRequest(req, res).catch((err) => {
        if (!res.writableEnded) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Internal error' });
        }
      });
    });
    wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (req, socket, head) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== '/ws/agent-driver' || !isAuthorizedLoopback(req, activePort, extraOrigins)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        const id = `pet_${crypto.randomUUID().slice(0, 8)}`;
        const role = reqUrl.searchParams.get('role') === 'studio' ? 'studio' : 'pet';
        const entry = { id, role, ws, capabilities: null };
        wsClients.set(id, entry);
        if (agentState.state !== 'idle' && ws.readyState === WS_OPEN) {
          try {
            ws.send(
              JSON.stringify({
                type: 'state',
                requestId: `hydrate_${crypto.randomUUID().slice(0, 8)}`,
                payload: {
                  state: agentState.state,
                  expression: agentState.expression,
                },
              })
            );
          } catch {
            // ignore
          }
        }
        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(raw.toString('utf8'));
            if (msg && (msg.type === 'hello' || msg.type === 'capabilities')) {
              entry.capabilities = msg.capabilities || null;
            }
          } catch {
            // ignore
          }
        });
        ws.on('close', () => wsClients.delete(id));
        ws.on('error', () => wsClients.delete(id));
      });
    });

    try {
      activePort = await listenLoopback(httpServer, preferredPort);
    } catch (err) {
      if (preferredPort !== 0 && err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
        activePort = await listenLoopback(httpServer, 0);
      } else {
        throw err;
      }
    }

    return {
      port: activePort,
      origin: `http://127.0.0.1:${activePort}`,
    };
  }

  async function stop() {
    clearAgentIdleTimer();
    for (const entry of wsClients.values()) {
      try {
        entry.ws.close();
      } catch {
        // ignore
      }
    }
    wsClients.clear();
    if (wss) {
      const s = wss;
      wss = null;
      await new Promise((resolve) => s.close(() => resolve()));
    }
    if (httpServer) {
      const srv = httpServer;
      httpServer = null;
      if (typeof srv.closeAllConnections === 'function') {
        srv.closeAllConnections();
      }
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    activePort = 0;
  }

  return {
    start,
    stop,
    getPort: () => activePort,
    getAgentState: getAgentSnapshot,
    relayToAgentClients,
  };
}

module.exports = {
  createLocalServer,
  isAuthorizedLoopback,
};
