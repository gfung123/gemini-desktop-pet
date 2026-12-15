import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, MessageCircle } from 'lucide-react';
import {
  createDefaultParams,
  EXPRESSION_PRESETS,
  type ParamId,
  type ParamValues,
  type PhysicsConfig,
  type PhysicsExternalForce,
  type RenderOptions,
} from '../types/live2d';
import { shouldSuppressPetContextMenu } from '../types/petBridge';
import type { AgentSyncSnapshot, CompanionPetEvent, StandalonePetMainAction } from '../types/companionApi';
import { GEMINI_PACK } from '../characters/geminiPack';
import { parseRigManifest } from '../characters/parseRig';
import type { ParsedRigManifest } from '../characters/types';
import { Live2DWebGLRenderer } from '../engine/webglRenderer';
import { Live2DPhysicsEngine } from '../engine/physics';
import { AgentDriverEngine } from '../engine/agentDriver';
import { SpeechEngine, type MouthShape } from '../engine/speech';
import { buildVisemeTimeline, findSegmentAt, type Viseme, type VisemeTimeline } from '../engine/viseme';
import {
  classifyPetZone,
  createPetGestureController,
  getZoneReaction,
  type PetHitZone,
} from '../pet/hitZones';
import { DEFAULT_PET_SETTINGS, type PetUserSettings } from '../pet/petSettings';
import {
  DEFAULT_LOCALE,
  getMessages,
  localeToSpeechLang,
  resolveLocale,
  type SupportedLocale,
} from '../i18n/index';
import type { EmotionId } from '../pet/emotionProtocol';
import type { AgentSemanticState } from '../types/agentDriver';
import { createAutonomousPetController } from '../pet/autonomousMotion';
import { createPoseCrossfadeState, stepPoseCrossfade } from '../pet/poseCatalog';
import {
  resolveAgentBubbleHoldMs,
  resolveAgentStateTransition,
  resolveRoutinePreviewGuard,
  shouldSampleAgentDriver,
} from '../pet/agentStateSync';

const DEFAULT_PHYSICS: PhysicsConfig = {
  enabled: true,
  hairStiffness: 1.0,
  hairDamping: 0.72,
  eyeJellyIntensity: 1.15,
  clothIntensity: 1.15,
  earBounce: 1.15,
  bustIntensity: 1.0,
  bustSoftness: 1.0,
  breathEnabled: true,
  breathSpeed: 1.0,
  breathAmp: 1.0,
  autoBlink: true,
  blinkInterval: 3.4,
  ledPulse: true,
};

const EXPLICIT_BREATH_PHYSICS: PhysicsConfig = {
  ...DEFAULT_PHYSICS,
  breathEnabled: false,
};

const PET_RENDER_OPTIONS: RenderOptions = {
  showMeshWireframe: false,
  showPivots: false,
  showBounds: false,
  backgroundStyle: 'transparent',
  zoom: 1.06,
  panX: 0,
  panY: -0.04,
};

const VISEME_TARGETS: Record<Viseme, { open: number; form: number; funnel: number; pucker: number }> = {
  REST: { open: 0, form: 0.25, funnel: 0, pucker: 0 },
  A: { open: 0.82, form: 0.35, funnel: 0.1, pucker: 0 },
  I: { open: 0.34, form: 0.92, funnel: 0, pucker: 0 },
  U: { open: 0.42, form: -0.25, funnel: 0.65, pucker: 0.85 },
  E: { open: 0.56, form: 0.62, funnel: 0.08, pucker: 0 },
  O: { open: 0.68, form: -0.1, funnel: 0.82, pucker: 0.45 },
};

interface FloatingParticle {
  id: number;
  x: number;
  y: number;
  symbol: string;
  color: string;
  variant?: 'default' | 'zzz';
}

interface SilentLipState {
  timeline: VisemeTimeline;
  startMs: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function pointInElement(el: HTMLElement | null, x: number, y: number, pad = 6): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
}

function getExpressionParams(emotionId: string): Partial<ParamValues> {
  const preset = EXPRESSION_PRESETS.find((e) => e.id === emotionId) ?? EXPRESSION_PRESETS[0];
  return preset.params;
}

