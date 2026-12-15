import { DEFAULT_LOCALE, getDefaultSystemPrompt } from '../i18n/index.ts';

export const VALID_EMOTIONS = [
  'default',
  'happy',
  'focused',
  'amused',
  'sleepy',
  'shy',
  'surprised',
  'smug',
  'drowsy',
  'cozy',
  'curious',
  'panicked',
  'proud',
] as const;

export type EmotionId = (typeof VALID_EMOTIONS)[number];

const VALID_EMOTION_SET: ReadonlySet<string> = new Set(VALID_EMOTIONS);

const FENCE_RE = /^```[a-zA-Z0-9_-]*\s*\r?\n([\s\S]*?)\r?\n```\s*$/;
const TAG_RE = /^\s*\[\s*emotion\s*:\s*([a-zA-Z0-9_-]+)\s*\]\s*/i;

export { getDefaultSystemPrompt };
export const DEFAULT_SYSTEM_PROMPT = getDefaultSystemPrompt(DEFAULT_LOCALE);

export function parseEmotionTag(raw: string): { emotion: EmotionId; text: string } {
  let text = (raw ?? '').trim();
  if (!text) {
    return { emotion: 'default', text: '' };
  }

  const fenceMatch = FENCE_RE.exec(text);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  const tagMatch = TAG_RE.exec(text);
  if (!tagMatch) {
    return { emotion: 'default', text };
  }

  const candidate = tagMatch[1].trim().toLowerCase();
  const emotion: EmotionId = VALID_EMOTION_SET.has(candidate)
    ? (candidate as EmotionId)
    : 'default';
  const cleaned = text.slice(tagMatch[0].length).trim();
  return { emotion, text: cleaned };
}
