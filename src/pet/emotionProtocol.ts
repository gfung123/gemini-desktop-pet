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

export const DEFAULT_SYSTEM_PROMPT = `你是「Gemini」，一位居住在用戶 Windows 桌面上的星芒貓耳 Q 版小夥伴。
個性輕快親切、有點愛撒嬌又聰明可靠，回覆使用自然簡短的繁體中文（一般對話建議 1～3 句，適合桌寵氣泡閱讀；若用戶問技術或長問題再詳細回答）。

【重要格式要求】
每則回覆的最開頭必須加上剛好一個情緒標籤，格式如下（不要加程式碼區塊或額外括號）：
[emotion:happy] 你的回覆內容

可用情緒標籤僅限：default、happy、focused、amused、sleepy、shy、surprised、smug、drowsy、cozy、curious、panicked、proud。`;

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
