'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SYSTEM_PROMPT = `你是「Gemini」，一位居住在用戶 Windows 桌面上的星芒貓耳 Q 版小夥伴。
個性輕快親切、有點愛撒嬌又聰明可靠，回覆使用自然簡短的繁體中文（一般對話建議 1～3 句，適合桌寵氣泡閱讀；若用戶問技術或長問題再詳細回答）。

【重要格式要求】
每則回覆的最開頭必須加上剛好一個情緒標籤，格式如下（不要加程式碼區塊或額外括號）：
[emotion:happy] 你的回覆內容

可用情緒標籤僅限：default、happy、focused、amused、sleepy、shy、surprised、smug、drowsy、cozy、curious、panicked、proud。`;

const VALID_GAZE_MODES = new Set(['auto', 'cursor', 'autonomous']);

const DEFAULT_SETTINGS = Object.freeze({
  openAtLogin: false,
  ttsEnabled: false,
  ttsRate: 1.05,
  ttsVoiceURI: '',
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  gazeMode: 'auto',
  idleRoutinesEnabled: true,
});

function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rateNum = typeof src.ttsRate === 'number' && Number.isFinite(src.ttsRate) ? src.ttsRate : DEFAULT_SETTINGS.ttsRate;
  const rawGaze = typeof src.gazeMode === 'string' ? src.gazeMode.trim().toLowerCase() : '';
  return {
    openAtLogin: typeof src.openAtLogin === 'boolean' ? src.openAtLogin : DEFAULT_SETTINGS.openAtLogin,
    ttsEnabled: typeof src.ttsEnabled === 'boolean' ? src.ttsEnabled : DEFAULT_SETTINGS.ttsEnabled,
    ttsRate: Math.max(0.6, Math.min(1.8, Math.round(rateNum * 100) / 100)),
    ttsVoiceURI: typeof src.ttsVoiceURI === 'string' ? src.ttsVoiceURI.slice(0, 200) : DEFAULT_SETTINGS.ttsVoiceURI,
    systemPrompt:
      typeof src.systemPrompt === 'string' && src.systemPrompt.trim().length > 0
        ? src.systemPrompt.slice(0, 4000)
        : DEFAULT_SETTINGS.systemPrompt,
    gazeMode: VALID_GAZE_MODES.has(rawGaze) ? rawGaze : DEFAULT_SETTINGS.gazeMode,
    idleRoutinesEnabled:
      typeof src.idleRoutinesEnabled === 'boolean'
        ? src.idleRoutinesEnabled
        : DEFAULT_SETTINGS.idleRoutinesEnabled,
  };
}

function createSettingsStore(filePath) {
  let cached = null;

  function load() {
    if (cached) return { ...cached };
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      cached = sanitizeSettings(JSON.parse(text));
    } catch {
      cached = { ...DEFAULT_SETTINGS };
    }
    return { ...cached };
  }

  function save(patch) {
    const current = load();
    const next = sanitizeSettings({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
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
    getDefaults: () => ({ ...DEFAULT_SETTINGS }),
  };
}

module.exports = {
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_SETTINGS,
  sanitizeSettings,
  createSettingsStore,
};
