import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_POSE_LAYER_IDS,
  POSE_CATALOG,
  createPoseCrossfadeState,
  stepPoseCrossfade,
} from '../src/pet/poseCatalog.ts';
import { createAutonomousPetController } from '../src/pet/autonomousMotion.ts';
import {
  resolveAgentBubbleHoldMs,
  resolveAgentStateTransition,
  resolveRoutinePreviewGuard,
  shouldSampleAgentDriver,
} from '../src/pet/agentStateSync.ts';
import { sampleSemanticStateMotion } from '../src/engine/agentTimeline.ts';
import { Live2DPhysicsEngine } from '../src/engine/physics.ts';
import { createDefaultParams } from '../src/types/live2d.ts';

const FULL_PARTS = new Set(['arm_L', 'arm_R', ...ALL_POSE_LAYER_IDS]);

test('POSE_CATALOG defines all 7 poses, error reuses working arms/laptop, and milk_tea uses unified hand+cup layer', () => {
  assert.equal(ALL_POSE_LAYER_IDS.length, 14);
  assert.deepEqual(POSE_CATALOG.error.hideParts, ['arm_L', 'arm_R']);
  assert.ok(POSE_CATALOG.error.showParts.includes('arm_L_work'));
  assert.ok(POSE_CATALOG.error.showParts.includes('arm_R_work'));
  assert.ok(POSE_CATALOG.error.showParts.includes('prop_work_laptop'));
  assert.ok(POSE_CATALOG.error.showParts.includes('prop_error_overlay'));
  assert.ok(POSE_CATALOG.error.showParts.includes('fx_sweat_drop'));
  assert.deepEqual(POSE_CATALOG.think.hideParts, ['arm_R']);
  assert.deepEqual(POSE_CATALOG.milk_tea.hideParts, ['arm_L']);
  assert.deepEqual(POSE_CATALOG.milk_tea.showParts, ['arm_L_milk_tea']);
  assert.deepEqual(POSE_CATALOG.phone.hideParts, ['arm_L', 'arm_R']);
});

test('stepPoseCrossfade handles rapid transitions cleanly and falls back when pose parts are absent', () => {
  const state = createPoseCrossfadeState();

  // Transition default -> work -> error -> default -> milk_tea mid-fade
  const seq = [
    ['work', 0.1],
    ['error', 0.08],
    ['default', 0.12],
    ['milk_tea', 0.09],
    ['milk_tea', 0.3],
  ];
  for (const [pose, dt] of seq) {
    const out = stepPoseCrossfade(state, pose, dt, FULL_PARTS);
    const totalLeftOpacity =
      (out.arm_L?.opacity ?? 1) +
      (out.arm_L_work?.opacity ?? 0) +
      (out.arm_L_nap?.opacity ?? 0) +
      (out.arm_L_milk_tea?.opacity ?? 0) +
      (out.arm_L_phone?.opacity ?? 0);
    assert.ok(totalLeftOpacity >= 0.85, `Left arm sum dropped too low (${totalLeftOpacity}) during ${pose}`);
  }

  // Settled on milk_tea: arm_L hidden, arm_L_milk_tea shown, prior work layers fully hidden
  const settled = stepPoseCrossfade(state, 'milk_tea', 0.5, FULL_PARTS);
  assert.equal(settled.arm_L.visible, false);
  assert.equal(settled.arm_L.opacity, 0);
  assert.equal(settled.arm_R.visible, true);
  assert.equal(settled.arm_R.opacity, 1);
  assert.equal(settled.arm_L_milk_tea.visible, true);
  assert.equal(settled.arm_L_milk_tea.opacity, 1);
  assert.equal(settled.arm_L_work.visible, false);
  assert.equal(settled.prop_error_overlay.visible, false);

  // Missing variant parts graceful degradation: never hide base arms if replacement absent
  const fallbackState = createPoseCrossfadeState();
  const baseOnly = new Set(['arm_L', 'arm_R']);
  const fb = stepPoseCrossfade(fallbackState, 'work', 0.5, baseOnly);
  assert.equal(fb.arm_L.visible, true);
  assert.equal(fb.arm_L.opacity, 1);
  assert.equal(fb.arm_R.visible, true);
  assert.equal(fb.arm_R.opacity, 1);
});

