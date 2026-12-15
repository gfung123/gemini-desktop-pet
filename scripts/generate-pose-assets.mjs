#!/usr/bin/env node
/**
 * Generate locked-canvas hand-pose & prop kits for Gemini Pet via local HanaokaYuzu/Gemini-API bridge.
 *
 * Commands:
 *   node scripts/generate-pose-assets.mjs health
 *   node scripts/generate-pose-assets.mjs generate [--only work,error,think,nap,milk_tea,phone] [--force]
 *   node scripts/generate-pose-assets.mjs apply-rig
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');

const BRIDGE_BASE = (process.env.NB3_BRIDGE_BASE || 'http://127.0.0.1:18990').replace(/\/+$/, '');
const BRIDGE_KEY = process.env.NB3_BRIDGE_API_KEY || 'local-gemini-bridge';
const MASTER_REF = path.join(WORKSPACE_ROOT, 'langcore-live2d-studio', 'assets-src', 'gemini', 'hd2x', 'master_front.png');
const PARTS_DIR = path.join(ROOT, 'public', 'characters', 'gemini', 'parts');
const RIG_PATH = path.join(ROOT, 'public', 'characters', 'gemini', 'rig.json');
const RAW_DIR = path.join(ROOT, 'tmp', 'pose-raw');
const PREVIEW_DIR = path.join(ROOT, 'tmp', 'pose-previews');

const LOGICAL_W = 864;
const LOGICAL_H = 1152;
const SCALE_2X = 2;
const W2 = LOGICAL_W * SCALE_2X; // 1728
const H2 = LOGICAL_H * SCALE_2X; // 2304

const SLEEVE_STYLE =
  'exact matching dark navy-blue wide flared bell sleeves with pale-lavender ruffled upper-arm cuffs, white pleated inner lace cuffs, warm gold trim lines, tiny star details, and gold 4-point star fasteners on the sleeve';

const LOCK_CLAUSE =
  'STRICT CANVAS LOCK: Preserve 100% of the exact full-canvas 3:4 framing (1728x2304), character scale, position, head, face, hair, cat ears, torso, skirt, legs, boots, and tail pixel-for-pixel from the reference image. Do NOT zoom, crop, shift, or redraw her face/hair/outfit.';

const ISOLATE_CLAUSE =
  'STRICT ISOLATION: Keep ONLY the requested isolated element(s) at the EXACT same pixel coordinates and scale as the pose reference image on a flat solid #00FF00 chroma-green background. Completely erase the head, face, hair, torso, skirt, legs, tail, and all unrequested elements. No drop shadow, no glow halo on the green background, no checkerboard.';

const POSE_JOBS = [
  {
    pose: 'work',
    poseSheet: {
      file: 'pose_work.png',
      prompt: `Using the reference character illustration, keep the character standing in the exact same spot and framing. ${LOCK_CLAUSE} Change ONLY her two arms so both arms are bent forward in front of her chest/waist typing happily on a cute compact glowing lavender-and-sky-blue holographic starlight laptop / floating cyber keyboard hovering right in front of her midriff (centered horizontally around x=432, y=570..710). Both arms wear her ${SLEEVE_STYLE}. Clean anime cel-shading matching the reference lineart and colors on a plain solid white background.`,
    },
    layers: [
      {
        file: 'raw_arms_work.png',
        prompt: `From the pose reference image, isolate ONLY both of her complete arms from the top of both bare shoulders all the way through the bare upper-arm skin, ${SLEEVE_STYLE}, and typing hands (do NOT crop off the bare upper-arm skin between shoulder and lavender ruffle). Completely erase the holographic laptop/keyboard and completely erase her head, hair, torso, skirt, legs, and tail. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'arm_R_work',
            split: 'viewer_left',
            graftUpperArmFrom: 'arm_R',
            name: 'Right Arm (Typing Work)',
            nameZh: '右手（工作打字）',
            group: 'body',
            zIndex: 42.1,
            pivot: [362, 505],
            meshCols: 10,
            meshRows: 12,
          },
          {
            id: 'arm_L_work',
            split: 'viewer_right',
            graftUpperArmFrom: 'arm_L',
            name: 'Left Arm (Typing Work)',
            nameZh: '左手（工作打字）',
            group: 'body',
            zIndex: 42.2,
            pivot: [502, 505],
            meshCols: 10,
            meshRows: 12,
          },
        ],
      },
      {
        file: 'raw_prop_work_laptop.png',
        minDustPixels: 200,
        prompt: `From the pose reference image, isolate ONLY the floating cute glowing lavender-and-sky-blue starlight holographic laptop / translucent cyber code panel and keyboard hovering in front of her waist. Completely erase the character, her arms, hands, sleeves, hair, and body. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'prop_work_laptop',
            split: 'full',
            name: 'Holographic Starlight Laptop',
            nameZh: '星光全息筆電',
            group: 'accessory',
            zIndex: 42.3,
            pivot: [432, 640],
            meshCols: 8,
            meshRows: 8,
          },
        ],
      },
    ],
  },
  {
    pose: 'error',
    poseSheet: null, // Reuses pose_work.png and master_front.png directly
    layers: [
      {
        file: 'raw_prop_error_overlay.png',
        extraRef: 'pose_work.png',
        prompt: `Referencing the character and holographic laptop placement in the pose reference image, draw ONLY a crisp anime glowing coral-red translucent holographic warning alert popup window (with a bright red exclamation triangle icon and small red error status bars) floating right in front of/slightly above the laptop screen (centered around x=432, y=495..620 in the 3:4 canvas). Do NOT draw the character, arms, or laptop itself—ONLY the red warning alert overlay. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'prop_error_overlay',
            split: 'full',
            name: 'Error Alert Overlay',
            nameZh: '報錯警告彈窗',
            group: 'accessory',
            zIndex: 55,
            pivot: [432, 555],
            meshCols: 6,
            meshRows: 6,
          },
        ],
      },
      {
        file: 'raw_fx_sweat_drop.png',
        useMasterOnly: true,
        prompt: `Referencing the character face position in the reference image, draw ONLY a single cute crisp anime cel-shaded glossy pale sky-blue/white nervous sweat drop positioned near her upper-left temple/cheek (viewer's right side of her face, around x=510..555, y=295..365 in the 3:4 canvas). Do NOT draw the character, hair, or face—ONLY that single anime sweat drop at its exact canvas position. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'fx_sweat_drop',
            split: 'full',
            name: 'Nervous Sweat Drop',
            nameZh: '慌張汗滴',
            group: 'face',
            zIndex: 47.5,
            pivot: [321, 307],
            boundsOverride: { x: 306, y: 278, w: 30, h: 58 },
            meshCols: 4,
            meshRows: 4,
          },
        ],
      },
    ],
  },
  {
    pose: 'think',
    poseSheet: {
      file: 'pose_think.png',
      prompt: `Using the reference character illustration, keep the character standing in the exact same spot and framing. ${LOCK_CLAUSE} Change ONLY her right arm (viewer's LEFT side) so it is bent upward at the elbow with her fingertips lightly touching/resting near her chin in a thoughtful pose, wearing her ${SLEEVE_STYLE}. Keep her left arm (viewer's RIGHT side) hanging naturally exactly as in the reference. Also add a cute glowing pastel lavender-and-gold translucent starlight thought bubble (with a tiny 4-point star and soft '?' mark inside) floating in the upper-right empty space beside her head (viewer's RIGHT, around x=635..820, y=110..295). Plain solid white background.`,
    },
    layers: [
      {
        file: 'raw_arm_R_think.png',
        prompt: `From the pose reference image, isolate ONLY her raised right arm (viewer's LEFT side) that is bent upward touching her chin, including the shoulder seam, ${SLEEVE_STYLE}, and hand. Completely erase her head, face, hair, torso, left arm, thought bubble, skirt, legs, and tail. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'arm_R_think',
            split: 'full',
            name: 'Right Arm (Chin-Resting Think)',
            nameZh: '右手（托腮思考）',
            group: 'body',
            zIndex: 56,
            pivot: [362, 505],
            meshCols: 10,
            meshRows: 12,
          },
        ],
      },
      {
        file: 'raw_prop_think_bubble.png',
        prompt: `From the pose reference image, isolate ONLY the floating glowing pastel lavender-and-gold starlight thought bubble in the upper-right corner (viewer's RIGHT side beside her head). Completely erase the entire character. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'prop_think_bubble',
            split: 'full',
            name: 'Starlight Thought Bubble',
            nameZh: '星芒思考泡泡',
            group: 'accessory',
            zIndex: 57,
            pivot: [725, 205],
            meshCols: 6,
            meshRows: 6,
          },
        ],
      },
    ],
  },
  {
    pose: 'nap',
    poseSheet: {
      file: 'pose_nap.png',
      prompt: `Using the reference character illustration, keep the character standing in the exact same spot and framing. ${LOCK_CLAUSE} Change ONLY her two arms so both arms are folded inward hugging a cozy soft pastel lavender-and-cream starry cloud plush pillow against her chest and waist (centered around x=432, y=500..735). Both arms wrap gently around the left and right sides of the pillow wearing her ${SLEEVE_STYLE}. Plain solid white background.`,
    },
    layers: [
      {
        file: 'raw_prop_nap_pillow.png',
        prompt: `From the pose reference image, isolate ONLY the soft pastel lavender-and-cream starry cloud plush pillow hugged in front of her chest/waist. Completely erase the character, her arms, hands, sleeves, hair, torso, and skirt. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'prop_nap_pillow',
            split: 'full',
            name: 'Starry Cloud Nap Pillow',
            nameZh: '星芒小雲朵抱枕',
            group: 'accessory',
            zIndex: 50,
            pivot: [432, 620],
            meshCols: 8,
            meshRows: 8,
          },
        ],
      },
      {
        file: 'raw_arms_nap.png',
        prompt: `From the pose reference image, isolate ONLY both of her arms, hands, and ${SLEEVE_STYLE} wrapping around the pillow from both shoulder seams inward. Completely erase the plush pillow, head, hair, torso, skirt, legs, and tail. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'arm_R_nap',
            split: 'viewer_left',
            name: 'Right Arm (Hugging Pillow)',
            nameZh: '右手（抱枕打瞌睡）',
            group: 'body',
            zIndex: 51,
            pivot: [362, 505],
            meshCols: 10,
            meshRows: 12,
          },
          {
            id: 'arm_L_nap',
            split: 'viewer_right',
            name: 'Left Arm (Hugging Pillow)',
            nameZh: '左手（抱枕打瞌睡）',
            group: 'body',
            zIndex: 51.5,
            pivot: [502, 505],
            meshCols: 10,
            meshRows: 12,
          },
        ],
      },
    ],
  },
  {
    pose: 'milk_tea',
    poseSheet: {
      file: 'pose_milk_tea.png',
      prompt: `Using the reference character illustration, keep the character standing in the exact same spot and framing. ${LOCK_CLAUSE} Change ONLY her left arm (viewer's RIGHT side) so her arm bends upward from the shoulder and her palm supports from BEHIND and UNDERNEATH a complete, full cute anime bubble milk tea cup held near chest/mouth level (around x=475..595, y=415..585). The bubble milk tea cup must be 90% FULL all the way up to the lid with rich creamy warm caramel-tan milk tea, lots of glossy dark brown tapioca boba pearls piled at the bottom, a pastel lavender-purple starry dome lid, and a purple-white striped straw angled toward her mouth; keep the entire front of the cup clearly visible and unobstructed by her sleeve. Her left arm wears ${SLEEVE_STYLE}. Keep her right arm (viewer's LEFT side) hanging naturally unchanged. Plain solid white background.`,
    },
    layers: [
      {
        file: 'raw_arm_L_milk_tea_unified.png',
        prompt: `From the pose reference image, isolate TOGETHER AS ONE SINGLE CONNECTED ELEMENT her raised left arm (viewer's RIGHT side from shoulder seam, ${SLEEVE_STYLE}, hand and fingers) AND the COMPLETE full bubble milk tea cup with straw held firmly in her fingers—keeping the exact finger wrap around the cup, the rich creamy caramel milk tea, dark tapioca boba pearls, purple starry dome lid, and striped straw intact. Completely erase her head, face, hair, torso, right arm, skirt, legs, and tail. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'arm_L_milk_tea',
            split: 'full',
            name: 'Left Arm Holding Bubble Milk Tea (Unified)',
            nameZh: '左手捧珍珠奶茶（手杯合一）',
            group: 'body',
            zIndex: 59,
            pivot: [502, 505],
            meshCols: 12,
            meshRows: 14,
          },
        ],
      },
    ],
  },
  {
    pose: 'phone',
    poseSheet: {
      file: 'pose_phone.png',
      prompt: `Using the reference character illustration, keep the character standing in the exact same spot and framing. ${LOCK_CLAUSE} Change ONLY her two arms so both arms are bent forward in front of her chest/stomach holding a cute starlight lavender-and-gold smartphone with both hands (centered around x=432, y=540..665, glowing screen angled slightly up toward her face as she browses/scrolls). Both arms wear her ${SLEEVE_STYLE}. Plain solid white background.`,
    },
    layers: [
      {
        file: 'raw_prop_phone.png',
        prompt: `From the pose reference image, isolate ONLY the cute starlight lavender-and-gold smartphone held in front of her chest. Completely erase the character, her hands, fingers, sleeves, arms, hair, and body. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'prop_phone',
            split: 'full',
            name: 'Starlight Smartphone',
            nameZh: '星光智慧手機',
            group: 'accessory',
            zIndex: 42.4,
            pivot: [432, 605],
            meshCols: 6,
            meshRows: 6,
          },
        ],
      },
      {
        file: 'raw_arms_phone.png',
        prompt: `From the pose reference image, isolate ONLY both of her complete arms from the top of both bare shoulders all the way through the bare upper-arm skin, ${SLEEVE_STYLE}, and hands holding the smartphone (do NOT crop off the bare upper-arm skin between shoulder and lavender ruffle). Completely erase the smartphone, head, hair, torso, skirt, legs, and tail. ${ISOLATE_CLAUSE}`,
        outputs: [
          {
            id: 'arm_R_phone',
            split: 'viewer_left',
            graftUpperArmFrom: 'arm_R',
            name: 'Right Arm (Holding Phone)',
            nameZh: '右手（雙手滑手機）',
            group: 'body',
            zIndex: 42.5,
            pivot: [362, 505],
            meshCols: 10,
            meshRows: 12,
          },
          {
            id: 'arm_L_phone',
            split: 'viewer_right',
            graftUpperArmFrom: 'arm_L',
            name: 'Left Arm (Holding Phone)',
            nameZh: '左手（雙手滑手機）',
            group: 'body',
            zIndex: 42.6,
            pivot: [502, 505],
            meshCols: 10,
            meshRows: 12,
          },
        ],
      },
    ],
  },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function authHeaders() {
  return BRIDGE_KEY ? { Authorization: `Bearer ${BRIDGE_KEY}` } : {};
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 260)}`);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}: ${data?.detail || data?.error?.message || text.slice(0, 260)}`);
  }
  return data;
}

async function uploadRef(filePath) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) throw new Error(`Reference missing: ${abs}`);
  const bytes = fs.readFileSync(abs);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), path.basename(abs));
  const res = await fetchJson(`${BRIDGE_BASE}/api/v1/files/upload/stream`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  const url = res?.data?.file_url || res?.data?.download_url;
  if (!url) throw new Error(`Bridge upload returned no file_url for ${abs}`);
  return url;
}

async function submitAndDownload({ prompt, refs, background, outPath, retries = 2 }) {
  const refUrls = [];
  for (const r of refs) {
    refUrls.push(await uploadRef(r));
  }

  let lastErr;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      const created = await fetchJson(`${BRIDGE_BASE}/v1/images/generations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          model: 'gemini-nano-banana-3',
          prompt,
          size: '3:4',
          background,
          image_urls: refUrls,
          model_params: {
            transparency_strategy: background === 'transparent' ? 'chroma' : 'native',
            chroma_hex: '#00FF00',
            target_size: `${W2}x${H2}`,
          },
        }),
      });
      const taskId = created.id;
      if (!taskId) throw new Error('Bridge returned no task id');

      const deadline = Date.now() + 300_000;
      let task;
      while (Date.now() < deadline) {
        task = await fetchJson(`${BRIDGE_BASE}/v1/tasks/${taskId}`, { headers: authHeaders() });
        if (task.status === 'completed') break;
        if (task.status === 'failed') {
          throw new Error(`Bridge task ${taskId} failed: ${task?.error?.message || 'unknown'}`);
        }
        await new Promise((r) => setTimeout(r, 1800));
      }
      if (!task || task.status !== 'completed' || !task.results?.[0]) {
        throw new Error(`Bridge task ${taskId} timed out`);
      }

      const dlRes = await fetch(task.results[0]);
      if (!dlRes.ok) throw new Error(`Download failed: HTTP ${dlRes.status}`);
      const buf = Buffer.from(await dlRes.arrayBuffer());
      const png = PNG.sync.read(buf);
      if (png.width !== W2 || png.height !== H2) {
        throw new Error(`Unexpected size ${png.width}x${png.height}, expected ${W2}x${H2}`);
      }
      if (background === 'transparent') {
        const b = computeAlphaBounds(png, 16);
        if (!b || b.w < 12 || b.h < 12) {
          throw new Error('Generated transparent sheet is empty');
        }
        // Reject fully opaque sheets where chroma key failed
        const cornersOpaque =
          png.data[3] > 200 &&
          png.data[(W2 - 1) * 4 + 3] > 200 &&
          png.data[(H2 - 1) * W2 * 4 + 3] > 200;
        if (cornersOpaque) {
          throw new Error('Generated transparent sheet has opaque corners (chroma extraction failed)');
        }
      }
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, buf);
      return png;
    } catch (err) {
      lastErr = err;
      console.warn(`[retry ${attempt}/${retries + 1}] ${path.basename(outPath)}: ${err.message}`);
    }
  }
  throw lastErr;
}

/** Gold-safe green-fringe cleanup ported from gemini.recipe.mjs */
function cleanGreenFringe(src, { protectGold = true, stripOlive = true, edgeRadius = 3 } = {}) {
  const out = new PNG({ width: src.width, height: src.height });
  src.data.copy(out.data);
  const NPX = src.width * src.height;
  const d = out.data;

  for (let p = 0; p < NPX; p++) {
    const i = p * 4;
    const a = d[i + 3];
    if (a === 0) continue;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const maxRB = r > b ? r : b;
    const greenness = g - maxRB;
    if ((greenness >= 58 && g >= 145) || (greenness >= 22 && g >= 68)) {
      d[i + 3] = 0;
      continue;
    }
    if (greenness > 4) {
      d[i + 1] = maxRB;
      if (greenness >= 12 && a < 250) {
        const keep = clamp(1 - (greenness - 10) / 18, 0, 1);
        d[i + 3] = Math.round(a * keep);
      }
    }
  }

  const dist = new Uint8Array(NPX).fill(255);
  let frontier = [];
  for (let p = 0; p < NPX; p++) {
    if (d[p * 4 + 3] <= 24) {
      dist[p] = 0;
      frontier.push(p);
    }
  }
  for (let step = 1; step <= edgeRadius && frontier.length; step++) {
    const next = [];
    for (let k = 0; k < frontier.length; k++) {
      const p = frontier[k];
      const x = p % src.width;
      const y = (p - x) / src.width;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= src.height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= src.width) continue;
          const q = yy * src.width + xx;
          if (dist[q] === 255) {
            dist[q] = step;
            next.push(q);
          }
        }
      }
    }
    frontier = next;
  }

  for (let p = 0; p < NPX; p++) {
    const dd = dist[p];
    if (dd === 0 || dd > edgeRadius) continue;
    const i = p * 4;
    const a = d[i + 3];
    if (a === 0) continue;
    const r = src.data[i];
    const g = src.data[i + 1];
    const b = src.data[i + 2];
    const maxRB = r > b ? r : b;
    const origGreen = g - maxRB;
    if (origGreen > 2) d[i + 1] = maxRB;
    const isWarmGold = protectGold && r > 155 && r >= g + 14 && g > b + 20 && origGreen <= 0;
    if (isWarmGold) continue;
    const olive = g - b >= 14 && r - b >= 4 && g >= r - 14 && r < 175;
    if (origGreen >= 8 || (stripOlive && olive)) {
      if (dd <= 2 && (origGreen >= 10 || (g - b >= 30 && g >= r - 6 && r < 155))) {
        d[i + 3] = 0;
        continue;
      }
      const fade = clamp(1 - Math.max(origGreen - 4, g - b - 14) / 26, 0, 1);
      d[i + 3] = Math.round(a * fade);
    }
  }

  for (let p = 0; p < NPX; p++) {
    const i = p * 4;
    if (d[i + 3] < 16) {
      d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0;
    }
  }
  return out;
}

