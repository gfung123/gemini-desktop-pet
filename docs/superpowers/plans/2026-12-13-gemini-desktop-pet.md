# Gemini Desktop Pet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and package **Gemini Pet**, a standalone Windows Electron desktop pet `.exe` (NSIS installer + portable zip) featuring the 50-part Gemini Live2D character, hit-zone headpat/tap reactions, a docked glassmorphic chat window powered by a bundled Firefox-cookie Python sidecar (`gemini-webapi`), local Coding Agent status sync, and launch-at-startup.

**Architecture:** A standalone project at `C:\Users\User\Desktop\LIVE2D\gemini-desktop-pet` reuses the WebGL2 + Physics3 rendering engine and 50-part Gemini character assets from `langcore-live2d-studio`. Electron Main hosts two windows (a non-focusable transparent `PetWindow` with Win32 pixel-accurate passthrough and a focusable auto-docked `ChatWindow`), a loopback-only HTTP/WebSocket bridge (`localServer.cjs`) for static hosting, chat proxying, and Agent Driver state sync, and a bundled PyInstaller `--onedir` Python sidecar (`sidecar/`) that reads Firefox `cookies.sqlite` via read-only temp copies and maintains a `gemini-webapi` `ChatSession`.

**Tech Stack:** Electron 35, React 19, TypeScript 5.9, Vite 6, Tailwind CSS 4, WebGL2, `koffi`, `ws`, `pinyin-pro`, `electron-builder`, Python 3.14, FastAPI, Uvicorn, `gemini-webapi`, PyInstaller (`--onedir`), `node:test`, `pytest`.

**Spec:** `gemini-desktop-pet/docs/superpowers/specs/2026-12-13-gemini-desktop-pet-design.md`

## Global Constraints

- **Do not modify** any files in `langcore-live2d-studio/` or `langcore-live2d-studio-pack/`; copy required engine and asset files into `gemini-desktop-pet/`.
- **Gemini character only**: omit Studio editor panels, other characters, and the 36 MB MediaPipe bundle.
- **Loopback-only security**: Electron local server and Python sidecar must bind strictly to `127.0.0.1`; sidecar endpoints require a per-launch random `Bearer` token.
- **Non-blocking startup**: Pet window must render and respond to touch/cursor immediately even when Firefox is absent, unauthenticated, or the sidecar is still initializing.
- **PyInstaller `--onedir` only**: never use `--onefile`; exclude `PIL`, `numpy`, `browser_cookie3`, `tkinter`, and `pytest` from the sidecar bundle.
- **Windows distribution**: package with `electron-builder` into NSIS `Gemini-Pet-Setup-<version>.exe` and portable `.zip` under `release/`.

## Review Focus

1. **Missing, locked, or MS Store Firefox profiles** — Sidecar must search both standard `%APPDATA%\Mozilla\Firefox\Profiles` and Microsoft Store `%LOCALAPPDATA%\Packages\Mozilla.Firefox_*\LocalCache\Roaming\Mozilla\Firefox\Profiles`, copy `cookies.sqlite` + `-wal`/`-shm` safely, and return structured `ready: false` without crashing startup when Firefox is absent or logged out.
2. **Expired Firefox cookies mid-session** — When `gemini_webapi` fails with an auth/cookie error during chat, sidecar must reload Firefox cookies once and retry; if still unauthenticated, return HTTP `401` with `error_code: "auth_required"` so the UI displays the login guide.
3. **Orphan `gemini-sidecar.exe` processes on quit** — `sidecarManager.cjs` must tear down the spawned process tree on Windows (`taskkill /PID <pid> /T /F` fallback after graceful termination) so quitting leaves zero stray sidecar processes.
4. **Headpat vs. window drag & multi-monitor chat docking** — Horizontal back-and-forth motion in the `head` zone must trigger continuous headpat without dragging the window, while straight drag moves the window; docking `ChatWindow` near a monitor edge (including negative-X left monitors) must flip sides and stay clamped inside `workArea`.
5. **Malformed emotion tags & port `18995` conflict** — Missing, unknown, or whitespace-padded `[emotion:...]` tags must cleanly fall back to `'default'` without leaking raw brackets or losing reply text; if port `18995` is occupied, `localServer.cjs` must fall back to an ephemeral port `0` instead of throwing.

