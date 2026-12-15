# Gemini Pet · Standalone Windows Live2D Desktop Companion

**English** | [繁體中文](./README.zh-TW.md)

A standalone Windows Live2D desktop pet for **Gemini**, powered by a WebGL2 + Physics3 engine and a 50-layer high-resolution rig. Supports **no-API-key chat** (automatically reuses your local Firefox Gemini login), **headpats & multi-zone touch reactions**, **AI emotion & lip-sync replies**, **multi-language UI & persona switching** (English, Traditional Chinese, Simplified Chinese, Japanese), **autonomous gaze & idle routines**, **launch at startup**, and **real-time sync with local AI Coding Agents**.

https://github.com/user-attachments/assets/e6ca2803-23d5-4e98-8883-fbcdd7315771

---

## Quick Download & Getting Started

Download the latest build from **[GitHub Releases (Latest)](https://github.com/gfung123/gemini-desktop-pet/releases/latest)**:

1. Run **`Gemini-Pet-Setup-1.3.0.exe`** to install (or download the portable archive **`Gemini-Pet-1.3.0-win.zip`**, extract it, and launch `Gemini Pet.exe` directly).
   - > **Windows SmartScreen Notice**: Because this open-source build is not signed with a paid code-signing certificate, Windows may show "Windows protected your PC" on first launch. Click **More info → Run anyway**.
2. Double-click **Gemini** on your desktop (or click the purple chat button on her right) to open the chat & settings window.
3. Make sure your local **Firefox** browser is signed in to <https://gemini.google.com> (if not, the chat window displays a quick onboarding card—sign in and click **Re-detect** to start chatting for free).
   - Even without logging in to Firefox, cursor tracking, headpats, zone clicks, idle routines, click-through mode, and AI Agent sync all work out of the box.

---

## Multi-Language Support

Gemini Pet natively supports **English**, **繁體中文 (Traditional Chinese)**, **简体中文 (Simplified Chinese)**, and **日本語 (Japanese)**:

- Automatically detects your Windows display language on first launch.
- Switch languages anytime from **Settings → Language** or the **System Tray / Right-Click Menu**.
- Switching languages immediately updates UI labels, system tray menus, touch reaction bubbles, external AI Agent hook bubbles, TTS voice preference, and the default AI persona system prompt (custom user prompts are always preserved).

---

## Interaction Guide

| Action | Effect |
| :--- | :--- |
| **Press & rub left/right on head / cat ears** | Triggers continuous **headpat mode** (happy closed-eye smile, blush, glowing cat ears, floating hearts, and affectionate bubbles—won't accidentally drag the window even across ear gaps) |
| **Single-click head / cheeks / body** | Triggers zone-specific expressions, physics bounce, particles, and speech bubbles |
| **Double-click character** (or click purple chat button) | Opens / closes the docked **Gemini Chat & Settings** window |
| **Drag body or drag downward** | Moves the pet freely across monitors (the chat window docks and avoids screen edges automatically) |
| **Mouse wheel** / **Bottom-right resize grip** | Proportionally scales the pet |
| **`Ctrl + Left Click`** | Quickly locks / unlocks **click-through mode** so she never gets in the way of work or games |
| **Right-click character** / **System tray icon** | Switch language, toggle TTS, pick gaze mode, toggle idle routines, enable **Launch at Startup**, re-detect Firefox login, reset bounds, or quit |

---

## External AI Agent Sync (Quick Setup)

Gemini Pet ships with a zero-dependency integration kit (`integrations/`) supporting **OpenCode, Claude Code, OpenAI Codex, Google Antigravity**, and custom scripts. When your AI agent thinks, runs tools, hits an error, or finishes a task, Gemini automatically mirrors the state with live expressions, poses, source badges, and localized bubbles—and auto-returns to `idle` after a timeout (default 90s).

<img width="470" height="655" alt="Settings & Agent Sync UI" src="https://github.com/user-attachments/assets/7aeb83a7-671c-4de2-b1ce-fb8ddf69cd3f" />

### Fastest Setup (2 Steps)
1. Double-click the pet → click the gear icon (**Settings**) → scroll to **External AI Agent Sync**. Test the live states (**Listen / Think / Work / Error**), pick your tool tab, and copy the **One-Click Installer Command** (or open the bundled integrations folder).
2. Or run the zero-dependency installer directly in PowerShell (merges cleanly into existing configs with automatic `*.gemini-pet.bak` backups; supports `--dry-run` and `--uninstall`):

```powershell
# Install for all four tools, or pick opencode / claude / codex / antigravity
node "integrations\install-agent-sync.mjs" --target all
```

### Manual HTTP / CLI Control
```powershell
# PowerShell
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:18995/api/agent/state' -ContentType 'application/json' -Body '{"source":"MyAgent","state":"working","expression":"focused","bubbleText":"Building project…"}'

# Built-in CLI
node "integrations\gemini-pet-sync.mjs" --source "Codex" --state working --text "Running tests…"
```

Supported `state` values: `idle`, `listening`, `thinking`, `speaking`, `working`, `error`.  
For detailed per-tool setup, Hooks/MCP wiring, and troubleshooting, see the **[External AI Agent Sync Guide (`docs/AGENT_SYNC_GUIDE.md`)](./docs/AGENT_SYNC_GUIDE.md)**.

---

## Local Development & Packaging

```powershell
npm install
npm test
sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v
npm run dist:win
```

Build artifacts are written to `release/`:
- `Gemini-Pet-Setup-1.3.0.exe` (Windows NSIS installer)
- `Gemini-Pet-1.3.0-win.zip` (Portable zip archive)

---

## Credits & Dual Licensing

This project uses **dual licensing for character art assets and source code**:

- **Character Design Credit**: Original Gemini character design by **[ZipZipPipe](https://space.bilibili.com/4168597)** (Bilibili: <https://space.bilibili.com/4168597>).
- **Gemini Character Artwork, 50-Layer Rig Parts, Pose Kits, Avatar & Icons**: Licensed under **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)** (Attribution-NonCommercial-ShareAlike). See [`ASSETS_LICENSE.md`](./ASSETS_LICENSE.md) and [`public/characters/gemini/LICENSE.md`](./public/characters/gemini/LICENSE.md).
- **Source Code (`src/`, `electron/`, `sidecar/`, `scripts/`, `locales/`)**: Licensed under **[GNU AGPL-3.0](./LICENSE)**.
- **Upstream Acknowledgments**: The WebGL2 2.5D rendering engine, Physics3 simulation, and Win32 transparent desktop pet architecture are derived from **[Misakago/langcore-live2d-studio](https://github.com/Misakago/langcore-live2d-studio)** (GNU AGPL-3.0); chat bridging uses **[HanaokaYuzu/Gemini-API](https://github.com/HanaokaYuzu/Gemini-API)**.
