import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySpecialPartKind,
  computeChinCoupledArmOffset,
  computeChinCoupledArmWeight,
  computeHandPropMotion,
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

test('computeChinCoupledArmWeight anchors elbow below shoulder and peaks at upward chin fingertips', () => {
  assert.equal(computeChinCoupledArmWeight(631, 505, 418), 0);
  assert.equal(computeChinCoupledArmWeight(505, 505, 418), 0);
  assert.equal(computeChinCoupledArmWeight(418, 505, 418), 1);
  const mid = computeChinCoupledArmWeight(461.5, 505, 418);
  assert.ok(mid > 0.45 && mid < 0.55, `expected ~0.5 mid weight, got ${mid}`);
});

test('computeHandPropMotion matches arm_L direction for single-hand props and stays calm for two-hand props', () => {
  // Single-hand left prop (milk tea at x=525, headCenter=432): positive ParamArmL rotates negative (toward mouth)
  const tea = computeHandPropMotion({
    rootX: 525,
    headCenterX: 432,
    armL: 0.8,
    armR: 0,
    breath: 0.5,
    skirtSway: 0,
    bodyZRad: 0,
  });
  assert.equal(tea.side, 'left');
  assert.equal(tea.depthParallax, 1.0);
  assert.equal(tea.dx, 0, 'single-hand prop must rotate rigidly with shoulder pivot without extra dx drift');
  assert.equal(tea.dy, 0, 'single-hand prop must rotate rigidly with shoulder pivot without extra dy drift');
  assert.ok(tea.rotRad < 0, `expected negative rotation matching arm_L lift, got ${tea.rotRad}`);

  // Centered two-hand prop (phone/pillow at x=432): uses both arms and depthParallax=1.0
  const phone = computeHandPropMotion({
    rootX: 432,
    headCenterX: 432,
    armL: 0,
    armR: 0.2,
    breath: 0.5,
    skirtSway: 0,
    bodyZRad: 0,
  });
  assert.equal(phone.side, 'center');
  assert.equal(phone.depthParallax, 1.0);
  assert.ok(phone.rotRad !== 0, 'centered two-hand prop should react to ParamArmR');
});