---

### Task 1: Project Scaffold, Reused Live2D Engine & Gemini Assets

**Files:**
- Create: `gemini-desktop-pet/package.json`
- Create: `gemini-desktop-pet/tsconfig.json`
- Create: `gemini-desktop-pet/config/vite.config.ts`
- Create: `gemini-desktop-pet/index.html`
- Create: `gemini-desktop-pet/src/index.css`
- Create: `gemini-desktop-pet/scripts/generate-icon.mjs`
- Create: `gemini-desktop-pet/public/characters/gemini/**` (copied from `langcore-live2d-studio/public/characters/gemini/`)
- Create: `gemini-desktop-pet/src/engine/**`, `gemini-desktop-pet/src/types/**`, `gemini-desktop-pet/src/characters/**` (copied minimal subset from `langcore-live2d-studio/src/`)
- Test: `gemini-desktop-pet/tests/assetsAndIcon.test.mjs`

**Interfaces:**
- Consumes: `langcore-live2d-studio/public/characters/gemini/*`, `langcore-live2d-studio/src/engine/{bezierWarp,physics,webglRenderer,eyeLayerOpacity,eyeGazeConfig,bangsPassPlan,viseme,audioLipSync,speech,agentTimeline,agentDriver}.ts`, `langcore-live2d-studio/src/types/{live2d,agentDriver,petBridge}.ts`, `langcore-live2d-studio/src/characters/{types,parseRig}.ts`, `langcore-live2d-studio/src/characters/gemini/pack.json`
- Produces: Working `gemini-desktop-pet/` Node/Vite/TypeScript/Electron workspace with `build/icon.ico`, `public/tray-icon.png`, and `src/characters/geminiPack.ts` exporting `GEMINI_PACK: CharacterPack`.

- [ ] **Step 1: Initialize `gemini-desktop-pet` directory and copy minimal Live2D engine + Gemini assets**

Create `gemini-desktop-pet/` with `git init -b main` and `.gitignore` (ignoring `node_modules/`, `dist/`, `release/`, `sidecar/.venv/`, `sidecar/build/`, `sidecar/dist/`, `*.pyc`, `__pycache__/`). Copy the 50 Gemini parts + `rig.json` + `avatar.png` + `LICENSE.md` into `public/characters/gemini/` and copy only the listed engine/types/character files (excluding `faceTracker.ts`, `holoCard*`, `iphoneTracker.ts`, `gyroTracker.ts`, and other characters). Create `src/characters/geminiPack.ts` loading `pack.json` and exporting `GEMINI_PACK`.

- [ ] **Step 2: Create `package.json`, `tsconfig.json`, `config/vite.config.ts`, `index.html`, and `src/index.css`**