export function PetWindow() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const resizeGripRef = useRef<HTMLDivElement | null>(null);
  const actionBarRef = useRef<HTMLDivElement | null>(null);

  const rendererRef = useRef<Live2DWebGLRenderer | null>(null);
  const physicsRef = useRef<Live2DPhysicsEngine>(new Live2DPhysicsEngine());
  const speechRef = useRef<SpeechEngine>(new SpeechEngine());
  const agentDriverRef = useRef<AgentDriverEngine | null>(null);
  const rigRef = useRef<ParsedRigManifest | null>(null);
  const availablePartIdsRef = useRef<ReadonlySet<string>>(new Set());
  const gestureRef = useRef(createPetGestureController());
  const autonomousRef = useRef(createAutonomousPetController());
  const poseFadeRef = useRef(createPoseCrossfadeState());
  const agentSemanticStateRef = useRef<AgentSemanticState>('idle');
  const prevIpcAgentStateRef = useRef<AgentSemanticState>('idle');

  const [loading, setLoading] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [clickThroughLocked, setClickThroughLocked] = useState(false);
  const [ctrlUnlockReady, setCtrlUnlockReady] = useState(false);
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [bubbleSource, setBubbleSource] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [agentStatus, setAgentStatus] = useState<AgentSyncSnapshot | null>(null);
  const [hoverZone, setHoverZone] = useState<PetHitZone>('body');
  const [particles, setParticles] = useState<FloatingParticle[]>([]);
  const [locale, setLocale] = useState<SupportedLocale>(DEFAULT_LOCALE);

  const settingsRef = useRef<PetUserSettings>({ ...DEFAULT_PET_SETTINGS });
  const hoveredRef = useRef(false);
  const clickThroughLockedRef = useRef(false);
  const ctrlUnlockReadyRef = useRef(false);
  const ctrlPressedRef = useRef(false);
  const hasNativeCtrlPollingRef = useRef(false);
  const hasLeftMousePollingRef = useRef(false);
  const leftMousePressedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const isResizingRef = useRef(false);
  const gestureDownAtRef = useRef(0);
  const lastPointerMoveAtRef = useRef(0);
  const lastPassthroughRef = useRef<boolean | null>(null);
  const lastPassthroughCtrlArmedRef = useRef(false);
  const hoverHideTimerRef = useRef<number | null>(null);
  const lastPointerHitCheckRef = useRef(0);
  const suppressContextMenuUntilRef = useRef(0);

  const cursorTargetRef = useRef({ x: 0, y: 0 });
  const cursorSmoothRef = useRef({ x: 0, y: 0 });

  // Reaction & headpat animation state
  const reactionCounterRef = useRef(0);
  const particleSeqRef = useRef(0);
  const lastHeadpatParticleAtRef = useRef(0);
  const lastHeadpatLineAtRef = useRef(0);
  const headpatActiveRef = useRef(false);
  const headpatSwayRef = useRef(0);
  const chatThinkingRef = useRef(false);

  const expressionOverlayRef = useRef<{
    params: Partial<ParamValues>;
    untilMs: number;
    weight: number;
  }>({
    params: {},
    untilMs: 0,
    weight: 0,
  });

  const autoExpressionRef = useRef<{
    id: EmotionId | null;
    params: Partial<ParamValues>;
    weight: number;
  }>({
    id: null,
    params: {},
    weight: 0,
  });

  const externalForceRef = useRef<PhysicsExternalForce>({
    gravityX: 0,
    gravityY: 0,
    impulseX: 0,
    impulseY: 0,
  });

  const silentLipRef = useRef<SilentLipState | null>(null);
  const mouthShapeRef = useRef<MouthShape>({ open: 0, form: 0.25, funnel: 0, pucker: 0, energy: 0 });
  const bubbleTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  hoveredRef.current = hovered;
  clickThroughLockedRef.current = clickThroughLocked;
  ctrlUnlockReadyRef.current = ctrlUnlockReady;

  const clearBubble = useCallback(() => {
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
    setBubbleText(null);
    setBubbleSource(null);
  }, []);

  const showBubble = useCallback((text: string, durationMs?: number, source?: string | null) => {
    const clean = text.trim();
    if (!clean) {
      clearBubble();
      return;
    }
    const ms = durationMs ?? Math.max(3200, Math.min(9000, clean.length * 140 + 2200));
    setBubbleText(clean);
    setBubbleSource(source ? source.trim() : null);
    if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubbleText(null);
      setBubbleSource(null);
      bubbleTimerRef.current = null;
    }, ms);
  }, [clearBubble]);

  const showToast = useCallback((text: string) => {
    setToastText(text);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastText(null);
      toastTimerRef.current = null;
    }, 1600);
  }, []);

  const spawnParticle = useCallback(
    (x: number, y: number, kind: 'heart' | 'star' | 'sparkle' | 'zzz' | 'alert') => {
      const id = ++particleSeqRef.current;
      const symbol =
        kind === 'heart'
          ? '♡'
          : kind === 'star'
            ? '✦'
            : kind === 'zzz'
              ? 'Zzz'
              : kind === 'alert'
                ? '!'
                : '✧';
      const color =
        kind === 'heart'
          ? '#f472b6'
          : kind === 'star'
            ? '#facc15'
            : kind === 'zzz'
              ? '#c4b5fd'
              : kind === 'alert'
                ? '#fb7185'
                : '#a78bfa';
      const variant: 'default' | 'zzz' = kind === 'zzz' ? 'zzz' : 'default';
      const ttlMs = kind === 'zzz' ? 2100 : 950;
      const jitterX = (Math.random() - 0.5) * 26;
      setParticles((prev) => [...prev.slice(-8), { id, x: x + jitterX, y, symbol, color, variant }]);
      window.setTimeout(() => {
        setParticles((prev) => prev.filter((p) => p.id !== id));
      }, ttlMs);
    },
    []
  );

  const triggerExpression = useCallback((emotionId: EmotionId | string, durationMs = 3600) => {
    expressionOverlayRef.current = {
      params: getExpressionParams(emotionId),
      untilMs: performance.now() + durationMs,
      weight: Math.max(expressionOverlayRef.current.weight, 0.2),
    };
  }, []);

  const triggerSpeechAndLipSync = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const settings = settingsRef.current;
    if (settings.ttsEnabled) {
      silentLipRef.current = null;
      speechRef.current.updateSettings({
        engine: 'browser',
        rate: settings.ttsRate,
        voiceURI: settings.ttsVoiceURI,
        preferredLang: localeToSpeechLang(settings.locale),
      });
      void speechRef.current.speak(clean);
      return;
    }
    speechRef.current.stop();
    void buildVisemeTimeline(clean, settings.ttsRate || 1.05).then((timeline) => {
      silentLipRef.current = {
        timeline,
        startMs: performance.now(),
      };
    });
  }, []);

  // Load initial user settings & hydrate any active external Agent state on mount
  useEffect(() => {
    document.title = '';
    void window.standalonePetAPI?.getSettings().then((s) => {
      if (s) {
        settingsRef.current = s;
        const loc = resolveLocale(s.locale);
        setLocale(loc);
        document.documentElement.lang = loc;
      }
    });
    void fetch('/api/agent/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const ag = data?.agent as AgentSyncSnapshot | undefined;
        if (!ag || !ag.state || ag.state === 'idle') return;
        prevIpcAgentStateRef.current = ag.state;
        agentSemanticStateRef.current = ag.state;
        setAgentStatus(ag);
        const decision = resolveAgentStateTransition('idle', ag);
        if (decision.shouldRecordInteraction) {
          autonomousRef.current.recordInteraction(performance.now());
        }
        triggerExpression(decision.expressionId, decision.durationMs);
      })
      .catch(() => {});
  }, [triggerExpression]);

  // Initialize WebGL2 renderer and load Gemini 50-part rig
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new Live2DWebGLRenderer(canvas);
    rendererRef.current = renderer;
    let cancelled = false;

    const resizeCanvas = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    resizeCanvas();
    const ro = new ResizeObserver(resizeCanvas);
    ro.observe(canvas);

    const loadGemini = async () => {
      try {
        const res = await fetch(GEMINI_PACK.rigUrl, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        const parsed = parseRigManifest(raw, GEMINI_PACK.id);
        if (cancelled) return;
        rigRef.current = parsed;
        availablePartIdsRef.current = new Set(parsed.parts.map((p) => p.id));
        await renderer.loadRig(parsed, GEMINI_PACK.render);
        if (!cancelled) {
          setLoading(false);
        }
      } catch (err) {
        console.error('[GeminiPet] failed to load rig:', err);
      }
    };
    void loadGemini();

    return () => {
      cancelled = true;
      ro.disconnect();
      speechRef.current.stop();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Connect AgentDriverEngine to Electron local loopback bridge
  useEffect(() => {
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const explicitWsUrl = `${wsProto}//${window.location.host}/ws/agent-driver?role=pet`;

    const engine = new AgentDriverEngine({
      role: 'pet',
      getCanvas: () => canvasRef.current,
      getCapabilities: () => ({
        role: 'pet',
        characterId: 'gemini',
        availableCharacters: ['gemini'],
        expressions: EXPRESSION_PRESETS.map((e) => e.id),
        props: [],
        canRecord: false,
      }),
      onExpression: (expressionId) => {
        // IPC agent:state is authoritative for semantic state holds & proud completion;
        // only apply WS onExpression for standalone perform clips or when no longer hold is active.
        if (expressionId === 'default') return;
        const now = performance.now();
        const holdMs = resolveAgentBubbleHoldMs(
          now,
          expressionOverlayRef.current.untilMs,
          4500,
          agentSemanticStateRef.current
        );
        triggerExpression(expressionId, holdMs);
      },
      onStateChange: (nextState) => {
        agentSemanticStateRef.current = nextState;
        if (nextState !== 'idle') {
          autonomousRef.current.recordInteraction(performance.now());
        }
      },
      onProps: () => {},
      onCharacter: () => {},
    });

    agentDriverRef.current = engine;
    engine.connect(explicitWsUrl);
    return () => {
      engine.dispose();
      if (agentDriverRef.current === engine) {
        agentDriverRef.current = null;
      }
    };
  }, [triggerExpression]);

  // Pixel-accurate passthrough evaluation
  const setPassthrough = useCallback((passthrough: boolean, ctrlUnlockArmed = false) => {
    if (
      lastPassthroughRef.current === passthrough &&
      lastPassthroughCtrlArmedRef.current === ctrlUnlockArmed
    ) {
      return;
    }
    lastPassthroughRef.current = passthrough;
    lastPassthroughCtrlArmedRef.current = ctrlUnlockArmed;
    window.standalonePetAPI?.setMousePassthrough(passthrough, ctrlUnlockArmed);
  }, []);

  const cancelHoverHide = useCallback(() => {
    if (hoverHideTimerRef.current !== null) {
      window.clearTimeout(hoverHideTimerRef.current);
      hoverHideTimerRef.current = null;
    }
  }, []);

  const scheduleHoverHide = useCallback(() => {
    if (hoverHideTimerRef.current !== null) return;
    hoverHideTimerRef.current = window.setTimeout(() => {
      hoverHideTimerRef.current = null;
      if (!isDraggingRef.current && !isResizingRef.current) {
        setHovered(false);
      }
    }, 300);
  }, []);

  const evaluatePointerAt = useCallback(
    (x: number, y: number, insideBounds: boolean, ctrlPressed: boolean) => {
      if (
        isDraggingRef.current ||
        isResizingRef.current ||
        headpatActiveRef.current ||
        gestureRef.current.isActive()
      ) {
        cancelHoverHide();
        setPassthrough(false);
        return;
      }

      if (clickThroughLockedRef.current) {
        cancelHoverHide();
        if (hoveredRef.current) setHovered(false);
        if (!insideBounds || !ctrlPressed) {
          if (ctrlUnlockReadyRef.current) setCtrlUnlockReady(false);
          setPassthrough(true, false);
          return;
        }
        const overChar = Boolean(rendererRef.current?.isOpaqueAtClientPoint(x, y, 12));
        if (overChar) {
          if (!ctrlUnlockReadyRef.current) setCtrlUnlockReady(true);
          setPassthrough(false, true);
        } else {
          if (ctrlUnlockReadyRef.current) setCtrlUnlockReady(false);
          setPassthrough(true, false);
        }
        return;
      }

      if (ctrlUnlockReadyRef.current) setCtrlUnlockReady(false);
      if (!insideBounds) {
        setPassthrough(true);
        if (hoveredRef.current) scheduleHoverHide();
        return;
      }

      const overResize = hoveredRef.current && pointInElement(resizeGripRef.current, x, y, 8);
      const overActions = hoveredRef.current && pointInElement(actionBarRef.current, x, y, 8);
      const overCharacter =
        overResize ||
        overActions ||
        Boolean(rendererRef.current?.isOpaqueAtClientPoint(x, y, 12));

      if (overCharacter) {
        cancelHoverHide();
        if (!hoveredRef.current) setHovered(true);
        const canvas = canvasRef.current;
        const rig = rigRef.current;
        if (canvas && rig && !overResize && !overActions) {
          const z = classifyPetZone(
            x,
            y,
            canvas.getBoundingClientRect(),
            rig,
            PET_RENDER_OPTIONS.zoom,
            PET_RENDER_OPTIONS.panY
          );
          setHoverZone((prev) => (prev === z ? prev : z));
        }
        setPassthrough(false);
      } else {
        setPassthrough(true);
        if (hoveredRef.current) scheduleHoverHide();
      }
    },
    [cancelHoverHide, scheduleHoverHide, setPassthrough]
  );

  const cancelActiveGestures = useCallback(() => {
    gestureRef.current.reset();
    headpatActiveRef.current = false;
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      window.standalonePetAPI?.endDrag();
    }
    if (isResizingRef.current) {
      isResizingRef.current = false;
      window.standalonePetAPI?.endResize();
    }
  }, []);

  useEffect(() => {
    window.addEventListener('blur', cancelActiveGestures);
    return () => window.removeEventListener('blur', cancelActiveGestures);
  }, [cancelActiveGestures]);

  const applyGestureMove = useCallback(
    (x: number, y: number, now: number) => {
      const action = gestureRef.current.onMove(x, y, now);
      if (action.type === 'start-drag') {
        isDraggingRef.current = true;
        window.standalonePetAPI?.startDrag();
        return true;
      }
      if (action.type === 'drag-move') {
        window.standalonePetAPI?.dragMove();
        return true;
      }
      if (action.type === 'headpat') {
        autonomousRef.current.recordInteraction(now);
        headpatActiveRef.current = true;
        headpatSwayRef.current = Math.max(-1, Math.min(1, action.dx / 12));
        externalForceRef.current.impulseX = Math.max(-1.2, Math.min(1.2, action.dx * 0.045));
        if (now - lastHeadpatParticleAtRef.current > 220) {
          lastHeadpatParticleAtRef.current = now;
          const clampedX = Math.max(24, Math.min((canvasRef.current?.clientWidth ?? 340) - 24, x));
          const clampedY = Math.max(20, Math.min((canvasRef.current?.clientHeight ?? 460) - 24, y - 10));
          spawnParticle(clampedX, clampedY, 'heart');
        }
        if (now - lastHeadpatLineAtRef.current > 2400) {
          lastHeadpatLineAtRef.current = now;
          const rx = getZoneReaction('head', 'headpat', reactionCounterRef.current++, settingsRef.current.locale);
          triggerExpression(rx.expressionId, 2800);
          showBubble(rx.line, 2600);
        }
        return true;
      }
      return gestureRef.current.isActive();
    },
    [showBubble, spawnParticle, triggerExpression]
  );

  const finalizeGestureUp = useCallback(
    (clientX: number, clientY: number) => {
      const action = gestureRef.current.onUp(performance.now());
      if (action.type === 'end-drag') {
        isDraggingRef.current = false;
        window.standalonePetAPI?.endDrag();
        return;
      }
      if (action.type === 'headpat-end') {
        headpatActiveRef.current = false;
        triggerExpression('happy', 1800);
        return;
      }
      if (action.type === 'double-tap') {
        autonomousRef.current.recordInteraction(performance.now());
        window.standalonePetAPI?.toggleChat();
        spawnParticle(clientX, clientY - 12, 'sparkle');
        return;
      }
      if (action.type === 'tap') {
        autonomousRef.current.recordInteraction(performance.now());
        const rx = getZoneReaction(action.zone, 'tap', reactionCounterRef.current++, settingsRef.current.locale);
        triggerExpression(rx.expressionId, 2800);
        externalForceRef.current.impulseX = rx.impulseX;
        externalForceRef.current.impulseY = rx.impulseY;
        spawnParticle(clientX, clientY - 10, rx.particle);
        showBubble(rx.line, 2800);
      }
    },
    [showBubble, spawnParticle, triggerExpression]
  );

  // Electron IPC listeners (cursor tick, main actions, chat/agent pet events)
  useEffect(() => {
    const api = window.standalonePetAPI;
    if (!api) return;

    const offCursor = api.onCursorTick((tick) => {
      cursorTargetRef.current = tick.normalized;
      const pollingAvailable = tick.ctrlPollingAvailable !== false;
      hasNativeCtrlPollingRef.current = pollingAvailable;
      if (pollingAvailable) {
        ctrlPressedRef.current = Boolean(tick.ctrlPressed);
      } else if (!tick.local.insideBounds) {
        ctrlPressedRef.current = false;
      }

      const leftAvail = Boolean(tick.leftMousePollingAvailable);
      hasLeftMousePollingRef.current = leftAvail;
      if (leftAvail) {
        leftMousePressedRef.current = Boolean(tick.leftMousePressed);
      }

      // Keep headpat/pending gesture responsive even if cursor briefly crosses transparent ear gaps or window edges
      if (gestureRef.current.isActive() && leftAvail) {
        const now = performance.now();
        if (!tick.leftMousePressed && now - gestureDownAtRef.current > 80) {
          finalizeGestureUp(tick.local.x, tick.local.y);
        } else if (tick.leftMousePressed && now - lastPointerMoveAtRef.current > 40) {
          applyGestureMove(tick.local.x, tick.local.y, now);
        }
      }

      evaluatePointerAt(
        tick.local.x,
        tick.local.y,
        tick.local.insideBounds,
        ctrlPressedRef.current
      );
    });

    const offAction = api.onMainAction((action: StandalonePetMainAction) => {
      if (action.type === 'lock-changed') {
        setClickThroughLocked(action.locked);
        const petMsg = getMessages(settingsRef.current.locale).pet;
        showToast(action.locked ? petMsg.lockEnabledToast : petMsg.lockDisabledToast);
      } else if (action.type === 'before-quit') {
        speechRef.current.stop();
      }
    });

    const offEvent = api.onPetEvent((ev: CompanionPetEvent) => {
      if (ev.type === 'settings:changed') {
        settingsRef.current = ev.settings;
        const loc = resolveLocale(ev.settings.locale);
        setLocale(loc);
        document.documentElement.lang = loc;
        if (!ev.settings.ttsEnabled) speechRef.current.stop();
      } else if (ev.type === 'chat:thinking') {
        autonomousRef.current.recordInteraction(performance.now());
        chatThinkingRef.current = true;
        triggerExpression('focused', 12000);
        showBubble(getMessages(settingsRef.current.locale).pet.thinkingBubble, 12000);
      } else if (ev.type === 'chat:reply') {
        autonomousRef.current.recordInteraction(performance.now());
        chatThinkingRef.current = false;
        triggerExpression(ev.emotion, 5200);
        const shortBubble =
          ev.reply.length > 72 ? `${ev.reply.slice(0, 72)}…` : ev.reply;
        showBubble(shortBubble);
        triggerSpeechAndLipSync(ev.reply);
      } else if (ev.type === 'chat:auth-required') {
        autonomousRef.current.recordInteraction(performance.now());
        chatThinkingRef.current = false;
        triggerExpression('shy', 3500);
        showBubble(getMessages(settingsRef.current.locale).pet.authRequiredBubble, 4200);
      } else if (ev.type === 'chat:error') {
        autonomousRef.current.recordInteraction(performance.now());
        chatThinkingRef.current = false;
        triggerExpression('sleepy', 3000);
        showBubble(getMessages(settingsRef.current.locale).pet.chatErrorBubble, 3600);
      } else if (ev.type === 'agent:state') {
        const prevState = prevIpcAgentStateRef.current;
        prevIpcAgentStateRef.current = ev.agent.state;
        agentSemanticStateRef.current = ev.agent.state;
        setAgentStatus(ev.agent);
        const decision = resolveAgentStateTransition(prevState, ev.agent);
        if (decision.shouldRecordInteraction) {
          autonomousRef.current.recordInteraction(performance.now());
        }
        triggerExpression(decision.expressionId, decision.durationMs);
      } else if (ev.type === 'agent:bubble') {
        if (!ev.text) {
          clearBubble();
        } else {
          if (ev.expression) {
            const holdMs = resolveAgentBubbleHoldMs(
              performance.now(),
              expressionOverlayRef.current.untilMs,
              ev.durationMs || 5000,
              agentSemanticStateRef.current
            );
            triggerExpression(ev.expression, holdMs);
          }
          showBubble(ev.text, ev.durationMs || 5000, ev.source ?? null);
        }
      } else if (ev.type === 'pet:preview-routine') {
        const guard = resolveRoutinePreviewGuard(agentSemanticStateRef.current, ev.activity);
        if (!guard.allowed) {
          showToast(getMessages(settingsRef.current.locale).pet.agentActivePreviewToast);
          return;
        }
        autonomousRef.current.triggerPreview(ev.activity, performance.now(), 25);
        if (ev.activity === 'reset') {
          triggerExpression('default', 900);
        } else {
          // Clear temporary manual overlay so routine expression shows cleanly
          expressionOverlayRef.current.untilMs = 0;
        }
      }
    });

    return () => {
      offCursor();
      offAction();
      offEvent();
    };
  }, [
    applyGestureMove,
    clearBubble,
    evaluatePointerAt,
    finalizeGestureUp,
    showBubble,
    showToast,
    triggerExpression,
    triggerSpeechAndLipSync,
  ]);

  // Main 60 FPS Live2D render loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const dt = Math.min(Math.max((now - lastTime) / 1000, 0.001), 0.05);
      lastTime = now;

      const working = createDefaultParams();
      let allowAutoBlink = true;

      // 1. Autonomous life & gaze controller (auto / cursor / autonomous)
      const autoFrame = autonomousRef.current.sample({
        dtSec: dt,
        nowMs: now,
        gazeMode: settingsRef.current.gazeMode ?? 'auto',
        idleRoutinesEnabled: settingsRef.current.idleRoutinesEnabled !== false,
        hovered: hoveredRef.current,
        cursor: cursorTargetRef.current,
        agentState: agentSemanticStateRef.current,
        chatThinking: chatThinkingRef.current,
        headpatActive: headpatActiveRef.current,
      });
      if (!autoFrame.allowAutoBlink) {
        allowAutoBlink = false;
      }

      const cAlpha = 1 - Math.exp(-10 * dt);
      cursorSmoothRef.current.x = lerp(cursorSmoothRef.current.x, autoFrame.gaze.x, cAlpha);
      cursorSmoothRef.current.y = lerp(cursorSmoothRef.current.y, autoFrame.gaze.y, cAlpha);
      const cx = cursorSmoothRef.current.x;
      const cy = cursorSmoothRef.current.y;

      working.ParamAngleX = cx * 22;
      working.ParamAngleY = cy * 16;
      working.ParamAngleZ = cx * -6.5;
      working.ParamBodyAngleX = cx * 8.5;
      working.ParamBodyAngleY = cy * 4.0;
      working.ParamBodyAngleZ = cx * -4.8;
      working.ParamEyeBallX = cx * 0.85;
      working.ParamEyeBallY = cy * 0.72;
      working.ParamArmL = -cx * 0.12 + cy * 0.06;
      working.ParamArmR = cx * 0.12 + cy * 0.06;

      // 2. Smooth autonomous routine expression layer (drowsy / nap / milk_tea / phone)
      const autoExpr = autoExpressionRef.current;
      if (autoFrame.expressionId) {
        if (autoExpr.id !== autoFrame.expressionId) {
          autoExpr.id = autoFrame.expressionId;
          autoExpr.params = getExpressionParams(autoFrame.expressionId);
        }
        autoExpr.weight = lerp(autoExpr.weight, 1, 1 - Math.exp(-6.5 * dt));
      } else {
        autoExpr.weight = lerp(autoExpr.weight, 0, 1 - Math.exp(-7.5 * dt));
        if (autoExpr.weight <= 0.01) {
          autoExpr.id = null;
          autoExpr.weight = 0;
        }
      }
      if (autoExpr.weight > 0.01) {
        for (const [key, val] of Object.entries(autoExpr.params)) {
          if (typeof val !== 'number') continue;
          const pid = key as ParamId;
          working[pid] = lerp(working[pid], val, autoExpr.weight);
        }
        if ((autoExpr.params.ParamEyeLOpen ?? 1) < 0.25 && (autoExpr.params.ParamEyeROpen ?? 1) < 0.25) {
          allowAutoBlink = false;
        }
      }

      // 2b. Procedural micro-motions for active autonomous routine / ambient life
      for (const [key, offset] of Object.entries(autoFrame.paramOffsets)) {
        if (typeof offset !== 'number' || !Number.isFinite(offset)) continue;
        const pid = key as ParamId;
        if (pid === 'ParamBreath') {
          working[pid] = offset;
        } else {
          working[pid] += offset;
        }
      }
      working.ParamEyeLOpen = Math.max(0, Math.min(1.25, working.ParamEyeLOpen));
      working.ParamEyeROpen = Math.max(0, Math.min(1.25, working.ParamEyeROpen));
      working.ParamMouthOpenY = Math.max(0, Math.min(1, working.ParamMouthOpenY));
      working.ParamMouthPucker = Math.max(0, Math.min(1, working.ParamMouthPucker));
      working.ParamMouthFunnel = Math.max(0, Math.min(1, working.ParamMouthFunnel));

      // 2c. Pose/prop layer crossfade (work / error / think / nap / milk_tea / phone)
      const partUpdates = stepPoseCrossfade(
        poseFadeRef.current,
        autoFrame.pose,
        dt,
        availablePartIdsRef.current
      );
      rendererRef.current?.updatePartState(partUpdates);

      if (autoFrame.particleHint) {
        const cw = canvasRef.current?.clientWidth ?? 340;
        const ch = canvasRef.current?.clientHeight ?? 460;
        spawnParticle(cw * 0.64, ch * 0.22, autoFrame.particleHint);
      }

      // 3. Headpat continuous sway & cute squash
      if (headpatActiveRef.current) {
        headpatSwayRef.current = lerp(headpatSwayRef.current, 0, 1 - Math.exp(-6 * dt));
        working.ParamAngleZ += headpatSwayRef.current * 11;
        working.ParamAngleY -= 5.5;
        working.ParamEyeLOpen = 0.08;
        working.ParamEyeROpen = 0.08;
        working.ParamEyeLSmile = 0.95;
        working.ParamEyeRSmile = 0.95;
        working.ParamCheek = 0.92;
        working.ParamCatEarGlow = 1.45;
        allowAutoBlink = false;
      } else {
        headpatSwayRef.current = lerp(headpatSwayRef.current, 0, 1 - Math.exp(-10 * dt));
      }

      // 4. Smooth expression overlay (from taps / chat emotion / agent)
      const overlay = expressionOverlayRef.current;
      const targetWeight = now < overlay.untilMs ? 1 : 0;
      overlay.weight = lerp(overlay.weight, targetWeight, 1 - Math.exp(-7.5 * dt));
      if (overlay.weight > 0.01) {
        for (const [key, val] of Object.entries(overlay.params)) {
          if (typeof val !== 'number') continue;
          const pid = key as ParamId;
          // Do not stomp headpat closed smile eyes while actively petting
          if (headpatActiveRef.current && (pid === 'ParamEyeLOpen' || pid === 'ParamEyeROpen')) continue;
          working[pid] = lerp(working[pid], val, overlay.weight);
        }
        if ((overlay.params.ParamEyeLOpen ?? 1) < 0.25 && (overlay.params.ParamEyeROpen ?? 1) < 0.25) {
          allowAutoBlink = false;
        }
      }

      // 5. Speech TTS or silent AIUEO viseme lip-sync
      const mouth = mouthShapeRef.current;
      if (speechRef.current.sampleMouth(mouth, dt)) {
        working.ParamMouthOpenY = Math.max(working.ParamMouthOpenY * 0.2, mouth.open);
        working.ParamMouthForm = mouth.form;
        working.ParamMouthFunnel = mouth.funnel;
        working.ParamMouthPucker = mouth.pucker;
        if (mouth.energy && mouth.energy > 0.05) {
          working.ParamAngleY += mouth.energy * 3.2;
        }
      } else if (silentLipRef.current) {
        const elapsedMs = now - silentLipRef.current.startMs;
        if (elapsedMs >= silentLipRef.current.timeline.totalMs) {
          silentLipRef.current = null;
        } else {
          const seg = findSegmentAt(silentLipRef.current.timeline, elapsedMs);
          const tgt = VISEME_TARGETS[seg ? seg.viseme : 'REST'];
          const mAlpha = 1 - Math.exp(-18 * dt);
          mouth.open = lerp(mouth.open, tgt.open, mAlpha);
          mouth.form = lerp(mouth.form, tgt.form, mAlpha);
          mouth.funnel = lerp(mouth.funnel, tgt.funnel, mAlpha);
          mouth.pucker = lerp(mouth.pucker, tgt.pucker, mAlpha);
          working.ParamMouthOpenY = mouth.open;
          working.ParamMouthForm = mouth.form;
          working.ParamMouthFunnel = mouth.funnel;
          working.ParamMouthPucker = mouth.pucker;
        }
      }

      // 6. External Coding Agent driver (yield to Priority 1 headpat & Priority 2 chat thinking)
      if (
        shouldSampleAgentDriver({
          headpatActive: headpatActiveRef.current,
          chatThinking: chatThinkingRef.current,
        }) &&
        agentDriverRef.current?.sample(working, dt)
      ) {
        if (agentDriverRef.current.isControllingEyes()) {
          allowAutoBlink = false;
        }
      }

      // 7. Decay interaction impulse forces
      const force = externalForceRef.current;
      const fDecay = Math.exp(-9 * dt);
      force.impulseX *= fDecay;
      force.impulseY *= fDecay;

      const activePhysics =
        autoFrame.paramOffsets.ParamBreath !== undefined ? EXPLICIT_BREATH_PHYSICS : DEFAULT_PHYSICS;
      const finalParams = physicsRef.current.update(
        dt,
        working,
        activePhysics,
        allowAutoBlink,
        force
      );
      rendererRef.current?.render(finalParams, PET_RENDER_OPTIONS);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [spawnParticle]);

  // Pointer interactions: Ctrl+Click lock, headpat rubbing, zone tap, double-tap chat, window drag
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (pointInElement(actionBarRef.current, e.clientX, e.clientY, 2)) return;
    if (pointInElement(resizeGripRef.current, e.clientX, e.clientY, 2)) return;

    const isCtrl = e.ctrlKey || ctrlPressedRef.current;
    const overChar = Boolean(rendererRef.current?.isOpaqueAtClientPoint(e.clientX, e.clientY, 12));

    if (isCtrl && overChar) {
      e.preventDefault();
      suppressContextMenuUntilRef.current = performance.now() + 500;
      window.standalonePetAPI?.setClickThroughLocked(!clickThroughLockedRef.current);
      return;
    }

    if (clickThroughLockedRef.current || !overChar) return;

    const canvas = canvasRef.current;
    const rig = rigRef.current;
    const zone: PetHitZone =
      canvas && rig
        ? classifyPetZone(
            e.clientX,
            e.clientY,
            canvas.getBoundingClientRect(),
            rig,
            PET_RENDER_OPTIONS.zoom,
            PET_RENDER_OPTIONS.panY
          )
        : 'body';

    const now = performance.now();
    autonomousRef.current.recordInteraction(now);
    gestureDownAtRef.current = now;
    lastPointerMoveAtRef.current = now;
    cancelHoverHide();
    setPassthrough(false);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some non-focusable transparent windows reject pointer capture
    }
    gestureRef.current.onDown(e.clientX, e.clientY, zone, now);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isResizingRef.current) {
      window.standalonePetAPI?.resizeMove();
      return;
    }

    const now = performance.now();
    if ((e.buttons & 1) || (gestureRef.current.isActive() && leftMousePressedRef.current)) {
      lastPointerMoveAtRef.current = now;
      if (applyGestureMove(e.clientX, e.clientY, now)) {
        return;
      }
    }

    const ctrlChanged = !hasNativeCtrlPollingRef.current && e.ctrlKey !== ctrlPressedRef.current;
    if (!ctrlChanged && now - lastPointerHitCheckRef.current < 20) return;
    lastPointerHitCheckRef.current = now;
    if (!hasNativeCtrlPollingRef.current) {
      ctrlPressedRef.current = e.ctrlKey;
    }
    evaluatePointerAt(e.clientX, e.clientY, true, e.ctrlKey || ctrlPressedRef.current);
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    finalizeGestureUp(e.clientX, e.clientY);
  };

  const handleStageLostPointerCapture = () => {
    // If native mouse polling confirms left button is still held (e.g. fast headpat across ear gap),
    // keep the gesture alive and let cursor polling finish it on release.
    if (hasLeftMousePollingRef.current && leftMousePressedRef.current && gestureRef.current.isActive()) {
      return;
    }
    cancelActiveGestures();
  };

  const handleStageContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (
      shouldSuppressPetContextMenu({
        ctrlKey: e.ctrlKey,
        nowMs: performance.now(),
        suppressUntilMs: suppressContextMenuUntilRef.current,
      })
    ) {
      return;
    }
    if (clickThroughLockedRef.current) return;
    if (!rendererRef.current?.isOpaqueAtClientPoint(e.clientX, e.clientY, 12)) return;
    window.standalonePetAPI?.showContextMenu();
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (clickThroughLockedRef.current) return;
    if (!rendererRef.current?.isOpaqueAtClientPoint(e.clientX, e.clientY, 12)) return;
    window.standalonePetAPI?.wheelZoom(e.deltaY);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || clickThroughLockedRef.current) return;
    e.stopPropagation();
    isResizingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    window.standalonePetAPI?.startResize();
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizingRef.current) return;
    e.stopPropagation();
    window.standalonePetAPI?.resizeMove();
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizingRef.current) return;
    e.stopPropagation();
    isResizingRef.current = false;
    window.standalonePetAPI?.endResize();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const msg = getMessages(locale);
  const agentStateBadge: Record<AgentSyncSnapshot['state'], string> = {
    idle: '',
    listening: msg.agentStates.petBadge.listening,
    thinking: msg.agentStates.petBadge.thinking,
    speaking: msg.agentStates.petBadge.speaking,
    working: msg.agentStates.petBadge.working,
    error: msg.agentStates.petBadge.error,
  };
  const showControls = hovered && !clickThroughLocked && !loading;
  const agentBadgeText =
    agentStatus && agentStatus.state !== 'idle'
      ? `${agentStatus.source ? `${agentStatus.source} · ` : ''}${agentStateBadge[agentStatus.state] || agentStatus.state}`
      : null;
  const badgeText = ctrlUnlockReady ? msg.pet.ctrlUnlockHint : toastText || agentBadgeText;

  return (
    <div
      className={`relative w-screen h-screen overflow-hidden select-none bg-transparent ${
        ctrlUnlockReady
          ? 'cursor-pointer'
          : clickThroughLocked
            ? 'cursor-default'
            : hoverZone === 'head'
              ? 'cursor-pointer'
              : 'cursor-grab active:cursor-grabbing'
      }`}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={cancelActiveGestures}
      onLostPointerCapture={handleStageLostPointerCapture}
      onContextMenu={handleStageContextMenu}
      onWheel={handleStageWheel}
    >
      <canvas ref={canvasRef} className="w-full h-full block bg-transparent" />

      {/* Floating interaction particles */}
      {particles.map((p) => (
        <span
          key={p.id}
          className={`${p.variant === 'zzz' ? 'pet-particle-zzz text-sm tracking-wide' : 'pet-particle text-lg'} fixed z-30 pointer-events-none font-bold drop-shadow`}
          style={{ left: p.x, top: p.y, color: p.color }}
        >
          {p.symbol}
        </span>
      ))}

      {/* Non-interactive speech / status bubble */}
      {bubbleText && (
        <div
          className="fixed top-2 left-1/2 -translate-x-1/2 z-30 max-w-[88%] px-3 py-1.5 rounded-2xl text-[12px] leading-snug font-medium text-center pointer-events-none shadow-lg"
          style={{
            background: 'rgba(17, 20, 38, 0.84)',
            color: '#f8fafc',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(167, 139, 250, 0.35)',
          }}
        >
          {bubbleSource && (
            <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-violet-500/30 text-violet-200 align-middle">
              {bubbleSource}
            </span>
          )}
          <span className="align-middle">{bubbleText}</span>
        </div>
      )}

      {/* Hover quick action pills */}
      <div
        ref={actionBarRef}
        className={`fixed top-12 right-2 z-30 flex flex-col gap-1.5 transition-opacity duration-200 ${
          showControls ? 'opacity-95 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            window.standalonePetAPI?.toggleChat();
          }}
          title={msg.pet.chatBtnTitle}
          className="w-7 h-7 rounded-full flex items-center justify-center text-white shadow-md hover:scale-105 transition cursor-pointer"
          style={{
            background: 'linear-gradient(135deg, rgba(124,108,246,0.92), rgba(99,102,241,0.92))',
            border: '1px solid rgba(255,255,255,0.28)',
          }}
        >
          <MessageCircle size={14} />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            window.standalonePetAPI?.setClickThroughLocked(true);
          }}
          title={msg.pet.lockBtnTitle}
          className="w-7 h-7 rounded-full flex items-center justify-center text-slate-100 shadow-md hover:scale-105 transition cursor-pointer"
          style={{
            background: 'rgba(15, 23, 42, 0.72)',
            border: '1px solid rgba(255,255,255,0.2)',
          }}
        >
          <Lock size={13} />
        </button>
      </div>

      {/* Bottom status / Ctrl-unlock hint badge */}
      {badgeText && (
        <div
          className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap pointer-events-none shadow-md"
          style={{
            background: 'rgba(15, 23, 42, 0.82)',
            color: '#f8fafc',
            backdropFilter: 'blur(10px)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
          }}
        >
          {badgeText}
        </div>
      )}

      {/* Bottom-Right proportional resize grip */}
      <div
        ref={resizeGripRef}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        onLostPointerCapture={handleResizePointerUp}
        title={msg.pet.resizeGripTitle}
        className={`fixed bottom-1.5 right-1.5 z-30 w-4 h-4 rounded flex items-end justify-end p-0.5 cursor-nwse-resize transition-opacity duration-200 ${
          showControls ? 'opacity-65 hover:opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        style={{
          background: 'rgba(15, 23, 42, 0.28)',
          border: '1px solid rgba(255, 255, 255, 0.22)',
        }}
      >
        <span
          className="block w-2 h-2 border-r-[1.5px] border-b-[1.5px] rounded-br-[1px]"
          style={{ borderColor: 'rgba(255, 255, 255, 0.85)' }}
        />
      </div>
    </div>
  );
}

export default PetWindow;
