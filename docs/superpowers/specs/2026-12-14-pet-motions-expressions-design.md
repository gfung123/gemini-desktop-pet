# Gemini Desktop Pet — Expressions, Autonomous Motions, Hand-Pose Variants & Reusable Skill Design

**Date:** 2026-12-14  
**Project Root:** `./gemini-desktop-pet`  
**Status:** Approved

## 1. Intent & Goals

Upgrade **Gemini Pet** from a cursor-locked Live2D viewer into an autonomous, expressive desktop companion with distinct hand-pose variants, daily idle routines, dedicated AI Agent state actions, and a reusable cross-character OpenCode Skill:

1. **Autonomous-first Live2D life**: Stop locking head/eye gaze to the mouse cursor at all times. Keep Live2D moving naturally on its own (breathing, looking around, gentle head tilts, ear/tail physics), only glancing toward the cursor when hovering/near or shortly after interaction (with user-selectable gaze modes).
2. **Expanded Expressions (8 -> 13)**: Add 5 expressive presets (`drowsy`, `cozy`, `curious`, `panicked`, `proud`) synchronized across Live2D rendering, AI chat `[emotion:...]` tags (TS + Python sidecar), local HTTP/WS server, and Agent integrations.
3. **Hand-Pose & Prop Variants via `HanaokaYuzu/Gemini-API`**: Generate 5 locked-framing hand-pose + prop kits (`work`, `think`, `nap`, `milk_tea`, `phone`) plus 1 lightweight `error` visual diff layered onto `work` (no separate error hand pose), extracted as transparent PNG parts aligned to the `864x1152` logical rig canvas.
4. **Longer Drowsy / Nap Pacing**: Space out daily idle activities (`milk_tea`, `phone`, `stretch_yawn`) and set substantially longer thresholds before `drowsy` (**10 minutes / 600 s**) and deep `nap` (**15 minutes / 900 s**) so the pet stays lively during normal desk work.
5. **Reusable Cross-Character Skill**: Package the pose repaint/extraction SOP, expression parameter catalog, autonomous scheduler, and Agent motion presets into an OpenCode Skill at `C:\Users\User\.agents\skills\live2d-pet-motion-kit\` so future characters can adopt the same pipeline directly.

## 2. Non-Goals & Constraints

- **Do not modify** any files in `langcore-live2d-studio/` or `langcore-live2d-studio-pack/`.
- **No full-body video/GIF swap**: Keep 60 FPS WebGL2 + Physics3 rendering, hit-zone headpat/tap gestures, and Win32 pixel-accurate passthrough uninterrupted at all times.
- **No separate `error` hand pose**: `error` reuses `working` arms and holographic laptop, adding only a red warning overlay prop (`prop_error_overlay`), face sweat drop (`fx_sweat_drop`), `panicked` expression, and shake micro-motion.
- **Local Gemini bridge asset pipeline**: Generate new pose/prop source sheets exclusively through the local `HanaokaYuzu/Gemini-API` bridge (`http://127.0.0.1:18990`), preserving `864x1152` logical canvas coordinates (`1728x2304` 2× HD textures) and gold-safe chroma cleanup.
- **Backward-compatible rig & settings**: Default `rig.json` parts keep `visible: true, opacity: 1`; all new pose/prop/fx layers start `visible: false, opacity: 0`. Missing/old `settings.json` fields migrate cleanly to new defaults.

## 3. Selected Approach (Approach B + Hand-Pose Variants)

### Approaches Considered
1. **Pure Procedural Live2D Parameters (No New Art)**: Smoothest 60 FPS and zero bundle growth, but arms only swing ~±14° from shoulders—cannot depict typing, chin-resting, hugging a pillow, sipping milk tea, or scrolling a phone.
2. **Approach B + Hand-Pose & Prop Layer Variants (Selected)**: Keep Live2D running continuously; use `HanaokaYuzu/Gemini-API` to repaint locked-canvas reference frames for 5 hand poses + props, extract only changed arm/prop/fx layers onto the existing clean armless `body_inner.png`, and smoothly crossfade (`0.22s`) via `renderer.updatePartState()`. Preserves 60 FPS physics, instant wake-up, headpat reactions, and pixel-accurate passthrough with `< 2 MB` asset growth.
3. **Generated Looping GIF / Veo Video Clips**: Allows seated/lying poses, but introduces art-style drift on transitions, green-fringe artifacts on purple gradient hair/glows, Veo quota limits, missing local `ffmpeg`, `10-30 MB` bundle bloat, and breaks live eye/headpat interaction during playback.