Configure `package.json` with:
- `main`: `electron/main.cjs`
- Dependencies: `react`, `react-dom`, `lucide-react`, `pinyin-pro`, `koffi`, `ws`
- DevDependencies: `electron` (`^35.1.5`), `electron-builder` (`^26.0.12`), `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `@types/react`, `@types/react-dom`, `@types/node`, `@types/ws`, `pngjs`
- Scripts: `dev:web`, `build:web`, `build:icon`, `build:sidecar`, `start:electron`, `test`, `dist:win`

Run `npm install` inside `gemini-desktop-pet/` and verify `node -e "console.log(require('electron'))"` prints a valid existing `electron.exe` path.

- [ ] **Step 3: Write the failing test for Gemini rig integrity and icon generation**

Create `gemini-desktop-pet/tests/assetsAndIcon.test.mjs` asserting:
- `public/characters/gemini/rig.json` parses via `parseRigManifest` with exactly `50` parts and every `src` file exists on disk.
- `build/icon.ico` exists, starts with ICO header bytes `0x00 0x00 0x01 0x00`, and `public/tray-icon.png` starts with PNG signature `89 50 4E 47`.

- [ ] **Step 4: Run test to verify it fails**

Run: `node --test tests/assetsAndIcon.test.mjs` (in `gemini-desktop-pet/`)
Expected: FAIL with missing `build/icon.ico` / `public/tray-icon.png`.

- [ ] **Step 5: Implement `scripts/generate-icon.mjs` and generate icons**

Write `scripts/generate-icon.mjs` using `pngjs` to center-crop `public/characters/gemini/avatar.png` into square PNG frames (`32x32` for `public/tray-icon.png`, and `256x256` + `48x48` + `32x32` PNG-encoded ICO images written into `build/icon.ico`). Run `npm run build:icon`.

- [ ] **Step 6: Run test to verify it passes and commit**

Run: `node --test tests/assetsAndIcon.test.mjs`
Expected: PASS (2/2 tests pass).
Commit: `git add -A && git commit -m "chore: scaffold gemini-desktop-pet with engine, assets, and icons"`

---

### Task 2: Slim Python Sidecar (Firefox Cookie Reader + Emotion Protocol + FastAPI Chat Service)

**Files:**
- Create: `gemini-desktop-pet/sidecar/requirements.txt`
- Create: `gemini-desktop-pet/sidecar/requirements-dev.txt`
- Create: `gemini-desktop-pet/sidecar/cookies.py`
- Create: `gemini-desktop-pet/sidecar/emotion.py`
- Create: `gemini-desktop-pet/sidecar/chat_backend.py`
- Create: `gemini-desktop-pet/sidecar/app.py`
- Create: `gemini-desktop-pet/sidecar/run_sidecar.py`
- Create: `gemini-desktop-pet/sidecar/tests/test_sidecar.py`

**Interfaces:**
- Consumes: Local Firefox `cookies.sqlite` (standard + MS Store paths), `gemini-webapi` `GeminiClient` / `ChatSession`
- Produces: Loopback HTTP service (`127.0.0.1:<port>`, `Authorization: Bearer <token>`):
  - `GET /health` → `{ status: "ok", ready: bool, cookie_source: str|null, error_code: "missing_firefox"|"not_logged_in"|"init_failed"|null, error: str|null, model: str }`
  - `POST /reload-cookies` → same shape as `/health`
  - `POST /chat` with `{ message: str, system_prompt?: str }` → `{ reply: str, emotion: EmotionId, raw_reply: str, session_turns: int }` (or `401` with `{ error_code: "auth_required", detail: str }` when not logged in / expired after retry)
  - `POST /reset` → `{ ok: true }`

- [ ] **Step 1: Create dedicated slim Python virtualenv (`sidecar/.venv`)**

Create `sidecar/requirements.txt` (`gemini-webapi>=2.1.0`, `fastapi>=0.115.0`, `uvicorn>=0.30.0`, `pydantic>=2.12.5`) and `sidecar/requirements-dev.txt` (`pyinstaller>=6.10.0`, `pytest>=8.0.0`, `httpx>=0.27.0`). Create `sidecar/.venv` using Python 3.14 (`C:\Users\User\AppData\Local\Python\pythoncore-3.14-64\python.exe -m venv sidecar/.venv`) and install both requirement files. Verify `pillow`, `numpy`, and `browser-cookie3` are NOT installed in `sidecar/.venv`.

- [ ] **Step 2: Write failing tests in `sidecar/tests/test_sidecar.py`**

Write pytest cases covering:
1. `test_parse_emotion_tag_valid_and_fallback` — parses `[emotion:happy] 你好！`, whitespace/case variants `[EMOTION: Shy] 嗚...`, unknown tag `[emotion:angry] 哼` → `'default'`, missing tag → `'default'`, fenced tag ```` ```
[emotion:surprised] 哇！
``` ```` → clean text without leaking raw tag (pins Review Focus #5).
2. `test_find_firefox_cookies_standard_and_msstore` — builds temporary SQLite `moz_cookies` DBs in mocked `%APPDATA%` and MS Store `%LOCALAPPDATA%\Packages\Mozilla.Firefox_test\LocalCache\Roaming\Mozilla\Firefox\Profiles`, verifies newest valid `__Secure-1PSID` + `__Secure-1PSIDTS` wins and expired cookies are skipped; returns structured `missing_firefox` / `not_logged_in` when absent (pins Review Focus #1).
3. `test_sidecar_auth_middleware_rejects_missing_or_wrong_token` — `GET /health` and `POST /chat` return `401` without valid Bearer token.
4. `test_sidecar_chat_multi_turn_and_auto_reload_on_expiry` — with mocked `GeminiClient`, verifies first turn prepends `system_prompt`, second turn reuses `ChatSession`, and when `send_message` raises an auth/cookie error once, backend reloads cookies and retries once; if retry also fails, returns `401` with `error_code == "auth_required"` (pins Review Focus #2).
5. `test_sidecar_startup_never_crashes_when_cookies_missing` — `GET /health` returns `200` with `ready: false` and `error_code: "not_logged_in"`.

- [ ] **Step 3: Run pytest to verify tests fail**

Run: `sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v`
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 4: Implement `sidecar/cookies.py`, `sidecar/emotion.py`, `sidecar/chat_backend.py`, `sidecar/app.py`, and `sidecar/run_sidecar.py`**

- `cookies.py`: stdlib `sqlite3` read-only temp copy of `cookies.sqlite` (+ `-wal`/`-shm`), scans both standard and MS Store Firefox profile roots, disables redundant `gemini_webapi` browser scanning.
- `emotion.py`: exports `VALID_EMOTIONS = {"default", "happy", "focused", "amused", "sleepy", "shy", "surprised", "smug"}` and `parse_emotion_reply(raw: str) -> tuple[str, str]`.
- `chat_backend.py`: `GeminiChatBackend` with `asyncio.Lock`, non-blocking `init()`, `reload()`, `reset()`, `chat(message, system_prompt)` using `client.start_chat()`, automatic single cookie-reload retry on auth failure.
- `app.py` + `run_sidecar.py`: FastAPI app enforcing `Authorization: Bearer <SIDECAR_TOKEN>`, running `uvicorn` on `127.0.0.1` with `--port` arg.

- [ ] **Step 5: Run pytest and verify live Firefox cookie detection on this machine**

Run: `sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v`
Expected: PASS (all 5 tests pass).
Run quick smoke check: `sidecar\.venv\Scripts\python.exe -c "from sidecar.cookies import load_firefox_cookies; b = load_firefox_cookies(); print('found:', bool(b), b.source if b else None)"`
Expected: prints `found: True` with profile name (or clear diagnostic if Firefox not logged in).
Commit: `git add sidecar/ && git commit -m "feat(sidecar): add slim Firefox-cookie Gemini chat service with tests"`

---

### Task 3: Pure Interaction Logic (Hit Zones, Headpat/Tap/Drag State Machine, Emotion Protocol & Chat Docking)

**Files:**
- Create: `gemini-desktop-pet/src/pet/hitZones.ts`
- Create: `gemini-desktop-pet/src/pet/emotionProtocol.ts`
- Create: `gemini-desktop-pet/src/pet/petSettings.ts`
- Create: `gemini-desktop-pet/electron/petBounds.cjs`
- Create: `gemini-desktop-pet/electron/petInput.cjs`
- Test: `gemini-desktop-pet/tests/interactionLogic.test.mjs`

**Interfaces:**
- Consumes: `ParsedRigManifest` (`src/characters/types.ts`), `ExpressionPreset` IDs (`src/types/live2d.ts`)
- Produces:
  - `classifyPetZone(clientX, clientY, rect, rig, renderZoom, panY): 'head' | 'cheek' | 'body'`
  - `createPetGestureController()` → `{ onDown(x, y, zone, nowMs), onMove(x, y, nowMs), onUp(nowMs) }` emitting actions: `{ type: 'none' } | { type: 'start-drag' } | { type: 'drag-move' } | { type: 'end-drag' } | { type: 'headpat'; intensity: number; dx: number } | { type: 'headpat-end' } | { type: 'tap'; zone: PetHitZone } | { type: 'double-tap'; zone: PetHitZone }`
  - `getZoneReaction(zone, kind: 'tap' | 'headpat', index: number): { expressionId: EmotionId; line: string; particle: 'heart' | 'star' | 'sparkle'; impulseX: number; impulseY: number }`
  - `parseEmotionTag(raw: string): { emotion: EmotionId; text: string }` and `DEFAULT_SYSTEM_PROMPT: string`
  - `computeChatDockBounds(petBounds, chatSize, displays, primaryWorkArea): { x, y, width, height, side: 'left' | 'right' }` in `electron/petBounds.cjs`

- [ ] **Step 1: Write failing tests in `tests/interactionLogic.test.mjs`**

Cover:
1. `classifyPetZone` accurately maps Gemini's `headPivot` (`[432, 436]`), `eyeLCenter`/`eyeRCenter`, `mouthCenter`, and lower torso to `'head'`, `'cheek'`, and `'body'`.
2. `createPetGestureController`:
   - Quick click (`< 280ms`, `< 6px`) emits `'tap'`; two clicks within `320ms` emit `'double-tap'`.
   - Horizontal rubbing in `'head'` zone (`>= 28px` travel + direction reversal, vertical drift `< 32px`) emits `'headpat'` and NEVER emits `'start-drag'` (pins Review Focus #4).
   - Straight downward drag in `'head'` zone (`dy >= 14px`) or any `>= 6px` drag in `'body'` emits `'start-drag'`.
3. `parseEmotionTag` handles `[emotion:shy] 嗚...`, unknown tags, missing tags, and fenced output cleanly (pins Review Focus #5).
4. `computeChatDockBounds` places Chat to the left when Pet is near the right edge, flips to the right when Pet is near the left edge, and stays clamped inside a negative-X secondary monitor's `workArea` (pins Review Focus #4).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/interactionLogic.test.mjs`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `hitZones.ts`, `emotionProtocol.ts`, `petSettings.ts`, `electron/petBounds.cjs`, and `electron/petInput.cjs`**

