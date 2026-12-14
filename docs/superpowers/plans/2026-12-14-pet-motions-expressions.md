# Gemini Desktop Pet — Motions, Expressions, Hand-Pose Variants & Reusable Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade `gemini-desktop-pet` with autonomous-first Live2D behavior (fixing forced cursor lock), 13 expressions, 5 `HanaokaYuzu/Gemini-API`-generated hand-pose/prop kits (`work`, `think`, `nap`, `milk_tea`, `phone`) plus a lightweight `error` overlay diff on `work`, substantially lengthened drowsy/nap timing (`600s`/`900s`), and a reusable cross-character OpenCode Skill at `C:\Users\User\.agents\skills\live2d-pet-motion-kit\`.

**Architecture:** Keep the 60 FPS WebGL2 + Physics3 Live2D renderer continuously active so headpat/tap interactions and Win32 pixel-accurate passthrough never break. Introduce a pure deterministic state machine (`src/pet/autonomousMotion.ts`) and declarative pose crossfade registry (`src/pet/poseCatalog.ts`) that blend base vs. variant arm/prop/fx part opacities via `renderer.updatePartState()`. Generate locked-canvas `864x1152` (`1728x2304` 2×) pose sheets through the local `HanaokaYuzu/Gemini-API` bridge (`127.0.0.1:18990`), isolate only changed hand/prop/fx layers onto the existing armless `body_inner.png`, and distill the full workflow into a character-agnostic OpenCode Skill.

**Tech Stack:** Electron 35, React 19, TypeScript 5.9, Vite 6, Tailwind CSS 4, WebGL2, `pngjs`, Python 3.14 (`sidecar/`, `bridge/` with `gemini-webapi 2.1.1`), `node:test`, `pytest`.

**Spec:** `gemini-desktop-pet/docs/superpowers/specs/2026-12-14-pet-motions-expressions-design.md`

## Global Constraints

- **Do not modify** any files in `langcore-live2d-studio/` or `langcore-live2d-studio-pack/`.
- **No full-body video/GIF swap**: Keep WebGL2 Live2D rendering, headpat/tap hit-zones, and Win32 pixel-accurate passthrough active at all times.
- **No separate `error` hand pose**: `error` must reuse `arm_L_work`, `arm_R_work`, and `prop_work_laptop`, layering only `prop_error_overlay` + `fx_sweat_drop` + `panicked` expression + shiver motion.
- **Asset pipeline via local bridge**: Generate pose sheets exclusively through the local `HanaokaYuzu/Gemini-API` bridge (`http://127.0.0.1:18990`), aligned to the `864x1152` logical rig canvas (`1728x2304` 2× HD textures) with gold-safe chroma cleanup.
- **Idle pacing**: `drowsy` starts at `600s` (10 min) and deep `nap` starts at `900s` (15 min) of continuous inactivity; light daily routines (`milk_tea`, `phone`, `stretch_yawn`) trigger gently before `600s`.
- **Backward compatibility**: All 15 newly added `rig.json` parts default to `visible: false, opacity: 0`; existing `settings.json` files without new keys migrate cleanly to `gazeMode: 'auto'` and `idleRoutinesEnabled: true`.

## Review Focus

1. **Rapid pose/state transitions leaving arms invisible or stuck** — Switching `working -> error -> idle -> milk_tea` mid-crossfade must keep base/variant arm opacities complementary (never both `0` and never leaving prior variant layers stuck `visible: true` once faded out). Pinned in Task 2 (`tests/autonomousMotion.test.mjs`).
2. **Legacy or corrupted `settings.json` migration** — Loading an older `settings.json` missing `gazeMode`/`idleRoutinesEnabled`, or with an invalid `gazeMode` string, must sanitize to `'auto'` and `true` while preserving user `ttsRate` and `systemPrompt`. Pinned in Task 1 (`tests/localServerAndSidecar.test.mjs`).
3. **Graceful fallback when a rig lacks optional pose parts** — For future characters using the Skill before every pose is drawn, `stepPoseCrossfade` must only hide base `arm_L`/`arm_R` when the corresponding replacement arm part exists in the loaded rig, preventing armless frames. Pinned in Task 2 (`tests/autonomousMotion.test.mjs`).
4. **Inactivity timer wake-up & jitter immunity** — Passive cursor noise in `'autonomous'` mode must not reset the 600s/900s inactivity clock, whereas any tap, headpat, chat turn, or non-`idle` Agent state must immediately wake the pet from `drowsy`/`nap` and reset inactivity to `0`. Pinned in Task 2 (`tests/autonomousMotion.test.mjs`).
5. **Asset pipeline validation before `rig.json` mutation** — `generate-pose-assets.mjs` must reject wrong-dimension/opaque/empty outputs before updating `rig.json`, and `tests/assetsAndIcon.test.mjs` must verify all 15 pose/prop/fx PNGs exist with valid headers and `visible: false, opacity: 0` defaults matching `POSE_CATALOG`. Pinned in Task 4 (`tests/assetsAndIcon.test.mjs`).