test('autonomous gaze respects auto, cursor, and autonomous modes', () => {
  const ctrl = createAutonomousPetController({ rng: () => 0.5 });
  const baseInput = {
    dtSec: 0.05,
    nowMs: 1000,
    idleRoutinesEnabled: false,
    hovered: false,
    cursor: { x: 0.95, y: -0.8 },
    agentState: 'idle',
    chatThinking: false,
    headpatActive: false,
  };

  // In auto mode (unhovered, after attention window), gaze does NOT lock onto raw cursor
  let res;
  for (let i = 0; i < 40; i++) {
    res = ctrl.sample({ ...baseInput, gazeMode: 'auto', nowMs: 10_000 + i * 50 });
  }
  assert.ok(Math.abs(res.gaze.x - 0.95) > 0.25, `auto mode should not lock to cursor x=0.95, got ${res.gaze.x}`);

  // When hovered in auto mode, gaze tracks toward cursor
  for (let i = 0; i < 60; i++) {
    res = ctrl.sample({ ...baseInput, gazeMode: 'auto', hovered: true, nowMs: 20_000 + i * 50 });
  }
  assert.ok(res.gaze.x > 0.75, `hovered auto mode should follow cursor, got ${res.gaze.x}`);

  // In autonomous mode, even hovered does not lock to cursor
  for (let i = 0; i < 80; i++) {
    res = ctrl.sample({ ...baseInput, gazeMode: 'autonomous', hovered: true, nowMs: 30_000 + i * 50 });
  }
  assert.ok(Math.abs(res.gaze.x - 0.95) > 0.25, `autonomous mode must ignore cursor, got ${res.gaze.x}`);

  // In cursor mode, unhovered still tracks cursor
  for (let i = 0; i < 60; i++) {
    res = ctrl.sample({ ...baseInput, gazeMode: 'cursor', hovered: false, nowMs: 40_000 + i * 50 });
  }
  assert.ok(res.gaze.x > 0.8, `cursor mode must follow cursor, got ${res.gaze.x}`);
});

test('long idle timing stays awake past 300s, enters drowsy at 600s, nap at 900s, and wakes on interaction/agent', () => {
  let rngIdx = 0;
  const seq = [0.2, 0.1, 0.5, 0.6, 0.3, 0.7, 0.4];
  const ctrl = createAutonomousPetController({ rng: () => seq[rngIdx++ % seq.length] });

  const step = (nowMs, overrides = {}) =>
    ctrl.sample({
      dtSec: 0.5,
      nowMs,
      gazeMode: 'autonomous',
      idleRoutinesEnabled: true,
      hovered: false,
      cursor: { x: Math.sin(nowMs * 0.001), y: 0.2 },
      agentState: 'idle',
      chatThinking: false,
      headpatActive: false,
      ...overrides,
    });

  // Start at t=0
  ctrl.recordInteraction(0);
  let seenMilkTea = false;
  let seenPhone = false;
  let res;

  // Advance up to 580s: must run light routines, must NOT enter drowsy/nap early
  for (let sec = 1; sec <= 580; sec += 2) {
    res = step(sec * 1000);
    assert.notEqual(res.activity, 'drowsy', `Unexpected drowsy at ${sec}s`);
    assert.notEqual(res.activity, 'nap', `Unexpected nap at ${sec}s`);
    if (res.activity === 'milk_tea') {
      seenMilkTea = true;
      assert.equal(res.pose, 'milk_tea');
      assert.equal(res.expressionId, 'cozy');
      assert.equal(res.allowAutoBlink, false, 'milk_tea uses closed smiling eyes and disables auto-blink');
    }
    if (res.activity === 'phone') {
      seenPhone = true;
      assert.equal(res.pose, 'phone');
    }
  }
  assert.equal(seenMilkTea, true, 'Expected milk_tea idle routine before 600s');
  assert.equal(seenPhone, true, 'Expected phone idle routine before 600s');

  // At 605s -> drowsy (must never auto-blink, and must not linger in 0.02..0.32 eye-ghosting band)
  const drowsyPreset = { ParamEyeLOpen: 0.46 };
  let ghostSamples = 0;
  let closedHalfSeen = false;
  for (let ms = 600_500; ms <= 607_300; ms += 100) {
    res = step(ms, { dtSec: 0.1 });
    assert.equal(res.activity, 'drowsy');
    assert.equal(res.expressionId, 'drowsy');
    assert.equal(res.allowAutoBlink, false, 'drowsy must disable auto-blink');
    const effectiveOpen = Math.max(0, Math.min(1.25, drowsyPreset.ParamEyeLOpen + (res.paramOffsets.ParamEyeLOpen ?? 0)));
    if (effectiveOpen > 0.02 && effectiveOpen < 0.32) {
      ghostSamples += 1;
    }
    if (effectiveOpen <= 0.01) {
      closedHalfSeen = true;
    }
  }
  assert.equal(closedHalfSeen, true, 'drowsy nod second half should close eyes cleanly to 0');
  assert.ok(ghostSamples <= 5, `drowsy lingered too long in eye-ghosting band (${ghostSamples * 100}ms)`);

  // At 905s -> deep nap with nap pose, sleepy expression, no auto blink, and periodic zzz
  let sawZzz = false;
  for (let sec = 902; sec <= 920; sec += 1) {
    res = step(sec * 1000);
    assert.equal(res.activity, 'nap');
    assert.equal(res.pose, 'nap');
    assert.equal(res.expressionId, 'sleepy');
    assert.equal(res.allowAutoBlink, false);
    if (res.particleHint === 'zzz') sawZzz = true;
  }
  assert.equal(sawZzz, true, 'Expected zzz particle hint during nap');

  // Waking via Agent working immediately overrides nap and resets inactivity
  res = step(921_000, { agentState: 'working' });
  assert.equal(res.pose, 'work');
  assert.equal(res.activity, 'ambient');

  // Returning to idle stays awake (inactivity was reset)
  res = step(922_000, { agentState: 'idle' });
  assert.equal(res.activity, 'ambient');
  assert.equal(res.pose, 'default');

  // Priority hierarchy: headpat > chatThinking > agentState
  const hp = step(923_000, { agentState: 'working', chatThinking: true, headpatActive: true });
  assert.equal(hp.pose, 'default');
  const ct = step(924_000, { agentState: 'idle', chatThinking: true });
  assert.equal(ct.pose, 'think');
  const err = step(925_000, { agentState: 'error' });
  assert.equal(err.pose, 'error');
});

