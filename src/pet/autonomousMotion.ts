import type { ParamId } from '../types/live2d.ts';
import type { AgentSemanticState } from '../types/agentDriver.ts';
import type { EmotionId } from './emotionProtocol.ts';
import type { PetGazeMode } from './petSettings.ts';
import type { PetPoseId } from './poseCatalog.ts';

export type IdleActivityId = 'ambient' | 'stretch_yawn' | 'milk_tea' | 'phone' | 'drowsy' | 'nap';

export type PreviewActivityId = Exclude<IdleActivityId, 'ambient'> | 'reset';

export type AutonomousParticleHint = 'zzz' | 'heart' | 'star' | 'sparkle' | 'alert' | null;

export interface AutonomousSampleInput {
  dtSec: number;
  nowMs: number;
  gazeMode: PetGazeMode;
  idleRoutinesEnabled: boolean;
  hovered: boolean;
  cursor: { x: number; y: number };
  agentState: AgentSemanticState;
  chatThinking: boolean;
  headpatActive: boolean;
}

export interface AutonomousFrameResult {
  pose: PetPoseId;
  activity: IdleActivityId;
  expressionId: EmotionId | null;
  gaze: { x: number; y: number };
  paramOffsets: Partial<Record<ParamId, number>>;
  allowAutoBlink: boolean;
  particleHint: AutonomousParticleHint;
}

export interface AutonomousTimingConfig {
  firstRoutineMinSec: number;
  firstRoutineMaxSec: number;
  routineGapMinSec: number;
  routineGapMaxSec: number;
  drowsyAfterSec: number;
  napAfterSec: number;
  cursorAttentionSec: number;
}

export const DEFAULT_AUTONOMOUS_TIMING: Readonly<AutonomousTimingConfig> = Object.freeze({
  firstRoutineMinSec: 60,
  firstRoutineMaxSec: 105,
  routineGapMinSec: 90,
  routineGapMaxSec: 160,
  drowsyAfterSec: 600,
  napAfterSec: 900,
  cursorAttentionSec: 4,
});

export interface AutonomousPetController {
  recordInteraction(nowMs: number): void;
  triggerPreview(activity: PreviewActivityId, nowMs: number, durationSec?: number): void;
  sample(input: AutonomousSampleInput): AutonomousFrameResult;
  getActivity(): IdleActivityId;
}

type LightRoutineId = 'milk_tea' | 'phone' | 'stretch_yawn';

const ROUTINE_WEIGHTS: Record<LightRoutineId, number> = {
  milk_tea: 40,
  phone: 40,
  stretch_yawn: 20,
};

