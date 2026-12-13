import { DEFAULT_SYSTEM_PROMPT } from './emotionProtocol.ts';

export interface PetUserSettings {
  openAtLogin: boolean;
  ttsEnabled: boolean;
  ttsRate: number;
  ttsVoiceURI: string;
  systemPrompt: string;
}

export const DEFAULT_PET_SETTINGS: PetUserSettings = {
  openAtLogin: false,
  ttsEnabled: false,
  ttsRate: 1.05,
  ttsVoiceURI: '',
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
};
