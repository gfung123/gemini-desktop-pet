#!/usr/bin/env node
/**
 * Gemini Pet 一鍵懶人包安裝腳本（支援 OpenCode / Claude Code / Codex / Antigravity）
 *
 * 特性：
 * - 零外部依賴，純 Node.js 執行
 * - 僅合併新增 Gemini Pet 對應區塊，完整保留用戶原有設定
 * - 修改既有設定檔前自動備份為 *.gemini-pet.bak
 * - 支援 --dry-run 預覽、--uninstall 移除、--url 自訂端點
 *
 * 使用範例：
 *   node install-agent-sync.mjs --target all
 *   node install-agent-sync.mjs --target opencode
 *   node install-agent-sync.mjs --target claude
 *   node install-agent-sync.mjs --target codex
 *   node install-agent-sync.mjs --target antigravity
 *   node install-agent-sync.mjs --target antigravity --uninstall
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_URL = 'http://127.0.0.1:18995';
const VALID_TARGETS = ['opencode', 'claude', 'codex', 'antigravity'];
const MARKER_START = '# >>> gemini-pet-sync start >>>';
const MARKER_END = '# <<< gemini-pet-sync end <<<';

function toPosixPath(p) {
  return path.resolve(p).replace(/\\/g, '/');
}

function quoteCmd(p) {
  return `"${toPosixPath(p)}"`;
}

function stripJsonComments(raw) {
  let out = '';
  let inStr = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function readJsonFileSafe(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return {};
  return JSON.parse(stripJsonComments(raw));
}

function writeFileWithBackup(filePath, content, dryRun) {
  if (dryRun) {
    return { filePath, action: fs.existsSync(filePath) ? 'would-update' : 'would-create' };
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    const backupPath = `${filePath}.gemini-pet.bak`;
    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(filePath, backupPath);
    }
  }
  fs.writeFileSync(filePath, content, 'utf8');
  return { filePath, action: 'written' };
}

function upsertHookGroup(list, matcher, command, extraFields = {}) {
  const arr = Array.isArray(list) ? list : [];
  const filtered = arr.filter((group) => {
    if (!group || !Array.isArray(group.hooks)) return true;
    return !group.hooks.some((h) => typeof h?.command === 'string' && h.command.includes('gemini-pet-sync.mjs'));
  });
  const entry = {
    ...(matcher !== undefined ? { matcher } : {}),
    hooks: [
      {
        type: 'command',
        command,
        ...extraFields,
      },
    ],
  };
  filtered.push(entry);
  return filtered;
}

function removePetHooks(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((group) => {
    if (!group || !Array.isArray(group.hooks)) return true;
    return !group.hooks.some((h) => typeof h?.command === 'string' && h.command.includes('gemini-pet-sync.mjs'));
  });
}

export function installOpenCode(opts) {
  const { homeDir, integrationsDir, petUrl, uninstall, dryRun } = opts;
  const configDir = path.join(homeDir, '.config', 'opencode');
  const jsoncPath = path.join(configDir, 'opencode.jsonc');
  const jsonPath = path.join(configDir, 'opencode.json');
  const targetConfig = fs.existsSync(jsoncPath) ? jsoncPath : jsonPath;

  const pluginDir = path.join(configDir, 'plugins', 'gemini-pet-sync');
  const pluginEntry = path.join(pluginDir, 'index.js');
  const srcPlugin = path.join(integrationsDir, 'opencode', 'gemini-pet-sync.js');
  const mcpScript = toPosixPath(path.join(integrationsDir, 'gemini-pet-mcp.mjs'));

  const results = [];

  if (uninstall) {
    if (!dryRun && fs.existsSync(pluginDir)) {
      fs.rmSync(pluginDir, { recursive: true, force: true });
    }
    if (fs.existsSync(targetConfig)) {
      const cfg = readJsonFileSafe(targetConfig);
      if (Array.isArray(cfg.plugins)) {
        cfg.plugins = cfg.plugins.filter((p) => !String(typeof p === 'string' ? p : p?.package || '').includes('gemini-pet-sync'));
      }
      if (cfg.mcp?.servers?.['gemini-pet']) {
        delete cfg.mcp.servers['gemini-pet'];
      }
      results.push(writeFileWithBackup(targetConfig, `${JSON.stringify(cfg, null, 2)}\n`, dryRun));
    }
    return { target: 'opencode', status: 'uninstalled', files: results };
  }

  if (!dryRun) {
    fs.mkdirSync(pluginDir, { recursive: true });
    let pluginCode = fs.readFileSync(srcPlugin, 'utf8');
    if (petUrl !== DEFAULT_URL) {
      pluginCode = pluginCode.replace(DEFAULT_URL, petUrl);
    }
    fs.writeFileSync(pluginEntry, pluginCode, 'utf8');
  }
  results.push({ filePath: pluginEntry, action: dryRun ? 'would-create' : 'written' });

  const cfg = readJsonFileSafe(targetConfig);
  if (!cfg.$schema) cfg.$schema = 'https://opencode.ai/config.json';
  const pluginPosix = toPosixPath(pluginDir);
  const existingPlugins = Array.isArray(cfg.plugins) ? cfg.plugins : [];
  const hasPlugin = existingPlugins.some((p) => String(typeof p === 'string' ? p : p?.package || '').includes('gemini-pet-sync'));
  if (!hasPlugin) { existingPlugins.push(pluginPosix); }
  cfg.plugins = existingPlugins;

  cfg.mcp = cfg.mcp && typeof cfg.mcp === 'object' ? cfg.mcp : {};
  cfg.mcp.servers = cfg.mcp.servers && typeof cfg.mcp.servers === 'object' ? cfg.mcp.servers : {};
  cfg.mcp.servers['gemini-pet'] = {
    type: 'local',
    protocol: 'legacy',
    command: ['node', mcpScript],
    environment: {
      GEMINI_PET_URL: petUrl,
      GEMINI_PET_SOURCE: 'OpenCode',
    },
  };

  results.push(writeFileWithBackup(targetConfig, `${JSON.stringify(cfg, null, 2)}\n`, dryRun));
  return { target: 'opencode', status: 'installed', files: results };
}

export function installClaudeCode(opts) {
  const { homeDir, integrationsDir, petUrl, uninstall, dryRun } = opts;
  const settingsPath = path.join(homeDir, '.claude', 'settings.json');
  const syncScript = quoteCmd(path.join(integrationsDir, 'gemini-pet-sync.mjs'));
  const urlFlag = petUrl !== DEFAULT_URL ? ` --url ${petUrl}` : '';
  const cmd = `node ${syncScript} --hook claude${urlFlag}`;

  const cfg = readJsonFileSafe(settingsPath);
  cfg.hooks = cfg.hooks && typeof cfg.hooks === 'object' ? cfg.hooks : {};

  const noMatcherEvents = ['SessionStart', 'UserPromptSubmit', 'Stop'];
  const matcherEvents = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'];

  if (uninstall) {
    for (const ev of [...noMatcherEvents, ...matcherEvents]) {
      if (cfg.hooks[ev]) {
        cfg.hooks[ev] = removePetHooks(cfg.hooks[ev]);
        if (cfg.hooks[ev].length === 0) delete cfg.hooks[ev];
      }
    }
    const res = writeFileWithBackup(settingsPath, `${JSON.stringify(cfg, null, 2)}\n`, dryRun);
    return { target: 'claude', status: 'uninstalled', files: [res] };
  }

  for (const ev of noMatcherEvents) {
    cfg.hooks[ev] = upsertHookGroup(cfg.hooks[ev], undefined, cmd);
  }
  for (const ev of matcherEvents) {
    cfg.hooks[ev] = upsertHookGroup(cfg.hooks[ev], '*', cmd);
  }

  const res = writeFileWithBackup(settingsPath, `${JSON.stringify(cfg, null, 2)}\n`, dryRun);
  return { target: 'claude', status: 'installed', files: [res] };
}

export function installCodex(opts) {
  const { homeDir, integrationsDir, petUrl, uninstall, dryRun } = opts;
  const codexDir = path.join(homeDir, '.codex');
  const hooksPath = path.join(codexDir, 'hooks.json');
  const configTomlPath = path.join(codexDir, 'config.toml');

  const syncScriptPosix = toPosixPath(path.join(integrationsDir, 'gemini-pet-sync.mjs'));
  const mcpScriptPosix = toPosixPath(path.join(integrationsDir, 'gemini-pet-mcp.mjs'));
  const urlFlag = petUrl !== DEFAULT_URL ? ` --url ${petUrl}` : '';
  const hookCmd = `node "${syncScriptPosix}" --hook codex${urlFlag}`;

  const results = [];

  // 1. ~/.codex/hooks.json
  const hooksCfg = readJsonFileSafe(hooksPath);
  hooksCfg.hooks = hooksCfg.hooks && typeof hooksCfg.hooks === 'object' ? hooksCfg.hooks : {};
  const noMatcherEvents = ['SessionStart', 'UserPromptSubmit', 'Stop'];
  const matcherEvents = ['PreToolUse', 'PostToolUse'];

  if (uninstall) {
    for (const ev of [...noMatcherEvents, ...matcherEvents]) {
      if (hooksCfg.hooks[ev]) {
        hooksCfg.hooks[ev] = removePetHooks(hooksCfg.hooks[ev]);
        if (hooksCfg.hooks[ev].length === 0) delete hooksCfg.hooks[ev];
      }
    }
    if (fs.existsSync(hooksPath)) {
      results.push(writeFileWithBackup(hooksPath, `${JSON.stringify(hooksCfg, null, 2)}\n`, dryRun));
    }
    if (fs.existsSync(configTomlPath)) {
      const raw = fs.readFileSync(configTomlPath, 'utf8');
      const cleaned = raw.replace(
        new RegExp(`\\n?${MARKER_START}[\\s\\S]*?${MARKER_END}\\n?`, 'g'),
        '\n'
      );
      results.push(writeFileWithBackup(configTomlPath, `${cleaned.trimEnd()}\n`, dryRun));
    }
    return { target: 'codex', status: 'uninstalled', files: results };
  }

  for (const ev of noMatcherEvents) {
    hooksCfg.hooks[ev] = upsertHookGroup(hooksCfg.hooks[ev], undefined, hookCmd, { async: true });
  }
  for (const ev of matcherEvents) {
    hooksCfg.hooks[ev] = upsertHookGroup(hooksCfg.hooks[ev], '.*', hookCmd, { async: true });
  }
  results.push(writeFileWithBackup(hooksPath, `${JSON.stringify(hooksCfg, null, 2)}\n`, dryRun));

  // 2. ~/.codex/config.toml (append managed marker block safely)
  const existingToml = fs.existsSync(configTomlPath) ? fs.readFileSync(configTomlPath, 'utf8') : '';
  const strippedToml = existingToml.replace(
    new RegExp(`\\n?${MARKER_START}[\\s\\S]*?${MARKER_END}\\n?`, 'g'),
    '\n'
  );

  const hasFeaturesTable = /^\[features\]\s*$/m.test(strippedToml);
  const hasNotifyKey = /^notify\s*=/m.test(strippedToml);
  const notifyArgs = [
    'node',
    syncScriptPosix,
    '--hook',
    'codex-notify',
    ...(petUrl !== DEFAULT_URL ? ['--url', petUrl] : []),
  ];

  const blockLines = [MARKER_START];
  if (!hasNotifyKey) {
    blockLines.push(`notify = ${JSON.stringify(notifyArgs)}`);
  }
  if (!hasFeaturesTable) {
    blockLines.push('', '[features]', 'hooks = true');
  } else if (!/^hooks\s*=\s*true/m.test(strippedToml)) {
    blockLines.push('# 提醒：請確認上方 [features] 區塊內已設定 hooks = true');
  }
  blockLines.push(
    '',
    '[mcp_servers.gemini_pet]',
    'command = "node"',
    `args = [${JSON.stringify(mcpScriptPosix)}]`,
    `env = { GEMINI_PET_URL = ${JSON.stringify(petUrl)}, GEMINI_PET_SOURCE = "Codex" }`,
    MARKER_END
  );

  const nextToml = `${strippedToml.trimEnd()}${strippedToml.trim() ? '\n\n' : ''}${blockLines.join('\n')}\n`;
  results.push(writeFileWithBackup(configTomlPath, nextToml, dryRun));

  return { target: 'codex', status: 'installed', files: results };
}

export function installAntigravity(opts) {
  const { homeDir, integrationsDir, petUrl, uninstall, dryRun } = opts;
  const agyConfigDir = path.join(homeDir, '.gemini', 'config');
  const hooksPath = path.join(agyConfigDir, 'hooks.json');
  const mcpPath = path.join(agyConfigDir, 'mcp_config.json');

  const syncScript = quoteCmd(path.join(integrationsDir, 'gemini-pet-sync.mjs'));
  const mcpScriptPosix = toPosixPath(path.join(integrationsDir, 'gemini-pet-mcp.mjs'));
  const urlFlag = petUrl !== DEFAULT_URL ? ` --url ${petUrl}` : '';
  const hookCmd = `node ${syncScript} --hook antigravity${urlFlag}`;

  const results = [];

  // 1. ~/.gemini/config/hooks.json
  const hooksCfg = readJsonFileSafe(hooksPath);
  if (uninstall) {
    delete hooksCfg['gemini-pet-sync'];
    if (fs.existsSync(hooksPath)) {
      results.push(writeFileWithBackup(hooksPath, `${JSON.stringify(hooksCfg, null, 2)}\n`, dryRun));
    }
    if (fs.existsSync(mcpPath)) {
      const mcpCfg = readJsonFileSafe(mcpPath);
      if (mcpCfg.mcpServers?.['gemini-pet']) {
        delete mcpCfg.mcpServers['gemini-pet'];
      }
      results.push(writeFileWithBackup(mcpPath, `${JSON.stringify(mcpCfg, null, 2)}\n`, dryRun));
    }
    return { target: 'antigravity', status: 'uninstalled', files: results };
  }

  hooksCfg['gemini-pet-sync'] = {
    enabled: true,
    SessionStart: [{ type: 'command', command: hookCmd, timeout: 5 }],
    PreInvocation: [{ type: 'command', command: hookCmd, timeout: 5 }],
    PreToolUse: [
      {
        matcher: '*',
        hooks: [{ type: 'command', command: hookCmd, timeout: 5 }],
      },
    ],
    PostToolUse: [
      {
        matcher: '*',
        hooks: [{ type: 'command', command: hookCmd, timeout: 5 }],
      },
    ],
    Stop: [{ type: 'command', command: hookCmd, timeout: 5 }],
  };
  results.push(writeFileWithBackup(hooksPath, `${JSON.stringify(hooksCfg, null, 2)}\n`, dryRun));

  // 2. ~/.gemini/config/mcp_config.json
  const mcpCfg = readJsonFileSafe(mcpPath);
  mcpCfg.mcpServers = mcpCfg.mcpServers && typeof mcpCfg.mcpServers === 'object' ? mcpCfg.mcpServers : {};
  mcpCfg.mcpServers['gemini-pet'] = {
    command: 'node',
    args: [mcpScriptPosix],
    env: {
      GEMINI_PET_URL: petUrl,
      GEMINI_PET_SOURCE: 'Antigravity',
    },
  };
  results.push(writeFileWithBackup(mcpPath, `${JSON.stringify(mcpCfg, null, 2)}\n`, dryRun));

  return { target: 'antigravity', status: 'installed', files: results };
}

export function runInstaller(options = {}) {
  const targetsRaw = options.targets || ['all'];
  const targets = targetsRaw.includes('all')
    ? [...VALID_TARGETS]
    : targetsRaw.filter((t) => VALID_TARGETS.includes(t));
  const ctx = {
    homeDir: options.homeDir || os.homedir(),
    integrationsDir: options.integrationsDir || __dirname,
    petUrl: (options.petUrl || DEFAULT_URL).replace(/\/+$/, ''),
    uninstall: Boolean(options.uninstall),
    dryRun: Boolean(options.dryRun),
  };

  const installers = {
    opencode: installOpenCode,
    claude: installClaudeCode,
    codex: installCodex,
    antigravity: installAntigravity,
  };

  return targets.map((t) => installers[t](ctx));
}

function parseArgs(argv) {
  const out = {
    targets: [],
    petUrl: process.env.GEMINI_PET_URL || DEFAULT_URL,
    uninstall: false,
    dryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => (i + 1 < argv.length ? argv[++i] : '');
    if (a === '--target' || a === '-t') {
      const list = next()
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      out.targets.push(...list);
    } else if (a === '--url' || a === '-u') {
      out.petUrl = next() || DEFAULT_URL;
    } else if (a === '--uninstall' || a === '--remove') {
      out.uninstall = true;
    } else if (a === '--dry-run') {
      out.dryRun = true;
    } else if (a === '--help' || a === '-h') {
      out.help = true;
    }
  }
  if (out.targets.length === 0) out.targets = ['all'];
  return out;
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        'Gemini Pet 外部 AI Agent 狀態連動一鍵安裝器',
        '',
        '用法：',
        '  node install-agent-sync.mjs --target <all|opencode|claude|codex|antigravity> [選項]',
        '',
        '選項：',
        '  --target, -t   指定軟體，可用逗號分隔多個（預設 all）',
        '  --url, -u      自訂 Gemini Pet 端點（預設 http://127.0.0.1:18995）',
        '  --dry-run      僅預覽會修改的檔案，不實際寫入',
        '  --uninstall    移除先前安裝的 Gemini Pet 連動設定',
      ].join('\n')
    );
    process.exit(0);
  }
  const outcomes = runInstaller(args);
  for (const item of outcomes) {
    console.log(`[${item.target}] ${item.status}`);
    for (const f of item.files) {
      console.log(`  - ${f.action}: ${f.filePath}`);
    }
  }
}
