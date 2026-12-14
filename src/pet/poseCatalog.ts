export type PetPoseId = 'default' | 'work' | 'error' | 'think' | 'nap' | 'milk_tea' | 'phone';

export interface PoseDefinition {
  readonly id: PetPoseId;
  readonly hideParts: readonly string[];
  readonly showParts: readonly string[];
}

export interface PartRenderState {
  visible: boolean;
  opacity: number;
}

export const POSE_CATALOG: Record<PetPoseId, PoseDefinition> = {
  default: {
    id: 'default',
    hideParts: [],
    showParts: [],
  },
  work: {
    id: 'work',
    hideParts: ['arm_L', 'arm_R'],
    showParts: ['arm_L_work', 'arm_R_work', 'prop_work_laptop'],
  },
  error: {
    id: 'error',
    hideParts: ['arm_L', 'arm_R'],
    showParts: ['arm_L_work', 'arm_R_work', 'prop_work_laptop', 'prop_error_overlay', 'fx_sweat_drop'],
  },
  think: {
    id: 'think',
    hideParts: ['arm_R'],
    showParts: ['arm_R_think', 'prop_think_bubble'],
  },
  nap: {
    id: 'nap',
    hideParts: ['arm_L', 'arm_R'],
    showParts: ['prop_nap_pillow', 'arm_L_nap', 'arm_R_nap'],
  },
  milk_tea: {
    id: 'milk_tea',
    hideParts: ['arm_L'],
    showParts: ['prop_milk_tea', 'arm_L_milk_tea'],
  },
  phone: {
    id: 'phone',
    hideParts: ['arm_L', 'arm_R'],
    showParts: ['prop_phone', 'arm_L_phone', 'arm_R_phone'],
  },
};

export const ALL_POSE_LAYER_IDS: readonly string[] = [
  'arm_L_work',
  'arm_R_work',
  'prop_work_laptop',
  'prop_error_overlay',
  'fx_sweat_drop',
  'arm_R_think',
  'prop_think_bubble',
  'prop_nap_pillow',
  'arm_L_nap',
  'arm_R_nap',
  'prop_milk_tea',
  'arm_L_milk_tea',
  'prop_phone',
  'arm_L_phone',
  'arm_R_phone',
];

const LEFT_ARM_GROUP: readonly string[] = [
  'arm_L',
  'arm_L_work',
  'arm_L_nap',
  'arm_L_milk_tea',
  'arm_L_phone',
];

const RIGHT_ARM_GROUP: readonly string[] = [
  'arm_R',
  'arm_R_work',
  'arm_R_think',
  'arm_R_nap',
  'arm_R_phone',
];

const NON_ARM_VARIANT_IDS: readonly string[] = ALL_POSE_LAYER_IDS.filter(
  (id) => !id.startsWith('arm_L_') && !id.startsWith('arm_R_')
);

const CROSSFADE_DURATION_SEC = 0.22;

export interface PoseCrossfadeState {
  opacities: Record<string, number>;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(target, current + maxDelta);
  if (current > target) return Math.max(target, current - maxDelta);
  return target;
}

export function createPoseCrossfadeState(): PoseCrossfadeState {
  const opacities: Record<string, number> = {
    arm_L: 1,
    arm_R: 1,
  };
  for (const id of ALL_POSE_LAYER_IDS) {
    opacities[id] = 0;
  }
  return { opacities };
}

function stepArmSide(
  opacities: Record<string, number>,
  group: readonly string[],
  baseId: 'arm_L' | 'arm_R',
  pose: PoseDefinition,
  step: number,
  availablePartIds: ReadonlySet<string>
): void {
  const prefix = `${baseId}_`;
  const replacementId = pose.showParts.find(
    (id) => id.startsWith(prefix) && availablePartIds.has(id)
  );
  const shouldHideBase = pose.hideParts.includes(baseId) && Boolean(replacementId);
  const targetId = shouldHideBase && replacementId ? replacementId : baseId;

  const prevTargetOpacity = opacities[targetId] ?? 0;
  const nextTargetOpacity = approach(prevTargetOpacity, 1, step);
  opacities[targetId] = nextTargetOpacity;

  const remaining = Math.max(0, 1 - nextTargetOpacity);
  let prevOutgoingSum = 0;
  for (const id of group) {
    if (id === targetId) continue;
    prevOutgoingSum += opacities[id] ?? 0;
  }

  for (const id of group) {
    if (id === targetId) continue;
    if (remaining <= 0.0005 || prevOutgoingSum <= 0.0005) {
      opacities[id] = 0;
    } else {
      const prev = opacities[id] ?? 0;
      opacities[id] = clamp01((prev / prevOutgoingSum) * remaining);
    }
  }
}

/**
 * Advances pose crossfade opacities smoothly (0.22s) and returns the full
 * part visibility/opacity map for `Live2DWebGLRenderer.updatePartState()`.
 *
 * Guarantees complementary left/right arm opacity during mid-fade transitions
 * and graceful fallback to base `arm_L`/`arm_R` when optional pose parts are absent.
 */
export function stepPoseCrossfade(
  state: PoseCrossfadeState,
  targetPose: PetPoseId,
  dtSec: number,
  availablePartIds: ReadonlySet<string>
): Record<string, PartRenderState> {
  const pose = POSE_CATALOG[targetPose] ?? POSE_CATALOG.default;
  const safeDt = Number.isFinite(dtSec) ? Math.max(0, Math.min(1, dtSec)) : 0;
  const step = safeDt / CROSSFADE_DURATION_SEC;

  stepArmSide(state.opacities, LEFT_ARM_GROUP, 'arm_L', pose, step, availablePartIds);
  stepArmSide(state.opacities, RIGHT_ARM_GROUP, 'arm_R', pose, step, availablePartIds);

  for (const id of NON_ARM_VARIANT_IDS) {
    const want = pose.showParts.includes(id) && availablePartIds.has(id) ? 1 : 0;
    const prev = state.opacities[id] ?? 0;
    const next = approach(prev, want, step);
    state.opacities[id] = next <= 0.0005 ? 0 : next >= 0.9995 ? 1 : next;
  }

  const out: Record<string, PartRenderState> = {};
  for (const id of ['arm_L', 'arm_R', ...ALL_POSE_LAYER_IDS]) {
    const opacity = clamp01(state.opacities[id] ?? 0);
    out[id] = {
      visible: opacity > 0.005,
      opacity: opacity <= 0.005 ? 0 : opacity >= 0.995 ? 1 : opacity,
    };
  }
  return out;
}