## 4. Detailed Design

### 4.1 Expanded Expressions (13 Total)
- **Existing 8**: `default`, `happy`, `focused`, `amused`, `sleepy`, `shy`, `surprised`, `smug`.
- **New 5**:
  - `drowsy` (迷糊愛睏): heavy half-closed eyes (`ParamEyeLOpen/ROpen: 0.36`), relaxed brows, soft slightly open mouth (`0.18`), dim ear glow (`0.42`).
  - `cozy` (悠閒滿足): smiling crescent eyes (`ParamEyeLOpen/ROpen: 0.22`, `ParamEyeLSmile/RSmile: 0.88`), warm blush (`0.68`), gentle smile (`ParamMouthForm: 0.78`).
  - `curious` (好奇歪頭): alert wide eyes (`1.08`), subtle starry glint (`0.28`), asymmetric brows (`ParamBrowLY: 0.42`, `ParamBrowRY: -0.12`), slight curious mouth (`ParamMouthOpenY: 0.14`, `ParamMouthFunnel: 0.25`).
  - `panicked` (慌張報錯): wide startled eyes (`1.18`), pinched worried brows (`ParamBrowLY/RY: 0.35`, `ParamBrowLAngle/RAngle: 0.65`), tense open mouth (`0.56`, `ParamMouthForm: -0.62`), high blush (`0.55`), pulsing ear glow (`1.45`).
  - `proud` (得意閃亮): cheerful squint-smile (`ParamEyeLOpen/ROpen: 0.86`, `ParamEyeLSmile/RSmile: 0.65`), starry eyes (`0.85`), confident grin (`ParamMouthOpenY: 0.42`, `ParamMouthForm: 1.0`), bright ear glow (`1.42`).

### 4.2 Hand-Pose & Prop Layer Catalog (`public/characters/gemini/parts/`)
All pose parts start `visible: false, opacity: 0` in `rig.json` and crossfade over `0.22s` while hiding overridden default `arm_L` / `arm_R`:

| Pose ID | Trigger | Hidden Base Arms | Shown New Parts (with zIndex) | Motion Highlights |
| :--- | :--- | :--- | :--- | :--- |
| `default` | Normal / `listening` / `speaking` | None | None | Natural arm sway; `listening` tilts head & flickers ears; `speaking` adds lively arm gestures |
| `work` | Agent `working` | `arm_L`, `arm_R` | `arm_L_work` (52), `arm_R_work` (53), `prop_work_laptop` (54) | Alternating typing micro-bob on arms, horizontal reading gaze across holographic screen, slight forward lean |
| `error` | Agent `error` | `arm_L`, `arm_R` | Reuses `arm_L_work` (52), `arm_R_work` (53), `prop_work_laptop` (54) + `prop_error_overlay` (55) + `fx_sweat_drop` (42.5) | `panicked` expression, high-frequency startled shiver, flashing ear glow, `!` particle |
| `think` | Agent `thinking` / Chat `chat:thinking` | `arm_R` (`arm_L` stays) | `arm_R_think` (56, chin-coupled), `prop_think_bubble` (57) | Slow head tilt & upward contemplative gaze; `arm_R_think` hand end follows partial head rotation so fingers stay near chin |
| `nap` | Idle deep sleep (`>= 900s`) | `arm_L`, `arm_R` | `prop_nap_pillow` (50), `arm_L_nap` (51), `arm_R_nap` (51.5) | Closed `sleepy` eyes, slow deep breathing, rhythmic head droop & gentle bob, periodic `Zzz` particles |
| `milk_tea` | Idle routine `milk_tea` | `arm_L` (`arm_R` stays) | `prop_milk_tea` (58), `arm_L_milk_tea` (59) | `cozy` expression, periodic cup lift toward mouth + subtle pucker/sip lip movement + `♡`/`✧` |
| `phone` | Idle routine `phone` | `arm_L`, `arm_R` | `prop_phone` (60), `arm_L_phone` (61), `arm_R_phone` (62) | Slight head-down gaze at screen, thumb-scroll micro-motion, switching between `curious`/`amused`/`cozy` |

