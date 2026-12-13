# Gemini Desktop Pet — Design Specification

**Date:** 2026-12-13  
**Project Root:** `C:\Users\User\Desktop\LIVE2D\gemini-desktop-pet`  
**Status:** Approved

## 1. Intent & Goals

Build a standalone, distributable Windows desktop pet application (**Gemini Pet**) featuring the **Gemini** Live2D character (`50` HD parts from `langcore-live2d-studio`), packaged as a Windows `.exe` installer and portable zip.

End users should be able to install or unzip and run the app with **zero API key setup and zero separate Python installation**: as long as they are signed into `https://gemini.google.com` in Firefox on their computer, they can chat directly with Gemini on their desktop, pet/tap her for live reactions, sync external Coding Agent states, and enable launch-at-startup.

## 2. Non-Goals & Constraints

- **Do not modify** `langcore-live2d-studio/` or `langcore-live2d-studio-pack/`.
- **No Studio editor UI** (no parameter sliders, layer breakdown, multi-character stage, or holo-card mode).
- **No MediaPipe webcam bundle** (~36 MB omitted to keep installer size compact).
- **Localhost-only security**: all internal HTTP/WS servers bind strictly to `127.0.0.1`; Python sidecar requires a per-launch random Bearer token.
- **Non-blocking startup**: Pet window renders and reacts to touch/cursor immediately even if Firefox is missing, not signed in, or sidecar is still initializing.
- **Windows packaging**: Electron + PyInstaller `--onedir` sidecar (no `--onefile` self-extracting stub, to reduce startup latency and antivirus false positives), packaged with `electron-builder` into NSIS `Gemini-Pet-Setup-<version>.exe` and portable `.zip`.

## 3. Selected Approach (Approach 3: Bundled Electron + Slim Python Sidecar)

### Approaches Considered
1. **Native chat bubble + switchable backend (API key / external bridge)**: Cleanest packaging, but requires friends to obtain a Google AI Studio API key.
2. **Embedded `gemini.google.com` BrowserWindow**: No API key needed, but Google frequently blocks Electron login and DOM scraping breaks on UI changes.
3. **Bundled Electron + slim PyInstaller `--onedir` Python sidecar (Selected)**: Zero API key for anyone logged into Gemini in Firefox; reads Firefox `cookies.sqlite` via read-only temp copy (no `browser-cookie3`, `pillow`, or `numpy`); keeps full native glassmorphic chat UI and expression/lip-sync control.

## 4. Architecture

```text
Gemini Pet (Windows Electron App)
├── Window 1: Pet Window (/?view=pet)
│   ├── Transparent, frameless, focusable: false, alwaysOnTop: screen-saver, skipTaskbar: true
│   ├── WebGL2 + Physics3 renderer (Gemini 50-part rig only)
│   ├── Pixel-accurate passthrough (Win32 koffi) + Ctrl+LeftClick lock
│   ├── Hit-zone gesture engine (headpat, head/cheek/body tap, double-tap chat, drag)
│   └── Non-interactive speech/status bubble + floating heart/star particles + hover quick buttons
├── Window 2: Companion Chat & Settings Window (/?view=chat)
│   ├── Frameless translucent rounded window (focusable: true, alwaysOnTop: true)
│   ├── Auto-docks beside Pet window (left/right flip within display workArea)
│   ├── Chat view: Firefox login status dot, onboarding card when unauthenticated, multi-turn history, input box
│   └── Settings view: Launch on startup, Web Speech TTS toggle/rate/voice, custom system prompt, local Agent Driver port info
├── Electron Main Local Server (127.0.0.1:18995, fallback to ephemeral port if busy)
│   ├── Serves static dist/ assets
│   ├── Proxies /api/chat/* to Python Sidecar (injecting per-launch Bearer token)
│   └── Hosts /api/agent/* + /ws/agent-driver (idle/listening/thinking/speaking/working/error + optional bubble text)
└── Bundled Python Sidecar (resources/sidecar/gemini-sidecar.exe, --onedir)
    ├── stdlib sqlite3 Firefox cookie reader (standard + MS Store Firefox profiles)
    ├── gemini-webapi ChatSession (multi-turn context + reset + auto cookie reload on auth expiry)
    └── Emotion tag parser ([emotion:happy|shy|surprised|focused|amused|sleepy|smug|default])
```

## 5. Key Interaction & UX Specifications

- **Gesture disambiguation**:
  - `head` zone: horizontal back-and-forth movement (`>= 28px` travel with `>= 1` direction reversal, vertical drift `< 32px`) triggers continuous **headpat** (never drags window); downward/straight drag promotes to window drag.
  - `cheek` / `body` zones: movement `>= 6px` promotes to window drag.
  - Release within `280ms` and `< 6px` travel triggers zone **tap**; two taps within `320ms` toggle the Chat window.
- **Zone reactions**:
  - `head` tap/pat: `happy` / `shy` smile eyes, blush, cat-ear glow boost, head follow-sway, floating heart particles, cute Traditional Chinese line.
  - `cheek` tap: `shy` pout/blush, subtle head turn, playful reaction line.
  - `body` tap: `surprised` starry eyes, tail/body bounce impulse, reaction line.
- **AI Persona & Emotion Protocol**:
  - Default persona: friendly Traditional Chinese starlight cat-girl companion "Gemini" with short, natural desktop-friendly replies.
  - System prompt instructs replies to start with `[emotion:<id>]`; parser strips the tag before display and triggers matching Live2D expression + AIUEO viseme lip-sync (plus optional Web Speech API TTS).
- **System Tray**:
  - Show/Hide Pet, Open Chat Window, Toggle Click-Through Lock (`Ctrl + Left Click`), Toggle Speech TTS, Launch at Startup (`app.setLoginItemSettings`), Reload Firefox Login, Reset Position & Size, Quit.

## 6. Verification Gates

- Python unit tests (`pytest`) for Firefox cookie extraction, emotion tag parsing, and sidecar HTTP endpoints (mocked `GeminiClient`).
- Node/TS unit tests (`node --test`) for gesture/hit-zone state machine, chat docking geometry, emotion parsing, and local server Agent Driver + chat proxy.
- Live end-to-end smoke test against real local Firefox cookies + PyInstaller `--onedir` sidecar + Electron packaged build.
- Packaged artifacts verified: NSIS `.exe` installer and portable `.zip` exist in `release/`, launch cleanly, and leave zero orphan `gemini-sidecar.exe` processes on quit.
