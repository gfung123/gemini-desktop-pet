'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_LOCALE,
  getDefaultSystemPrompt,
  isDefaultSystemPrompt,
  normalizeLocale,
  resolveLocale,
} = require('./i18n.cjs');

const DEFAULT_SYSTEM_PROMPT = getDefaultSystemPrompt(DEFAULT_LOCALE);

const VALID_GAZE_MODES = new Set(['auto', 'cursor', 'autonomous']);

function buildDefaultSettings(locale = DEFAULT_LOCALE) {
  const resolvedLocale = resolveLocale(locale);
  return {
    locale: resolvedLocale,
    openAtLogin: false,
    ttsEnabled: false,
    ttsRate: 1.05,
    ttsVoiceURI: '',
    systemPrompt: getDefaultSystemPrompt(resolvedLocale),
    gazeMode: 'auto',
    idleRoutinesEnabled: true,
  };
}

const DEFAULT_SETTINGS = Object.freeze(buildDefaultSettings(DEFAULT_LOCALE));

function sanitizeSettings(raw, fallbackLocale = DEFAULT_LOCALE) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const locale = normalizeLocale(src.locale) || resolveLocale(fallbackLocale);
  const defaults = buildDefaultSettings(locale);
  const rateNum = typeof src.ttsRate === 'number' && Number.isFinite(src.ttsRate) ? src.ttsRate : defaults.ttsRate;
  const rawGaze = typeof src.gazeMode === 'string' ? src.gazeMode.trim().toLowerCase() : '';
  return {
    locale,
    openAtLogin: typeof src.openAtLogin === 'boolean' ? src.openAtLogin : defaults.openAtLogin,
    ttsEnabled: typeof src.ttsEnabled === 'boolean' ? src.ttsEnabled : defaults.ttsEnabled,
    ttsRate: Math.max(0.6, Math.min(1.8, Math.round(rateNum * 100) / 100)),
    ttsVoiceURI: typeof src.ttsVoiceURI === 'string' ? src.ttsVoiceURI.slice(0, 200) : defaults.ttsVoiceURI,
    systemPrompt:
      typeof src.systemPrompt === 'string' && src.systemPrompt.trim().length > 0
        ? src.systemPrompt.slice(0, 4000)
        : defaults.systemPrompt,
    gazeMode: VALID_GAZE_MODES.has(rawGaze) ? rawGaze : defaults.gazeMode,
    idleRoutinesEnabled:
      typeof src.idleRoutinesEnabled === 'boolean'
        ? src.idleRoutinesEnabled
        : defaults.idleRoutinesEnabled,
  };
}

function createSettingsStore(filePath, options = {}) {
  const freshLocale = resolveLocale(options && options.defaultLocale ? options.defaultLocale : DEFAULT_LOCALE);
  let cached = null;

  function load() {
    if (cached) return { ...cached };
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      // Preserve zh-TW for legacy settings.json files created before multi-language support
      cached = sanitizeSettings(JSON.parse(text), DEFAULT_LOCALE);
    } catch {
      cached = buildDefaultSettings(freshLocale);
    }
    return { ...cached };
  }

  function save(patch) {
    const current = load();
    const rawPatch = patch && typeof patch === 'object' ? { ...patch } : {};
    const nextLocale = normalizeLocale(rawPatch.locale) || current.locale;
    const localeChanged = nextLocale !== current.locale;
    if (localeChanged && rawPatch.systemPrompt === undefined && isDefaultSystemPrompt(current.systemPrompt)) {
      rawPatch.systemPrompt = getDefaultSystemPrompt(nextLocale);
    }
    const next = sanitizeSettings({ ...current, ...rawPatch, locale: nextLocale }, nextLocale);
    cached = next;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(next, null, 2) + '\n', 'utf8');
    } catch {
      // Keep in-memory state even if disk is temporarily read-only
    }
    return { ...next };
  }

  return {
    load,
    save,
    getDefaults: (locale) => buildDefaultSettings(locale || freshLocale),
  };
}

module.exports = {
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_SETTINGS,
  buildDefaultSettings,
  sanitizeSettings,
  createSettingsStore,
};
