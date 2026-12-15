import zhTW from '../../locales/zh-TW.json' with { type: 'json' };
import zhCN from '../../locales/zh-CN.json' with { type: 'json' };
import en from '../../locales/en.json' with { type: 'json' };
import ja from '../../locales/ja.json' with { type: 'json' };
import type { SidecarStatus } from '../types/companionApi.ts';

export const SUPPORTED_LOCALES = ['zh-TW', 'zh-CN', 'en', 'ja'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: SupportedLocale = 'zh-TW';

export type LocaleMessages = typeof zhTW;

export const LOCALE_MESSAGES: Record<SupportedLocale, LocaleMessages> = {
  'zh-TW': zhTW,
  'zh-CN': zhCN,
  en,
  ja,
};

export const LOCALE_OPTIONS: ReadonlyArray<{ id: SupportedLocale; label: string }> = SUPPORTED_LOCALES.map(
  (id) => ({
    id,
    label: LOCALE_MESSAGES[id].meta.name,
  })
);

const NORMALIZED_DEFAULT_PROMPTS = new Set(
  SUPPORTED_LOCALES.map((loc) => LOCALE_MESSAGES[loc].systemPrompt.default.replace(/\r\n/g, '\n').trim())
);

export function normalizeLocale(raw: unknown): SupportedLocale | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/_/g, '-').toLowerCase();
  if (!clean) return null;
  if (
    clean === 'zh-tw' ||
    clean === 'zh-hk' ||
    clean === 'zh-mo' ||
    clean.startsWith('zh-hant')
  ) {
    return 'zh-TW';
  }
  if (
    clean === 'zh-cn' ||
    clean === 'zh-sg' ||
    clean === 'zh-my' ||
    clean === 'zh' ||
    clean.startsWith('zh-hans')
  ) {
    return 'zh-CN';
  }
  if (clean === 'ja' || clean.startsWith('ja-')) {
    return 'ja';
  }
  if (clean === 'en' || clean.startsWith('en-')) {
    return 'en';
  }
  return null;
}

export function resolveLocale(locale: unknown): SupportedLocale {
  return normalizeLocale(locale) ?? DEFAULT_LOCALE;
}

export function getMessages(locale: unknown): LocaleMessages {
  return LOCALE_MESSAGES[resolveLocale(locale)];
}

export function formatTemplate(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k: string) =>
    Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : `{${k}}`
  );
}

export function getDefaultSystemPrompt(locale: unknown): string {
  return getMessages(locale).systemPrompt.default;
}

export function isDefaultSystemPrompt(prompt: unknown): boolean {
  if (typeof prompt !== 'string') return true;
  const norm = prompt.replace(/\r\n/g, '\n').trim();
  if (!norm) return true;
  return NORMALIZED_DEFAULT_PROMPTS.has(norm);
}

export function localeToSpeechLang(locale: unknown): string {
  const loc = resolveLocale(locale);
  if (loc === 'zh-TW') return 'zh-TW';
  if (loc === 'zh-CN') return 'zh-CN';
  if (loc === 'ja') return 'ja-JP';
  return 'en-US';
}

/**
 * Translates SidecarStatus error codes into the active UI language so users
 * see localized messages regardless of the Python sidecar's internal string.
 */
export function formatSidecarError(locale: unknown, status: SidecarStatus): string {
  const msg = getMessages(locale).status;
  const code = status.error_code;
  const rawErr = (status.error || '').trim();

  if (code === 'starting') return msg.detectingFirefox;
  if (code === 'missing_firefox') return msg.missingFirefox;
  if (code === 'stopped') return msg.sidecarStopped;
  if (code === 'not_logged_in') {
    if (rawErr.includes('失效') || rawErr.includes('過期') || /expired/i.test(rawErr)) {
      return msg.loginExpired;
    }
    return msg.notLoggedInDetail;
  }
  if (code === 'init_failed') {
    if (!rawErr || rawErr === '本機 Gemini 服務尚未就緒') {
      return msg.serviceNotReady;
    }
    const detail = rawErr.replace(/^Gemini 連線初始化失敗：/, '').trim();
    return formatTemplate(msg.initFailed, { detail: detail || rawErr });
  }
  if (rawErr) {
    if (rawErr.includes('尚未啟動')) return msg.serviceNotStarted;
    return rawErr;
  }
  return msg.pleaseLoginFirefox;
}
