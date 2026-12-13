'use strict';

const DEFAULT_PET_WIDTH = 340;
const DEFAULT_PET_HEIGHT = 460;
const MIN_PET_WIDTH = 180;
const MAX_PET_WIDTH = 900;
const PET_ASPECT_RATIO = DEFAULT_PET_WIDTH / DEFAULT_PET_HEIGHT;
const DEFAULT_MARGIN = 24;
const CHAT_DOCK_GAP = 14;

function clampPetSize(width, _height) {
  const safeW = Number.isFinite(width) ? width : DEFAULT_PET_WIDTH;
  const clampedW = Math.round(Math.max(MIN_PET_WIDTH, Math.min(MAX_PET_WIDTH, safeW)));
  const clampedH = Math.round(clampedW / PET_ASPECT_RATIO);
  return { width: clampedW, height: clampedH };
}

function getDefaultBounds(primaryWorkArea) {
  const area = primaryWorkArea || { x: 0, y: 0, width: 1280, height: 720 };
  return {
    x: Math.round(area.x + area.width - DEFAULT_PET_WIDTH - DEFAULT_MARGIN),
    y: Math.round(area.y + area.height - DEFAULT_PET_HEIGHT - DEFAULT_MARGIN),
    width: DEFAULT_PET_WIDTH,
    height: DEFAULT_PET_HEIGHT,
  };
}

function intersectionArea(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

function validateBoundsOnDisplays(saved, displays, primaryWorkArea) {
  if (
    !saved ||
    !Number.isFinite(saved.x) ||
    !Number.isFinite(saved.y) ||
    !Number.isFinite(saved.width) ||
    !Number.isFinite(saved.height)
  ) {
    return getDefaultBounds(primaryWorkArea);
  }

  const size = clampPetSize(saved.width, saved.height);
  const candidate = {
    x: Math.round(saved.x),
    y: Math.round(saved.y),
    width: size.width,
    height: size.height,
  };

  const totalArea = candidate.width * candidate.height;
  const list = Array.isArray(displays) && displays.length > 0 ? displays : [primaryWorkArea];
  let visibleArea = 0;
  for (const area of list) {
    if (!area) continue;
    visibleArea += intersectionArea(candidate, area);
  }

  if (totalArea > 0 && visibleArea / totalArea >= 0.4) {
    return candidate;
  }

  return getDefaultBounds(primaryWorkArea);
}

function scaleBoundsFromBottomCenter(bounds, factor) {
  const anchorX = bounds.x + bounds.width / 2;
  const anchorY = bounds.y + bounds.height;
  const nextSize = clampPetSize(bounds.width * factor, bounds.height * factor);
  return {
    x: Math.round(anchorX - nextSize.width / 2),
    y: Math.round(anchorY - nextSize.height),
    width: nextSize.width,
    height: nextSize.height,
  };
}

function scaleBoundsFromTopLeft(bounds, targetWidth) {
  const nextSize = clampPetSize(targetWidth, targetWidth / PET_ASPECT_RATIO);
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: nextSize.width,
    height: nextSize.height,
  };
}

function pickHostWorkArea(petBounds, displays, primaryWorkArea) {
  const fallback = primaryWorkArea || { x: 0, y: 0, width: 1280, height: 720 };
  const list = Array.isArray(displays) && displays.length > 0 ? displays : [fallback];
  let best = fallback;
  let bestArea = -1;
  for (const area of list) {
    if (!area) continue;
    const overlap = intersectionArea(petBounds, area);
    if (overlap > bestArea) {
      bestArea = overlap;
      best = area;
    }
  }
  return best;
}

/**
 * Computes docked bounds for the Companion Chat window beside the Pet window.
 * Prefers docking to the left of the Pet when space permits, flips to the right
 * near the left edge of the monitor, and clamps strictly within the monitor's workArea.
 */
function computeChatDockBounds(petBounds, chatSize, displays, primaryWorkArea) {
  const workArea = pickHostWorkArea(petBounds, displays, primaryWorkArea);
  const width = Math.round(Math.min(chatSize.width, Math.max(260, workArea.width - 16)));
  const height = Math.round(Math.min(chatSize.height, Math.max(300, workArea.height - 16)));

  const leftCandidateX = petBounds.x - width - CHAT_DOCK_GAP;
  const rightCandidateX = petBounds.x + petBounds.width + CHAT_DOCK_GAP;
  const fitsLeft = leftCandidateX >= workArea.x + 8;
  const fitsRight = rightCandidateX + width <= workArea.x + workArea.width - 8;

  let side = 'left';
  let x = leftCandidateX;
  if (fitsLeft) {
    side = 'left';
    x = leftCandidateX;
  } else if (fitsRight) {
    side = 'right';
    x = rightCandidateX;
  } else {
    // Pick whichever side has more room inside workArea, then clamp
    const leftSpace = petBounds.x - workArea.x;
    const rightSpace = workArea.x + workArea.width - (petBounds.x + petBounds.width);
    if (rightSpace > leftSpace) {
      side = 'right';
      x = rightCandidateX;
    } else {
      side = 'left';
      x = leftCandidateX;
    }
  }

  const minX = workArea.x + 8;
  const maxX = workArea.x + workArea.width - width - 8;
  const clampedX = Math.round(Math.max(minX, Math.min(maxX, x)));

  const alignedY = petBounds.y + petBounds.height - height;
  const minY = workArea.y + 8;
  const maxY = workArea.y + workArea.height - height - 8;
  const clampedY = Math.round(Math.max(minY, Math.min(maxY, alignedY)));

  return { x: clampedX, y: clampedY, width, height, side };
}

module.exports = {
  DEFAULT_PET_WIDTH,
  DEFAULT_PET_HEIGHT,
  MIN_PET_WIDTH,
  MAX_PET_WIDTH,
  PET_ASPECT_RATIO,
  DEFAULT_MARGIN,
  CHAT_DOCK_GAP,
  clampPetSize,
  getDefaultBounds,
  validateBoundsOnDisplays,
  scaleBoundsFromBottomCenter,
  scaleBoundsFromTopLeft,
  computeChatDockBounds,
};
