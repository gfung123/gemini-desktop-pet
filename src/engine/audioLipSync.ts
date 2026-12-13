/**
 * 云端 TTS / 真实音频波形驱动口型分析引擎（Pure WebAudio DSP）
 *
 * 1. 预播放整段波形分析（AudioBuffer → 10ms 帧包络 + 过零率 + 自适应噪声门限 + 语音岛 VAD）
 * 2. 文本音素时间轴 → 真实语音岛精确对齐（开头/句中换气/结尾静音 100% 闭嘴，不漂移）
 * 3. 实时 2048-pt FFT 语音频谱共振峰提取（识别齿擦音 s/sh/x/f 与低/中/高频元音倾向）
 */

import type { VisemeSegment, VisemeTimeline } from './viseme';

export interface SpeechIsland {
  startMs: number;
  endMs: number;
  peak: number;
}

export interface AudioLipAnalysis {
  durationMs: number;
  hopMs: number;
  /** 归一化响度包络 [0..1]（静音段严格归 0） */
  energy: Float32Array;
  /** 齿擦/气音比例 [0..1]（高值对应 s/sh/x/f 等清擦音，自动收小下巴开度） */
  sibilant: Float32Array;
  /** 经滞回平滑后的有声段标志（0/1） */
  voiced: Uint8Array;
  /** 真实发声区间（语音岛），已合并极短爆破音停顿、保留真实换气停顿 */
  islands: SpeechIsland[];
}

export interface AudioFrameSample {
  energy: number;
  sibilant: number;
  voiced: boolean;
}

export interface LiveFormantCues {
  /** 清擦音强度 [0..1] */
  sibilance: number;
  /** 嘴角展唇/收唇倾向 [-1..1]（正偏 I/E，负偏 O/U） */
  formBias: number;
  /** 圆唇倾向 [0..1]（偏 O/U） */
  roundBias: number;
  /** 频谱有效度 [0..1] */
  confidence: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function percentile(values: Float32Array, p: number): number {
  if (values.length === 0) return 0;
  const sorted = Float32Array.from(values).sort();
  const idx = clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1);
  return sorted[idx];
}

/**
 * 播放前一次扫描整段解码音频（通常 <2ms），提取 10ms 响度包络、齿擦音特征与真实发声区间。
 */
