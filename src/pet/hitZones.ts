import type { EmotionId } from './emotionProtocol.ts';

export type PetHitZone = 'head' | 'cheek' | 'body';

export interface RigZoneMetrics {
  canvasWidth: number;
  canvasHeight: number;
  headPivot: readonly [number, number];
  neckPivot: readonly [number, number];
  eyeLCenter: readonly [number, number];
  eyeRCenter: readonly [number, number];
  mouthCenter: readonly [number, number];
}

export interface StageClientRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ZoneReaction {
  expressionId: EmotionId;
  line: string;
  particle: 'heart' | 'star' | 'sparkle';
  impulseX: number;
  impulseY: number;
}

export type PetGestureAction =
  | { type: 'none' }
  | { type: 'start-drag' }
  | { type: 'drag-move' }
  | { type: 'end-drag' }
  | { type: 'headpat'; intensity: number; dx: number }
  | { type: 'headpat-end' }
  | { type: 'tap'; zone: PetHitZone }
  | { type: 'double-tap'; zone: PetHitZone };

/**
 * Maps a client point inside the Pet canvas back to logical rig coordinates
 * (matching Live2DWebGLRenderer's aspect-fit + zoom + panY transform) and classifies
 * whether the pointer is over the head/ears, cheeks, or torso/tail.
 */
export function classifyPetZone(
  clientX: number,
  clientY: number,
  rect: StageClientRect,
  rig: RigZoneMetrics,
  renderZoom = 1.06,
  panY = -0.04
): PetHitZone {
  if (rect.width <= 0 || rect.height <= 0) return 'body';

  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = 1 - ((clientY - rect.top) / rect.height) * 2;

  const viewAspect = rect.width / rect.height;
  const rigAspect = rig.canvasWidth / rig.canvasHeight;
  const scaleX = viewAspect > rigAspect ? rigAspect / viewAspect : 1;
  const scaleY = viewAspect > rigAspect ? 1 : viewAspect / rigAspect;

  const safeZoom = Math.max(0.25, renderZoom);
  const rigNormX = nx / (scaleX * safeZoom);
  const rigNormY = (ny - panY) / (scaleY * safeZoom);

  const rigX = (rigNormX * 0.5 + 0.5) * rig.canvasWidth;
  const rigY = (0.5 - rigNormY * 0.5) * rig.canvasHeight;

  const eyeY = (rig.eyeLCenter[1] + rig.eyeRCenter[1]) * 0.5;
  const headTopBandY = eyeY - 8;
  const faceBottomY = rig.neckPivot[1] + 18;
  const headCenterX = (rig.eyeLCenter[0] + rig.eyeRCenter[0]) * 0.5;
  const eyeSpan = Math.max(40, Math.abs(rig.eyeLCenter[0] - rig.eyeRCenter[0]));

  if (rigY <= headTopBandY) {
    return 'head';
  }
  if (rigY <= faceBottomY && Math.abs(rigX - headCenterX) <= eyeSpan * 1.45) {
    return 'cheek';
  }
  return 'body';
}

export type PetGestureMode = 'idle' | 'pending' | 'dragging' | 'headpat';

export interface PetGestureController {
  onDown(x: number, y: number, zone: PetHitZone, nowMs: number): PetGestureAction;
  onMove(x: number, y: number, nowMs: number): PetGestureAction;
  onUp(nowMs: number): PetGestureAction;
  getMode(): PetGestureMode;
  isActive(): boolean;
  reset(): void;
}

const DRAG_THRESHOLD_PX = 6;
const HEAD_DOWN_DRAG_PX = 20;
const HEAD_VERTICAL_DRAG_PX = 52;
const HEADPAT_STEP_PX = 3;
const HEADPAT_TRAVEL_PX = 20;
const HEADPAT_MAX_VERTICAL_DRIFT_PX = 52;
const TAP_MAX_DURATION_MS = 280;
const DOUBLE_TAP_WINDOW_MS = 320;

