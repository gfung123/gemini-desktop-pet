# Gemini Pet External AI Agent Sync Guide

**English** | [繁體中文](./AGENT_SYNC_GUIDE.zh-TW.md)

Connect **OpenCode, Claude Code, OpenAI Codex, Google Antigravity**, or any custom script directly to **Gemini Pet** on your desktop—when your AI starts thinking, edits files, runs shell commands, hits errors, or completes a turn, Gemini reacts in real time with expressions, poses, and localized status bubbles.

> **Zero Risk & Local-Only**: All communication stays on loopback `127.0.0.1`—nothing is sent over the network or uploaded. If Gemini Pet is not running, the sync script exits silently within a few hundred milliseconds and never blocks your AI tool.

---

## Prerequisites (30 Seconds)

1. Launch **Gemini Pet** (listens on `http://127.0.0.1:18995` by default; falls back to an available port if busy—verify the live endpoint in **Settings → External AI Agent Sync**).
2. Confirm **Node.js 18+** is installed (`node -v` in PowerShell).
3. Locate your bundled `<INTEGRATIONS_DIR>` path:
   - **Installed / Portable Build**: Click the **folder icon** next to *External AI Agent Sync* in Settings (defaults to `<InstallDir>\resources\integrations`).
   - **Source Checkout**: `gemini-desktop-pet\integrations`.

---

## One-Click Installer (Recommended)

Run the zero-dependency installer `install-agent-sync.mjs` in PowerShell. It merges only Gemini Pet entries, **preserves all existing settings**, and writes automatic `*.gemini-pet.bak` backups:

```powershell
# Install all four (OpenCode + Claude Code + Codex + Antigravity)
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target all

# Or select specific tools (comma-separated)
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target opencode
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target claude
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target codex
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target antigravity
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target opencode,codex,antigravity
```

### Common Flags

| Flag | Purpose |
| :--- | :--- |
| `--dry-run` | Preview which files would be modified without writing |
| `--url http://127.0.0.1:<port>` | Specify a custom Gemini Pet loopback port |
| `--uninstall` | Cleanly remove Gemini Pet sync entries while keeping your other config intact |

### Verify Connection

```powershell
# Probe local pet API status
node "<INTEGRATIONS_DIR>\gemini-pet-sync.mjs" --probe

# Send a manual test state
node "<INTEGRATIONS_DIR>\gemini-pet-sync.mjs" --source "Test" --state working --text "Connected and ready!"
```

---

## Manual Setup Reference by Tool

### 1. OpenCode (V2 & V1 Compatible)

Supports two complementary integrations:
- **Auto Lifecycle Plugin (Recommended)**: Automatically listens to prompts, tool runs, completions, and errors with zero extra LLM tool calls.
- **MCP Server (Optional)**: Allows the AI to proactively invoke `pet_set_state` and `pet_perform` for custom expressions and speech.

#### Steps
1. **One-click install**:
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target opencode
   ```
2. **Or configure manually**:
   - Copy `integrations/opencode/gemini-pet-sync.js` to `%USERPROFILE%\.config\opencode\plugins\gemini-pet-sync\index.js`.
   - Merge into `%USERPROFILE%\.config\opencode\opencode.json` (or `opencode.jsonc`; template in `integrations/opencode/opencode.example.jsonc`):
   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [
       "<INTEGRATIONS_DIR_POSIX>/opencode/gemini-pet-sync.js"
     ],
     "mcp": {
       "servers": {
         "gemini-pet": {
           "type": "local",
           "protocol": "legacy",
           "command": ["node", "<INTEGRATIONS_DIR_POSIX>/gemini-pet-mcp.mjs"],
           "environment": {
             "GEMINI_PET_URL": "http://127.0.0.1:18995",
             "GEMINI_PET_SOURCE": "OpenCode"
           }
         }
       }
     }
   }
   ```
3. OpenCode hot-reloads automatically on save (or run `/reload` in chat).

---

### 2. Claude Code

Uses native Claude Code lifecycle hooks to sync session start, prompt submission, tool execution, failures, and turn completion.

#### Steps
1. **One-click install**:
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target claude
   ```
2. **Or configure manually**:
   - Open `%USERPROFILE%\.claude\settings.json` and merge the `hooks` block from `integrations/claude-code/settings.hooks.example.json`.
3. *(Optional)* Add the MCP server via CLI:
   ```powershell
   claude mcp add gemini-pet -- node "<INTEGRATIONS_DIR>\gemini-pet-mcp.mjs"
   ```
4. Run `/hooks` inside Claude Code to verify the loaded hooks.

---

### 3. OpenAI Codex (Codex CLI)

Supports three integration layers: **real-time lifecycle hooks** (`~/.codex/hooks.json`), **turn-complete notifications** (`notify`), and **MCP Server** (`[mcp_servers.gemini_pet]`).

#### Steps
1. **One-click install**:
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target codex
   ```
