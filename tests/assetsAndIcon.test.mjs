import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { ALL_POSE_LAYER_IDS } from '../src/pet/poseCatalog.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('gemini rig manifest parses cleanly with 50 base + 15 pose/prop/fx part files', () => {
  const rigPath = path.join(ROOT, 'public', 'characters', 'gemini', 'rig.json');
  const raw = JSON.parse(fs.readFileSync(rigPath, 'utf8'));
  const manifest = parseRigManifest(raw, 'gemini');
  assert.equal(manifest.parts.length, 50 + ALL_POSE_LAYER_IDS.length);
  const poseSet = new Set(ALL_POSE_LAYER_IDS);
  const byId = new Map(manifest.parts.map((p) => [p.id, p]));
  for (const poseId of ALL_POSE_LAYER_IDS) {
    const part = byId.get(poseId);
    assert.ok(part, `Missing pose/prop/fx part in rig.json: ${poseId}`);
    assert.equal(part.visible, false, `Pose part ${poseId} must default visible=false`);
    assert.equal(part.opacity, 0, `Pose part ${poseId} must default opacity=0`);
    assert.ok(part.bounds.w > 0 && part.bounds.h > 0, `Invalid bounds on ${poseId}`);
    assert.ok(
      part.bounds.x >= 0 && part.bounds.y >= 0 && part.bounds.x + part.bounds.w <= manifest.canvasWidth && part.bounds.y + part.bounds.h <= manifest.canvasHeight,
      `Bounds out of canvas range on ${poseId}`
    );
  }
  assert.ok(
    byId.get('prop_milk_tea').zIndex > byId.get('arm_L_milk_tea').zIndex,
    'prop_milk_tea must render in front of arm_L_milk_tea so palm/sleeve never hides the milk tea & boba'
  );
  for (const part of manifest.parts) {
    const rel = part.src.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, 'public', rel);
    assert.equal(fs.existsSync(fullPath), true, `Missing part image: ${fullPath}`);
    const buf = fs.readFileSync(fullPath);
    assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `Invalid PNG header: ${fullPath}`);
    if (!poseSet.has(part.id)) {
      assert.equal(part.visible, true, `Base part ${part.id} must remain visible=true`);
      assert.equal(part.opacity, 1, `Base part ${part.id} must remain opacity=1`);
    }
  }
});

test('generated app icon (.ico) and tray icon (.png) exist with valid headers', () => {
  const icoPath = path.join(ROOT, 'build', 'icon.ico');
  const trayPath = path.join(ROOT, 'public', 'tray-icon.png');
  assert.equal(fs.existsSync(icoPath), true, 'Missing build/icon.ico');
  assert.equal(fs.existsSync(trayPath), true, 'Missing public/tray-icon.png');

  const icoBuf = fs.readFileSync(icoPath);
  assert.equal(icoBuf[0], 0x00);
  assert.equal(icoBuf[1], 0x00);
  assert.equal(icoBuf[2], 0x01);
  assert.equal(icoBuf[3], 0x00);
  assert.ok(icoBuf[4] >= 1, 'ICO must contain at least 1 image');

  const pngBuf = fs.readFileSync(trayPath);
  assert.deepEqual([...pngBuf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});