/** Remove tiny isolated dust components (< minPixels) */
function removeTinyDust(png, minPixels = 80) {
  const w = png.width;
  const h = png.height;
  const n = w * h;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const d = png.data;

  for (let p = 0; p < n; p++) {
    if (visited[p] || d[p * 4 + 3] === 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = p;
    visited[p] = 1;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % w;
      const y = (cur - x) / w;
      if (x > 0) {
        const q = cur - 1;
        if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; }
      }
      if (x + 1 < w) {
        const q = cur + 1;
        if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; }
      }
      if (y > 0) {
        const q = cur - w;
        if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; }
      }
      if (y + 1 < h) {
        const q = cur + w;
        if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; }
      }
    }
    if (tail < minPixels) {
      for (let k = 0; k < tail; k++) {
        const i = queue[k] * 4;
        d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0;
      }
    }
  }
  return png;
}

function splitSideMask(src, mode) {
  if (mode === 'full') return src;
  const out = new PNG({ width: src.width, height: src.height });
  const w = src.width;
  const h = src.height;
  const midX = Math.floor(w / 2);
  const d = src.data;
  const od = out.data;

  // Connected-component side assignment when left & right arms are separated; fallback to center split
  const n = w * h;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let separated = true;
  const comps = [];

  for (let p = 0; p < n; p++) {
    if (visited[p] || d[p * 4 + 3] === 0) continue;
    let head = 0;
    let tail = 0;
    let minX = w;
    let maxX = 0;
    let sumX = 0;
    queue[tail++] = p;
    visited[p] = 1;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % w;
      const y = (cur - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      sumX += x;
      if (x > 0) { const q = cur - 1; if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; } }
      if (x + 1 < w) { const q = cur + 1; if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; } }
      if (y > 0) { const q = cur - w; if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; } }
      if (y + 1 < h) { const q = cur + w; if (!visited[q] && d[q * 4 + 3] > 0) { visited[q] = 1; queue[tail++] = q; } }
    }
    const span = maxX - minX;
    if (minX < midX - 180 && maxX > midX + 180 && span > 420) {
      separated = false;
      break;
    }
    comps.push({ pixels: queue.slice(0, tail), avgX: sumX / tail });
  }

  if (separated && comps.length >= 2) {
    for (const c of comps) {
      const keep = mode === 'viewer_left' ? c.avgX < midX : c.avgX >= midX;
      if (!keep) continue;
      for (let k = 0; k < c.pixels.length; k++) {
        const i = c.pixels[k] * 4;
        od[i] = d[i]; od[i + 1] = d[i + 1]; od[i + 2] = d[i + 2]; od[i + 3] = d[i + 3];
      }
    }
    return out;
  }

  // Clean vertical cut at midX when hands touch in the center
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const keep = mode === 'viewer_left' ? x < midX : x >= midX;
      if (!keep) continue;
      const i = (y * w + x) * 4;
      od[i] = d[i]; od[i + 1] = d[i + 1]; od[i + 2] = d[i + 2]; od[i + 3] = d[i + 3];
    }
  }
  return out;
}

