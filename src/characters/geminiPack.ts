import rawPack from './gemini/pack.json';
import type { CharacterId, CharacterPack } from './types';

export const GEMINI_CHARACTER_ID = 'gemini' as CharacterId;

export const GEMINI_PACK: CharacterPack = {
  schema: 1,
  id: GEMINI_CHARACTER_ID,
  order: rawPack.order,
  accent: rawPack.accent,
  assetBase: rawPack.assetBase,
  rigUrl: `${rawPack.assetBase}/${rawPack.rig}`,
  avatar: {
    candidates: rawPack.avatar.candidates,
    badgeStyle: rawPack.avatar.badgeStyle as 'icon' | 'portrait',
  },
  render: {
    bangsShadow: rawPack.render.bangsShadow,
    eyeGaze: rawPack.render.eyeGaze,
  },
  props: [],
  license: rawPack.license,
  i18n: rawPack.i18n,
};
