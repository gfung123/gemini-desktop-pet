import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  Globe,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  Sparkles,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AgentSyncSnapshot, PetPreviewRoutineId, SidecarStatus } from '../types/companionApi';
import { buildAgentGuides, type AgentGuideId } from '../pet/agentGuides';
import { DEFAULT_SYSTEM_PROMPT } from '../pet/emotionProtocol';
import { shouldSubmitChatEnter } from '../pet/hitZones';
import { DEFAULT_PET_SETTINGS, type PetGazeMode, type PetUserSettings } from '../pet/petSettings';
import {
  LOCALE_OPTIONS,
  formatSidecarError,
  formatTemplate,
  getDefaultSystemPrompt,
  getMessages,
  resolveLocale,
  type SupportedLocale,
} from '../i18n/index';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  emotion?: string;
  i18nKey?: 'welcome' | 'resetGreeting';
}

interface VoiceChoice {
  voiceURI: string;
  label: string;
}

export function ChatWindow() {
  const [tab, setTab] = useState<'chat' | 'settings'>('chat');
  const [status, setStatus] = useState<SidecarStatus>({
    status: 'starting',
    ready: false,
    error_code: 'starting',
    error: '',
  });
  const [settings, setSettings] = useState<PetUserSettings>({ ...DEFAULT_PET_SETTINGS });
  const [promptDraft, setPromptDraft] = useState<string>(DEFAULT_SYSTEM_PROMPT);
  const [serverOrigin, setServerOrigin] = useState<string>('http://127.0.0.1:18995');
  const [integrationsDir, setIntegrationsDir] = useState<string>('');
  const [agentState, setAgentState] = useState<AgentSyncSnapshot>({
    state: 'idle',
    expression: 'default',
    source: null,
    bubbleText: '',
    updatedAt: null,
  });
  const [selectedGuide, setSelectedGuide] = useState<AgentGuideId>('opencode');
  const [showManualSnippet, setShowManualSnippet] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testingAgent, setTestingAgent] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: getMessages(DEFAULT_PET_SETTINGS.locale).chat.welcome,
      emotion: 'happy',
      i18nKey: 'welcome',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [voices, setVoices] = useState<VoiceChoice[]>([]);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const scrollToBottom = useCallback(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, sending, tab, scrollToBottom]);

  // Load available browser TTS voices for settings picker
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      const mapped: VoiceChoice[] = list
        .filter((v) => /^(zh|ja|en)/i.test(v.lang))
        .map((v) => ({
          voiceURI: v.voiceURI,
          label: `${v.name} (${v.lang})`,
        }));
      setVoices(mapped);
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  // Initial hydration + subscriptions from Electron main process
  useEffect(() => {
    const api = window.companionAPI;
    if (!api) return;

    void api.getSettings().then((s) => {
      if (s) {
        setSettings(s);
        setPromptDraft(s.systemPrompt);
      }
    });
    void api.getChatStatus().then((st) => {
      if (st) setStatus(st);
    });
    void api.getServerInfo().then((info) => {
      if (info?.origin) setServerOrigin(info.origin);
      if (info?.integrationsDir) setIntegrationsDir(info.integrationsDir);
    });
    void api.getAgentState?.().then((ag) => {
      if (ag) setAgentState(ag);
    });

    const offStatus = api.onStatusChanged((st) => setStatus(st));
    const offSettings = api.onSettingsChanged((s) => {
      setSettings(s);
      setPromptDraft(s.systemPrompt);
    });
    const offAgent = api.onAgentStateChanged?.((ag) => setAgentState(ag));
    return () => {
      offStatus();
      offSettings();
      offAgent?.();
    };
  }, []);

  const handleUpdateSetting = async (patch: Partial<PetUserSettings>) => {
    const api = window.companionAPI;
    if (!api) return;
    const next = await api.updateSettings(patch);
    setSettings(next);
  };

  const handleReloadCookies = async () => {
    const api = window.companionAPI;
    if (!api || reloading) return;
    setReloading(true);
    try {
      const st = await api.reloadCookies();
      setStatus(st);
    } finally {
      setReloading(false);
    }
  };

  const locale: SupportedLocale = resolveLocale(settings.locale);
  const msg = getMessages(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = msg.chat.windowTitle;
  }, [locale, msg.chat.windowTitle]);

  const handleResetChat = async () => {
    const api = window.companionAPI;
    if (!api || sending) return;
    await api.resetChat();
    setMessages([
      {
        id: `reset-${Date.now()}`,
        role: 'assistant',
        text: msg.chat.resetGreeting,
        emotion: 'happy',
        i18nKey: 'resetGreeting',
      },
    ]);
    inputRef.current?.focus();
  };

  const handleSend = async () => {
    const api = window.companionAPI;
    const text = input.trim();
    if (!api || !text || sending) return;

    setInput('');
    setSending(true);
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', text },
    ]);

    try {
      const res = await api.sendChat(text);
      if (res.ok && res.data?.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: res.data.reply || '',
            emotion: res.data.emotion,
          },
        ]);
      } else if (res.status === 401) {
        setStatus({
          status: 'ok',
          ready: false,
          error_code: 'not_logged_in',
          error: res.data?.detail || msg.status.loginExpired,
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `sys-${Date.now()}`,
            role: 'system',
            text: msg.chat.reloginNeeded,
          },
        ]);
      } else {
        const detail = res.data?.detail || res.data?.error || msg.chat.replyFailedFallback;
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'system',
            text: formatTemplate(msg.chat.replyFailed, { detail }),
          },
        ]);
      }
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      shouldSubmitChatEnter({
        key: e.key,
        shiftKey: e.shiftKey,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.keyCode,
      })
    ) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleTestAgentState = async (
    state: AgentSyncSnapshot['state'],
    expression: string,
    bubbleText: string
  ) => {
    if (testingAgent) return;
    setTestingAgent(true);
    try {
      await fetch(`${serverOrigin}/api/agent/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: msg.settings.testSource,
          state,
          expression,
          bubbleText,
          ttlSec: state === 'idle' ? 0 : 12,
        }),
      });
    } catch {
      // ignore network error
    } finally {
      setTestingAgent(false);
    }
  };

  const handleResetAgentState = async () => {
    try {
      await fetch(`${serverOrigin}/api/agent/interrupt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetState: true }),
      });
    } catch {
      // ignore
    }
  };

  const handlePreviewRoutine = async (activity: PetPreviewRoutineId) => {
    try {
      await window.companionAPI?.previewRoutine?.(activity);
    } catch {
      // ignore
    }
  };

  const agentGuides = buildAgentGuides(serverOrigin, integrationsDir, locale);
  const activeGuide = agentGuides.find((g) => g.id === selectedGuide) ?? agentGuides[0];
  const emotionBadge: Record<string, string> = msg.emotions;

  const agentStateLabel: Record<AgentSyncSnapshot['state'], string> = {
    idle: msg.agentStates.idle,
    listening: msg.agentStates.listening,
    thinking: msg.agentStates.thinking,
    speaking: msg.agentStates.speaking,
    working: msg.agentStates.working,
    error: msg.agentStates.error,
  };

  const statusDotColor = status.ready
    ? '#34d399'
    : status.error_code === 'starting'
      ? '#fbbf24'
      : '#f87171';

  const statusLabel = status.ready
    ? msg.status.connected
    : status.error_code === 'starting'
      ? msg.status.starting
      : msg.status.notLoggedIn;

  const localizedSidecarError = formatSidecarError(locale, status);
  const showOnboarding = !status.ready && status.error_code !== 'starting';

  return (
    <div
      className="w-screen h-screen flex flex-col overflow-hidden rounded-2xl text-slate-100 shadow-2xl"
      style={{
        background: 'rgba(15, 18, 34, 0.90)',
        backdropFilter: 'blur(20px)',
        border: '1px solid rgba(167, 139, 250, 0.28)',
      }}
    >
      {/* Top Header Bar (Draggable) */}
      <div
        className="app-drag-region flex items-center justify-between px-3.5 py-2.5 shrink-0"
        style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="./characters/gemini/avatar.png"
            alt="Gemini"
            className="w-7 h-7 rounded-full object-cover ring-1 ring-violet-400/50 shrink-0"
          />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-tight text-white flex items-center gap-1.5">
              <span>Gemini</span>
              <Sparkles size={12} className="text-violet-300" />
            </div>
            <div className="text-[10.5px] text-slate-300/85 flex items-center gap-1.5 truncate">
              <span
                className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: statusDotColor }}
              />
              <span className="truncate">{statusLabel}</span>
            </div>
          </div>
        </div>

        <div className="app-no-drag flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleUpdateSetting({ ttsEnabled: !settings.ttsEnabled })}
            title={settings.ttsEnabled ? msg.chat.ttsDisableTitle : msg.chat.ttsEnableTitle}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            {settings.ttsEnabled ? <Volume2 size={14} className="text-violet-300" /> : <VolumeX size={14} />}
          </button>
          <button
            type="button"
            onClick={() => void handleResetChat()}
            title={msg.chat.newChatTitle}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            onClick={() => setTab(tab === 'chat' ? 'settings' : 'chat')}
            title={msg.chat.settingsTitle}
            className={`p-1.5 rounded-lg transition cursor-pointer ${
              tab === 'settings'
                ? 'bg-violet-500/30 text-violet-200'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            onClick={() => window.companionAPI?.closeChat()}
            title={msg.chat.closeTitle}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {tab === 'settings' ? (
        <div className="pet-scroll flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5 text-[12px]">
          {/* Language Switcher */}
          <div
            className="rounded-xl p-3 space-y-2"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <div className="flex items-center gap-1.5 font-medium text-slate-100">
              <Globe size={13} className="text-violet-300" />
              <span>{msg.settings.languageTitle}</span>
            </div>
            <div className="text-[11px] text-slate-400">{msg.settings.languageDesc}</div>
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              {LOCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleUpdateSetting({ locale: opt.id })}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    locale === opt.id
                      ? 'bg-violet-500/35 text-violet-100 border border-violet-400/40'
                      : 'bg-white/6 text-slate-300 hover:bg-white/12 border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Startup & Speech Toggles */}
          <div
            className="rounded-xl p-3 space-y-2.5"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-slate-100">{msg.settings.openAtLoginTitle}</div>
                <div className="text-[11px] text-slate-400">{msg.settings.openAtLoginDesc}</div>
              </div>
              <input
                type="checkbox"
                checked={settings.openAtLogin}
                onChange={(e) => void handleUpdateSetting({ openAtLogin: e.target.checked })}
                className="accent-violet-500 w-4 h-4 cursor-pointer"
              />
            </label>

            <div className="h-px bg-white/8" />

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-slate-100">{msg.settings.ttsTitle}</div>
                <div className="text-[11px] text-slate-400">{msg.settings.ttsDesc}</div>
              </div>
              <input
                type="checkbox"
                checked={settings.ttsEnabled}
                onChange={(e) => void handleUpdateSetting({ ttsEnabled: e.target.checked })}
                className="accent-violet-500 w-4 h-4 cursor-pointer"
              />
            </label>

            {settings.ttsEnabled && (
              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>{msg.settings.ttsRate}</span>
                  <span>{settings.ttsRate.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.5}
                  step={0.05}
                  value={settings.ttsRate}
                  onChange={(e) => void handleUpdateSetting({ ttsRate: Number(e.target.value) })}
                  className="w-full accent-violet-500"
                />
                {voices.length > 0 && (
                  <select
                    value={settings.ttsVoiceURI}
                    onChange={(e) => void handleUpdateSetting({ ttsVoiceURI: e.target.value })}
                    className="w-full rounded-lg px-2 py-1.5 text-[11px] bg-slate-900/90 border border-white/10 text-slate-100 outline-none"
                  >
                    <option value="">{msg.settings.ttsAutoVoice}</option>
                    {voices.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          {/* Behavior, Gaze & Routine Previews */}
          <div
            className="rounded-xl p-3 space-y-2.5"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <div className="space-y-1.5">
              <div className="font-medium text-slate-100">{msg.settings.gazeTitle}</div>
              <div className="text-[11px] text-slate-400">{msg.settings.gazeDesc}</div>
              <div className="grid grid-cols-3 gap-1 pt-0.5">
                {(
                  [
                    { id: 'auto', label: msg.settings.gazeAuto },
                    { id: 'cursor', label: msg.settings.gazeCursor },
                    { id: 'autonomous', label: msg.settings.gazeAutonomous },
                  ] as Array<{ id: PetGazeMode; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void handleUpdateSetting({ gazeMode: opt.id })}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                      (settings.gazeMode ?? 'auto') === opt.id
                        ? 'bg-violet-500/35 text-violet-100 border border-violet-400/40'
                        : 'bg-white/6 text-slate-300 hover:bg-white/12 border border-transparent'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-px bg-white/8" />

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-slate-100">{msg.settings.idleRoutinesTitle}</div>
                <div className="text-[11px] text-slate-400">{msg.settings.idleRoutinesDesc}</div>
              </div>
              <input
                type="checkbox"
                checked={settings.idleRoutinesEnabled !== false}
                onChange={(e) => void handleUpdateSetting({ idleRoutinesEnabled: e.target.checked })}
                className="accent-violet-500 w-4 h-4 cursor-pointer"
              />
            </label>

            <div className="flex items-center gap-1 flex-wrap pt-0.5">
              <span className="text-[10.5px] text-slate-400 mr-0.5 flex items-center gap-1">
                <Play size={10} /> {msg.settings.routinePreview}
              </span>
              {(
                [
                  { id: 'milk_tea', label: msg.settings.routineMilkTea },
                  { id: 'phone', label: msg.settings.routinePhone },
                  { id: 'drowsy', label: msg.settings.routineDrowsy },
                  { id: 'nap', label: msg.settings.routineNap },
                  { id: 'reset', label: msg.settings.routineReset },
                ] as Array<{ id: PetPreviewRoutineId; label: string }>
              ).map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => void handlePreviewRoutine(btn.id)}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] cursor-pointer ${
                    btn.id === 'reset'
                      ? 'bg-white/8 hover:bg-emerald-500/30 text-slate-200'
                      : 'bg-white/8 hover:bg-violet-500/30 text-slate-200'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>

          {/* Firefox Connection Status */}
          <div
            className="rounded-xl p-3 space-y-2"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-100">{msg.settings.firefoxTitle}</span>
              <button
                type="button"
                onClick={() => void handleReloadCookies()}
                disabled={reloading}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-violet-500/20 hover:bg-violet-500/35 text-violet-200 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={11} className={reloading ? 'animate-spin' : ''} />
                {msg.settings.reloadBtn}
              </button>
            </div>
            <div className="text-[11px] text-slate-400 break-all">
              {status.ready
                ? formatTemplate(msg.status.loadedFrom, { source: status.cookie_source || 'Firefox' })
                : localizedSidecarError}
            </div>
          </div>

          {/* Custom System Prompt */}
          <div
            className="rounded-xl p-3 space-y-2"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-100">{msg.settings.promptTitle}</span>
              <button
                type="button"
                onClick={() => {
                  const nextDefault = getDefaultSystemPrompt(locale);
                  setPromptDraft(nextDefault);
                  void handleUpdateSetting({ systemPrompt: nextDefault });
                }}
                className="text-[11px] text-violet-300 hover:text-violet-200 cursor-pointer"
              >
                {msg.settings.resetPromptBtn}
              </button>
            </div>
            <textarea
              rows={5}
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              onBlur={() => {
                if (promptDraft.trim() && promptDraft !== settings.systemPrompt) {
                  void handleUpdateSetting({ systemPrompt: promptDraft });
                }
              }}
              className="pet-scroll w-full rounded-lg p-2 text-[11px] leading-relaxed bg-slate-950/70 border border-white/10 text-slate-200 outline-none focus:border-violet-400/60 resize-none"
            />
            <div className="text-[10.5px] text-slate-400">
              {msg.settings.promptHint}
            </div>
          </div>

          {/* Local Agent Driver Bridge Info & Interactive Setup Guide */}
          <div
            className="rounded-xl p-3 space-y-2.5"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium text-slate-100 flex items-center gap-1.5">
                <Terminal size={13} className="text-violet-300" />
                <span>{msg.settings.agentSyncTitle}</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                  agentState.state === 'idle'
                    ? 'bg-white/8 text-slate-300'
                    : agentState.state === 'error'
                      ? 'bg-rose-500/20 text-rose-200'
                      : 'bg-emerald-500/20 text-emerald-200'
                }`}
              >
                {agentState.source && agentState.state !== 'idle' ? `${agentState.source} · ` : ''}
                {agentStateLabel[agentState.state] || agentState.state}
              </span>
            </div>

            {/* Loopback endpoint + open folder */}
            <div className="flex items-center gap-1.5">
              <code className="flex-1 truncate px-2 py-1 rounded bg-slate-950/70 text-[10.5px] text-violet-200 border border-white/8">
                {`${serverOrigin}/api/agent/state`}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyText('endpoint', `${serverOrigin}/api/agent/state`)}
                className="p-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-slate-200 cursor-pointer"
                title={msg.settings.copyEndpointTitle}
              >
                {copiedKey === 'endpoint' ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
              </button>
              <button
                type="button"
                onClick={() => void window.companionAPI?.openIntegrationsFolder?.()}
                className="p-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-slate-200 cursor-pointer"
                title={msg.settings.openIntegrationsTitle}
              >
                <FolderOpen size={12} />
              </button>
            </div>

            {/* One-click live test controls */}
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10.5px] text-slate-400 mr-0.5 flex items-center gap-1">
                <Play size={10} /> {msg.settings.testLabel}
              </span>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('listening', 'curious', msg.settings.testBubbleListening)}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-sky-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {msg.settings.testListening}
              </button>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('thinking', 'focused', msg.settings.testBubbleThinking)}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-violet-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {msg.settings.testThinking}
              </button>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('working', 'focused', msg.settings.testBubbleWorking)}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-violet-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {msg.settings.testWorking}
              </button>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('error', 'panicked', msg.settings.testBubbleError)}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-rose-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {msg.settings.testError}
              </button>
              <button
                type="button"
                onClick={() => void handleResetAgentState()}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-emerald-500/30 text-slate-200 cursor-pointer"
              >
                {msg.settings.testReset}
              </button>
            </div>

            <div className="h-px bg-white/8" />

            {/* Tool switcher tabs */}
            <div className="flex flex-wrap gap-1">
              {agentGuides.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setSelectedGuide(g.id);
                    setShowManualSnippet(false);
                  }}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-medium transition cursor-pointer ${
                    activeGuide.id === g.id
                      ? 'bg-violet-500/35 text-violet-100 border border-violet-400/40'
                      : 'bg-white/6 text-slate-300 hover:bg-white/12 border border-transparent'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            {/* Active tool guide details */}
            <div className="rounded-lg p-2.5 space-y-2 bg-slate-950/55 border border-white/8">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-violet-200">{activeGuide.label}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200">
                  {activeGuide.badge}
                </span>
              </div>
              <p className="text-[10.5px] leading-relaxed text-slate-300">{activeGuide.summary}</p>
              <div className="text-[10px] text-slate-400 break-all">
                {msg.settings.configLocation}<code className="text-slate-200">{activeGuide.configPath}</code>
              </div>
              <ol className="list-decimal list-inside space-y-1 text-[10.5px] leading-relaxed text-slate-200">
                {activeGuide.steps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>

              {activeGuide.quickInstallCmd && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>{activeGuide.id === 'http' ? msg.settings.cliQuickCmd : msg.settings.oneClickInstallCmd}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(`cmd-${activeGuide.id}`, activeGuide.quickInstallCmd!)}
                      className="flex items-center gap-1 text-violet-300 hover:text-violet-200 cursor-pointer"
                    >
                      {copiedKey === `cmd-${activeGuide.id}` ? (
                        <>
                          <Check size={11} className="text-emerald-400" /> {msg.settings.copied}
                        </>
                      ) : (
                        <>
                          <Copy size={11} /> {msg.settings.copyCmd}
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="pet-scroll overflow-x-auto p-1.5 rounded bg-black/45 text-[10px] text-emerald-200 border border-white/8 select-text">
                    {activeGuide.quickInstallCmd}
                  </pre>
                </div>
              )}

              <div className="pt-0.5">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setShowManualSnippet((v) => !v)}
                    className="text-[10.5px] text-violet-300 hover:text-violet-200 cursor-pointer"
                  >
                    {showManualSnippet ? msg.settings.collapse : msg.settings.view} {activeGuide.snippetTitle}
                  </button>
                  {showManualSnippet && (
                    <button
                      type="button"
                      onClick={() => void handleCopyText(`snip-${activeGuide.id}`, activeGuide.snippet)}
                      className="flex items-center gap-1 text-[10px] text-violet-300 hover:text-violet-200 cursor-pointer"
                    >
                      {copiedKey === `snip-${activeGuide.id}` ? (
                        <>
                          <Check size={11} className="text-emerald-400" /> {msg.settings.copied}
                        </>
                      ) : (
                        <>
                          <Copy size={11} /> {msg.settings.copySnippet}
                        </>
                      )}
                    </button>
                  )}
                </div>
                {showManualSnippet && (
                  <pre className="pet-scroll mt-1.5 max-h-40 overflow-auto p-2 rounded bg-black/50 text-[10px] leading-relaxed text-slate-200 border border-white/8 select-text">
                    {activeGuide.snippet}
                  </pre>
                )}
              </div>

              {activeGuide.note && (
                <div className="text-[10px] leading-relaxed text-slate-400 border-t border-white/8 pt-1.5">
                  {msg.settings.tipPrefix}{activeGuide.note}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Onboarding Card when Firefox is missing or not logged in */}
          {showOnboarding && (
            <div
              className="mx-3 mt-2.5 p-3 rounded-xl space-y-2 shrink-0"
              style={{
                background: 'rgba(124, 108, 246, 0.14)',
                border: '1px solid rgba(167, 139, 250, 0.35)',
              }}
            >
              <div className="text-[12px] font-semibold text-violet-200">
                {msg.chat.onboardingTitle}
              </div>
              <div className="text-[11px] leading-relaxed text-slate-300">
                {localizedSidecarError || msg.chat.onboardingFallback}
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void window.companionAPI?.openExternalUrl('https://gemini.google.com')}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-[11px] font-medium bg-violet-500 hover:bg-violet-400 text-white transition cursor-pointer"
                >
                  <ExternalLink size={12} />
                  {msg.chat.openGeminiBtn}
                </button>
                <button
                  type="button"
                  onClick={() => void handleReloadCookies()}
                  disabled={reloading}
                  className="flex items-center gap-1 py-1.5 px-2.5 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/18 text-slate-100 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={12} className={reloading ? 'animate-spin' : ''} />
                  {msg.chat.reloadBtn}
                </button>
              </div>
            </div>
          )}

          {/* Messages List */}
          <div className="pet-scroll flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${
                  m.role === 'user'
                    ? 'items-end'
                    : m.role === 'system'
                      ? 'items-center'
                      : 'items-start'
                }`}
              >
                {m.role === 'system' ? (
                  <div className="px-2.5 py-1 rounded-full text-[10.5px] bg-amber-500/15 text-amber-200 border border-amber-400/25">
                    {m.text}
                  </div>
                ) : (
                  <div
                    className={`max-w-[86%] px-3 py-2 rounded-2xl text-[12.5px] leading-relaxed whitespace-pre-wrap break-words ${
                      m.role === 'user'
                        ? 'bg-violet-600/90 text-white rounded-br-sm'
                        : 'bg-white/9 text-slate-100 border border-white/10 rounded-bl-sm'
                    }`}
                  >
                    {m.i18nKey ? msg.chat[m.i18nKey] : m.text}
                    {m.role === 'assistant' && m.emotion && emotionBadge[m.emotion] && (
                      <div className="mt-1 text-[10px] text-violet-300/80">
                        {emotionBadge[m.emotion]}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex items-start">
                <div className="px-3 py-2 rounded-2xl rounded-bl-sm text-[12px] bg-white/8 text-violet-200 border border-white/10 animate-pulse">
                  {msg.chat.thinking}
                </div>
              </div>
            )}
            <div ref={listEndRef} />
          </div>

          {/* Input Composer */}
          <div
            className="px-3 py-2.5 shrink-0"
            style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}
          >
            <div
              className="flex items-end gap-2 rounded-xl px-2.5 py-1.5"
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.12)',
              }}
            >
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                disabled={sending}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={status.ready ? msg.chat.inputPlaceholderReady : msg.chat.inputPlaceholderNotReady}
                className="pet-scroll flex-1 max-h-24 bg-transparent text-[12.5px] text-white placeholder-slate-400 outline-none resize-none py-1"
              />
              <button
                type="button"
                disabled={sending || !input.trim()}
                onClick={() => void handleSend()}
                className="w-8 h-8 rounded-lg flex items-center justify-center bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-white transition shrink-0 cursor-pointer"
                title={msg.chat.sendTitle}
              >
                <Send size={14} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default ChatWindow;