/**
 * Seamlessly grafts the base arm's bare upper-arm skin & shoulder contour (from `arm_R`/`arm_L`)
 * underneath a pose arm whose AI isolation cropped off above the lavender ruffle cuff.
 * Composites `posePartFull2x` OVER the grafted upper-arm skin so the new cuff cleanly overlaps
 * the skin with zero seam, zero shoulder gap, and zero base-cuff leakage.
 */
function graftBaseUpperArmSkin(posePartFull2x, basePartId) {
  const rig = JSON.parse(fs.readFileSync(RIG_PATH, 'utf8'));
  const baseMeta = rig.parts.find((p) => p.id === basePartId);
  if (!baseMeta) {
    throw new Error(`Base arm part not found in rig.json: ${basePartId}`);
  }
  const basePath = path.join(ROOT, 'public', baseMeta.src.replace(/^\.\//, ''));
  const basePng = PNG.sync.read(fs.readFileSync(basePath));
  const bx0 = Math.round(baseMeta.bounds.x * SCALE_2X);
  const by0 = Math.round(baseMeta.bounds.y * SCALE_2X);
  const bw = basePng.width;
  const bh = basePng.height;
  const bd = basePng.data;

  // Upper-arm skin lives strictly above logical y=538 (2x y=1076)
  const maxSkinY = Math.min(bh, 1076 - by0);
  if (maxSkinY <= 0) return posePartFull2x;

  // 1. Seed warm peach/pink skin pixels from the base arm
  const seed = new Uint8Array(bw * maxSkinY);
  for (let y = 0; y < maxSkinY; y++) {
    for (let x = 0; x < bw; x++) {
      const i = (y * bw + x) * 4;
      const a = bd[i + 3];
      if (a < 40) continue;
      const r = bd[i];
      const g = bd[i + 1];
      const b = bd[i + 2];
      if (r >= 165 && g >= 115 && b >= 110 && r >= b + 5 && b <= r) {
        seed[y * bw + x] = 1;
      }
    }
  }

  // 2. Keep only the largest connected component of upper-arm skin seeds
  const visited = new Uint8Array(bw * maxSkinY);
  const queue = new Int32Array(bw * maxSkinY);
  let bestPixels = null;
  for (let p = 0; p < bw * maxSkinY; p++) {
    if (visited[p] || !seed[p]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = p;
    visited[p] = 1;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % bw;
      const y = (cur - x) / bw;
      if (x > 0 && !visited[cur - 1] && seed[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
      if (x + 1 < bw && !visited[cur + 1] && seed[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
      if (y > 0 && !visited[cur - bw] && seed[cur - bw]) { visited[cur - bw] = 1; queue[tail++] = cur - bw; }
      if (y + 1 < maxSkinY && !visited[cur + bw] && seed[cur + bw]) { visited[cur + bw] = 1; queue[tail++] = cur + bw; }
    }
    if (!bestPixels || tail > bestPixels.length) {
      bestPixels = queue.slice(0, tail);
    }
  }
  if (!bestPixels || bestPixels.length === 0) return posePartFull2x;

  // 3. Dilate by 6px (2x space = 3 logical px) to include the arm's dark contour outline
  //    while rejecting lavender ruffle and white sleeve cloth pixels.
  const graftMask = new Uint8Array(bw * maxSkinY);
  const R = 6;
  for (let k = 0; k < bestPixels.length; k++) {
    const cur = bestPixels[k];
    const sx = cur % bw;
    const sy = (cur - sx) / bw;
    for (let dy = -R; dy <= R; dy++) {
      const ny = sy + dy;
      if (ny < 0 || ny >= maxSkinY) continue;
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R * R) continue;
        const nx = sx + dx;
        if (nx < 0 || nx >= bw) continue;
        const idx = ny * bw + nx;
        if (graftMask[idx]) continue;
        const i = idx * 4;
        const a = bd[i + 3];
        if (a === 0) continue;
        const r = bd[i];
        const g = bd[i + 1];
        const b = bd[i + 2];
        const isLavender = b > r + 2 && b > g + 6 && r > 115;
        const isWhiteCloth = r > 215 && g > 210 && b > 215 && Math.abs(r - b) < 14;
        if (!isLavender && !isWhiteCloth) {
          graftMask[idx] = 1;
        }
      }
    }
  }

  // 4. Composite posePartFull2x OVER grafted upper-arm skin in full 1728x2304 space
  const out = new PNG({ width: posePartFull2x.width, height: posePartFull2x.height });
  posePartFull2x.data.copy(out.data);
  const od = out.data;
  for (let y = 0; y < maxSkinY; y++) {
    const ty = by0 + y;
    if (ty < 0 || ty >= out.height) continue;
    for (let x = 0; x < bw; x++) {
      if (!graftMask[y * bw + x]) continue;
      const tx = bx0 + x;
      if (tx < 0 || tx >= out.width) continue;
      const si = (y * bw + x) * 4;
      const di = (ty * out.width + tx) * 4;
      const ba = bd[si + 3] / 255;
      if (ba <= 0) continue;
      const pa = od[di + 3] / 255;
      const outA = pa + ba * (1 - pa);
      if (outA <= 0) continue;
      od[di] = Math.round((od[di] * pa + bd[si] * ba * (1 - pa)) / outA);
      od[di + 1] = Math.round((od[di + 1] * pa + bd[si + 1] * ba * (1 - pa)) / outA);
      od[di + 2] = Math.round((od[di + 2] * pa + bd[si + 2] * ba * (1 - pa)) / outA);
      od[di + 3] = Math.round(outA * 255);
    }
  }
  return out;
}

function computeAlphaBounds(png, threshold = 16) {
  let minX = png.width;
  let minY = png.height;
  let maxX = -1;
  let maxY = -1;
  const d = png.data;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (d[(y * png.width + x) * 4 + 3] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function cropAndSavePart(cleanedFull, spec) {
  const pad = 4; // 4 px in 2x space = 2 logical px
  const rawBounds = computeAlphaBounds(cleanedFull, 16);
  if (!rawBounds) {
    throw new Error(`Part ${spec.id} is completely empty after cleanup/split`);
  }
  // Snap to even 2x coordinates so logical 864x1152 bounds are exact integers
  const x0 = Math.max(0, Math.floor((rawBounds.x - pad) / SCALE_2X) * SCALE_2X);
  const y0 = Math.max(0, Math.floor((rawBounds.y - pad) / SCALE_2X) * SCALE_2X);
  const x1 = Math.min(W2, Math.ceil((rawBounds.x + rawBounds.w + pad) / SCALE_2X) * SCALE_2X);
  const y1 = Math.min(H2, Math.ceil((rawBounds.y + rawBounds.h + pad) / SCALE_2X) * SCALE_2X);
  const cw = x1 - x0;
  const ch = y1 - y0;

  const cropped = new PNG({ width: cw, height: ch });
  for (let y = 0; y < ch; y++) {
    const srcStart = ((y0 + y) * W2 + x0) * 4;
    const dstStart = (y * cw) * 4;
    cleanedFull.data.copy(cropped.data, dstStart, srcStart, srcStart + cw * 4);
  }

  const outFile = path.join(PARTS_DIR, `${spec.id}.png`);
  fs.mkdirSync(PARTS_DIR, { recursive: true });
  fs.writeFileSync(outFile, PNG.sync.write(cropped));

  return {
    id: spec.id,
    name: spec.name,
    nameZh: spec.nameZh,
    group: spec.group,
    zIndex: spec.zIndex,
    pivot: spec.pivot,
    meshCols: spec.meshCols,
    meshRows: spec.meshRows,
    src: `./characters/gemini/parts/${spec.id}.png`,
    bounds: {
      x: x0 / SCALE_2X,
      y: y0 / SCALE_2X,
      w: cw / SCALE_2X,
      h: ch / SCALE_2X,
    },
    visible: false,
    opacity: 0,
  };
}

function alphaBlitScaled(dst, src, dx, dy, dw, dh) {
  const sxScale = src.width / dw;
  const syScale = src.height / dh;
  for (let y = 0; y < dh; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.height) continue;
    const sy = Math.min(src.height - 1, Math.floor(y * syScale));
    for (let x = 0; x < dw; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dst.width) continue;
      const sx = Math.min(src.width - 1, Math.floor(x * sxScale));
      const si = (sy * src.width + sx) * 4;
      const sa = src.data[si + 3] / 255;
      if (sa <= 0) continue;
      const di = (ty * dst.width + tx) * 4;
      const da = dst.data[di + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      dst.data[di] = Math.round((src.data[si] * sa + dst.data[di] * da * (1 - sa)) / outA);
      dst.data[di + 1] = Math.round((src.data[si + 1] * sa + dst.data[di + 1] * da * (1 - sa)) / outA);
      dst.data[di + 2] = Math.round((src.data[si + 2] * sa + dst.data[di + 2] * da * (1 - sa)) / outA);
      dst.data[di + 3] = Math.round(outA * 255);
    }
  }
}

function buildPreviews(rig) {
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });
  const poses = {
    work: { hide: new Set(['arm_L', 'arm_R']), show: new Set(['arm_L_work', 'arm_R_work', 'prop_work_laptop']) },
    error: { hide: new Set(['arm_L', 'arm_R']), show: new Set(['arm_L_work', 'arm_R_work', 'prop_work_laptop', 'prop_error_overlay', 'fx_sweat_drop']) },
    think: { hide: new Set(['arm_R']), show: new Set(['arm_R_think', 'prop_think_bubble']) },
    nap: { hide: new Set(['arm_L', 'arm_R']), show: new Set(['prop_nap_pillow', 'arm_L_nap', 'arm_R_nap']) },
    milk_tea: { hide: new Set(['arm_L']), show: new Set(['arm_L_milk_tea']) },
    phone: { hide: new Set(['arm_L', 'arm_R']), show: new Set(['prop_phone', 'arm_L_phone', 'arm_R_phone']) },
  };

  const pngCache = new Map();
  const loadPartPng = (part) => {
    if (pngCache.has(part.id)) return pngCache.get(part.id);
    const rel = part.src.replace(/^\.\//, '');
    const p = path.join(ROOT, 'public', rel);
    const img = PNG.sync.read(fs.readFileSync(p));
    pngCache.set(part.id, img);
    return img;
  };

  const hiddenByDefault = new Set(['eye_L_closed', 'eye_R_closed', 'eye_L_starry', 'eye_R_starry', 'mouth_cavity', 'mouth_tongue', 'mouth_teeth', 'mouth_lip_open', 'mouth_pout']);
  const sortedParts = [...rig.parts].sort((a, b) => a.zIndex - b.zIndex);

  for (const [poseName, cfg] of Object.entries(poses)) {
    const canvas = new PNG({ width: LOGICAL_W, height: LOGICAL_H });
    // Soft dark studio backdrop so both light/dark edges & fringes are easy to spot
    for (let i = 0; i < canvas.data.length; i += 4) {
      canvas.data[i] = 28;
      canvas.data[i + 1] = 32;
      canvas.data[i + 2] = 48;
      canvas.data[i + 3] = 255;
    }
    for (const part of sortedParts) {
      if (cfg.hide.has(part.id)) continue;
      if (hiddenByDefault.has(part.id)) continue;
      const isBase = part.visible !== false;
      if (!isBase && !cfg.show.has(part.id)) continue;
      const img = loadPartPng(part);
      alphaBlitScaled(
        canvas,
        img,
        Math.round(part.bounds.x),
        Math.round(part.bounds.y),
        Math.round(part.bounds.w),
        Math.round(part.bounds.h)
      );
    }
    const outPath = path.join(PREVIEW_DIR, `_preview_${poseName}.png`);
    fs.writeFileSync(outPath, PNG.sync.write(canvas));
    console.log(`[preview] saved ${path.relative(ROOT, outPath)}`);
  }
}

async function runHealth() {
  const st = await fetchJson(`${BRIDGE_BASE}/health`);
  console.log(JSON.stringify(st, null, 2));
  if (!st.ready) {
    throw new Error('Bridge is up but not ready; check Firefox Gemini login and reload cookies.');
  }
}

async function runGenerate(onlySet, force) {
  if (!fs.existsSync(MASTER_REF)) {
    throw new Error(`Master reference missing: ${MASTER_REF}`);
  }
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const metaOutPath = path.join(RAW_DIR, 'extracted_parts.json');
  const extracted = fs.existsSync(metaOutPath) ? JSON.parse(fs.readFileSync(metaOutPath, 'utf8')) : {};

  for (const job of POSE_JOBS) {
    if (onlySet && !onlySet.has(job.pose)) continue;
    console.log(`\n=== Pose kit: ${job.pose} ===`);

    let poseSheetPath = MASTER_REF;
    if (job.poseSheet) {
      poseSheetPath = path.join(RAW_DIR, job.poseSheet.file);
      if (!force && fs.existsSync(poseSheetPath)) {
        console.log(`[skip] ${job.poseSheet.file} already exists`);
      } else {
        console.log(`[gen] ${job.poseSheet.file} ...`);
        await submitAndDownload({
          prompt: job.poseSheet.prompt,
          refs: [MASTER_REF],
          background: 'opaque',
          outPath: poseSheetPath,
        });
        console.log(`[ok]  ${job.poseSheet.file}`);
      }
    }

    for (const layer of job.layers) {
      const rawPath = path.join(RAW_DIR, layer.file);
      let rawPng;
      if (!force && fs.existsSync(rawPath)) {
        console.log(`[skip] ${layer.file} already exists`);
        rawPng = PNG.sync.read(fs.readFileSync(rawPath));
      } else {
        const refs = layer.useMasterOnly
          ? [MASTER_REF]
          : layer.extraRef
            ? [path.join(RAW_DIR, layer.extraRef), MASTER_REF]
            : [poseSheetPath, MASTER_REF];
        console.log(`[gen] ${layer.file} ...`);
        rawPng = await submitAndDownload({
          prompt: layer.prompt,
          refs,
          background: 'transparent',
          outPath: rawPath,
        });
        console.log(`[ok]  ${layer.file}`);
      }

      const cleaned = removeTinyDust(cleanGreenFringe(rawPng), layer.minDustPixels ?? 60);
      for (const spec of layer.outputs) {
        let partImg = splitSideMask(cleaned, spec.split);
        if (spec.graftUpperArmFrom) {
          partImg = graftBaseUpperArmSkin(partImg, spec.graftUpperArmFrom);
        }
        const meta = cropAndSavePart(partImg, spec);
        extracted[spec.id] = meta;
        console.log(
          `[part] ${spec.id} -> bounds(${meta.bounds.x},${meta.bounds.y},${meta.bounds.w}x${meta.bounds.h}) z=${meta.zIndex}`
        );
      }
      fs.writeFileSync(metaOutPath, JSON.stringify(extracted, null, 2) + '\n', 'utf8');
    }
  }
}

function runApplyRig() {
  const metaPath = path.join(RAW_DIR, 'extracted_parts.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error(`Missing ${metaPath}; run 'generate' first.`);
  }
  const extracted = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const expectedIds = POSE_JOBS.flatMap((j) => j.layers.flatMap((l) => l.outputs.map((o) => o.id)));
  for (const id of expectedIds) {
    if (!extracted[id]) throw new Error(`Missing extracted metadata for ${id}`);
  }

  const rig = JSON.parse(fs.readFileSync(RIG_PATH, 'utf8'));
  const expectedSet = new Set([...expectedIds, 'prop_milk_tea']);
  const baseParts = rig.parts.filter((p) => !expectedSet.has(p.id));
  const specById = new Map(
    POSE_JOBS.flatMap((j) => j.layers.flatMap((l) => l.outputs)).map((o) => [o.id, o])
  );
  const newParts = expectedIds.map((id) => {
    const meta = { ...extracted[id] };
    const spec = specById.get(id);
    if (spec) {
      meta.zIndex = spec.zIndex;
      meta.pivot = spec.pivot;
      if (spec.boundsOverride) meta.bounds = spec.boundsOverride;
    }
    return meta;
  });
  rig.parts = [...baseParts, ...newParts];
  fs.writeFileSync(RIG_PATH, JSON.stringify(rig, null, 2) + '\n', 'utf8');
  console.log(`[rig] updated ${RIG_PATH} (${baseParts.length} base + ${newParts.length} pose = ${rig.parts.length} parts)`);
  buildPreviews(rig);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || '';
  const force = args.includes('--force');
  const onlyIdx = args.indexOf('--only');
  const onlySet =
    onlyIdx !== -1 && args[onlyIdx + 1]
      ? new Set(args[onlyIdx + 1].split(',').map((s) => s.trim()).filter(Boolean))
      : null;

  if (cmd === 'health') {
    await runHealth();
  } else if (cmd === 'generate') {
    await runGenerate(onlySet, force);
  } else if (cmd === 'apply-rig') {
    runApplyRig();
  } else {
    console.log('Usage: node scripts/generate-pose-assets.mjs <health|generate|apply-rig> [--only a,b] [--force]');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[generate-pose-assets] ERROR:', err.message);
  process.exit(1);
});
