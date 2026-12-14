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
