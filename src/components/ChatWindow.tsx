import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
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

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  emotion?: string;
}

interface VoiceChoice {
  voiceURI: string;
  label: string;
}

const EMOTION_BADGE: Record<string, string> = {
  happy: '✨ 開心',
  shy: '♡ 害羞',
  surprised: '✦ 驚訝',
  focused: '🔍 專注',
  amused: '😉 俏皮',
  sleepy: '🌙 慵懶',
  smug: '😼 得意',
  drowsy: '😪 愛睏',
  cozy: '🧋 悠閒',
  curious: '🧐 好奇',
  panicked: '💦 慌張',
  proud: '🌟 得意',
};

export function ChatWindow() {
  const [tab, setTab] = useState<'chat' | 'settings'>('chat');
  const [status, setStatus] = useState<SidecarStatus>({
    status: 'starting',
    ready: false,
    error_code: 'starting',
    error: '正在偵測本機 Firefox 的 Gemini 登入狀態…',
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
      text: '嗨～我是桌面上的 Gemini！想聊什麼、問問題，或是摸摸我的頭都可以喔 ✨',
      emotion: 'happy',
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

  const handleResetChat = async () => {
    const api = window.companionAPI;
    if (!api || sending) return;
    await api.resetChat();
    setMessages([
      {
        id: `reset-${Date.now()}`,
        role: 'assistant',
        text: '已開啟全新對話囉！這次想聊什麼呢？',
        emotion: 'happy',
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
          error: res.data?.detail || 'Firefox 的 Gemini 登入狀態已過期，請重新登入後再點「重新偵測」。',
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `sys-${Date.now()}`,
            role: 'system',
            text: '需要重新偵測 Firefox 的 Gemini 登入狀態。',
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'system',
            text: `回覆失敗：${res.data?.detail || res.data?.error || '請稍後再試'}`,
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
          source: '測試連動',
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

  const agentGuides = buildAgentGuides(serverOrigin, integrationsDir);
  const activeGuide = agentGuides.find((g) => g.id === selectedGuide) ?? agentGuides[0];

  const AGENT_STATE_LABEL: Record<AgentSyncSnapshot['state'], string> = {
    idle: '待命中',
    listening: '聆聽中',
    thinking: '思考中',
    speaking: '回覆中',
    working: '工作中',
    error: '發生錯誤',
  };

  const statusDotColor = status.ready
    ? '#34d399'
    : status.error_code === 'starting'
      ? '#fbbf24'
      : '#f87171';

  const statusLabel = status.ready
    ? 'Firefox Gemini 已連線'
    : status.error_code === 'starting'
      ? '正在啟動連線…'
      : '尚未登入 Firefox Gemini';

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
            title={settings.ttsEnabled ? '關閉語音朗讀' : '開啟語音朗讀'}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            {settings.ttsEnabled ? <Volume2 size={14} className="text-violet-300" /> : <VolumeX size={14} />}
          </button>
          <button
            type="button"
            onClick={() => void handleResetChat()}
            title="開啟新對話"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            onClick={() => setTab(tab === 'chat' ? 'settings' : 'chat')}
            title="設定"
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
            title="收合視窗"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {tab === 'settings' ? (
        <div className="pet-scroll flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5 text-[12px]">
          {/* Startup & Speech Toggles */}
          <div
            className="rounded-xl p-3 space-y-2.5"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-slate-100">開機自動啟動</div>
                <div className="text-[11px] text-slate-400">登入 Windows 時自動召喚 Gemini 桌寵</div>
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
                <div className="font-medium text-slate-100">語音朗讀回覆</div>
                <div className="text-[11px] text-slate-400">使用系統內建語音朗讀並同步口型</div>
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
                  <span>語速</span>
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
                    <option value="">自動選擇中文語音</option>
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
              <div className="font-medium text-slate-100">視線與自主活動</div>
              <div className="text-[11px] text-slate-400">決定平時要自己到處看，還是持續跟隨滑鼠</div>
              <div className="grid grid-cols-3 gap-1 pt-0.5">
                {(
                  [
                    { id: 'auto', label: '自主為主' },
                    { id: 'cursor', label: '跟隨滑鼠' },
                    { id: 'autonomous', label: '純自主' },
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
                <div className="font-medium text-slate-100">閒置日常動作</div>
                <div className="text-[11px] text-slate-400">閒置時偶爾喝奶茶、滑手機；10 分愛睏、15 分打瞌睡</div>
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
                <Play size={10} /> 日常預覽:
              </span>
              {(
                [
                  { id: 'milk_tea', label: '喝奶茶' },
                  { id: 'phone', label: '滑手機' },
                  { id: 'drowsy', label: '愛睏' },
                  { id: 'nap', label: '打瞌睡' },
                  { id: 'reset', label: '恢復正常' },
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
              <span className="font-medium text-slate-100">Firefox Gemini 連線</span>
              <button
                type="button"
                onClick={() => void handleReloadCookies()}
                disabled={reloading}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-violet-500/20 hover:bg-violet-500/35 text-violet-200 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={11} className={reloading ? 'animate-spin' : ''} />
                重新偵測
              </button>
            </div>
            <div className="text-[11px] text-slate-400 break-all">
              {status.ready
                ? `已從 ${status.cookie_source || 'Firefox'} 載入登入狀態`
                : status.error || '請先在 Firefox 登入 gemini.google.com'}
            </div>
          </div>

          {/* Custom System Prompt */}
          <div
            className="rounded-xl p-3 space-y-2"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-100">角色人設提示詞</span>
              <button
                type="button"
                onClick={() => {
                  setPromptDraft(DEFAULT_SYSTEM_PROMPT);
                  void handleUpdateSetting({ systemPrompt: DEFAULT_SYSTEM_PROMPT });
                }}
                className="text-[11px] text-violet-300 hover:text-violet-200 cursor-pointer"
              >
                還原預設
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
              修改後按右上角「新對話」按鈕立即生效。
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
                <span>外部 AI Agent 狀態連動</span>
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
                {AGENT_STATE_LABEL[agentState.state] || agentState.state}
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
                title="複製 API 端點"
              >
                {copiedKey === 'endpoint' ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
              </button>
              <button
                type="button"
                onClick={() => void window.companionAPI?.openIntegrationsFolder?.()}
                className="p-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-slate-200 cursor-pointer"
                title="開啟內建整合包資料夾"
              >
                <FolderOpen size={12} />
              </button>
            </div>

            {/* One-click live test controls */}
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10.5px] text-slate-400 mr-0.5 flex items-center gap-1">
                <Play size={10} /> 測試:
              </span>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('listening', 'curious', '正在專心聆聽你的需求…')}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-sky-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                聆聽
              </button>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('thinking', 'focused', '正在思考架構與實作方案…')}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-violet-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                思考
              </button>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('working', 'focused', '正在執行編譯與測試…')}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-violet-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                工作
              </button>
              <button
                type="button"
                disabled={testingAgent}
                onClick={() => void handleTestAgentState('error', 'panicked', '偵測到錯誤，檢查日誌中！')}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-rose-500/30 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                報錯
              </button>
              <button
                type="button"
                onClick={() => void handleResetAgentState()}
                className="px-2 py-0.5 rounded-md text-[10.5px] bg-white/8 hover:bg-emerald-500/30 text-slate-200 cursor-pointer"
              >
                重置待命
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
                設定位置：<code className="text-slate-200">{activeGuide.configPath}</code>
              </div>
              <ol className="list-decimal list-inside space-y-1 text-[10.5px] leading-relaxed text-slate-200">
                {activeGuide.steps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>

              {activeGuide.quickInstallCmd && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>{activeGuide.id === 'http' ? 'CLI 快捷指令' : '一鍵懶人包安裝指令（PowerShell）'}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(`cmd-${activeGuide.id}`, activeGuide.quickInstallCmd!)}
                      className="flex items-center gap-1 text-violet-300 hover:text-violet-200 cursor-pointer"
                    >
                      {copiedKey === `cmd-${activeGuide.id}` ? (
                        <>
                          <Check size={11} className="text-emerald-400" /> 已複製
                        </>
                      ) : (
                        <>
                          <Copy size={11} /> 複製指令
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
                    {showManualSnippet ? '收合' : '檢視'} {activeGuide.snippetTitle}
                  </button>
                  {showManualSnippet && (
                    <button
                      type="button"
                      onClick={() => void handleCopyText(`snip-${activeGuide.id}`, activeGuide.snippet)}
                      className="flex items-center gap-1 text-[10px] text-violet-300 hover:text-violet-200 cursor-pointer"
                    >
                      {copiedKey === `snip-${activeGuide.id}` ? (
                        <>
                          <Check size={11} className="text-emerald-400" /> 已複製
                        </>
                      ) : (
                        <>
                          <Copy size={11} /> 複製片段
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
                  提示：{activeGuide.note}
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
                只要在 Firefox 登入 Gemini 即可免費對話
              </div>
              <div className="text-[11px] leading-relaxed text-slate-300">
                {status.error || '請先用 Firefox 開啟並登入 gemini.google.com，完成後點下方按鈕重新偵測（免填 API Key）。'}
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void window.companionAPI?.openExternalUrl('https://gemini.google.com')}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-[11px] font-medium bg-violet-500 hover:bg-violet-400 text-white transition cursor-pointer"
                >
                  <ExternalLink size={12} />
                  開啟 gemini.google.com
                </button>
                <button
                  type="button"
                  onClick={() => void handleReloadCookies()}
                  disabled={reloading}
                  className="flex items-center gap-1 py-1.5 px-2.5 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/18 text-slate-100 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={12} className={reloading ? 'animate-spin' : ''} />
                  重新偵測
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
                    {m.text}
                    {m.role === 'assistant' && m.emotion && EMOTION_BADGE[m.emotion] && (
                      <div className="mt-1 text-[10px] text-violet-300/80">
                        {EMOTION_BADGE[m.emotion]}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex items-start">
                <div className="px-3 py-2 rounded-2xl rounded-bl-sm text-[12px] bg-white/8 text-violet-200 border border-white/10 animate-pulse">
                  Gemini 思考中…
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
                placeholder={status.ready ? '跟 Gemini 說點什麼…（Enter 送出）' : '登入 Firefox Gemini 後即可對話…'}
                className="pet-scroll flex-1 max-h-24 bg-transparent text-[12.5px] text-white placeholder-slate-400 outline-none resize-none py-1"
              />
              <button
                type="button"
                disabled={sending || !input.trim()}
                onClick={() => void handleSend()}
                className="w-8 h-8 rounded-lg flex items-center justify-center bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-white transition shrink-0 cursor-pointer"
                title="送出"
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