---

### Task 1: Expand Expressions (8 -> 13) & Behavior Settings Across Frontend, Sidecar, Local Server & Integrations

**Files:**
- Modify: `gemini-desktop-pet/src/types/live2d.ts:365-590`
- Modify: `gemini-desktop-pet/src/pet/emotionProtocol.ts:1-50`
- Modify: `gemini-desktop-pet/src/pet/petSettings.ts:1-17`
- Modify: `gemini-desktop-pet/sidecar/emotion.py:1-38`
- Modify: `gemini-desktop-pet/electron/settingsStore.cjs:1-77`
- Modify: `gemini-desktop-pet/electron/localServer.cjs:25-40`
- Modify: `gemini-desktop-pet/integrations/gemini-pet-sync.mjs:25-40`
- Modify: `gemini-desktop-pet/integrations/gemini-pet-mcp.mjs:44-92`
- Modify: `gemini-desktop-pet/integrations/opencode/gemini-pet-sync.js:70-180`
- Test: `gemini-desktop-pet/tests/interactionLogic.test.mjs`, `gemini-desktop-pet/tests/localServerAndSidecar.test.mjs`, `gemini-desktop-pet/tests/agentIntegrations.test.mjs`, `gemini-desktop-pet/sidecar/tests/test_sidecar.py`

**Interfaces:**
- Consumes: existing `EXPRESSION_PRESETS`, `VALID_EMOTIONS`, `DEFAULT_SETTINGS`, `createLocalServer`.
- Produces:
  - 13 expression IDs across TS, Python, CJS, and integrations: `'default' | 'happy' | 'focused' | 'amused' | 'sleepy' | 'shy' | 'surprised' | 'smug' | 'drowsy' | 'cozy' | 'curious' | 'panicked' | 'proud'`.
  - `export type PetGazeMode = 'auto' | 'cursor' | 'autonomous'` and extended `PetUserSettings` (`gazeMode: PetGazeMode`, `idleRoutinesEnabled: boolean`).
  - Updated `DEFAULT_EXPRESSION_BY_STATE` in `electron/localServer.cjs`: `{ idle: 'default', listening: 'curious', thinking: 'focused', speaking: 'happy', working: 'focused', error: 'panicked' }`.

- [ ] **Step 1: Write failing tests for the 5 new expressions, default Agent state expressions, and new settings sanitization**

Add assertions to:
- `tests/interactionLogic.test.mjs`: verify `EXPRESSION_PRESETS` contains all 13 IDs and `parseEmotionTag` recognizes `drowsy`, `cozy`, `curious`, `panicked`, `proud`.
- `tests/localServerAndSidecar.test.mjs`: verify legacy `settings.json` lacking `gazeMode`/`idleRoutinesEnabled` loads defaults `'auto'` / `true`, invalid `gazeMode: 'invalid'` sanitizes back to `'auto'`, and valid `'autonomous'` / `idleRoutinesEnabled: false` persist across reload; verify `/api/agent/state` with `{ state: 'error' }` defaults expression to `'panicked'` and `{ state: 'listening' }` defaults to `'curious'`.
- `sidecar/tests/test_sidecar.py`: assert `parse_emotion_reply` parses `[emotion:drowsy]`, `[emotion:cozy]`, `[emotion:curious]`, `[emotion:panicked]`, `[emotion:proud]`.

- [ ] **Step 2: Run tests to verify they fail**

Run in `gemini-desktop-pet/`:
- `node --test tests/interactionLogic.test.mjs tests/localServerAndSidecar.test.mjs`
- `sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v`
Expected: FAIL on missing new expressions and missing `gazeMode`/`idleRoutinesEnabled`.

- [ ] **Step 3: Add the 5 expression presets and update emotion lists across TS, Python, CJS & integrations**

