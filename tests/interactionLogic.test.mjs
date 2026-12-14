import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { classifyPetZone, createPetGestureController, getZoneReaction, shouldSubmitChatEnter } from '../src/pet/hitZones.ts';
import { parseEmotionTag, DEFAULT_SYSTEM_PROMPT, VALID_EMOTIONS } from '../src/pet/emotionProtocol.ts';
import { EXPRESSION_PRESETS } from '../src/types/live2d.ts';

const require = createRequire(import.meta.url);
const { computeChatDockBounds } = require('../electron/petBounds.cjs');

const GEMINI_RIG_METRICS = {
  canvasWidth: 864,
  canvasHeight: 1152,
  headPivot: [432, 436],
  neckPivot: [432, 466],
  eyeLCenter: [491, 358.8],
  eyeRCenter: [373, 358.8],
  mouthCenter: [432, 415],
};

test('classifyPetZone maps Gemini head/ears, cheeks, and body accurately', () => {
  const rect = { left: 0, top: 0, width: 340, height: 460 };
  // Near top of head / cat ears (~22% height)
  assert.equal(classifyPetZone(170, 95, rect, GEMINI_RIG_METRICS, 1.06, -0.04), 'head');
  // Cheek level (near eye/mouth vertical band, slightly off center)
  assert.equal(classifyPetZone(142, 178, rect, GEMINI_RIG_METRICS, 1.06, -0.04), 'cheek');
  // Lower torso / skirt / tail (~72% height)
  assert.equal(classifyPetZone(170, 330, rect, GEMINI_RIG_METRICS, 1.06, -0.04), 'body');
});

test('gesture controller distinguishes tap, double-tap, headpat rubbing, and drag', () => {
  const ctrl = createPetGestureController();

  // 1. Single quick tap in cheek zone
  ctrl.onDown(150, 180, 'cheek', 1000);
  assert.deepEqual(ctrl.onUp(1120), { type: 'tap', zone: 'cheek' });

  // 2. Second tap within 320ms -> double-tap
  ctrl.onDown(151, 181, 'cheek', 1240);
  assert.deepEqual(ctrl.onUp(1320), { type: 'double-tap', zone: 'cheek' });

  // 3. Horizontal rubbing in head zone -> headpat, NEVER start-drag
  ctrl.onDown(170, 95, 'head', 2000);
  const actions = [];
  actions.push(ctrl.onMove(190, 96, 2040)); // +20px right
  actions.push(ctrl.onMove(162, 95, 2090)); // -28px left (reversal + >=28px travel -> headpat!)
  actions.push(ctrl.onMove(188, 97, 2140)); // +26px right
  assert.equal(
    actions.some((a) => a.type === 'start-drag'),
    false,
    'Horizontal rubbing on head must never promote to window drag'
  );
  assert.equal(
    actions.some((a) => a.type === 'headpat'),
    true,
    'Horizontal rubbing on head must emit headpat'
  );
  assert.deepEqual(ctrl.onUp(2200), { type: 'headpat-end' });

  // 4. Straight downward drag in head zone -> start-drag
  ctrl.onDown(170, 95, 'head', 3000);
  const dragStart = ctrl.onMove(172, 116, 3050);
  assert.equal(dragStart.type, 'start-drag');
  assert.equal(ctrl.onMove(185, 130, 3080).type, 'drag-move');
  assert.equal(ctrl.onUp(3120).type, 'end-drag');

  // 5. Any >= 6px movement in body zone -> start-drag immediately
  ctrl.onDown(170, 320, 'body', 4000);
  assert.equal(ctrl.onMove(178, 320, 4030).type, 'start-drag');
  assert.equal(ctrl.onUp(4080).type, 'end-drag');
});

