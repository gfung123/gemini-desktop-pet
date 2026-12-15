import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  SUPPORTED_LOCALES,
  LOCALE_MESSAGES,
  formatSidecarError,
  getDefaultSystemPrompt,
  isDefaultSystemPrompt,
  localeToSpeechLang,
  normalizeLocale,
} from '../src/i18n/index.ts';
import { getZoneReaction } from '../src/pet/hitZones.ts';
import { buildAgentGuides } from '../src/pet/agentGuides.ts';

const require = createRequire(import.meta.url);
const i18nCjs = require('../electron/i18n.cjs');
const { createSettingsStore } = require('../electron/settingsStore.cjs');
const { createLocalServer } = require('../electron/localServer.cjs');

function collectKeyShape(obj, prefix = '') {
  const out = new Map();
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (Array.isArray(v)) {
      out.set(full, `array:${v.length}`);
      for (let i = 0; i < v.length; i++) {
        assert.equal(typeof v[i], 'string', `Expected string at ${full}[${i}]`);
        assert.ok(v[i].trim().length > 0, `Empty string at ${full}[${i}]`);
      }
    } else if (v && typeof v === 'object') {
      for (const [ck, cv] of collectKeyShape(v, full)) {
        out.set(ck, cv);
      }
    } else {
      assert.equal(typeof v, 'string', `Expected string at ${full}`);
      assert.ok(v.trim().length > 0, `Empty string at ${full}`);
      const placeholders = [...v.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort().join(',');
      out.set(full, `string:${placeholders}`);
    }
  }
  return out;
}

test('all 4 locale JSON files share identical keys, array lengths, and placeholder tokens', () => {
  assert.deepEqual([...SUPPORTED_LOCALES], ['zh-TW', 'zh-CN', 'en', 'ja']);
  assert.deepEqual([...i18nCjs.SUPPORTED_LOCALES], ['zh-TW', 'zh-CN', 'en', 'ja']);

  const baseShape = collectKeyShape(LOCALE_MESSAGES['zh-TW']);
  for (const loc of SUPPORTED_LOCALES) {
    const shape = collectKeyShape(LOCALE_MESSAGES[loc]);
    assert.deepEqual(
      [...shape.keys()].sort(),
      [...baseShape.keys()].sort(),
      `Locale ${loc} key mismatch vs zh-TW`
    );
    for (const [key, expectedSig] of baseShape.entries()) {
      assert.equal(shape.get(key), expectedSig, `Locale ${loc} shape/placeholder mismatch at ${key}`);
    }
    const prompt = getDefaultSystemPrompt(loc);
    assert.ok(prompt.includes('[emotion:happy]'), `Default systemPrompt for ${loc} must include [emotion:happy]`);
    assert.equal(isDefaultSystemPrompt(prompt), true);
    assert.equal(i18nCjs.isDefaultSystemPrompt(prompt), true);
  }
});

test('locale normalization and system locale detection map regional tags accurately', () => {
  assert.equal(normalizeLocale('zh-TW'), 'zh-TW');
  assert.equal(normalizeLocale('zh_HK'), 'zh-TW');
  assert.equal(normalizeLocale('zh-Hant-MO'), 'zh-TW');
  assert.equal(normalizeLocale('zh-CN'), 'zh-CN');
  assert.equal(normalizeLocale('zh-Hans-SG'), 'zh-CN');
  assert.equal(normalizeLocale('en-GB'), 'en');
  assert.equal(normalizeLocale('ja-JP'), 'ja');
  assert.equal(normalizeLocale('ko-KR'), null);

  assert.equal(i18nCjs.detectSystemLocale('ja-JP'), 'ja');
  assert.equal(i18nCjs.detectSystemLocale('zh-TW'), 'zh-TW');
  assert.equal(i18nCjs.detectSystemLocale('zh-CN'), 'zh-CN');
  assert.equal(i18nCjs.detectSystemLocale('fr-FR'), 'en');

  assert.equal(localeToSpeechLang('zh-TW'), 'zh-TW');
  assert.equal(localeToSpeechLang('zh-CN'), 'zh-CN');
  assert.equal(localeToSpeechLang('en'), 'en-US');
  assert.equal(localeToSpeechLang('ja'), 'ja-JP');
});