Copy `petInput.cjs` and base `petBounds.cjs` from `langcore-live2d-studio/electron/`, then add `computeChatDockBounds` to `electron/petBounds.cjs`. Implement the three TS modules under `src/pet/`.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `node --test tests/interactionLogic.test.mjs`
Expected: PASS.
Commit: `git add src/pet/ electron/petBounds.cjs electron/petInput.cjs tests/interactionLogic.test.mjs && git commit -m "feat(pet): add hit-zone gesture engine, emotion protocol, and chat dock math"`

---

### Task 4: Electron Local Server, Sidecar Lifecycle Manager & Settings Store

**Files:**
- Create: `gemini-desktop-pet/electron/settingsStore.cjs`
- Create: `gemini-desktop-pet/electron/sidecarManager.cjs`
- Create: `gemini-desktop-pet/electron/localServer.cjs`
- Test: `gemini-desktop-pet/tests/localServerAndSidecar.test.mjs`

**Interfaces:**
- Consumes: Sidecar HTTP endpoints (`/health`, `/reload-cookies`, `/chat`, `/reset`), `ws` WebSocketServer
- Produces:
  - `createSettingsStore(filePath)` → `{ load(), save(patch) }`
  - `createSidecarManager({ command, args, env, logger })` → `{ start(), stop(), getStatus(), reloadCookies(), sendChat(message, systemPrompt), resetChat() }` (guarantees Windows process-tree cleanup via `taskkill /PID <pid> /T /F` fallback)
  - `createLocalServer({ distDir, preferredPort, sidecarClient, onPetEvent })` → `{ start(): Promise<{ port, origin }>, stop(): Promise<void>, broadcastPetEvent(ev) }` serving:
    - Static files from `distDir` (`GET /*`)
    - `GET /api/chat/status`, `POST /api/chat/reload-cookies`, `POST /api/chat/send`, `POST /api/chat/reset`
    - `GET /api/agent/status`, `POST /api/agent/state`, `POST /api/agent/perform`, `POST /api/agent/interrupt`, and WS `/ws/agent-driver?role=pet`