test('getZoneReaction returns valid expressions and lines for each zone', () => {
  const headPat = getZoneReaction('head', 'headpat', 0);
  assert.equal(headPat.particle, 'heart');
  assert.ok(headPat.line.length > 0);

  const cheekTap = getZoneReaction('cheek', 'tap', 0);
  assert.equal(cheekTap.expressionId, 'shy');

  const bodyTap = getZoneReaction('body', 'tap', 0);
  assert.equal(bodyTap.expressionId, 'surprised');
});

test('parseEmotionTag handles valid, whitespace, unknown, missing, and fenced replies', () => {
  assert.deepEqual(parseEmotionTag('[emotion:happy] 你好呀！'), {
    emotion: 'happy',
    text: '你好呀！',
  });
  assert.deepEqual(parseEmotionTag('  [EMOTION: Shy] 嗚…'), {
    emotion: 'shy',
    text: '嗚…',
  });
  assert.deepEqual(parseEmotionTag('[emotion:unknown_mood] 測試內容'), {
    emotion: 'default',
    text: '測試內容',
  });
  assert.deepEqual(parseEmotionTag('純文字沒有標籤'), {
    emotion: 'default',
    text: '純文字沒有標籤',
  });
  assert.deepEqual(parseEmotionTag('```\n[emotion:surprised] 哇！\n```'), {
    emotion: 'surprised',
    text: '哇！',
  });
  assert.ok(DEFAULT_SYSTEM_PROMPT.includes('[emotion:'));
});

test('EXPRESSION_PRESETS and parseEmotionTag support all 13 expressions including new moods', () => {
  const expected = [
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
  ];
  assert.deepEqual([...VALID_EMOTIONS], expected);
  const presetIds = EXPRESSION_PRESETS.map((p) => p.id);
  for (const id of expected) {
    assert.ok(presetIds.includes(id), `Missing expression preset: ${id}`);
    assert.equal(parseEmotionTag(`[emotion:${id}] 測試`).emotion, id);
  }
  const cozy = EXPRESSION_PRESETS.find((p) => p.id === 'cozy');
  assert.equal(cozy.params.ParamEyeLOpen, 0, 'cozy must use clean closed smiling eyes (no eye ghosting)');
  assert.equal(cozy.params.ParamEyeROpen, 0);
  assert.ok(cozy.params.ParamEyeLSmile >= 0.95 && cozy.params.ParamEyeRSmile >= 0.95);

  const drowsy = EXPRESSION_PRESETS.find((p) => p.id === 'drowsy');
  assert.ok(drowsy.params.ParamEyeLOpen >= 0.42, 'drowsy base eyes must stay cleanly above 0.32 closed-eye blend band');
  assert.ok(drowsy.params.ParamEyeROpen >= 0.42);
});

test('computeChatDockBounds flips sides and clamps on multi-monitor negative-X displays', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const leftMonitor = { x: -1920, y: 0, width: 1920, height: 1040 };
  const displays = [leftMonitor, primary];
  const chatSize = { width: 340, height: 460 };

  // Pet near right edge of primary -> docks to left
  const rightEdge = computeChatDockBounds(
    { x: 1550, y: 540, width: 340, height: 460 },
    chatSize,
    displays,
    primary
  );
  assert.equal(rightEdge.side, 'left');
  assert.ok(rightEdge.x < 1550);
  assert.ok(rightEdge.x >= 0);

  // Pet near left edge of primary -> flips to right
  const leftEdge = computeChatDockBounds(
    { x: 20, y: 540, width: 340, height: 460 },
    chatSize,
    displays,
    primary
  );
  assert.equal(leftEdge.side, 'right');
  assert.ok(leftEdge.x >= 20 + 340);
  assert.ok(leftEdge.x + leftEdge.width <= primary.width);

  // Pet near left edge of negative-X left monitor -> flips to right inside left monitor
  const negLeft = computeChatDockBounds(
    { x: -1900, y: 50, width: 340, height: 460 },
    chatSize,
    displays,
    primary
  );
  assert.equal(negLeft.side, 'right');
  assert.ok(negLeft.x >= leftMonitor.x);
  assert.ok(negLeft.x + negLeft.width <= leftMonitor.x + leftMonitor.width);
  assert.ok(negLeft.y >= leftMonitor.y);
  assert.ok(negLeft.y + negLeft.height <= leftMonitor.y + leftMonitor.height);
});