- In `src/types/live2d.ts`, append the 5 `ExpressionPreset` entries (`drowsy`, `cozy`, `curious`, `panicked`, `proud`) with the exact parameter values from Spec §4.1.
- Update `VALID_EMOTIONS` and `DEFAULT_SYSTEM_PROMPT` in `src/pet/emotionProtocol.ts` and `electron/settingsStore.cjs`, and `VALID_EMOTIONS` in `sidecar/emotion.py`.
- Update `PetGazeMode` and `PetUserSettings` in `src/pet/petSettings.ts`, and `DEFAULT_SETTINGS` + `sanitizeSettings` in `electron/settingsStore.cjs` (accepting only `'auto' | 'cursor' | 'autonomous'`, defaulting `'auto'`, and boolean `idleRoutinesEnabled`, defaulting `true`).
- Update `VALID_EXPRESSIONS` and `DEFAULT_EXPRESSION_BY_STATE` in `electron/localServer.cjs`; sync `VALID_EXPRESSIONS` / enum lists in `integrations/gemini-pet-sync.mjs`, `integrations/gemini-pet-mcp.mjs`, and error/completion expressions (`panicked` / `proud`) in `integrations/opencode/gemini-pet-sync.js`.

- [ ] **Step 4: Run Node & Python tests to verify they pass**

Run in `gemini-desktop-pet/`:
- `npm test`
- `sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
git -C gemini-desktop-pet add src/types/live2d.ts src/pet/emotionProtocol.ts src/pet/petSettings.ts sidecar/emotion.py electron/settingsStore.cjs electron/localServer.cjs integrations/ tests/ sidecar/tests/test_sidecar.py
git -C gemini-desktop-pet commit -m "feat: add 5 expressions and gaze/routine user settings"
```

---

### Task 2: Pose Crossfade Catalog, Autonomous Motion State Machine & Enhanced Agent State Curves

**Files:**
- Create: `gemini-desktop-pet/src/pet/poseCatalog.ts`
- Create: `gemini-desktop-pet/src/pet/autonomousMotion.ts`
- Modify: `gemini-desktop-pet/src/engine/agentTimeline.ts:115-175`
- Test: `gemini-desktop-pet/tests/autonomousMotion.test.mjs`

**Interfaces:**
- Consumes: `ParamId` (`src/types/live2d.ts`), `EmotionId` (`src/pet/emotionProtocol.ts`), `PetGazeMode` (`src/pet/petSettings.ts`), `AgentSemanticState` (`src/types/agentDriver.ts`).
- Produces:
  - In `src/pet/poseCatalog.ts`:
    - `export type PetPoseId = 'default' | 'work' | 'error' | 'think' | 'nap' | 'milk_tea' | 'phone'`
    - `export interface PoseDefinition { id: PetPoseId; hideParts: readonly string[]; showParts: readonly string[]; }`
    - `export const POSE_CATALOG: Record<PetPoseId, PoseDefinition>` (with `error` reusing `arm_L_work`, `arm_R_work`, `prop_work_laptop` + adding `prop_error_overlay`, `fx_sweat_drop`)
    - `export const ALL_POSE_LAYER_IDS: readonly string[]` (all 15 variant part IDs)
    - `export function createPoseCrossfadeState(): PoseCrossfadeState`
    - `export function stepPoseCrossfade(state: PoseCrossfadeState, targetPose: PetPoseId, dtSec: number, availablePartIds: ReadonlySet<string>): Record<string, { visible: boolean; opacity: number }>` (0.22s linear/smoothstep crossfade; only hides base `arm_L`/`arm_R` if at least one replacement arm for that side exists in `availablePartIds`)
  - In `src/pet/autonomousMotion.ts`:
    - `export type IdleActivityId = 'ambient' | 'stretch_yawn' | 'milk_tea' | 'phone' | 'drowsy' | 'nap'`
    - `export interface AutonomousSampleInput { dtSec: number; nowMs: number; gazeMode: PetGazeMode; idleRoutinesEnabled: boolean; hovered: boolean; cursor: { x: number; y: number }; agentState: AgentSemanticState; chatThinking: boolean; headpatActive: boolean; }`
    - `export interface AutonomousFrameResult { pose: PetPoseId; activity: IdleActivityId; expressionId: EmotionId | null; gaze: { x: number; y: number }; paramOffsets: Partial<Record<ParamId, number>>; allowAutoBlink: boolean; particleHint: 'zzz' | 'heart' | 'star' | 'sparkle' | 'alert' | null; }`
    - `export interface AutonomousTimingConfig { firstRoutineMinSec: number; firstRoutineMaxSec: number; routineGapMinSec: number; routineGapMaxSec: number; drowsyAfterSec: number; napAfterSec: number; cursorAttentionSec: number; }` (defaults: `firstRoutine: 60..105`, `routineGap: 90..160`, `drowsyAfterSec: 600`, `napAfterSec: 900`, `cursorAttentionSec: 4`)
    - `export function createAutonomousPetController(options?: { timing?: Partial<AutonomousTimingConfig>; rng?: () => number }): AutonomousPetController` with methods `recordInteraction(nowMs: number)`, `triggerPreview(activity: Exclude<IdleActivityId, 'ambient'> | 'reset', nowMs: number, durationSec?: number)`, `sample(input: AutonomousSampleInput): AutonomousFrameResult`, `getActivity(): IdleActivityId`.