- [ ] **Step 1: Write failing tests in `tests/localServerAndSidecar.test.mjs`**

Cover:
1. `localServer` falls back cleanly to an ephemeral port when `preferredPort` is already occupied by another TCP listener (pins Review Focus #5).
2. `POST /api/chat/send` proxies to a mock sidecar, injects the Bearer token, triggers `onPetEvent` with `thinking` → `speaking` + `emotion` + `reply`, and propagates `401 auth_required` cleanly.
3. `POST /api/agent/state` relays `state`, `expression`, and optional `bubbleText` over `/ws/agent-driver?role=pet` to connected WebSocket clients; rejects non-loopback `Host`/`Origin` headers with `403`.
4. `sidecarManager` spawns a lightweight Node mock HTTP child process, confirms `/health` readiness, and after `stop()` confirms the child PID is no longer alive (pins Review Focus #3).
5. `settingsStore` persists and merges partial patches cleanly with defaults.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/localServerAndSidecar.test.mjs`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `settingsStore.cjs`, `sidecarManager.cjs`, and `localServer.cjs`**

Ensure `localServer.cjs` binds strictly to `127.0.0.1`, validates loopback `Host`/`Origin`, handles `EADDRINUSE` by rebinding on port `0`, and serves `.html/.js/.css/.json/.png/.webp/.ico` with proper MIME types.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `node --test tests/localServerAndSidecar.test.mjs`
Expected: PASS.
Commit: `git add electron/settingsStore.cjs electron/sidecarManager.cjs electron/localServer.cjs tests/localServerAndSidecar.test.mjs && git commit -m "feat(electron): add local bridge server, sidecar manager, and settings store"`

---

### Task 5: Pet Window & Docked Companion Chat/Settings UI

**Files:**
- Create: `gemini-desktop-pet/src/types/companionApi.ts`
- Create: `gemini-desktop-pet/src/components/PetWindow.tsx`
- Create: `gemini-desktop-pet/src/components/ChatWindow.tsx`
- Create: `gemini-desktop-pet/src/main.tsx`

**Interfaces:**
- Consumes: `Live2DWebGLRenderer`, `Live2DPhysicsEngine`, `SpeechEngine`, `AgentDriverEngine`, `GEMINI_PACK`, `src/pet/{hitZones,emotionProtocol,petSettings}`, `window.petAPI` & `window.companionAPI` (Task 6)
- Produces: Complete Vite frontend bundle (`npm run build:web` → `dist/`) supporting `?view=pet` and `?view=chat`.

- [ ] **Step 1: Define `src/types/companionApi.ts` IPC contract**

Declare `PetWindowAPI` (passthrough, drag, resize, wheelZoom, showContextMenu, toggleChat, notifyUserInteraction, onCursorTick, onMainAction, onPetEvent) and `CompanionWindowAPI` (closeChat, getSettings, updateSettings, getChatStatus, reloadCookies, sendChat, resetChat, openExternalUrl, onStatusChanged, onSettingsChanged).

- [ ] **Step 2: Implement `src/components/PetWindow.tsx`**

Build the standalone Gemini pet stage:
- Loads `GEMINI_PACK` directly into `Live2DWebGLRenderer` + `Live2DPhysicsEngine` (no character switcher or webcam).
- Integrates `createPetGestureController()` + `classifyPetZone()` on pointer events so headpats rub smoothly with heart particles, blush/smile expression, and physics impulse; taps trigger zone reactions; double-tap toggles Chat; drags move the window; `Ctrl + Left Click` toggles click-through lock.
- Renders a non-interactive glassmorphic speech/status bubble above Gemini (auto-hides after reading time) and subtle hover quick pills (Chat icon + Lock icon) that respect pixel-accurate passthrough.
- Connects `AgentDriverEngine` to `/ws/agent-driver?role=pet` and listens to `onPetEvent` (from Chat/Agent) to drive thinking motion, emotion expressions, `SpeechEngine` AIUEO viseme lip-sync (plus optional Web Speech TTS when enabled).

- [ ] **Step 3: Implement `src/components/ChatWindow.tsx` and `src/main.tsx`**

Build the frameless translucent companion panel (`340×460` default, dark frosted glass matching Gemini's purple-indigo palette):
- Top bar (`-webkit-app-region: drag`) with Gemini avatar, Firefox login status dot (green = 已連線 / amber = 偵測中 / red = 未登入 Firefox), Settings gear toggle, New Chat button, and Close button.
- When unauthenticated (`ready === false`): friendly onboarding card explaining 「只要在 Firefox 登入 Gemini 即可免費對話」, with one-click 「開啟 gemini.google.com」 and 「重新偵測登入」 buttons.
- Chat view: multi-turn message list, typing indicator while Gemini thinks, auto-expanding input box (`Enter` send, `Shift+Enter` newline).
- Settings view: Launch at Startup switch, Web Speech TTS switch + rate slider + voice selector, System Prompt editor + Reset Default button, local Agent Driver endpoint (`http://127.0.0.1:<port>/api/agent/state`) display with Copy button.
- Wire `src/main.tsx` to render `<ChatWindow />` when `?view=chat`, else `<PetWindow />` (adding `pet-transparent-mode` body class for transparent canvas).

- [ ] **Step 4: Type-check and build frontend**

Run: `npm run build:web` (in `gemini-desktop-pet/`)
Expected: `tsc --noEmit` exits 0 and `vite build` produces `dist/index.html` + `dist/characters/gemini/rig.json` with 0 errors.
Commit: `git add src/ && git commit -m "feat(ui): implement Gemini PetWindow interactions and docked ChatWindow"`

---

### Task 6: Electron Main Process, Preload & Dual-Window Orchestration

**Files:**
- Create: `gemini-desktop-pet/electron/preload.cjs`
- Create: `gemini-desktop-pet/electron/main.cjs`

**Interfaces:**
- Consumes: `electron/{petBounds,petInput,settingsStore,sidecarManager,localServer}.cjs`, `dist/` (or `PET_DEV_URL` in dev mode)
- Produces: Runnable Electron desktop app (`npm run start:electron`) with single-instance lock, PetWindow + auto-docked ChatWindow, system tray with Launch-at-Startup (`app.setLoginItemSettings`), and IPC wiring.

- [ ] **Step 1: Implement `electron/preload.cjs`**

Expose `window.petAPI` and `window.companionAPI` via `contextBridge.exposeInMainWorld` matching `src/types/companionApi.ts`.

- [ ] **Step 2: Implement `electron/main.cjs`**

- Enforce `app.requestSingleInstanceLock()` (second launch shows Pet + Chat).
- Load `settingsStore`, start `localServer` (preferring port `18995`), and kick off `sidecarManager.start()` asynchronously in background (never blocking Pet window creation).
- Create `petWin` (`transparent: true`, `frame: false`, `focusable: false`, `alwaysOnTop: true` at `'screen-saver'`, `skipTaskbar: true`, Win32 `applyWin32FramelessFix` + `koffi` cursor/Ctrl polling) and `chatWin` (`transparent: true`, `frame: false`, `focusable: true`, `alwaysOnTop: true`, `skipTaskbar: true`, initially hidden, positioned via `computeChatDockBounds`).
- Re-dock `chatWin` whenever `petWin` moves, resizes, or resets bounds.
- Wire Tray & Pet context menu: 打開對話視窗, 隱藏/顯示桌寵, 語音朗讀開關, 滑鼠穿透 (Ctrl+左鍵), 開機自動啟動 (`app.setLoginItemSettings({ openAtLogin })`), 重新偵測 Firefox 登入, 重置位置與大小, 結束 Gemini Pet.
- Ensure `before-quit` awaits `sidecarManager.stop()` and `localServer.stop()`, and disposes `platformInput` + `tray`.

- [ ] **Step 3: Smoke test Electron app locally against built `dist/` and Python sidecar**

Run `npm run build:web` then launch `electron/main.cjs` briefly in a verification script to confirm:
- Local HTTP server responds `200` on `/` and `/api/chat/status` and `/api/agent/status`
- Sidecar starts and reports status cleanly
- Clean quit terminates `gemini-sidecar` with 0 orphan processes

Commit: `git add electron/main.cjs electron/preload.cjs && git commit -m "feat(electron): wire main process, tray, auto-start, and dual windows"`

---

### Task 7: PyInstaller `--onedir` Sidecar Build & Windows `.exe` Packaging (`electron-builder`)

**Files:**
- Create: `gemini-desktop-pet/sidecar/build_sidecar.py`
- Create: `gemini-desktop-pet/electron-builder.yml`
- Create: `gemini-desktop-pet/README.md`

**Interfaces:**
- Consumes: `sidecar/` + `sidecar/.venv`, `dist/`, `electron/`, `build/icon.ico`
- Produces:
  - `gemini-desktop-pet/sidecar/dist/gemini-sidecar/gemini-sidecar.exe` (`--onedir` bundle)
  - `gemini-desktop-pet/release/Gemini-Pet-Setup-1.0.0.exe` (NSIS Windows installer)
  - `gemini-desktop-pet/release/Gemini-Pet-1.0.0-win.zip` (portable archive)

- [ ] **Step 1: Write `sidecar/build_sidecar.py` and build `--onedir` sidecar**

Configure PyInstaller with `--onedir`, `--noconsole`, `--name gemini-sidecar`, `--collect-all curl_cffi`, `--collect-submodules gemini_webapi`, `--collect-submodules uvicorn`, `--exclude-module PIL --exclude-module numpy --exclude-module tkinter --exclude-module pytest --exclude-module browser_cookie3`. Run `npm run build:sidecar` and verify `sidecar/dist/gemini-sidecar/gemini-sidecar.exe` boots on an ephemeral port, answers `/health`, and shuts down cleanly.

- [ ] **Step 2: Create `electron-builder.yml` and user `README.md`**

Configure `electron-builder.yml` with:
- `appId: com.gfung612.gemini-pet`, `productName: Gemini Pet`
- `files`: `dist/**/*`, `electron/**/*`, `package.json`, `node_modules/**/*` (excluding `sidecar/**`, `tests/**`, `docs/**`)
- `asarUnpack`: `node_modules/koffi/**/*`
- `extraResources`: `{ from: "sidecar/dist/gemini-sidecar", to: "sidecar" }`
- `win`: `icon: build/icon.ico`, `target: [nsis, zip]`
- `nsis`: `oneClick: false`, `allowToChangeInstallationDirectory: true`, `createDesktopShortcut: true`, `createStartMenuShortcut: true`, `artifactName: Gemini-Pet-Setup-${version}.${ext}`

Write `README.md` with clear Traditional Chinese usage guide (Firefox login requirement, Windows SmartScreen note, gestures, tray menu, and local Agent Driver API usage).

- [ ] **Step 3: Run full test suite and build Windows installer + portable zip**

Run:
1. `sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v` → PASS
2. `npm test` → PASS
3. `npm run build:web` → PASS
4. `npm run dist:win` → produces `release/Gemini-Pet-Setup-1.0.0.exe` and `release/Gemini-Pet-1.0.0-win.zip`

- [ ] **Step 4: End-to-end verification of unpacked packaged binary (`release/win-unpacked/Gemini Pet.exe`)**

Launch `release/win-unpacked/Gemini Pet.exe` in a controlled verification script, confirm:
- Process starts without crash, `http://127.0.0.1:18995/api/chat/status` and `/api/agent/status` return `HTTP 200`
- Sidecar (`gemini-sidecar.exe`) initializes and detects local Firefox Gemini cookies (if signed in)
- Graceful shutdown exits both `Gemini Pet.exe` and `gemini-sidecar.exe` with zero orphan processes left in `Get-Process`
- Record final file sizes of `Gemini-Pet-Setup-1.0.0.exe` and `Gemini-Pet-1.0.0-win.zip`.

Commit: `git add sidecar/build_sidecar.py electron-builder.yml README.md && git commit -m "build: package Gemini Pet Windows NSIS installer and portable zip"`