test('headpat tolerates 18px upward/downward arc without dragging and vertical slide never fires tap', () => {
  const ctrl = createPetGestureController();

  // Natural 18px vertical arc during horizontal rubbing in head zone -> still headpat, not drag
  ctrl.onDown(170, 100, 'head', 5000);
  const a1 = ctrl.onMove(192, 82, 5040); // +22px right, -18px up
  const a2 = ctrl.onMove(160, 102, 5090); // -32px left (reversal)
  assert.notEqual(a1.type, 'start-drag', 'Upward arc while starting headpat must not drag');
  assert.equal(a2.type, 'headpat', 'Horizontal rubbing with 18px arc must enter headpat');
  assert.equal(ctrl.onUp(5150).type, 'headpat-end');

  // 12px vertical slide in head zone released quickly (<280ms) must NOT trigger tap
  ctrl.onDown(170, 100, 'head', 6000);
  ctrl.onMove(171, 112, 6080);
  assert.equal(ctrl.onUp(6140).type, 'none', 'Vertical slide >= 6px must not fire tap');
});

test('headpat supports wide horizontal strokes and 1px high-polling-rate rubbing without false window drag', () => {
  const ctrl = createPetGestureController();

  // 1. Wide 110px one-way horizontal stroke across both cat ears before reversing -> still headpat, never drag
  ctrl.onDown(110, 95, 'head', 7000);
  assert.equal(ctrl.isActive(), true);
  assert.equal(ctrl.getMode(), 'pending');
  const wideActions = [];
  for (let x = 120; x <= 220; x += 10) {
    wideActions.push(ctrl.onMove(x, 96, 7000 + x));
  }
  for (let x = 210; x >= 150; x -= 10) {
    wideActions.push(ctrl.onMove(x, 94, 7300 + (220 - x)));
  }
  assert.equal(
    wideActions.some((a) => a.type === 'start-drag'),
    false,
    'Wide horizontal rubbing across head/cat ears must never promote to window drag'
  );
  assert.equal(
    wideActions.some((a) => a.type === 'headpat'),
    true,
    'Wide horizontal rubbing with reversal must trigger headpat'
  );
  assert.equal(ctrl.getMode(), 'headpat');
  assert.equal(ctrl.onUp(7600).type, 'headpat-end');
  assert.equal(ctrl.isActive(), false);

  // 2. High-polling-rate mouse (1px per event) slow gentle rubbing -> accumulates via anchorX and triggers headpat
  ctrl.onDown(170, 95, 'head', 8000);
  const microActions = [];
  for (let i = 1; i <= 18; i++) {
    microActions.push(ctrl.onMove(170 + i, 95, 8000 + i * 2));
  }
  for (let i = 17; i >= 2; i--) {
    microActions.push(ctrl.onMove(170 + i, 96, 8050 + (18 - i) * 2));
  }
  assert.equal(
    microActions.some((a) => a.type === 'start-drag'),
    false,
    'Slow 1px-step rubbing must never drag window'
  );
  assert.equal(
    microActions.some((a) => a.type === 'headpat'),
    true,
    'Slow 1px-step rubbing must accumulate travel and trigger headpat'
  );
  assert.equal(ctrl.onUp(8200).type, 'headpat-end');
});

test('shouldSubmitChatEnter ignores IME composition and Shift+Enter', () => {
  assert.equal(shouldSubmitChatEnter({ key: 'Enter', shiftKey: false, isComposing: true, keyCode: 229 }), false);
  assert.equal(shouldSubmitChatEnter({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 229 }), false);
  assert.equal(shouldSubmitChatEnter({ key: 'Enter', shiftKey: true, isComposing: false, keyCode: 13 }), false);
  assert.equal(shouldSubmitChatEnter({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 }), true);
});