export interface ChatKeyEventLike {
  key: string;
  shiftKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/** Returns true only for an explicit non-IME, non-Shift Enter keypress. */
export function shouldSubmitChatEnter(ev: ChatKeyEventLike): boolean {
  if (ev.key !== 'Enter' || ev.shiftKey) return false;
  if (ev.isComposing || ev.keyCode === 229) return false;
  return true;
}

export function createPetGestureController(): PetGestureController {
  let mode: PetGestureMode = 'idle';
  let zone: PetHitZone = 'body';
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let anchorX = 0;
  let downTime = 0;
  let horizTravel = 0;
  let maxDist = 0;
  let lastDir: -1 | 0 | 1 = 0;
  let reversals = 0;
  let lastTapTime = 0;
  let lastTapZone: PetHitZone = 'body';

  return {
    onDown(x, y, nextZone, nowMs) {
      mode = 'pending';
      zone = nextZone;
      downX = x;
      downY = y;
      lastX = x;
      anchorX = x;
      downTime = nowMs;
      horizTravel = 0;
      maxDist = 0;
      lastDir = 0;
      reversals = 0;
      return { type: 'none' };
    },

    onMove(x, y, _nowMs) {
      if (mode === 'idle') return { type: 'none' };

      if (mode === 'dragging') {
        return { type: 'drag-move' };
      }

      const stepDx = x - lastX;
      const totalDx = x - downX;
      const totalDy = y - downY;
      const dist = Math.hypot(totalDx, totalDy);
      if (dist > maxDist) maxDist = dist;
      lastX = x;

      if (mode === 'headpat') {
        const intensity = Math.min(1, Math.max(0.15, Math.abs(stepDx) / 14));
        return { type: 'headpat', intensity, dx: stepDx };
      }

      // Pending state
      if (zone === 'head') {
        // Accumulate from anchorX so high-polling-rate 1px/event movements are never discarded
        const anchorDx = x - anchorX;
        if (Math.abs(anchorDx) >= HEADPAT_STEP_PX) {
          horizTravel += Math.abs(anchorDx);
          const dir: -1 | 1 = anchorDx > 0 ? 1 : -1;
          if (lastDir !== 0 && dir !== lastDir) {
            reversals += 1;
          }
          lastDir = dir;
          anchorX = x;
        }

        const absDx = Math.abs(totalDx);
        const absDy = Math.abs(totalDy);
        // Horizontal back-and-forth rubbing in head zone -> headpat (never promotes to window drag)
        if (
          horizTravel >= HEADPAT_TRAVEL_PX &&
          reversals >= 1 &&
          absDy < HEADPAT_MAX_VERTICAL_DRIFT_PX
        ) {
          mode = 'headpat';
          return {
            type: 'headpat',
            intensity: Math.min(1, Math.max(0.25, Math.abs(stepDx) / 12)),
            dx: stepDx,
          };
        }

        // Only intentional downward or strongly vertical pull promotes head press to window drag
        const straightDownDrag =
          totalDy >= HEAD_DOWN_DRAG_PX &&
          reversals === 0 &&
          absDx < 14 &&
          totalDy >= absDx * 1.5;
        const strongVerticalDrag =
          absDy >= HEAD_VERTICAL_DRAG_PX &&
          reversals === 0 &&
          absDy >= absDx * 0.9;
        if (straightDownDrag || strongVerticalDrag) {
          mode = 'dragging';
          return { type: 'start-drag' };
        }
        return { type: 'none' };
      }

      // Cheek / body zone -> drag once moved >= 6px
      if (dist >= DRAG_THRESHOLD_PX) {
        mode = 'dragging';
        return { type: 'start-drag' };
      }
      return { type: 'none' };
    },

    onUp(nowMs) {
      const prevMode = mode;
      const prevZone = zone;
      mode = 'idle';

      if (prevMode === 'dragging') {
        return { type: 'end-drag' };
      }
      if (prevMode === 'headpat') {
        return { type: 'headpat-end' };
      }
      if (prevMode === 'pending') {
        const elapsed = nowMs - downTime;
        if (elapsed <= TAP_MAX_DURATION_MS && maxDist < DRAG_THRESHOLD_PX) {
          if (nowMs - lastTapTime <= DOUBLE_TAP_WINDOW_MS && lastTapZone === prevZone) {
            lastTapTime = 0;
            return { type: 'double-tap', zone: prevZone };
          }
          lastTapTime = nowMs;
          lastTapZone = prevZone;
          return { type: 'tap', zone: prevZone };
        }
      }
      return { type: 'none' };
    },

    getMode() {
      return mode;
    },

    isActive() {
      return mode !== 'idle';
    },

    reset() {
      mode = 'idle';
      horizTravel = 0;
      maxDist = 0;
      lastDir = 0;
      reversals = 0;
      anchorX = 0;
    },
  };
}

const HEADPAT_LINES = [
  '呼嚕嚕～再多摸一下嘛 ✨',
  '貓耳要翹起來了啦～ ♡',
  '被這樣摸頭好安心喔！',
  '星芒能量補充完畢 ♡',
];

const HEAD_TAP_LINES = [
  '喵？找我有事嗎？雙擊我可以聊天喔！',
  '點到我的貓耳了啦 ✨',
  '嗨！今天要一起忙什麼呢？',
];

const CHEEK_TAP_LINES = [
  '嗚…別一直戳臉頰啦！',
  '臉頰很軟對吧…才沒有害羞呢！',
  '再戳我就要鼓腮抗議囉～',
];

const BODY_TAP_LINES = [
  '哇！嚇我一跳！尾巴差點炸毛了 ✨',
  '咦？突然戳到我的星芒披風了！',
  '隨時待命中～想聊天就雙擊我喔！',
];

export function getZoneReaction(
  zone: PetHitZone,
  kind: 'tap' | 'headpat',
  index: number
): ZoneReaction {
  const i = Math.abs(Math.floor(index));
  if (kind === 'headpat') {
    return {
      expressionId: i % 2 === 0 ? 'happy' : 'shy',
      line: HEADPAT_LINES[i % HEADPAT_LINES.length],
      particle: 'heart',
      impulseX: 0.4,
      impulseY: -0.25,
    };
  }
  if (zone === 'head') {
    return {
      expressionId: 'happy',
      line: HEAD_TAP_LINES[i % HEAD_TAP_LINES.length],
      particle: 'heart',
      impulseX: 0.2,
      impulseY: -0.45,
    };
  }
  if (zone === 'cheek') {
    return {
      expressionId: 'shy',
      line: CHEEK_TAP_LINES[i % CHEEK_TAP_LINES.length],
      particle: 'sparkle',
      impulseX: -0.35,
      impulseY: 0.1,
    };
  }
  return {
    expressionId: 'surprised',
    line: BODY_TAP_LINES[i % BODY_TAP_LINES.length],
    particle: 'star',
    impulseX: 0.55,
    impulseY: -0.55,
  };
}
