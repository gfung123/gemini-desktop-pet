import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { ALL_POSE_LAYER_IDS } from '../src/pet/poseCatalog.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('gemini rig manifest parses cleanly with 50 base + 14 pose/prop/fx part files (unified milk tea arm)', () => {
  const rigPath = path.join(ROOT, 'public', 'characters', 'gemini', 'rig.json');
  const raw = JSON.parse(fs.readFileSync(rigPath, 'utf8'));
  const manifest = parseRigManifest(raw, 'gemini');
  assert.equal(manifest.parts.length, 50 + ALL_POSE_LAYER_IDS.length);
  assert.equal(manifest.parts.length, 64);
  const poseSet = new Set(ALL_POSE_LAYER_IDS);
  const byId = new Map(manifest.parts.map((p) => [p.id, p]));
  assert.equal(byId.has('prop_milk_tea'), false, 'Separate prop_milk_tea must be removed in favor of unified arm_L_milk_tea');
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

test('all pose arm variants cover their shoulder pivot and work/phone layers stay behind side hair', async () => {
  const { PNG } = await import('pngjs');
  const rigPath = path.join(ROOT, 'public', 'characters', 'gemini', 'rig.json');
  const raw = JSON.parse(fs.readFileSync(rigPath, 'utf8'));
  const manifest = parseRigManifest(raw, 'gemini');
  const byId = new Map(manifest.parts.map((p) => [p.id, p]));

  const poseArmIds = ALL_POSE_LAYER_IDS.filter((id) => id.startsWith('arm_L_') || id.startsWith('arm_R_'));
  assert.ok(poseArmIds.length >= 6, 'Expected pose arm variants in ALL_POSE_LAYER_IDS');

  for (const armId of poseArmIds) {
    const part = byId.get(armId);
    assert.ok(part, `Missing pose arm part: ${armId}`);
    const [pivotX, pivotY] = part.pivot;
    assert.ok(
      part.bounds.y <= pivotY,
      `${armId} bounds.y (${part.bounds.y}) must reach at or above shoulder pivotY (${pivotY}) to avoid detached arms`
    );
    assert.ok(
      part.bounds.x <= pivotX && part.bounds.x + part.bounds.w >= pivotX,
      `${armId} horizontal bounds [${part.bounds.x}, ${part.bounds.x + part.bounds.w}] must span shoulder pivotX (${pivotX})`
    );

    const fullPath = path.join(ROOT, 'public', part.src.replace(/^\.\//, ''));
    const png = PNG.sync.read(fs.readFileSync(fullPath));
    const maxRowAtPivot = Math.min(
      png.height,
      Math.max(1, Math.ceil(((pivotY - part.bounds.y + 4) / part.bounds.h) * png.height))
    );
    let opaqueNearShoulder = 0;
    for (let y = 0; y < maxRowAtPivot; y++) {
      for (let x = 0; x < png.width; x++) {
        if (png.data[(y * png.width + x) * 4 + 3] > 64) opaqueNearShoulder++;
      }
    }
    assert.ok(
      opaqueNearShoulder >= 200,
      `${armId} must contain solid upper-arm shoulder bridge pixels at/above pivotY=${pivotY} (found ${opaqueNearShoulder})`
    );
  }

  const skirtZ = byId.get('skirt_pleated').zIndex;
  const hairSideMinZ = Math.min(byId.get('hair_side_R').zIndex, byId.get('hair_side_L').zIndex);
  for (const id of ['arm_R_work', 'arm_L_work', 'prop_work_laptop', 'prop_phone', 'arm_R_phone', 'arm_L_phone']) {
    const z = byId.get(id).zIndex;
    assert.ok(z > skirtZ, `${id} (z=${z}) must render above skirt_pleated (z=${skirtZ})`);
    assert.ok(z < hairSideMinZ, `${id} (z=${z}) must render behind hair_side_R/L (z=${hairSideMinZ})`);
  }
  assert.ok(
    byId.get('prop_work_laptop').zIndex > Math.max(byId.get('arm_R_work').zIndex, byId.get('arm_L_work').zIndex),
    'prop_work_laptop must render in front of work arms'
  );
  assert.ok(
    byId.get('prop_phone').zIndex < Math.min(byId.get('arm_R_phone').zIndex, byId.get('arm_L_phone').zIndex),
    'prop_phone must render behind phone-holding hands'
  );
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
