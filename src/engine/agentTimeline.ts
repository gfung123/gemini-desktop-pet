import type { ParamId } from '../types/live2d.ts';
import type { AgentEase, AgentKeyframe, AgentSemanticState } from '../types/agentDriver.ts';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function applyEase(t: number, ease: AgentEase = 'easeInOut'): number {
  const x = clamp01(t);
  switch (ease) {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x * (3 - 2 * x) * x;
    case 'easeOut':
      return 1 - (1 - x) * (1 - x) * (1 - x);
    case 'easeInOut':
    default:
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }
}

interface ChannelPoint {
  t: number;
  value: number;
  ease: AgentEase;
}

/**
 * Evaluates a multi-channel Live2D keyframe timeline at time `tSec`.
 * Each parameter channel interpolates independently across its own defined
 * keyframes so sparse keyframes never clobber unrelated channels.
 */
export function evaluateAgentKeyframes(
  keyframes: readonly AgentKeyframe[],
  tSec: number
): Partial<Record<ParamId, number>> {
  if (!keyframes.length) return {};

  const sorted = [...keyframes]
    .filter((kf) => Number.isFinite(kf.t) && kf.params && typeof kf.params === 'object')
    .sort((a, b) => a.t - b.t);

  if (!sorted.length) return {};

  const channels = new Map<ParamId, ChannelPoint[]>();
  for (const kf of sorted) {
    const ease: AgentEase = kf.ease ?? 'easeInOut';
    for (const [rawKey, rawVal] of Object.entries(kf.params)) {
      if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
      const key = rawKey as ParamId;
      let list = channels.get(key);
      if (!list) {
        list = [];
        channels.set(key, list);
      }
      const prev = list[list.length - 1];
      if (prev && Math.abs(prev.t - kf.t) < 1e-6) {
        prev.value = rawVal;
        prev.ease = ease;
      } else {
        list.push({ t: kf.t, value: rawVal, ease });
      }
    }
  }

  const out: Partial<Record<ParamId, number>> = {};
  const t = Number.isFinite(tSec) ? Math.max(0, tSec) : 0;

  for (const [paramId, pts] of channels.entries()) {
    if (pts.length === 1 || t <= pts[0].t) {
      out[paramId] = pts[0].value;
      continue;
    }
    const last = pts[pts.length - 1];
    if (t >= last.t) {
      out[paramId] = last.value;
      continue;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (t >= a.t && t <= b.t) {
        const span = Math.max(1e-6, b.t - a.t);
        const alpha = applyEase((t - a.t) / span, b.ease);
        out[paramId] = a.value + (b.value - a.value) * alpha;
        break;
      }
    }
  }

  return out;
}

/**
 * Computes the maximum keyframe timestamp in seconds (0 when empty).
 */
export function getKeyframesDurationSec(keyframes?: readonly AgentKeyframe[]): number {
  if (!keyframes || keyframes.length === 0) return 0;
  let maxT = 0;
  for (const kf of keyframes) {
    if (Number.isFinite(kf.t) && kf.t > maxT) {
      maxT = kf.t;
    }
  }
  return maxT;
}

/**
 * Generates subtle, organic procedural micro-motion for high-level semantic
 * agent states so the character feels alive between explicit speech clips.
 */
export function sampleSemanticStateMotion(
  state: AgentSemanticState,
  tSec: number
): Partial<Record<ParamId, number>> {
  const t = Number.isFinite(tSec) ? tSec : 0;
  switch (state) {
    case 'idle':
      return {};
    case 'listening':
      return {
        ParamAngleX: Math.sin(t * 0.85) * 3.8,
        ParamAngleY: 3.0 + Math.sin(t * 1.3) * 2.4,
        ParamAngleZ: 5.2 + Math.sin(t * 0.65) * 2.2,
        ParamBodyAngleX: Math.sin(t * 0.85 - 0.25) * 2.0,
        ParamBodyAngleZ: 2.0 + Math.sin(t * 0.65) * 1.0,
        ParamEyeBallX: Math.sin(t * 0.7) * 0.14,
        ParamEyeBallY: 0.1 + Math.sin(t * 0.9) * 0.06,
        ParamArmL: 0.18 + Math.sin(t * 1.2) * 0.06,
        ParamArmR: 0.12 + Math.cos(t * 1.1) * 0.05,
        ParamCatEarGlow: 1.2 + Math.sin(t * 2.4) * 0.15,
      };
    case 'thinking':
      return {
        ParamAngleX: -6.5 + Math.sin(t * 0.55) * 4.2,
        ParamAngleY: 5.5 + Math.sin(t * 0.75) * 2.5,
        ParamAngleZ: -8.2 + Math.cos(t * 0.6) * 2.8,
        ParamBodyAngleX: -2.5 + Math.sin(t * 0.55) * 1.8,
        ParamBodyAngleZ: -2.5 + Math.cos(t * 0.6) * 1.2,
        ParamEyeBallX: -0.35 + Math.sin(t * 0.45) * 0.22,
        ParamEyeBallY: 0.34 + Math.cos(t * 0.65) * 0.12,
        ParamArmR: 0.1 + Math.sin(t * 1.9) * 0.09,
        ParamBrowLY: 0.14,
        ParamBrowRY: -0.1,
      };
    case 'speaking':
      return {
        ParamAngleX: Math.sin(t * 1.55) * 5.2,
        ParamAngleY: Math.sin(t * 2.3) * 3.4,
        ParamAngleZ: Math.cos(t * 1.15) * 3.6,
        ParamBodyAngleX: Math.sin(t * 1.55 - 0.3) * 2.6,
        ParamBodyAngleZ: Math.cos(t * 1.15 - 0.25) * 1.8,
        ParamArmL: Math.sin(t * 2.2) * 0.22,
        ParamArmR: Math.sin(t * 2.2 + 0.9) * 0.24,
      };
    case 'working':
      return {
        ParamAngleX: 3.5 + Math.sin(t * 1.15) * 3.4,
        ParamAngleY: -6.8 + Math.sin(t * 2.6) * 1.6,
        ParamAngleZ: 2.0 + Math.cos(t * 0.9) * 1.6,
        ParamBodyAngleX: 1.8 + Math.sin(t * 1.15) * 1.2,
        ParamBodyAngleY: -2.5,
        ParamEyeBallX: Math.sin(t * 2.1) * 0.36,
        ParamEyeBallY: -0.32 + Math.sin(t * 1.3) * 0.08,
        ParamArmL: Math.sin(t * 7.8) * 0.18,
        ParamArmR: Math.sin(t * 7.8 + Math.PI) * 0.18,
      };
    case 'error':
      return {
        ParamAngleX: Math.sin(t * 13.5) * 4.5,
        ParamAngleY: -4.2 + Math.cos(t * 9.0) * 1.5,
        ParamAngleZ: -5.8 + Math.sin(t * 11.2) * 2.8,
        ParamBodyAngleZ: Math.sin(t * 10.5) * 1.8,
        ParamArmL: 0.12 + Math.sin(t * 14.0) * 0.14,
        ParamArmR: 0.12 + Math.cos(t * 14.0) * 0.14,
        ParamBrowLY: 0.32,
        ParamBrowRY: 0.32,
        ParamBrowLAngle: 0.62,
        ParamBrowRAngle: 0.62,
        ParamEyeBallX: Math.sin(t * 6.5) * 0.22,
        ParamEyeBallY: -0.18,
        ParamCatEarGlow: 1.15 + Math.abs(Math.sin(t * 6.0)) * 0.35,
      };
  }
}
