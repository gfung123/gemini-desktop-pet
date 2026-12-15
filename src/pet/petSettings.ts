import { DEFAULT_LOCALE, type SupportedLocale } from '../i18n/index.ts';
import { DEFAULT_SYSTEM_PROMPT } from './emotionProtocol.ts';

export type PetGazeMode = 'auto' | 'cursor' | 'autonomous';

export interface PetUserSettings {
  locale: SupportedLocale;
  openAtLogin: boolean;
  ttsEnabled: boolean;
  ttsRate: number;
  ttsVoiceURI: string;
  systemPrompt: string;
  gazeMode: PetGazeMode;
  idleRoutinesEnabled: boolean;
}

export const DEFAULT_PET_SETTINGS: PetUserSettings = {
  locale: DEFAULT_LOCALE,
  openAtLogin: false,
  ttsEnabled: false,
  ttsRate: 1.05,
  ttsVoiceURI: '',
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  gazeMode: 'auto',
  idleRoutinesEnabled: true,
};