2. **Or configure manually**:
   - Append the snippet from `integrations/codex/config.example.toml` to `%USERPROFILE%\.codex\config.toml`:
     ```toml
     [features]
     hooks = true

     notify = ["node", "<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs", "--hook", "codex-notify"]

     [mcp_servers.gemini_pet]
     command = "node"
     args = ["<INTEGRATIONS_DIR_POSIX>/gemini-pet-mcp.mjs"]
     env = { GEMINI_PET_URL = "http://127.0.0.1:18995", GEMINI_PET_SOURCE = "Codex" }
     ```
   - Create or merge `%USERPROFILE%\.codex\hooks.json` (template in `integrations/codex/hooks.example.json`); hooks run with `"async": true` so they never slow down Codex.
3. Restart Codex CLI.

---

### 4. Google Antigravity (IDE / App / CLI)

Supports global Antigravity **Hooks** (`~/.gemini/config/hooks.json`) and **MCP Server** (`~/.gemini/config/mcp_config.json`).

#### Steps
1. **One-click install**:
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target antigravity
   ```
2. **Or configure manually**:
   - Hooks template: `integrations/antigravity/hooks.example.json` → `%USERPROFILE%\.gemini\config\hooks.json`.
   - MCP template: `integrations/antigravity/mcp_config.example.json` → `%USERPROFILE%\.gemini\config\mcp_config.json` (or in Antigravity IDE: sidebar `...` → **MCP Servers** → **Manage MCP Servers** → **View raw config**).
   - The hook script outputs `{"decision":"allow"}` on `PreToolUse` and `{"decision":"stop"}` on `Stop` to prevent accidental blocks or loops.
3. Run `/hooks` and `/mcp` in Antigravity CLI to verify.

---

## MCP Tools & HTTP API Reference

### MCP Tools (`integrations/gemini-pet-mcp.mjs`)

| Tool | Description |
| :--- | :--- |
| `pet_get_status` | Query current pet state, expression, source, locale, and supported lists |
| `pet_set_state` | Set `state`, `expression`, `bubbleText`, `source`, and `ttlSec` |
| `pet_perform` | Play a short expressive performance clip with optional `speech.text` lip-sync |
| `pet_reset` | Immediately interrupt active performance and reset to `idle` |

### Local HTTP API (`http://127.0.0.1:18995`)

#### `POST /api/agent/state`
```json
{
  "source": "Codex",
  "state": "working",
  "expression": "focused",
  "bubbleText": "Running unit tests…",
  "ttlSec": 90
}
```
- `state`: `idle` | `listening` | `thinking` | `speaking` | `working` | `error`
- `expression` *(optional; defaults by state)*: `default` | `happy` | `focused` | `amused` | `sleepy` | `shy` | `surprised` | `smug` | `drowsy` | `cozy` | `curious` | `panicked` | `proud`
- `source` *(optional)*: Badge label displayed on bubbles and the bottom status pill
- `bubbleText` *(optional)*: Direct status bubble text; built-in hooks also pass `bubbleKey` / `bubbleParams` so Gemini Pet renders bubbles in your active UI language
- `ttlSec` *(optional, default `90`)*: Auto-returns to `idle` after inactivity so the pet never gets stuck if an agent crashes
- `clearBubble` *(optional boolean)*: Force-clears the current bubble

#### `GET /api/agent/status`
Returns connected clients, current `locale`, `state` / `expression` / `source` / `bubbleText`, and supported state/expression lists.

#### `POST /api/agent/interrupt`
Pass `{"resetState": true}` to abort active performances and reset immediately to `idle`.

---

## Troubleshooting

- **Pet not reacting?**
  1. Open Settings and click the built-in **Test: Think / Work** buttons to verify local loopback communication.
  2. If port `18995` was already taken, re-run the installer with `--url http://127.0.0.1:<actual-port>` or set `GEMINI_PET_URL`.
- **Windows paths with spaces or non-ASCII characters?**
  - The installer automatically normalizes to forward slashes (`/`) and quotes paths to avoid JSON/TOML escaping issues.
- **Want a clean uninstall?**
  - Run `node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target all --uninstall`.
