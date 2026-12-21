import type { Sl2FilterMode, Sl2StepSize, Sl2StepType } from './sl2Slicer';

export type CueEngineMode = 'normal' | 'grain' | 'stretch';
export type CueFilterMode = 'off' | 'lowpass' | 'highpass' | 'bandpass';
export type CueWindowSize = 1024 | 2048 | 4096 | 8192;

export interface CueFxSnapshot {
  filterMode: CueFilterMode;
  filterCutoff: number;
  filterQ: number;
  drive: number;
  delayTimeMs: number;
  delayFeedback: number;
  delayMix: number;
  reverbMix: number;
  sl2Enabled: boolean;
  sl2PatternId: string;
  sl2StepSize: Sl2StepSize;
  sl2StepType: Sl2StepType;
  sl2FilterMode: Sl2FilterMode;
  sl2CutoffHz: number;
  sl2Resonance: number;
  sl2Balance: number;
}

export interface CueProfile {
  startSec: number;
  endSec: number;
  speed: number; // 0.25..2.0
  loop: boolean;
  reversed: boolean;
  engine: CueEngineMode;
  grainSizeMs: number;
  grainScatter: number;
  stretch: number; // 1..64 or 1000 (inf)
  windowSize: CueWindowSize;
  freeze: boolean;
  spread: number;
  fxLock: boolean; // Option B: when true, this cue saves & recalls its own FX snapshot
  fx?: CueFxSnapshot;
}

export function createDefaultCueProfile(startSec = 0, endSec = 0): CueProfile {
  return {
    startSec: Number(Math.max(0, startSec).toFixed(2)),
    endSec: Number(Math.max(0, endSec).toFixed(2)),
    speed: 1.0,
    loop: true,
    reversed: false,
    engine: 'normal',
    grainSizeMs: 140,
    grainScatter: 0.35,
    stretch: 4,
    windowSize: 4096,
    freeze: false,
    spread: 0.75,
    fxLock: false,
  };
}

export function buildAutoCueProfiles(
  duration: number,
  startFrac = 0,
  endFrac = 1
): CueProfile[] {
  const safeDur = Math.max(0, duration);
  const start = Math.max(0, Math.min(safeDur, startFrac * safeDur));
  const end = Math.max(start + 0.05, Math.min(safeDur, endFrac * safeDur));
  const span = Math.max(0.05, end - start);
  const slice = span / 8;
  return Array.from({ length: 8 }, (_, i) => {
    const s = start + i * slice;
    const e = i === 7 ? end : Math.min(end, s + slice);
    return createDefaultCueProfile(s, e);
  });
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeWindowSize(v: unknown): CueWindowSize {
  if (v === 1024 || v === 2048 || v === 4096 || v === 8192) return v;
  return 4096;
}

export function migrateCueData(parsed: unknown, duration: number): CueProfile[] {
  const safeDur = Math.max(0.1, duration);
  if (!Array.isArray(parsed) || parsed.length !== 8) {
    return buildAutoCueProfiles(duration, 0, 1);
  }
  // Legacy format: plain array of 8 timestamps (number[])
  if (parsed.every((v) => typeof v === 'number')) {
    const starts = (parsed as number[]).map((v) => clamp(v, 0, safeDur - 0.04));
    return starts.map((s, i) => {
      const nextStart = i < 7 ? starts[i + 1] : safeDur;
      const e = nextStart > s + 0.05 ? Math.min(safeDur, nextStart) : safeDur;
      return createDefaultCueProfile(s, e);
    });
  }
  // New CueProfile[] format
  return parsed.map((raw) => {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CueProfile>;
    const startSec = Number(clamp(typeof r.startSec === 'number' ? r.startSec : 0, 0, safeDur - 0.04).toFixed(2));
    const fallbackEnd = safeDur;
    const rawEnd = typeof r.endSec === 'number' && r.endSec > startSec + 0.05 ? r.endSec : fallbackEnd;
    const endSec = Number(clamp(rawEnd, Math.min(safeDur, startSec + 0.05), safeDur).toFixed(2));
    const engine: CueEngineMode =
      r.engine === 'grain' || r.engine === 'stretch' ? r.engine : 'normal';
    return {
      startSec,
      endSec,
      speed: Number(clamp(typeof r.speed === 'number' ? r.speed : 1, 0.25, 2.0).toFixed(2)),
      loop: typeof r.loop === 'boolean' ? r.loop : true,
      reversed: Boolean(r.reversed),
      engine,
      grainSizeMs: clamp(typeof r.grainSizeMs === 'number' ? r.grainSizeMs : 140, 45, 420),
      grainScatter: clamp(typeof r.grainScatter === 'number' ? r.grainScatter : 0.35, 0, 1),
      stretch: typeof r.stretch === 'number' && Number.isFinite(r.stretch) ? r.stretch : 4,
      windowSize: normalizeWindowSize(r.windowSize),
      freeze: Boolean(r.freeze),
      spread: clamp(typeof r.spread === 'number' ? r.spread : 0.75, 0, 1),
      fxLock: Boolean(r.fxLock),
      fx: r.fx && typeof r.fx === 'object' ? r.fx : undefined,
    };
  });
}

export function formatCueCompactMeta(cue: CueProfile): string {
  const parts: string[] = [`${cue.speed.toFixed(cue.speed === 1 ? 1 : 2)}×`];
  if (cue.reversed) parts.push('REV');
  if (cue.engine === 'grain') parts.push('GRN');
  else if (cue.engine === 'stretch') parts.push(cue.freeze ? 'FRZ' : 'STR');
  else if (!cue.loop) parts.push('1×');
  if (cue.fxLock) parts.push('FX');
  return parts.join('·');
}