export function analyzeAudioBuffer(buffer: AudioBuffer, hopMs = 10): AudioLipAnalysis {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const durationMs = (len / sr) * 1000;
  const chCount = buffer.numberOfChannels;

  // 单声道混缩
  const mono = new Float32Array(len);
  for (let c = 0; c < chCount; c++) {
    const ch = buffer.getChannelData(c);
    const gain = 1 / chCount;
    for (let i = 0; i < len; i++) {
      mono[i] += ch[i] * gain;
    }
  }

  const hopSamples = Math.max(1, Math.round((sr * hopMs) / 1000));
  const winSamples = Math.max(hopSamples, Math.round((sr * 25) / 1000));
  const frameCount = Math.max(1, Math.ceil(len / hopSamples));

  const rawRms = new Float32Array(frameCount);
  const rawZcr = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const center = f * hopSamples;
    const start = Math.max(0, center - (winSamples >> 1));
    const end = Math.min(len, start + winSamples);
    const count = Math.max(1, end - start);

    let sumSq = 0;
    let crossings = 0;
    let prev = mono[start];
    for (let i = start; i < end; i++) {
      const s = mono[i];
      sumSq += s * s;
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) crossings++;
      prev = s;
    }
    rawRms[f] = Math.sqrt(sumSq / count);
    // 过零率换算为近似频率（Hz）
    rawZcr[f] = (crossings / count) * (sr * 0.5);
  }

  // 自适应噪声底噪与峰值标定（兼容轻声/大声不同云端音色）
  const noiseFloor = Math.max(0.004, percentile(rawRms, 0.12) * 1.45);
  const peakCeil = Math.max(noiseFloor + 0.04, percentile(rawRms, 0.94));
  const dynSpan = Math.max(0.03, peakCeil - noiseFloor);

  const energy = new Float32Array(frameCount);
  const sibilant = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const norm = clamp((rawRms[f] - noiseFloor) / dynSpan, 0, 1);
    // 软膝压缩：轻声字也有清晰动作，静音严格归 0
    energy[f] = norm > 0.015 ? Math.pow(norm, 0.76) : 0;
    // ZCR > 2800Hz 且能量中等偏低通常是 s/sh/x/f 齿擦音
    const sibScore = clamp((rawZcr[f] - 2600) / 3200, 0, 1);
    sibilant[f] = energy[f] > 0.04 ? sibScore : 0;
  }

  // 轻度 3 点平滑，避免单帧毛刺
  const smoothEnergy = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const prev = f > 0 ? energy[f - 1] : energy[f];
    const next = f + 1 < frameCount ? energy[f + 1] : energy[f];
    smoothEnergy[f] = prev * 0.22 + energy[f] * 0.56 + next * 0.22;
  }

  // 滞回 VAD（双阈值避免临界闪烁）
  const voiced = new Uint8Array(frameCount);
  let active = false;
  for (let f = 0; f < frameCount; f++) {
    const e = smoothEnergy[f];
    if (!active && e >= 0.11) active = true;
    else if (active && e < 0.05) active = false;
    voiced[f] = active ? 1 : 0;
  }

  // 合并短于 95ms 的句内微小爆破音/换音间隙，保留 >= 95ms 的真实标点/换气静音
  const maxBridgeFrames = Math.round(95 / hopMs);
  let gapStart = -1;
  for (let f = 0; f < frameCount; f++) {
    if (voiced[f] === 0) {
      if (gapStart < 0) gapStart = f;
    } else {
      if (gapStart > 0 && f - gapStart <= maxBridgeFrames) {
        for (let k = gapStart; k < f; k++) voiced[k] = 1;
      }
      gapStart = -1;
    }
  }

  // 过滤极短杂音点击 (< 40ms) 并提取语音岛
  const minIslandFrames = Math.max(2, Math.round(40 / hopMs));
  const islands: SpeechIsland[] = [];
  let runStart = -1;
  for (let f = 0; f <= frameCount; f++) {
    const v = f < frameCount ? voiced[f] : 0;
    if (v === 1 && runStart < 0) {
      runStart = f;
    } else if (v === 0 && runStart >= 0) {
      const lenF = f - runStart;
      if (lenF >= minIslandFrames) {
        let peak = 0;
        for (let k = runStart; k < f; k++) {
          if (smoothEnergy[k] > peak) peak = smoothEnergy[k];
        }
        islands.push({
          startMs: runStart * hopMs,
          endMs: Math.min(durationMs, f * hopMs),
          peak,
        });
      } else {
        for (let k = runStart; k < f; k++) voiced[k] = 0;
      }
      runStart = -1;
    }
  }

  return {
    durationMs,
    hopMs,
    energy: smoothEnergy,
    sibilant,
    voiced,
    islands,
  };
}

/** 在给定毫秒时刻对预分析包络做线性插值采样（支持提前量 Lookahead！） */
export function sampleAudioFrame(analysis: AudioLipAnalysis, ms: number): AudioFrameSample {
  const n = analysis.energy.length;
  if (n === 0 || ms < 0 || ms > analysis.durationMs) {
    return { energy: 0, sibilant: 0, voiced: false };
  }
  const f = ms / analysis.hopMs;
  const i0 = clamp(Math.floor(f), 0, n - 1);
  const i1 = clamp(i0 + 1, 0, n - 1);
  const frac = f - i0;
  return {
    energy: analysis.energy[i0] * (1 - frac) + analysis.energy[i1] * frac,
    sibilant: analysis.sibilant[i0] * (1 - frac) + analysis.sibilant[i1] * frac,
    voiced: analysis.voiced[i0] === 1 || analysis.voiced[i1] === 1,
  };
}