- [ ] **Step 1: Write failing tests in `tests/autonomousMotion.test.mjs`**

Cover all core behaviors and Review Focus items 1, 3, 4:
1. **Gaze modes**: in `'auto'` mode when unhovered and idle, gaze follows autonomous wandering targets instead of raw cursor; when `hovered: true` or within `4s` of `recordInteraction()`, gaze smoothly tracks cursor; in `'autonomous'` mode cursor never steers gaze; in `'cursor'` mode cursor always steers gaze.
2. **Long drowsy/nap timing**: with deterministic `rng`, advancing virtual clock stays awake past `300s`, enters `'drowsy'` at `>= 600s` (with drooping eyes and nodding head), enters `'nap'` at `>= 900s` (with `pose: 'nap'`, `expressionId: 'sleepy'`, `allowAutoBlink: false`, and periodic `'zzz'` particle hints).
3. **Daily routines**: before `600s`, scheduler enters `'milk_tea'` (`pose: 'milk_tea'`, `expressionId: 'cozy'`) and `'phone'` (`pose: 'phone'`), then returns cleanly to `'ambient'`.
4. **Wake-up & priority**: calling `recordInteraction()` or switching `agentState` to `'working'`/`'thinking'`/`'error'` immediately wakes from `'nap'`, resets inactivity timer to `0`, and resolves priority `headpat > chatThinking > agentState > idleRoutine > ambient`. Passive cursor movement in `'autonomous'` mode does not reset inactivity.
5. **Crossfade & missing-part fallback**: rapid `work -> error -> default -> milk_tea` steps never make base `arm_L` + `arm_L_work` both `0` simultaneously, and once faded to `default`, prior variant parts have `visible: false, opacity: 0`. When `availablePartIds` only contains base `arm_L`/`arm_R` (no variant PNGs), `stepPoseCrossfade(..., 'work', ...)` keeps base `arm_L`/`arm_R` at `visible: true, opacity: 1`.
6. **Agent timeline curves**: `sampleSemanticStateMotion('working', t)` produces alternating `ParamArmL`/`ParamArmR` typing cadence and horizontal `ParamEyeBallX` scan; `sampleSemanticStateMotion('error', t)` produces high-frequency shake.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/autonomousMotion.test.mjs` (in `gemini-desktop-pet/`)
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/pet/poseCatalog.ts`, `src/pet/autonomousMotion.ts`, and update `src/engine/agentTimeline.ts`**