test('sampleSemanticStateMotion produces distinct typing cadence for working and shiver for error', () => {
  const w1 = sampleSemanticStateMotion('working', 0.2);
  const w2 = sampleSemanticStateMotion('working', 0.8);
  assert.equal(typeof w1.ParamArmL, 'number');
  assert.equal(typeof w1.ParamArmR, 'number');
  assert.notEqual(w1.ParamArmL, w2.ParamArmL);
  assert.notEqual(w1.ParamEyeBallX, w2.ParamEyeBallX);

  const e1 = sampleSemanticStateMotion('error', 0.1);
  const e2 = sampleSemanticStateMotion('error', 0.25);
  assert.notEqual(e1.ParamAngleX, e2.ParamAngleX);
});

test('agentStateSync resolves proud completion, long TTL holds, bubble preservation, preview guard, and chat priority', () => {
  // Active -> idle with default expression triggers proud celebration
  const done = resolveAgentStateTransition('working', {
    state: 'idle',
    expression: 'default',
    source: null,
    bubbleText: '',
    updatedAt: 1000,
  });
  assert.equal(done.expressionId, 'proud');
  assert.equal(done.durationMs, 3200);

  // Idle -> idle stays default
  const stillIdle = resolveAgentStateTransition('idle', {
    state: 'idle',
    expression: 'default',
    source: null,
    bubbleText: '',
    updatedAt: 1000,
  });
  assert.equal(stillIdle.expressionId, 'default');
  assert.equal(stillIdle.durationMs, 1200);

  // Active error state respects full TTL (not clobbered to 4500ms)
  const err = resolveAgentStateTransition('working', {
    state: 'error',
    expression: '',
    source: 'OpenCode',
    bubbleText: 'err',
    updatedAt: 1000,
    ttlSec: 30,
  });
  assert.equal(err.expressionId, 'panicked');
  assert.equal(err.durationMs, 30_000);

  // Bubble event during active agent state never shortens existing hold
  assert.equal(resolveAgentBubbleHoldMs(10_000, 40_000, 5000, 'working'), 30_000);
  assert.equal(resolveAgentBubbleHoldMs(10_000, 12_000, 5000, 'idle'), 5000);

  // Routine preview blocked while agent is active so expression is not wiped
  assert.equal(resolveRoutinePreviewGuard('working', 'milk_tea').allowed, false);
  assert.equal(resolveRoutinePreviewGuard('idle', 'milk_tea').allowed, true);

  // AgentDriver yields during both headpat and chatThinking
  assert.equal(shouldSampleAgentDriver({ headpatActive: false, chatThinking: true }), false);
  assert.equal(shouldSampleAgentDriver({ headpatActive: true, chatThinking: false }), false);
  assert.equal(shouldSampleAgentDriver({ headpatActive: false, chatThinking: false }), true);
});

test('physics engine preserves explicit nap ParamBreath when breathEnabled is false', () => {
  const physics = new Live2DPhysicsEngine();
  const input = createDefaultParams();
  input.ParamBreath = 0.91;
  const out = physics.update(
    0.016,
    input,
    {
      enabled: true,
      hairStiffness: 1,
      hairDamping: 0.72,
      eyeJellyIntensity: 1,
      clothIntensity: 1,
      earBounce: 1,
      bustIntensity: 0,
      bustSoftness: 1,
      breathEnabled: false,
      breathSpeed: 1,
      breathAmp: 1,
      autoBlink: false,
      blinkInterval: 3.4,
      ledPulse: false,
    },
    false
  );
  assert.equal(out.ParamBreath, 0.91);
});