/**
 * 将文本推导出的口型时间轴对齐到真实音频的语音岛（VAD Islands）：
 * - 开头静音、句中换气、结尾静音严格填 REST（绝不在没声音时瞎张嘴）
 * - 子句数与语音岛数一致时，逐句一对一贴合真实起止时间
 * - 数量不一致时，按真实有声总时长等比映射，并自动绕开所有真实停顿
 */
export function alignTimelineToAudio(
  base: VisemeTimeline,
  analysis: AudioLipAnalysis
): VisemeTimeline {
  const totalMs = analysis.durationMs;
  const islands = analysis.islands;
  if (base.segments.length === 0 || islands.length === 0 || totalMs <= 0) {
    return base;
  }

  // 把文本时间轴按长停顿（>= 110ms 的 REST，对应逗号/句号/换行）切成子句
  const clauses: VisemeSegment[][] = [];
  let cur: VisemeSegment[] = [];
  for (const seg of base.segments) {
    if (seg.viseme === 'REST' && seg.durMs >= 110) {
      if (cur.length > 0) {
        clauses.push(cur);
        cur = [];
      }
    } else {
      cur.push(seg);
    }
  }
  if (cur.length > 0) clauses.push(cur);

  // 去掉每个子句首尾多余的 REST
  const trimmedClauses = clauses
    .map((cl) => {
      let s = 0;
      let e = cl.length;
      while (s < e && cl[s].viseme === 'REST') s++;
      while (e > s && cl[e - 1].viseme === 'REST') e--;
      return cl.slice(s, e);
    })
    .filter((cl) => cl.length > 0);

  if (trimmedClauses.length === 0) return base;

  const out: VisemeSegment[] = [];
  let cursorMs = 0;

  const pushSeg = (viseme: VisemeSegment['viseme'], startMs: number, durMs: number, charIndex: number) => {
    if (durMs <= 0.5) return;
    const prev = out[out.length - 1];
    if (prev && prev.viseme === viseme && Math.abs(prev.startMs + prev.durMs - startMs) < 1) {
      prev.durMs += durMs;
    } else {
      out.push({ viseme, startMs, durMs, charIndex });
    }
  };

  if (trimmedClauses.length === islands.length) {
    // 精确子句 ↔ 语音岛 1:1 映射
    for (let k = 0; k < islands.length; k++) {
      const isl = islands[k];
      const cl = trimmedClauses[k];
      if (isl.startMs > cursorMs + 1) {
        pushSeg('REST', cursorMs, isl.startMs - cursorMs, cl[0].charIndex);
      }
      const clDur = cl.reduce((acc, s) => acc + s.durMs, 0);
      const islDur = Math.max(10, isl.endMs - isl.startMs);
      const scale = clDur > 0 ? islDur / clDur : 1;
      let t = isl.startMs;
      for (const s of cl) {
        const d = s.durMs * scale;
        pushSeg(s.viseme, t, d, s.charIndex);
        t += d;
      }
      cursorMs = isl.endMs;
    }
  } else {
    // 子句数与音频停顿数不同：把全部口型按累积有声时间映射进各个真实语音岛，严格跳过静音间隙
    const flatSpeech: VisemeSegment[] = [];
    for (const cl of trimmedClauses) {
      for (const s of cl) flatSpeech.push(s);
    }
    const speechTotal = flatSpeech.reduce((acc, s) => acc + s.durMs, 0);
    const voicedTotal = islands.reduce((acc, isl) => acc + (isl.endMs - isl.startMs), 0);
    if (speechTotal <= 0 || voicedTotal <= 0) return base;

    // 预建累积有声时间 → 实际音频时间映射
    const scale = voicedTotal / speechTotal;
    let islIdx = 0;
    let islOffset = 0; // 当前语音岛已消耗毫秒数

    // 开头静音
    if (islands[0].startMs > 1) {
      pushSeg('REST', 0, islands[0].startMs, flatSpeech[0].charIndex);
      cursorMs = islands[0].startMs;
    }

    for (const seg of flatSpeech) {
      let rem = seg.durMs * scale;
      while (rem > 0.5 && islIdx < islands.length) {
        const isl = islands[islIdx];
        const islLen = isl.endMs - isl.startMs;
        const avail = islLen - islOffset;
        if (avail <= 0.5) {
          const prevEnd = isl.endMs;
          islIdx++;
          islOffset = 0;
          if (islIdx < islands.length) {
            const nextStart = islands[islIdx].startMs;
            if (nextStart > prevEnd + 1) {
              pushSeg('REST', prevEnd, nextStart - prevEnd, seg.charIndex);
            }
            cursorMs = nextStart;
          }
          continue;
        }
        const take = Math.min(rem, avail);
        const startAt = isl.startMs + islOffset;
        pushSeg(seg.viseme, startAt, take, seg.charIndex);
        islOffset += take;
        cursorMs = startAt + take;
        rem -= take;
      }
    }
  }

  // 结尾静音
  if (totalMs > cursorMs + 1) {
    const lastChar = out.length > 0 ? out[out.length - 1].charIndex : 0;
    pushSeg('REST', cursorMs, totalMs - cursorMs, lastChar);
  }

  return { segments: out, totalMs };
}