### 4.3 Renderer Enhancements (`src/engine/webglRenderer.ts`)
- Classify `prop_milk_tea`, `prop_phone`, `prop_nap_pillow` under `PartRole.PROP_HAND` (matching keywords `cup|tea|drink|phone|pillow|hand|rice|basin`).
- Classify `fx_sweat*` / `fx_face_*` under `PartRole.FACE_EXTRA` so facial FX track full 3D head transforms seamlessly.
- Add partial head coupling (`headCoupleWeight = 0.42` weighted by `armV`) for `PartRole.ARM_LIMB` parts whose ID includes `_think`, keeping shoulders anchored to `body_inner` while the raised hand tracks head pitch/roll near the chin.

### 4.4 Autonomous Life & Priority Hierarchy (`src/pet/autonomousMotion.ts`)
Strict priority stack (higher overrides lower):
1. **Manual Interaction**: headpat, zone tap, drag, resize (immediately wakes from `drowsy`/`nap`/`milk_tea`/`phone`).
2. **Chat Active**: `chat:thinking` (uses `think` pose) / `chat:reply` (speaks with returned emotion + lip-sync).
3. **External AI Agent State**: `listening` (`curious`), `thinking` (`focused` + `think` pose), `working` (`focused` + `work` pose), `speaking` (`happy`), `error` (`panicked` + `error` pose). When transitioning back to `idle` after task completion, play brief `proud`/`happy` celebration then reset idle timer.
4. **Idle Daily Routines** (when `idleRoutinesEnabled` is `true` and no interaction/agent activity):
   - Initial light routine after `60–105s`, then every `90–160s` while `< 600s` idle: weighted pick among `milk_tea` (`18–26s`), `phone` (`22–32s`), and `stretch_yawn` (`5–7s`).
   - At **`600s` (10 min)** continuous inactivity -> `drowsy` (drooping eyes, slow head nod with occasional startled recovery).
   - At **`900s` (15 min)** continuous inactivity -> `nap` (`nap` pose + `sleepy` + slow breathing + `Zzz` particles).
5. **Autonomous Idle Baseline**: Smooth random look-around targets every `3.5–7.5s`, natural micro-sway, ear/tail life. Cursor gaze behavior controlled by `gazeMode`: `'auto'` (default — follows cursor only when hovering pet or within `4s` of pointer interaction), `'cursor'` (legacy continuous follow), `'autonomous'` (never tracks cursor).

### 4.5 Settings, Tray Menu & Live Preview UI
- Extend `PetUserSettings` (`src/pet/petSettings.ts` & `electron/settingsStore.cjs`) with:
  - `gazeMode: 'auto' | 'cursor' | 'autonomous'` (default `'auto'`)
  - `idleRoutinesEnabled: boolean` (default `true`)
- Expose both in `ChatWindow.tsx` Settings tab and `electron/main.cjs` tray/context menu.
- Add one-click live preview buttons in `ChatWindow.tsx` Settings (`喝奶茶`、`滑手機`、`愛睏`、`打瞌睡` + Agent `聆聽`/`思考`/`工作`/`報錯`/`重置待命`) via a loopback preview IPC/event so users can inspect every pose immediately.

### 4.6 Reusable OpenCode Skill (`C:\Users\User\.agents\skills\live2d-pet-motion-kit\`)
Create a character-agnostic OpenCode Skill documenting:
- `SKILL.md`: End-to-end checklist for adding hand-pose variants, expressions, autonomous idle routines, and Agent state motions to any Live2D desktop pet character.
- `references/expressions-catalog.json`: Standardized 13-expression parameter map.
- `references/pose-prompts-template.md`: `HanaokaYuzu/Gemini-API` locked-canvas repaint & part-isolation prompt templates (covering `work`, `error` overlay, `think`, `nap`, `milk_tea`, `phone`).
- `references/motion-presets.md`: Procedural motion curves, z-index conventions, and timing defaults.

## 5. Verification Gates

- `node --test tests/*.test.mjs` covering all 13 expressions, autonomous gaze/routine/drowsy/nap state machine (with deterministic virtual clock), pose crossfading & arm override logic, updated rig manifest asset checks, settings persistence, and Agent sync mappings.
- `sidecar/.venv/Scripts/pytest.exe sidecar/tests/test_sidecar.py -v` verifying all 13 `[emotion:...]` tags in Python.
- `npm run build:web` (`tsc --noEmit && vite build`) passing with zero TypeScript errors.
- Visual inspection of every generated pose composite preview (`scripts/poses/_preview_*.png`) verifying seam alignment on shoulders, chin, hands, and fringe-free alpha.
- Skill directory verified at `C:\Users\User\.agents\skills\live2d-pet-motion-kit\SKILL.md` with complete references.