test('settingsStore detects fresh locale, preserves legacy zh-TW, and syncs default systemPrompt on locale switch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-i18n-settings-'));
  const freshFile = path.join(tmpDir, 'fresh.json');
  const legacyFile = path.join(tmpDir, 'legacy.json');
  try {
    // Fresh install with English OS locale initializes locale & systemPrompt in English
    const freshStore = createSettingsStore(freshFile, { defaultLocale: 'en' });
    const initial = freshStore.load();
    assert.equal(initial.locale, 'en');
    assert.equal(initial.systemPrompt, i18nCjs.getDefaultSystemPrompt('en'));

    // Switching locale while using default prompt auto-switches systemPrompt to Japanese
    const switchedJa = freshStore.save({ locale: 'ja' });
    assert.equal(switchedJa.locale, 'ja');
    assert.equal(switchedJa.systemPrompt, i18nCjs.getDefaultSystemPrompt('ja'));

    // Custom prompt is preserved when switching locale
    freshStore.save({ systemPrompt: 'My custom persona prompt' });
    const switchedCn = freshStore.save({ locale: 'zh-CN' });
    assert.equal(switchedCn.locale, 'zh-CN');
    assert.equal(switchedCn.systemPrompt, 'My custom persona prompt');

    // Legacy settings.json without locale preserves zh-TW
    fs.writeFileSync(legacyFile, JSON.stringify({ openAtLogin: true, ttsEnabled: false }), 'utf8');
    const legacyStore = createSettingsStore(legacyFile, { defaultLocale: 'en' });
    const legacyLoaded = legacyStore.load();
    assert.equal(legacyLoaded.locale, 'zh-TW');
    assert.equal(legacyLoaded.systemPrompt, i18nCjs.getDefaultSystemPrompt('zh-TW'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('hitZones reactions, agentGuides, and formatSidecarError localize across all 4 locales', () => {
  const headpatLines = new Set(SUPPORTED_LOCALES.map((loc) => getZoneReaction('head', 'headpat', 0, loc).line));
  assert.equal(headpatLines.size, 4, 'Each locale should have its own headpat reaction line');

  const guideSummaries = new Set(SUPPORTED_LOCALES.map((loc) => buildAgentGuides('http://127.0.0.1:18995', undefined, loc)[0].summary));
  assert.equal(guideSummaries.size, 4, 'Each locale should have its own agent guide summary');

  const missingErrors = new Set(
    SUPPORTED_LOCALES.map((loc) =>
      formatSidecarError(loc, { status: 'ok', ready: false, error_code: 'missing_firefox', error: 'raw' })
    )
  );
  assert.equal(missingErrors.size, 4, 'Each locale should localize sidecar error codes');
});

test('localServer resolves agent hook bubbleKey in the active pet locale', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pet-i18n-server-'));
  fs.writeFileSync(path.join(tmpDir, 'index.html'), '<html>ok</html>');
  let activeLocale = 'ja';
  const events = [];
  const server = createLocalServer({
    distDir: tmpDir,
    preferredPort: 0,
    getLocale: () => activeLocale,
    onPetEvent: (ev) => events.push(ev),
    sidecarClient: {
      getStatus: async () => ({ status: 'ok', ready: true }),
      reloadCookies: async () => ({ status: 'ok', ready: true }),
      sendChat: async () => ({ ok: true, status: 200, data: { reply: 'ok', emotion: 'happy' } }),
      resetChat: async () => ({ ok: true }),
    },
  });

  try {
    const { origin } = await server.start();
    const resJa = await fetch(`${origin}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'Codex',
        state: 'working',
        bubbleText: 'Editing app.ts',
        bubbleKey: 'agentHooks.toolEditFile',
        bubbleParams: { file: 'app.ts' },
      }),
    });
    const dataJa = await resJa.json();
    assert.equal(dataJa.agent.bubbleText, 'app.ts を編集中');

    activeLocale = 'zh-CN';
    const resCn = await fetch(`${origin}/api/agent/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'Codex',
        state: 'idle',
        bubbleText: 'Codex finished this turn ✨',
        bubbleKey: 'agentHooks.codexDone',
      }),
    });
    const dataCn = await resCn.json();
    assert.equal(dataCn.agent.bubbleText, 'Codex 完成这轮工作啦 ✨');

    const status = await (await fetch(`${origin}/api/agent/status`)).json();
    assert.equal(status.locale, 'zh-CN');
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