const ROUTINE_DURATIONS: Record<LightRoutineId, readonly [number, number]> = {
  milk_tea: [18, 26],
  phone: [22, 32],
  stretch_yawn: [5, 7],
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mapAgentStateToPose(state: AgentSemanticState): PetPoseId {
  switch (state) {
    case 'working':
      return 'work';
    case 'error':
      return 'error';
    case 'thinking':
      return 'think';
    case 'listening':
    case 'speaking':
    case 'idle':
    default:
      return 'default';
  }
}

export function createAutonomousPetController(
  options: {
    timing?: Partial<AutonomousTimingConfig>;
    rng?: () => number;
  } = {}
): AutonomousPetController {
  const timing: AutonomousTimingConfig = {
    ...DEFAULT_AUTONOMOUS_TIMING,
    ...(options.timing ?? {}),
  };
  const rng = options.rng ?? Math.random;

  const randRange = (min: number, max: number): number => {
    const r = clamp(rng(), 0, 0.999999);
    return min + (max - min) * r;
  };

  let initialized = false;
  let lastInteractionMs = 0;
  let lastAttentionMs = -Infinity;
  let activity: IdleActivityId = 'ambient';
  let activityStartedAtMs = 0;
  let activityEndsAtMs = 0;
  let nextRoutineAtMs = 0;
  let lastRoutineChoice: LightRoutineId | null = null;

  let previewActivity: Exclude<IdleActivityId, 'ambient'> | null = null;
  let previewEndsAtMs = 0;

  // Independent smooth wander gaze state
  let currentGazeX = 0;
  let currentGazeY = 0;
  let wanderTargetX = 0;
  let wanderTargetY = 0;
  let nextWanderAtMs = 0;
  let wanderPhase = 0;

  // Throttled particle emission timestamps
  let lastZzzAtMs = -10000;
  let lastAlertAtMs = -10000;
  let lastRoutineParticleAtMs = -10000;

  function scheduleFirstRoutine(nowMs: number): void {
    nextRoutineAtMs = nowMs + randRange(timing.firstRoutineMinSec, timing.firstRoutineMaxSec) * 1000;
  }

  function scheduleNextRoutineGap(nowMs: number): void {
    nextRoutineAtMs = nowMs + randRange(timing.routineGapMinSec, timing.routineGapMaxSec) * 1000;
  }

  function pickLightRoutine(): LightRoutineId {
    const all: LightRoutineId[] = ['milk_tea', 'phone', 'stretch_yawn'];
    const pool = lastRoutineChoice ? all.filter((id) => id !== lastRoutineChoice) : all;
    const totalWeight = pool.reduce((acc, id) => acc + ROUTINE_WEIGHTS[id], 0);
    const roll = clamp(rng(), 0, 0.999999) * totalWeight;
    let acc = 0;
    for (const id of pool) {
      acc += ROUTINE_WEIGHTS[id];
      if (roll < acc) {
        lastRoutineChoice = id;
        return id;
      }
    }
    lastRoutineChoice = pool[0];
    return pool[0];
  }

  function ensureInit(nowMs: number): void {
    if (initialized) return;
    initialized = true;
    lastInteractionMs = nowMs;
    activityStartedAtMs = nowMs;
    scheduleFirstRoutine(nowMs);
    nextWanderAtMs = nowMs + 3500;
  }

  function resetToAwake(nowMs: number, markAttention = false): void {
    initialized = true;
    lastInteractionMs = nowMs;
    if (markAttention) {
      lastAttentionMs = nowMs;
    }
    previewActivity = null;
    previewEndsAtMs = 0;
    if (activity !== 'ambient') {
      activity = 'ambient';
      activityStartedAtMs = nowMs;
      activityEndsAtMs = 0;
    }
    scheduleFirstRoutine(nowMs);
  }

  function updateWander(nowMs: number): void {
    if (nowMs >= nextWanderAtMs) {
      wanderPhase += 1.6180339;
      wanderTargetX = Math.sin(wanderPhase * 1.9) * 0.42;
      wanderTargetY = Math.cos(wanderPhase * 1.35) * 0.22;
      nextWanderAtMs = nowMs + 3800 + ((Math.sin(wanderPhase * 3.1) + 1) * 0.5) * 3400;
    }
  }

  function stepGaze(targetX: number, targetY: number, dtSec: number): { x: number; y: number } {
    const alpha = 1 - Math.exp(-5.5 * clamp(dtSec, 0.001, 0.5));
    currentGazeX = lerp(currentGazeX, clamp(targetX, -1, 1), alpha);
    currentGazeY = lerp(currentGazeY, clamp(targetY, -1, 1), alpha);
    return { x: currentGazeX, y: currentGazeY };
  }

  function computeActivityFrame(
    activeId: IdleActivityId,
    nowMs: number,
    input: AutonomousSampleInput
  ): AutonomousFrameResult {
    const elapsedSec = Math.max(0, (nowMs - activityStartedAtMs) / 1000);
    if (input.hovered) {
      lastAttentionMs = nowMs;
    }
    const cursorActiveInAuto =
      input.hovered || nowMs - lastAttentionMs <= timing.cursorAttentionSec * 1000;

    const resolveBaseGazeTarget = (): { x: number; y: number } => {
      if (input.gazeMode === 'cursor') return input.cursor;
      if (input.gazeMode === 'autonomous') return { x: wanderTargetX, y: wanderTargetY };
      return cursorActiveInAuto ? input.cursor : { x: wanderTargetX, y: wanderTargetY };
    };

    switch (activeId) {
      case 'nap': {
        const gaze = stepGaze(0, -0.35, input.dtSec);
        let particleHint: AutonomousParticleHint = null;
        if (nowMs - lastZzzAtMs >= 2600) {
          lastZzzAtMs = nowMs;
          particleHint = 'zzz';
        }
        const breathWave = (Math.sin(elapsedSec * 1.15) + 1) * 0.5;
        return {
          pose: 'nap',
          activity: 'nap',
          expressionId: 'sleepy',
          gaze,
          paramOffsets: {
            ParamAngleX: Math.sin(elapsedSec * 0.35) * 2.4,
            ParamAngleY: -12.5 + Math.sin(elapsedSec * 1.15) * 2.2,
            ParamAngleZ: -7.5 + Math.cos(elapsedSec * 0.55) * 2.0,
            ParamBodyAngleY: -3.2 + breathWave * 1.4,
            ParamBodyAngleZ: -2.8 + Math.cos(elapsedSec * 0.55) * 1.0,
            ParamBreath: 0.25 + breathWave * 0.72,
            ParamArmL: -0.15 + breathWave * 0.1,
            ParamArmR: 0.15 - breathWave * 0.1,
          },
          allowAutoBlink: false,
          particleHint,
        };
      }

      case 'drowsy': {
        const gaze = stepGaze(wanderTargetX * 0.35, -0.26, input.dtSec);
        // Slow drooping cycle (6.8s): stays cleanly above 0.32 while half-lidded,
        // closes briskly to 0.0 for the nodding-off second half (zero eye ghosting), then startles awake.
        const cycle = elapsedSec % 6.8;
        let headDrop = -2.5;
        let eyeMod = 0;
        if (cycle < 3.6) {
          const p = cycle / 3.6;
          headDrop = -2.5 - p * 6.0;
          eyeMod = -0.12 * p; // 0.46 -> 0.34 (clean half-lidded, above 0.32 blend band)
        } else if (cycle < 3.88) {
          const p = (cycle - 3.6) / 0.28;
          headDrop = -8.5 - p * 1.2;
          eyeMod = -0.12 - p * 0.34; // briskly crosses blend band to 0.0
        } else if (cycle < 5.2) {
          const p = (cycle - 3.88) / 1.32;
          headDrop = -9.7 - p * 4.3;
          eyeMod = -0.46; // fully closed 0.0, zero ghosting
        } else if (cycle < 5.55) {
          // Startled recovery bounce
          const p = (cycle - 5.2) / 0.35;
          headDrop = -14.0 + Math.sin(p * Math.PI * 0.5) * 15.8;
          eyeMod = -0.46 + p * 0.7; // briskly opens 0.0 -> 0.70
        } else {
          const p = (cycle - 5.55) / 1.25;
          headDrop = 1.8 - p * 4.3;
          eyeMod = 0.24 * (1 - p); // relaxes 0.70 -> 0.46
        }
        return {
          pose: 'default',
          activity: 'drowsy',
          expressionId: 'drowsy',
          gaze,
          paramOffsets: {
            ParamAngleY: headDrop,
            ParamAngleZ: Math.sin(elapsedSec * 0.5) * 4.2,
            ParamEyeLOpen: eyeMod,
            ParamEyeROpen: eyeMod,
            ParamBodyAngleY: headDrop * 0.2,
          },
          allowAutoBlink: false,
          particleHint: null,
        };
      }

      case 'milk_tea': {
        const gazeTarget = resolveBaseGazeTarget();
        const gaze = stepGaze(gazeTarget.x * 0.55, 0.08 + gazeTarget.y * 0.35, input.dtSec);
        // Periodic sip every 4.6s
        const cycle = elapsedSec % 4.6;
        const sipping = cycle >= 1.6 && cycle <= 3.1;
        const sipArc = sipping ? Math.sin(((cycle - 1.6) / 1.5) * Math.PI) : 0;
        let particleHint: AutonomousParticleHint = null;
        if (sipArc > 0.85 && nowMs - lastRoutineParticleAtMs >= 3800) {
          lastRoutineParticleAtMs = nowMs;
          particleHint = 'sparkle';
        }
        return {
          pose: 'milk_tea',
          activity: 'milk_tea',
          expressionId: 'cozy',
          gaze,
          paramOffsets: {
            ParamAngleX: Math.sin(elapsedSec * 0.65) * 3.8,
            ParamAngleY: 1.5 + sipArc * -3.2 + Math.sin(elapsedSec * 0.9) * 1.4,
            ParamAngleZ: 4.2 + Math.sin(elapsedSec * 0.8) * 2.8,
            ParamBodyAngleZ: 1.8 + Math.sin(elapsedSec * 0.8) * 1.2,
            ParamArmL: 0.1 + sipArc * 0.28,
            ParamMouthPucker: sipArc * 0.72,
            ParamMouthFunnel: sipArc * 0.38,
            ParamMouthOpenY: sipArc * 0.16,
          },
          allowAutoBlink: false,
          particleHint,
        };
      }

      case 'phone': {
        const scrollWave = Math.sin(elapsedSec * 1.35);
        const gaze = stepGaze(scrollWave * 0.22, -0.48 + Math.cos(elapsedSec * 0.9) * 0.08, input.dtSec);
        const moodCycle = Math.floor(elapsedSec / 7.5) % 3;
        const expressionId: EmotionId =
          moodCycle === 0 ? 'curious' : moodCycle === 1 ? 'amused' : 'cozy';
        let particleHint: AutonomousParticleHint = null;
        if (moodCycle === 1 && nowMs - lastRoutineParticleAtMs >= 5200) {
          lastRoutineParticleAtMs = nowMs;
          particleHint = 'sparkle';
        }
        return {
          pose: 'phone',
          activity: 'phone',
          expressionId,
          gaze,
          paramOffsets: {
            ParamAngleX: Math.sin(elapsedSec * 0.55) * 4.2,
            ParamAngleY: -9.5 + Math.sin(elapsedSec * 1.2) * 1.6,
            ParamAngleZ: Math.cos(elapsedSec * 0.7) * 3.4,
            ParamBodyAngleY: -2.2,
            ParamArmL: Math.sin(elapsedSec * 3.2) * 0.08,
            ParamArmR: Math.sin(elapsedSec * 3.2 + 1.2) * 0.14,
          },
          allowAutoBlink: true,
          particleHint,
        };
      }

      case 'stretch_yawn': {
        const gaze = stepGaze(0, 0.22, input.dtSec);
        const arc = Math.sin(clamp(elapsedSec / 5.5, 0, 1) * Math.PI);
        return {
          pose: 'default',
          activity: 'stretch_yawn',
          expressionId: 'sleepy',
          gaze,
          paramOffsets: {
            ParamAngleY: arc * 10.5,
            ParamAngleZ: Math.sin(elapsedSec * 1.4) * 5.0 * arc,
            ParamBodyAngleY: arc * 4.8,
            ParamArmL: -arc * 0.65,
            ParamArmR: -arc * 0.65,
            ParamMouthOpenY: arc * 0.78,
            ParamMouthFunnel: arc * 0.62,
            ParamEyeLOpen: -arc * 0.75,
            ParamEyeROpen: -arc * 0.75,
          },
          allowAutoBlink: false,
          particleHint: null,
        };
      }

      case 'ambient':
      default: {
        const target = resolveBaseGazeTarget();
        const gaze = stepGaze(target.x, target.y, input.dtSec);
        const t = nowMs * 0.001;
        return {
          pose: 'default',
          activity: 'ambient',
          expressionId: null,
          gaze,
          paramOffsets: {
            ParamAngleZ: Math.sin(t * 0.58) * 3.2,
            ParamBodyAngleZ: Math.sin(t * 0.58 - 0.35) * 1.6,
            ParamArmL: Math.sin(t * 0.75) * 0.06,
            ParamArmR: Math.sin(t * 0.75 + 0.9) * 0.06,
          },
          allowAutoBlink: true,
          particleHint: null,
        };
      }
    }
  }

  return {
    recordInteraction(nowMs: number) {
      resetToAwake(nowMs, true);
    },

    triggerPreview(next: PreviewActivityId, nowMs: number, durationSec = 25) {
      ensureInit(nowMs);
      if (next === 'reset') {
        resetToAwake(nowMs);
        return;
      }
      previewActivity = next;
      previewEndsAtMs = nowMs + Math.max(3, durationSec) * 1000;
      activity = next;
      activityStartedAtMs = nowMs;
    },

    getActivity() {
      return activity;
    },

    sample(input: AutonomousSampleInput): AutonomousFrameResult {
      const { nowMs, dtSec } = input;
      ensureInit(nowMs);
      updateWander(nowMs);

      // Priority 1: Manual headpat interaction
      if (input.headpatActive) {
        resetToAwake(nowMs);
        const gaze = stepGaze(input.cursor.x * 0.4, input.cursor.y * 0.3, dtSec);
        return {
          pose: 'default',
          activity: 'ambient',
          expressionId: null,
          gaze,
          paramOffsets: {},
          allowAutoBlink: true,
          particleHint: null,
        };
      }

      // Priority 2: Companion chat thinking
      if (input.chatThinking) {
        resetToAwake(nowMs);
        const gaze = stepGaze(-0.28 + Math.sin(nowMs * 0.0014) * 0.18, 0.32, dtSec);
        return {
          pose: 'think',
          activity: 'ambient',
          expressionId: 'focused',
          gaze,
          paramOffsets: {
            ParamAngleZ: -6.5 + Math.sin(nowMs * 0.0018) * 2.5,
            ParamAngleY: 4.0 + Math.cos(nowMs * 0.0013) * 2.0,
            ParamArmR: 0.12 + Math.sin(nowMs * 0.0022) * 0.08,
          },
          allowAutoBlink: true,
          particleHint: null,
        };
      }

      // Priority 3: External AI Agent semantic state
      if (input.agentState !== 'idle') {
        resetToAwake(nowMs);
        const pose = mapAgentStateToPose(input.agentState);
        const gazeTarget =
          input.gazeMode === 'cursor'
            ? input.cursor
            : input.agentState === 'working' || input.agentState === 'error'
              ? { x: Math.sin(nowMs * 0.0028) * 0.25, y: -0.22 }
              : input.agentState === 'thinking'
                ? { x: -0.32, y: 0.3 }
                : { x: wanderTargetX * 0.4, y: 0.06 };
        const gaze = stepGaze(gazeTarget.x, gazeTarget.y, dtSec);
        let particleHint: AutonomousParticleHint = null;
        if (input.agentState === 'error' && nowMs - lastAlertAtMs >= 2200) {
          lastAlertAtMs = nowMs;
          particleHint = 'alert';
        }
        return {
          pose,
          activity: 'ambient',
          expressionId: null,
          gaze,
          paramOffsets: {},
          allowAutoBlink: true,
          particleHint,
        };
      }

      // Priority 4: Explicit user preview from settings
      if (previewActivity) {
        if (nowMs >= previewEndsAtMs) {
          resetToAwake(nowMs);
        } else {
          activity = previewActivity;
          return computeActivityFrame(previewActivity, nowMs, input);
        }
      }

      // Priority 5: Idle daily routines, drowsy (600s), and nap (900s)
      if (input.idleRoutinesEnabled) {
        const inactiveSec = Math.max(0, (nowMs - lastInteractionMs) / 1000);
        if (inactiveSec >= timing.napAfterSec) {
          if (activity !== 'nap') {
            activity = 'nap';
            activityStartedAtMs = nowMs;
          }
        } else if (inactiveSec >= timing.drowsyAfterSec) {
          if (activity !== 'drowsy') {
            activity = 'drowsy';
            activityStartedAtMs = nowMs;
          }
        } else if (activity === 'milk_tea' || activity === 'phone' || activity === 'stretch_yawn') {
          if (nowMs >= activityEndsAtMs) {
            activity = 'ambient';
            activityStartedAtMs = nowMs;
            activityEndsAtMs = 0;
            scheduleNextRoutineGap(nowMs);
          }
        } else {
          if (activity !== 'ambient') {
            activity = 'ambient';
            activityStartedAtMs = nowMs;
          }
          if (nowMs >= nextRoutineAtMs) {
            const chosen = pickLightRoutine();
            const [minDur, maxDur] = ROUTINE_DURATIONS[chosen];
            activity = chosen;
            activityStartedAtMs = nowMs;
            activityEndsAtMs = nowMs + randRange(minDur, maxDur) * 1000;
          }
        }
      } else if (activity !== 'ambient') {
        activity = 'ambient';
        activityStartedAtMs = nowMs;
        activityEndsAtMs = 0;
      }

      return computeActivityFrame(activity, nowMs, input);
    },
  };
}
