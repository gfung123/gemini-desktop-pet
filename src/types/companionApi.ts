import type { EmotionId } from '../pet/emotionProtocol';
import type { PetUserSettings } from '../pet/petSettings';
import type { PetCursorTick } from './petBridge';

export interface SidecarStatus {
  status: string;
  ready: boolean;
  cookie_source?: string | null;
  error_code?: string | null;
  error?: string | null;
  model?: string;
}

export interface ChatSendResult {
  ok: boolean;
  status: number;
  data: {
    reply?: string;
    emotion?: EmotionId;
    raw_reply?: string;
    session_turns?: number;
    error_code?: string;
    detail?: string;
    error?: string;
  };
}

export interface AgentSyncSnapshot {
  state: 'idle' | 'listening' | 'thinking' | 'speaking' | 'working' | 'error';
  expression: string;
  source: string | null;
  bubbleText: string;
  updatedAt: number | null;
  ttlSec?: number;
}

export interface ServerInfo {
  port: number;
  origin: string;
  integrationsDir?: string;
  isPackaged?: boolean;
}

export type PetPreviewRoutineId = 'milk_tea' | 'phone' | 'drowsy' | 'nap' | 'stretch_yawn' | 'reset';

export type CompanionPetEvent =
  | { type: 'chat:thinking'; message?: string }
  | { type: 'chat:reply'; reply: string; emotion: EmotionId; sessionTurns?: number }
  | { type: 'chat:auth-required'; detail?: string }
  | { type: 'chat:error'; detail?: string }
  | { type: 'chat:status'; status: SidecarStatus }
  | { type: 'agent:bubble'; text: string; state?: string; expression?: string; source?: string | null; durationMs?: number }
  | { type: 'agent:state'; agent: AgentSyncSnapshot }
  | { type: 'settings:changed'; settings: PetUserSettings }
  | { type: 'pet:preview-routine'; activity: PetPreviewRoutineId };

export type StandalonePetMainAction =
  | { type: 'lock-changed'; locked: boolean }
  | { type: 'visibility-changed'; visible: boolean }
  | { type: 'before-quit' };

export interface StandalonePetAPI {
  setMousePassthrough: (passthrough: boolean, ctrlUnlockArmed?: boolean) => void;
  startDrag: () => void;
  dragMove: () => void;
  endDrag: () => void;
  wheelZoom: (deltaY: number) => void;
  startResize: () => void;
  resizeMove: () => void;
  endResize: () => void;
  resetBounds: () => void;
  setVisible: (visible: boolean) => void;
  setClickThroughLocked: (locked: boolean) => void;
  showContextMenu: () => void;
  toggleChat: () => void;
  openChat: () => void;
  closePet: () => void;
  getSettings: () => Promise<PetUserSettings>;
  onCursorTick: (cb: (tick: PetCursorTick) => void) => () => void;
  onMainAction: (cb: (action: StandalonePetMainAction) => void) => () => void;
  onPetEvent: (cb: (ev: CompanionPetEvent) => void) => () => void;
}

export interface CompanionWindowAPI {
  closeChat: () => void;
  getServerInfo: () => Promise<ServerInfo>;
  getAgentState: () => Promise<AgentSyncSnapshot>;
  openIntegrationsFolder: () => Promise<boolean>;
  getSettings: () => Promise<PetUserSettings>;
  updateSettings: (patch: Partial<PetUserSettings>) => Promise<PetUserSettings>;
  getChatStatus: () => Promise<SidecarStatus>;
  reloadCookies: () => Promise<SidecarStatus>;
  sendChat: (message: string) => Promise<ChatSendResult>;
  resetChat: () => Promise<{ ok: boolean }>;
  previewRoutine: (activity: PetPreviewRoutineId) => Promise<boolean>;
  openExternalUrl: (url: string) => Promise<boolean>;
  onStatusChanged: (cb: (status: SidecarStatus) => void) => () => void;
  onSettingsChanged: (cb: (settings: PetUserSettings) => void) => () => void;
  onAgentStateChanged: (cb: (agent: AgentSyncSnapshot) => void) => () => void;
}

declare global {
  interface Window {
    standalonePetAPI?: StandalonePetAPI;
    companionAPI?: CompanionWindowAPI;
  }
}