- Implement `POSE_CATALOG` and `stepPoseCrossfade` in `src/pet/poseCatalog.ts` with `0.22s` smooth crossfade and per-side replacement availability check (`hasReplacementForArm(side, showParts, availablePartIds)`).
- Implement `createAutonomousPetController` in `src/pet/autonomousMotion.ts` with deterministic `rng` injection, smooth random look-around target selection every `3.5–7.5s`, weighted daily routine selector (`milk_tea` 40%, `phone` 40%, `stretch_yawn` 20%), preview override timer, and organic procedural motion curves for `stretch_yawn`, `milk_tea` (periodic cup lift + sip mouth), `phone` (downward gaze + thumb scroll cadence), `drowsy` (heavy eyelids + head drop with occasional startled snap-up), and `nap` (slow deep breathing + periodic `Zzz` emission).
- Enhance `sampleSemanticStateMotion` in `src/engine/agentTimeline.ts` for all 6 states (`listening`, `thinking`, `working`, `speaking`, `error`, `idle`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/autonomousMotion.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C gemini-desktop-pet add src/pet/poseCatalog.ts src/pet/autonomousMotion.ts src/engine/agentTimeline.ts tests/autonomousMotion.test.mjs
git -C gemini-desktop-pet commit -m "feat: add autonomous motion controller, pose crossfade catalog, and agent state motions"
```

---

### Task 3: Renderer Support for Hand Props, Face FX & Chin-Coupled Thinking Arm

**Files:**
- Create: `gemini-desktop-pet/src/engine/partRoleClassifier.ts`
- Modify: `gemini-desktop-pet/src/engine/webglRenderer.ts:385-410, 560-575, 2028-2055`
- Test: `gemini-desktop-pet/tests/poseRendererHelpers.test.mjs`

**Interfaces:**
- Consumes: `Live2DPartMeta` (`src/types/live2d.ts`).
- Produces:
  - In `src/engine/partRoleClassifier.ts`:
    - `export type SpecialPartKind = 'prop_head' | 'prop_hand' | 'prop_float' | 'face_fx' | 'arm_chin_coupled' | null`
    - `export function classifySpecialPartKind(id: string): SpecialPartKind`
    - `export function computeChinCoupledArmOffset(axRad: number, ayRad: number, azRad: number, armV: number): { dx: number; dy: number; extraRotRad: number }` (anchors shoulder at `armV = 0` with `0` offset, and blends ~42% head pitch/yaw/roll displacement toward `armV = 1` so fingers stay near the chin when tilting head).

- [ ] **Step 1: Write failing tests in `tests/poseRendererHelpers.test.mjs`**

Assert:
- `classifySpecialPartKind('prop_milk_tea') === 'prop_hand'`
- `classifySpecialPartKind('prop_phone') === 'prop_hand'`
- `classifySpecialPartKind('prop_nap_pillow') === 'prop_hand'`
- `classifySpecialPartKind('prop_work_laptop') === 'prop_float'`
- `classifySpecialPartKind('prop_error_overlay') === 'prop_float'`
- `classifySpecialPartKind('prop_think_bubble') === 'prop_float'`
- `classifySpecialPartKind('fx_sweat_drop') === 'face_fx'`
- `classifySpecialPartKind('arm_R_think') === 'arm_chin_coupled'`
- `classifySpecialPartKind('arm_L_work') === null`
- `computeChinCoupledArmOffset(0.3, -0.2, 0.25, 0)` returns `{ dx: 0, dy: 0, extraRotRad: 0 }` (shoulder stays locked) and at `armV = 1` returns non-zero coupled translation/rotation matching head direction.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/poseRendererHelpers.test.mjs`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/engine/partRoleClassifier.ts` and wire it into `src/engine/webglRenderer.ts`**

- Implement `classifySpecialPartKind` and `computeChinCoupledArmOffset` in `src/engine/partRoleClassifier.ts`.
- In `src/engine/webglRenderer.ts`:
  - Use `classifySpecialPartKind(id)` inside `classifyPartRole()` so `prop_hand` maps to `PartRole.PROP_HAND`, `prop_float` to `PartRole.PROP_FLOAT`, `prop_head` to `PartRole.PROP_HEAD`, and `face_fx` to `PartRole.FACE_EXTRA`.
  - Cache `isChinCoupledArm: boolean` on `LoadedPart` (true when `classifySpecialPartKind(id) === 'arm_chin_coupled'`).
  - Inside `PartRole.ARM_LIMB` deformation, when `part.isChinCoupledArm` is true, apply `computeChinCoupledArmOffset(ax, ay, azRad, armV)` after shoulder rotation so the hand tracks the chin during `thinking` head tilts.

- [ ] **Step 4: Run tests and TypeScript check**

Run in `gemini-desktop-pet/`:
- `node --test tests/poseRendererHelpers.test.mjs`
- `npx tsc --noEmit`
Expected: PASS with zero errors.

- [ ] **Step 5: Commit**

```bash
git -C gemini-desktop-pet add src/engine/partRoleClassifier.ts src/engine/webglRenderer.ts tests/poseRendererHelpers.test.mjs
git -C gemini-desktop-pet commit -m "feat: support hand props, face fx, and chin-coupled thinking arm in WebGL renderer"
```

---

### Task 4: Generate 5 Hand-Pose Kits + Error Overlay Diff via Local `HanaokaYuzu/Gemini-API` Bridge & Update `rig.json`

**Files:**
- Create: `gemini-desktop-pet/scripts/generate-pose-assets.mjs`
- Create: `gemini-desktop-pet/public/characters/gemini/parts/{arm_L_work,arm_R_work,prop_work_laptop,prop_error_overlay,fx_sweat_drop,arm_R_think,prop_think_bubble,prop_nap_pillow,arm_L_nap,arm_R_nap,prop_milk_tea,arm_L_milk_tea,prop_phone,arm_L_phone,arm_R_phone}.png`
- Modify: `gemini-desktop-pet/public/characters/gemini/rig.json`
- Modify: `gemini-desktop-pet/tests/assetsAndIcon.test.mjs`

**Interfaces:**
- Consumes: Local `HanaokaYuzu/Gemini-API` bridge at `http://127.0.0.1:18990` (Bearer `local-gemini-bridge`), master character reference `langcore-live2d-studio/assets-src/gemini/hd2x/master_front.png` (read-only reference), `POSE_CATALOG` and `ALL_POSE_LAYER_IDS` from `src/pet/poseCatalog.ts`.
- Produces: 15 pixel-registered transparent 2× HD PNG parts in `public/characters/gemini/parts/`, visual composite sanity sheets in `gemini-desktop-pet/tmp/pose-previews/_preview_<pose>.png` (gitignored), and 15 corresponding entries in `public/characters/gemini/rig.json` (all `visible: false, opacity: 0`).

- [ ] **Step 1: Update `tests/assetsAndIcon.test.mjs` to assert all 65 parts (50 base + 15 pose/prop/fx)**

Update `tests/assetsAndIcon.test.mjs` to import `ALL_POSE_LAYER_IDS` from `../src/pet/poseCatalog.ts` and assert:
- `manifest.parts.length === 65` (50 base parts + 15 pose parts).
- Every part file exists on disk and starts with PNG header `89 50 4E 47`.
- Every ID in `ALL_POSE_LAYER_IDS` exists in `manifest.parts` with `visible === false`, `opacity === 0`, and valid positive `bounds` inside `[0..864, 0..1152]`.
- All 50 original base parts remain `visible === true` and `opacity === 1`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/assetsAndIcon.test.mjs`
Expected: FAIL (50 parts found instead of 65; missing 15 pose PNGs).

- [ ] **Step 3: Write `scripts/generate-pose-assets.mjs` for locked-canvas repaint, part isolation, gold-safe cleanup, preview compositing & `rig.json` upsert**

Build `scripts/generate-pose-assets.mjs` with subcommands:
- `health`: probes `http://127.0.0.1:18990/health` and exits non-zero with instructions to launch `start-bridge.bat` if offline.
- `generate [--only <pose1,pose2>] [--force]`: for each pose kit (`work`, `error`, `think`, `nap`, `milk_tea`, `phone`):
  1. Uploads the master reference (`master_front.png`) + existing `arm_L.png` / `arm_R.png` sleeve detail to `POST /api/v1/files/upload/stream`.
  2. Step A (Pose Sheet): requests a locked-canvas `3:4` (`1728x2304`) repaint keeping head, hair, face, torso, skirt, legs, and tail 100% pixel-aligned, changing only the specified arm pose and prop.
  3. Step B (Part Isolation): requests isolated transparent layers (`strategy: 'chroma'`, `chroma_hex: '#00FF00'`, `target_size: '1728x2304'`) for each individual arm/prop/fx layer referencing the Step A pose sheet, then runs gold-safe green-fringe cleanup (preserving Gemini's gold trim and purple/pink palette), rejects opaque/checkerboard/empty sheets, computes tight non-transparent bounding box in logical `864x1152` coordinates (2× crop), and writes the cropped PNG to `public/characters/gemini/parts/<partId>.png`.
- `apply-rig`: renders composite sanity previews (`tmp/pose-previews/_preview_<pose>.png`) stacking each pose's active layers over the armless Gemini composite for visual QA, and idempotently upserts the 15 part metadata blocks (exact `zIndex`, `pivot`, `bounds`, `meshCols`, `meshRows`, `visible: false`, `opacity: 0`) into `public/characters/gemini/rig.json`.

Ensure `tmp/` is listed in `gemini-desktop-pet/.gitignore`.

- [ ] **Step 4: Run the bridge generation pipeline and visually inspect every composite preview**

1. Verify bridge is running (`node scripts/generate-pose-assets.mjs health`; start `C:\Users\User\Desktop\LIVE2D\bridge\.venv\Scripts\python.exe C:\Users\User\Desktop\LIVE2D\bridge\run.py` if needed).
2. Run `node scripts/generate-pose-assets.mjs generate` and `node scripts/generate-pose-assets.mjs apply-rig`.
3. Inspect each `tmp/pose-previews/_preview_<pose>.png` (`work`, `error`, `think`, `nap`, `milk_tea`, `phone`) using `read` to verify shoulder seams, chin alignment on `think`, clean alpha without green halo, and style consistency; re-run `--only <pose> --force` on any sheet that needs refinement.

- [ ] **Step 5: Run `tests/assetsAndIcon.test.mjs` to verify it passes and commit**

Run: `node --test tests/assetsAndIcon.test.mjs`
Expected: PASS.

```bash
git -C gemini-desktop-pet add .gitignore scripts/generate-pose-assets.mjs public/characters/gemini/parts/ public/characters/gemini/rig.json tests/assetsAndIcon.test.mjs
git -C gemini-desktop-pet commit -m "feat: generate 5 hand-pose kits and error overlay via Gemini-API bridge"
```

---

### Task 5: Wire Autonomous Behavior, Pose Crossfade, Settings UI, Live Preview & Tray Menu into Electron App

**Files:**
- Modify: `gemini-desktop-pet/src/types/companionApi.ts:44-103`
- Modify: `gemini-desktop-pet/electron/preload.cjs:73-108`
- Modify: `gemini-desktop-pet/electron/main.cjs:511-565` (and IPC handlers)
- Modify: `gemini-desktop-pet/src/components/PetWindow.tsx:104-766, 900-960`
- Modify: `gemini-desktop-pet/src/components/ChatWindow.tsx:36-45, 403-620`
- Modify: `gemini-desktop-pet/src/index.css:34-52`

**Interfaces:**
- Consumes: `createAutonomousPetController` (`src/pet/autonomousMotion.ts`), `createPoseCrossfadeState`, `stepPoseCrossfade` (`src/pet/poseCatalog.ts`), `PetGazeMode` (`src/pet/petSettings.ts`).
- Produces:
  - `CompanionPetEvent` union adds `{ type: 'pet:preview-routine'; activity: 'milk_tea' | 'phone' | 'drowsy' | 'nap' | 'stretch_yawn' | 'reset' }`.
  - `CompanionWindowAPI` adds `previewRoutine: (activity: 'milk_tea' | 'phone' | 'drowsy' | 'nap' | 'stretch_yawn' | 'reset') => Promise<boolean>`.
  - `PetWindow.tsx` 60 FPS loop applies autonomous gaze, daily routine / Agent pose crossfade via `renderer.updatePartState()`, wakes on interaction/chat/agent, and spawns `Zzz` / `♡` / `!` / `✧` particles.
  - `ChatWindow.tsx` Settings exposes `視線模式` (`自主為主` / `跟隨滑鼠` / `純自主`), `閒置日常動作` checkbox, and one-click preview buttons (`喝奶茶`、`滑手機`、`愛睏`、`打瞌睡` + Agent `聆聽`、`思考`、`工作`、`報錯`、`重置待命`).
  - `electron/main.cjs` tray/context menu adds `視線模式` submenu and `閒置日常動作` toggle.

- [ ] **Step 1: Add IPC & type definitions for routine preview (`companionApi.ts`, `preload.cjs`, `main.cjs`)**

- Extend `CompanionPetEvent` and `CompanionWindowAPI` in `src/types/companionApi.ts`.
- Expose `previewRoutine(activity)` via `ipcRenderer.invoke('companion:preview-routine', activity)` in `electron/preload.cjs`.
- Handle `companion:preview-routine` in `electron/main.cjs` by emitting `{ type: 'pet:preview-routine', activity }` to `PetWindow`, and add `視線模式` radio submenu (`auto`/`cursor`/`autonomous`) + `閒置日常動作` checkbox to `buildMenu()`.

- [ ] **Step 2: Wire `AutonomousPetController` and `stepPoseCrossfade` into `PetWindow.tsx` & add sleepy `Zzz` CSS animation**

- In `src/index.css`, add `@keyframes float-zzz` and `.pet-particle-zzz` for gentle upward-drifting `Zzz` particles.
- In `src/components/PetWindow.tsx`:
  - Hold `autonomousRef`, `poseFadeRef`, `availablePartIdsRef`, and `agentSemanticStateRef`.
  - Populate `availablePartIdsRef` after `parseRigManifest()` loads.
  - Call `autonomousRef.current.recordInteraction(performance.now())` on pointer down, headpat, tap, chat thinking/reply, and non-`idle` agent state updates.
  - Handle `pet:preview-routine` event by invoking `autonomousRef.current.triggerPreview(ev.activity, performance.now(), 25)`.
  - In the 60 FPS `frame()` loop: sample `autonomousRef.current.sample(...)` using `settingsRef.current.gazeMode`, `settingsRef.current.idleRoutinesEnabled`, `hoveredRef.current`, `cursorTargetRef.current`, `agentSemanticStateRef.current`, `chatThinkingRef.current`, and `headpatActiveRef.current`; drive gaze/head/body from the returned `gaze` + `paramOffsets`; step `stepPoseCrossfade(...)` and pass updates to `rendererRef.current.updatePartState(...)`; spawn throttled particles when `particleHint` is emitted (`'zzz'` -> `'Zzz'`, `'alert'` -> `'!'`, etc.).
  - Ensure `agentStatus.state === 'error'` uses `'panicked'` expression and `idle` completion briefly celebrates with `'proud'` when triggered.

- [ ] **Step 3: Update `ChatWindow.tsx` Settings UI & Emotion Badges**

- Add the 5 new expressions (`drowsy`, `cozy`, `curious`, `panicked`, `proud`) to `EMOTION_BADGE`.
- In Settings tab, add a `行為與視線` card with `視線模式` segmented buttons (`自主為主` / `跟隨滑鼠` / `純自主`), `閒置日常動作（喝奶茶／滑手機／打瞌睡）` checkbox, and a row of one-click routine preview buttons (`喝奶茶`、`滑手機`、`愛睏`、`打瞌睡`、`恢復正常`).
- In the Agent test bar, add `聆聽` button (`listening`, `curious`) and update `報錯` button to use `panicked` expression.

- [ ] **Step 4: Run full verification suite (Node tests, Python tests, TypeScript & Vite build)**

Run in `gemini-desktop-pet/`:
- `npm test`
- `sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v`
- `npm run build:web`
Expected: All tests PASS and `tsc --noEmit && vite build` succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git -C gemini-desktop-pet add src/types/companionApi.ts electron/preload.cjs electron/main.cjs src/components/PetWindow.tsx src/components/ChatWindow.tsx src/index.css
git -C gemini-desktop-pet commit -m "feat: wire autonomous motions, pose crossfades, gaze settings, and live previews"
```

---

### Task 6: Author Reusable Cross-Character OpenCode Skill (`live2d-pet-motion-kit`)

**Files:**
- Create: `C:\Users\User\.agents\skills\live2d-pet-motion-kit\SKILL.md`
- Create: `C:\Users\User\.agents\skills\live2d-pet-motion-kit\references\expressions-catalog.json`
- Create: `C:\Users\User\.agents\skills\live2d-pet-motion-kit\references\pose-prompts-template.md`
- Create: `C:\Users\User\.agents\skills\live2d-pet-motion-kit\references\motion-presets.md`

**Interfaces:**
- Consumes: Final verified 13-expression parameters (`src/types/live2d.ts`), final verified `HanaokaYuzu/Gemini-API` prompts and cleanup rules (`scripts/generate-pose-assets.mjs`), `POSE_CATALOG` naming conventions (`src/pet/poseCatalog.ts`), and timing/motion curves (`src/pet/autonomousMotion.ts`, `src/engine/agentTimeline.ts`).
- Produces: Self-contained OpenCode Skill discoverable from `C:\Users\User\.agents\skills\live2d-pet-motion-kit\` enabling one-shot porting of expressions, hand-pose kits, autonomous routines, and Agent state motions to any future Live2D desktop pet character.

- [ ] **Step 1: Write `references/expressions-catalog.json`**

Serialize the standardized 13 expression presets (ID, bilingual name, accent color, description, Live2D parameter overrides, recommended triggers for chat & Agent states) as valid JSON.

- [ ] **Step 2: Write `references/pose-prompts-template.md`**

Document the character-agnostic two-step `HanaokaYuzu/Gemini-API` workflow:
- Placeholder variables (`{{CHARACTER_DESC}}`, `{{SLEEVE_DESC}}`, `{{PROP_THEME}}`, `{{CHROMA_HEX}}`, `{{CANVAS_SIZE}}`).
- Step A (locked-canvas full pose sheet) + Step B (isolated arm/prop/fx transparent layer) prompts for `work`, `error` overlay diff, `think`, `nap`, `milk_tea`, and `phone`.
- Chroma selection & color-protection rules (avoiding green/magenta collisions with the character's palette), tight alpha crop to `rig.json` logical coordinates, and composite seam QA checklist.

- [ ] **Step 3: Write `references/motion-presets.md`**

Document:
- Standard part naming contract (`arm_L_<pose>`, `arm_R_<pose>`, `arm_*_think` chin-coupling, `prop_*` hand vs. float classification, `fx_*` face extras) and `zIndex` layering table.
- Autonomous priority stack, gaze modes (`auto`/`cursor`/`autonomous`), default long idle schedule (`600s` drowsy / `900s` nap), and procedural curves for each daily routine and all 6 Agent states.
- Graceful degradation rule when porting a partial pose kit to a new character.

- [ ] **Step 4: Write `SKILL.md` with clear triggers, workflow steps, and verification checklist**

Author `C:\Users\User\.agents\skills\live2d-pet-motion-kit\SKILL.md` with YAML frontmatter (`name: live2d-pet-motion-kit`, clear `description` explaining when to invoke when adding expressions, hand-pose variants, daily idle routines, or AI Agent state motions to any Live2D character), concise step-by-step SOP referencing the 3 files in `references/`, and a porting checklist for new characters.

- [ ] **Step 5: Verify Skill integrity**

Run:
- `node -e "JSON.parse(require('fs').readFileSync('C:/Users/User/.agents/skills/live2d-pet-motion-kit/references/expressions-catalog.json','utf8')); console.log('JSON OK')"`
- Verify all 4 files exist under `C:\Users\User\.agents\skills\live2d-pet-motion-kit\` and `SKILL.md` has valid YAML frontmatter.
Expected: `JSON OK` and all 4 files present.
