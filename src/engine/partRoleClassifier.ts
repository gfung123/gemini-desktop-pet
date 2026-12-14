export type SpecialPartKind =
  | 'prop_head'
  | 'prop_hand'
  | 'prop_float'
  | 'face_fx'
  | 'arm_chin_coupled'
  | null;

const HAND_PROP_RE = /(rice|basin|hand|cup|tea|drink|phone|pillow)/i;
const HEAD_PROP_RE = /(hat|helmet)/i;

/**
 * Classifies declarative pose/prop/fx part IDs into specialized WebGL deformation roles.
 */
export function classifySpecialPartKind(id: string): SpecialPartKind {
  const clean = (id || '').trim();
  if (!clean) return null;

  if (clean.startsWith('prop_')) {
    if (HEAD_PROP_RE.test(clean)) return 'prop_head';
    if (HAND_PROP_RE.test(clean)) return 'prop_hand';
    return 'prop_float';
  }

  if (clean.startsWith('fx_sweat') || clean.startsWith('fx_face_')) {
    return 'face_fx';
  }

  if ((clean.startsWith('arm_L_') || clean.startsWith('arm_R_')) && clean.includes('_think')) {
    return 'arm_chin_coupled';
  }

  return null;
}

/**
 * Computes partial head-following displacement and rotation for a chin-resting arm.
 * At `armV = 0` (shoulder), offset is strictly zero so the shoulder stays welded to `body_inner`;
 * toward `armV = 1` (raised hand), the hand tracks ~42% of head yaw/pitch/roll so fingers stay near the chin.
 */
export function computeChinCoupledArmOffset(
  axNorm: number,
  ayNorm: number,
  azRad: number,
  armV: number
): { dx: number; dy: number; extraRotRad: number } {
  const w = Math.max(0, Math.min(1, armV));
  if (w <= 0) {
    return { dx: 0, dy: 0, extraRotRad: 0 };
  }
  const couple = w * w * (3 - 2 * w) * 0.42;
  return {
    dx: axNorm * 28 * couple,
    dy: -ayNorm * 22 * couple,
    extraRotRad: azRad * 0.45 * couple,
  };
}

/**
 * Computes upward chin-coupling weight for a raised thinking arm (`arm_*_think`).
 * Vertices at or below the shoulder (`by0 >= armShY`, including the hanging elbow) return `0`
 * so the shoulder/elbow stays grounded, ramping smoothly to `1` at the fingertips (`boundsTopY`).
 */
export function computeChinCoupledArmWeight(
  by0: number,
  armShY: number,
  boundsTopY: number
): number {
  const span = Math.max(1, armShY - boundsTopY);
  if (by0 >= armShY) return 0;
  return Math.max(0, Math.min(1, (armShY - by0) / span));
}

export interface HandPropMotionInput {
  rootX: number;
  headCenterX: number;
  armL: number;
  armR: number;
  breath: number;
  skirtSway: number;
  bodyZRad: number;
}

export interface HandPropMotionResult {
  side: 'left' | 'right' | 'center';
  rotRad: number;
  dx: number;
  dy: number;
  depthParallax: number;
}

/**
 * Aligns held props (`PROP_HAND`) with the exact arm rotation sign and body parallax (`1.0`)
 * of the pose arm(s) holding them so cups, phones, and pillows never drift or counter-rotate.
 */
export function computeHandPropMotion(input: HandPropMotionInput): HandPropMotionResult {
  const { rootX, headCenterX, armL, armR, breath, skirtSway, bodyZRad } = input;
  const deltaX = rootX - headCenterX;

  if (Math.abs(deltaX) <= 28) {
    // Centered two-hand held props (e.g. smartphone, nap pillow)
    return {
      side: 'center',
      rotRad: (armR - armL) * 0.08 + skirtSway * 0.03 + bodyZRad * 0.18,
      dx: (armR - armL) * 4.0,
      dy: -(armL + armR) * 3.0,
      depthParallax: 1.0,
    };
  }

  const isLeft = deltaX > 0;
  const sign = isLeft ? -1 : 1;
  const armParam = isLeft ? armL : armR;
  const breathSwing = (breath - 0.5) * 0.048 * sign;
  const physicsSwing = skirtSway * 0.058 + bodyZRad * 0.25;
  const manualSwing = armParam * 0.25 * sign;

  return {
    side: isLeft ? 'left' : 'right',
    rotRad: breathSwing + physicsSwing + manualSwing,
    dx: armParam * 6.0 * sign,
    dy: -armParam * 10.0,
    depthParallax: 1.0,
  };
}
