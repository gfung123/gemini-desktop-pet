import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseRigManifest } from '../src/characters/parseRig.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('gemini rig manifest parses cleanly with 50 existing part files', () => {
  const rigPath = path.join(ROOT, 'public', 'characters', 'gemini', 'rig.json');
  const raw = JSON.parse(fs.readFileSync(rigPath, 'utf8'));
  const manifest = parseRigManifest(raw, 'gemini');
  assert.equal(manifest.parts.length, 50);
  for (const part of manifest.parts) {
    const rel = part.src.replace(/^\.\//, '');
    const fullPath = path.join(ROOT, 'public', rel);
    assert.equal(fs.existsSync(fullPath), true, `Missing part image: ${fullPath}`);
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