/**
 * 实时 2048-pt FFT 频谱共振峰分析（近似 F1/F2 与清擦音能量比）：
 * 用于对云端 TTS 真实语音做轻度声学微调（如 s/sh/x/f 自动收口、低频圆润音微加强圆唇）。
 */
export function extractLiveFormantCues(
  freqDb: Float32Array,
  sampleRate: number
): LiveFormantCues {
  const binCount = freqDb.length;
  if (binCount === 0 || sampleRate <= 0) {
    return { sibilance: 0, formBias: 0, roundBias: 0, confidence: 0 };
  }
  const hzPerBin = (sampleRate * 0.5) / binCount;

  const bandPower = (loHz: number, hiHz: number): number => {
    const b0 = clamp(Math.floor(loHz / hzPerBin), 1, binCount - 1);
    const b1 = clamp(Math.ceil(hiHz / hzPerBin), b0, binCount - 1);
    let sum = 0;
    for (let i = b0; i <= b1; i++) {
      const db = freqDb[i];
      if (db > -95) {
        sum += Math.pow(10, db / 10);
      }
    }
    return sum / Math.max(1, b1 - b0 + 1);
  };

  const pLow = bandPower(220, 580);      // F1 低频（U / I / 鼻音）
  const pF1Hi = bandPower(580, 1150);    // F1 高频（A / O 开口共振）
  const pF2Mid = bandPower(1150, 2200);  // F2 中频（A / E）
  const pF2Hi = bandPower(2200, 3800);   // F2 高频（I / E 展唇）
  const pSib = bandPower(4200, 8200);    // 清擦音（s / sh / x / f）

  const vocalTotal = pLow + pF1Hi + pF2Mid + pF2Hi + 1e-10;
  const total = vocalTotal + pSib;
  // 总功率高于环境底噪时才输出有效声学倾向
  const totalDb = 10 * Math.log10(total + 1e-12);
  const confidence = clamp((totalDb + 64) / 26, 0, 1);
  if (confidence <= 0.02) {
    return { sibilance: 0, formBias: 0, roundBias: 0, confidence: 0 };
  }

  const sibilance = clamp((pSib / total) * 2.4, 0, 1);
  const hiRatio = (pF2Hi + pF2Mid * 0.45) / vocalTotal;
  const loRatio = (pLow + pF1Hi * 0.55) / vocalTotal;

  // 高频能量占优偏向展唇 (I/E)，低频集中偏向圆唇 (O/U)
  const formBias = clamp((hiRatio - loRatio) * 1.4, -1, 1);
  const roundBias = clamp((pLow / vocalTotal - 0.36) * 2.1, 0, 1);

  return { sibilance, formBias, roundBias, confidence };
}
