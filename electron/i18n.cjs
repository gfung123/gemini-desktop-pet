'use strict';

const zhTW = require('../locales/zh-TW.json');
const zhCN = require('../locales/zh-CN.json');
const en = require('../locales/en.json');
const ja = require('../locales/ja.json');

const SUPPORTED_LOCALES = Object.freeze(['zh-TW', 'zh-CN', 'en', 'ja']);
const DEFAULT_LOCALE = 'zh-TW';

const MESSAGES = Object.freeze({
  'zh-TW': zhTW,
  'zh-CN': zhCN,
  en,
  ja,
});

const LOCALE_OPTIONS = Object.freeze(
  SUPPORTED_LOCALES.map((id) => ({
    id,
    label: MESSAGES[id].meta.name,
  }))
);

const DEFAULT_SYSTEM_PROMPTS = Object.freeze({
  'zh-TW': zhTW.systemPrompt.default,
  'zh-CN': zhCN.systemPrompt.default,
  en: en.systemPrompt.default,
  ja: ja.systemPrompt.default,
});

const NORMALIZED_DEFAULT_PROMPTS = new Set(
  Object.values(DEFAULT_SYSTEM_PROMPTS).map((p) => String(p).replace(/\r\n/g, '\n').trim())
);

function normalizeLocale(raw) {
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

function detectSystemLocale(rawLocale) {
  return normalizeLocale(rawLocale) || 'en';
}

function resolveLocale(locale) {
  return normalizeLocale(locale) || DEFAULT_LOCALE;
}

function getMessages(locale) {
  return MESSAGES[resolveLocale(locale)];
}

function lookupKey(obj, key) {
  const parts = String(key || '').split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function formatTemplate(template, params) {
  if (!params || typeof template !== 'string') return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k) =>
    Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : `{${k}}`
  );
}

function t(locale, key, params) {
  const dict = getMessages(locale);
  let val = lookupKey(dict, key);
  if (typeof val !== 'string') {
    val = lookupKey(MESSAGES[DEFAULT_LOCALE], key);
  }
  if (typeof val !== 'string') return key;
  return formatTemplate(val, params);
}

function getDefaultSystemPrompt(locale) {
  return DEFAULT_SYSTEM_PROMPTS[resolveLocale(locale)];
}

function isDefaultSystemPrompt(prompt) {
  if (typeof prompt !== 'string') return true;
  const norm = prompt.replace(/\r\n/g, '\n').trim();
  if (!norm) return true;
  return NORMALIZED_DEFAULT_PROMPTS.has(norm);
}

module.exports = {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  LOCALE_OPTIONS,
  MESSAGES,
  DEFAULT_SYSTEM_PROMPTS,
  normalizeLocale,
  detectSystemLocale,
  resolveLocale,
  getMessages,
  formatTemplate,
  t,
  getDefaultSystemPrompt,
  isDefaultSystemPrompt,
};
