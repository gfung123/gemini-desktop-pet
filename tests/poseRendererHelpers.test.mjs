import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySpecialPartKind,
  computeChinCoupledArmOffset,
} from '../src/engine/partRoleClassifier.ts';

test('classifySpecialPartKind maps hand props, float props, head props, face fx, and chin-coupled arms', () => {
  assert.equal(classifySpecialPartKind('prop_milk_tea'), 'prop_hand');
  assert.equal(classifySpecialPartKind('prop_phone'), 'prop_hand');
  assert.equal(classifySpecialPartKind('prop_nap_pillow'), 'prop_hand');
  assert.equal(classifySpecialPartKind('prop_rice_bowl'), 'prop_hand');
  assert.equal(classifySpecialPartKind('prop_work_laptop'), 'prop_float');
  assert.equal(classifySpecialPartKind('prop_error_overlay'), 'prop_float');
  assert.equal(classifySpecialPartKind('prop_think_bubble'), 'prop_float');
  assert.equal(classifySpecialPartKind('prop_safety_helmet'), 'prop_head');
  assert.equal(classifySpecialPartKind('fx_sweat_drop'), 'face_fx');
  assert.equal(classifySpecialPartKind('fx_face_blush'), 'face_fx');
  assert.equal(classifySpecialPartKind('arm_R_think'), 'arm_chin_coupled');
  assert.equal(classifySpecialPartKind('arm_L_work'), null);
  assert.equal(classifySpecialPartKind('face_base'), null);
});

test('computeChinCoupledArmOffset keeps shoulder anchored at armV=0 and tracks head at armV=1', () => {
  const shoulder = computeChinCoupledArmOffset(0.3, -0.2, 0.25, 0);
  assert.deepEqual(shoulder, { dx: 0, dy: 0, extraRotRad: 0 });

  const hand = computeChinCoupledArmOffset(0.3, -0.2, 0.25, 1);
  assert.ok(hand.dx > 0, `expected positive dx for positive ax, got ${hand.dx}`);
  assert.ok(hand.dy > 0, `expected positive dy for negative ay (head pitch down), got ${hand.dy}`);
  assert.ok(hand.extraRotRad > 0, `expected positive extraRotRad for positive azRad, got ${hand.extraRotRad}`);

  const mid = computeChinCoupledArmOffset(0.3, -0.2, 0.25, 0.5);
  assert.ok(Math.abs(mid.dx) > 0 && Math.abs(mid.dx) < Math.abs(hand.dx));
});
