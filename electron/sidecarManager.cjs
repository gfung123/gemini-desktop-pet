'use strict';

const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const net = require('node:net');

function pickFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killProcessTree(pid) {
  if (!pid || !isPidAlive(pid)) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 4000,
      });
      return;
    } catch {
      // Fallback to process.kill below
    }
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already dead
  }
}

function createSidecarManager(options) {
  const {
    command,
    baseArgs = [],
    cwd,
    env = {},
    cacheDir = '',
    startupTimeoutMs = 15000,
    logger = console,
  } = options || {};

  const token = crypto.randomBytes(24).toString('hex');
  let port = 0;
  let child = null;
  let startingPromise = null;
  let stopped = false;
  let lastStderr = '';
  let spawnFailed = false;

  function baseUrl() {
    return `http://127.0.0.1:${port}`;
  }

  function startingStatus() {
    return {
      status: 'starting',
      ready: false,
      cookie_source: null,
      error_code: 'starting',
      error: '正在偵測本機 Firefox 的 Gemini 登入狀態…',
      model: 'gemini-web-default',
    };
  }

  async function requestJson(urlPath, init = {}) {
    if (!port) {
      return { ok: false, status: 503, data: startingStatus() };
    }
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    };
    try {
      const res = await fetch(`${baseUrl()}${urlPath}`, {
        ...init,
        headers,
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = { detail: `HTTP ${res.status}` };
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      if (startingPromise) {
        return { ok: false, status: 503, data: startingStatus() };
      }
      return {
        ok: false,
        status: 503,
        data: {
          status: 'starting',
          ready: false,
          error_code: 'sidecar_unreachable',
          error: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  async function start() {
    if (startingPromise) return startingPromise;
    if (child && child.exitCode === null) {
      return getStatus();
    }
    stopped = false;
    spawnFailed = false;
    lastStderr = '';

    startingPromise = (async () => {
      const pickedPort = await pickFreeLoopbackPort();
      if (stopped) {
        return {
          status: 'stopped',
          ready: false,
          error_code: 'stopped',
          error: 'Sidecar stopped during startup',
        };
      }
      port = pickedPort;
      const args = [...baseArgs, '--port', String(port)];
      if (cacheDir) {
        args.push('--cache-dir', cacheDir);
      }

      let proc;
      try {
        proc = spawn(command, args, {
          cwd,
          env: {
            ...process.env,
            ...env,
            SIDECAR_TOKEN: token,
            PYTHONUNBUFFERED: '1',
          },
          stdio: ['ignore', 'ignore', 'pipe'],
          windowsHide: true,
        });
      } catch (err) {
        spawnFailed = true;
        lastStderr = err instanceof Error ? err.message : String(err);
        logger?.warn?.(`[sidecar] spawn failed: ${lastStderr}`);
        return {
          status: 'degraded',
          ready: false,
          error_code: 'init_failed',
          error: lastStderr,
        };
      }

      if (stopped) {
        killProcessTree(proc.pid);
        return {
          status: 'stopped',
          ready: false,
          error_code: 'stopped',
          error: 'Sidecar stopped during startup',
        };
      }

      child = proc;

      proc.on('error', (err) => {
        spawnFailed = true;
        lastStderr = err instanceof Error ? err.message : String(err);
        logger?.warn?.(`[sidecar] process error: ${lastStderr}`);
        if (child === proc) {
          child = null;
        }
      });

      proc.stderr?.on('data', (chunk) => {
        const text = chunk.toString('utf8').trim();
        if (text) {
          lastStderr = text.slice(-400);
        }
      });

      proc.on('exit', () => {
        if (child === proc) {
          child = null;
        }
      });

      const deadline = Date.now() + startupTimeoutMs;
      while (!stopped && !spawnFailed && Date.now() < deadline) {
        if (!child || child.exitCode !== null) {
          break;
        }
        const probe = await requestJson('/health', { method: 'GET' });
        if (probe.ok) {
          return probe.data;
        }
        await sleep(150);
      }

      if (stopped) {
        if (proc.pid) killProcessTree(proc.pid);
        return {
          status: 'stopped',
          ready: false,
          error_code: 'stopped',
          error: 'Sidecar stopped',
        };
      }

      if (!child || child.exitCode !== null) {
        logger?.warn?.(`[sidecar] exited early: ${lastStderr || 'unknown error'}`);
      }
      return {
        status: 'degraded',
        ready: false,
        error_code: 'init_failed',
        error: lastStderr || '本機 Gemini 服務尚未就緒',
      };
    })();

    try {
      return await startingPromise;
    } finally {
      startingPromise = null;
    }
  }

  async function stop() {
    stopped = true;
    const proc = child;
    child = null;
    port = 0;
    if (!proc) return;
    const pid = proc.pid;
    if (process.platform === 'win32') {
      // Kill the full process tree directly on Windows so launcher stubs (e.g. venv python) never orphan children
      if (pid) killProcessTree(pid);
      const deadline = Date.now() + 800;
      while (pid && isPidAlive(pid) && Date.now() < deadline) {
        await sleep(50);
      }
      return;
    }
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    const deadline = Date.now() + 700;
    while (pid && isPidAlive(pid) && Date.now() < deadline) {
      await sleep(50);
    }
    if (pid && isPidAlive(pid)) {
      killProcessTree(pid);
    }
  }

  async function getStatus() {
    if (startingPromise) {
      return startingStatus();
    }
    if (!child || child.exitCode !== null || !port) {
      return {
        status: 'degraded',
        ready: false,
        cookie_source: null,
        error_code: spawnFailed ? 'init_failed' : 'starting',
        error: lastStderr || '本機 Gemini 服務尚未啟動，請點「重新偵測」重試。',
        model: 'gemini-web-default',
      };
    }
    const res = await requestJson('/health', { method: 'GET' });
    return res.data;
  }

  async function reloadCookies() {
    if (!child || child.exitCode !== null || !port) {
      const booted = await start();
      if (!child || child.exitCode !== null || !port) {
        return booted;
      }
    }
    const res = await requestJson('/reload-cookies', { method: 'POST' });
    return res.data;
  }

  async function sendChat(message, systemPrompt) {
    if (!child || child.exitCode !== null || !port) {
      await start();
    }
    return requestJson('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        system_prompt: systemPrompt || undefined,
      }),
    });
  }

  async function resetChat() {
    if (!child || child.exitCode !== null || !port) {
      return { ok: true };
    }
    const res = await requestJson('/reset', { method: 'POST' });
    return res.data;
  }

  return {
    start,
    stop,
    getPid: () => (child && child.exitCode === null ? child.pid : null),
    getPort: () => port,
    getStatus,
    reloadCookies,
    sendChat,
    resetChat,
  };
}

module.exports = {
  createSidecarManager,
  killProcessTree,
};
