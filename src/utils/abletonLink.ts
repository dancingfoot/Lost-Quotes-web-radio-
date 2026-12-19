export type VocalGateMode =
  | 'off'
  | '1/4'
  | '1/8'
  | '1/16'
  | '1/32'
  | '1/8T'
  | 'shutter'
  | 'pump'
  | 'upbeat'
  | 'sl-seq'
  | 'sl-shuf'
  | 'sl-skip'
  | 'sl-square'
  | 'sl-patt5'
  | 'sl-patt9';

export interface VocalGateModeInfo {
  id: VocalGateMode;
  label: string;
  desc: string;
}

export const VOCAL_GATE_MODES: VocalGateModeInfo[] = [
  { id: 'off', label: 'OFF', desc: 'Gate bypassed' },
  { id: '1/4', label: '1/4', desc: 'Quarter-note rhythmic chop' },
  { id: '1/8', label: '1/8', desc: '8th-note classic vocal gate' },
  { id: '1/16', label: '1/16', desc: '16th-note trance/EDM vocal chop' },
  { id: '1/32', label: '1/32', desc: '32nd-note vocal ratchet trill' },
  { id: '1/8T', label: '1/8T', desc: 'Triplet vocal bounce (3 per beat)' },
  { id: 'shutter', label: 'SHUTTER', desc: '16-step syncopated vocal pattern' },
  { id: 'pump', label: 'PUMP', desc: 'Sidechain ducking vocal swell' },
  { id: 'upbeat', label: 'UPBEAT', desc: 'Off-beat lifted vocal chop' },
  { id: 'sl-seq', label: 'SL-SEQ', desc: 'Boss SL-2 Sequential 16-step pattern' },
  { id: 'sl-shuf', label: 'SL-SHUF', desc: 'Boss SL-2 Shuffle groove slice' },
  { id: 'sl-skip', label: 'SL-SKIP', desc: 'Boss SL-2 Skip pattern with dynamic drops' },
  { id: 'sl-square', label: 'SL-SQUARE', desc: 'Boss SL-2 50% square chopping' },
  { id: 'sl-patt5', label: 'SL-P5', desc: 'Boss SL-2 Stutter syncopation' },
  { id: 'sl-patt9', label: 'SL-P9', desc: 'Boss SL-2 Complex multi-tap gate' },
];

const SL_PATTERNS: Record<string, readonly number[]> = {
  'sl-seq':    [1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 0],
  'sl-shuf':   [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1],
  'sl-skip':   [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0],
  'sl-square': [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
  'sl-patt5':  [1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0],
  'sl-patt9':  [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1, 0, 0, 1],
};

export const SHUTTER_16_PATTERN = [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0] as const;

export interface LinkSharedProps {
  linkEnabled: boolean;
  linkBpm: number;
  linkBeatEpoch: number;
  linkPeerCount: number;
  onToggleLink: () => void;
  onLinkBpmChange: (nextBpm: number) => void;
  onLinkTap: () => void;
  onLinkResync: () => void;
}

/**
 * Computes continuous beats elapsed since epoch, plus 4/4 beat index (0..3) and fractional beat phase (0..1).
 */
export function getLinkBeatState(bpm: number, epochMs: number, nowMs = performance.now()) {
  const safeBpm = Math.max(50, Math.min(220, bpm || 120));
  const beatsPerSec = safeBpm / 60;
  const elapsedSec = Math.max(0, (nowMs - epochMs) / 1000);
  const totalBeats = elapsedSec * beatsPerSec;
  const beatIndex = Math.floor(totalBeats) % 4;
  const beatPhase = totalBeats - Math.floor(totalBeats);
  return { totalBeats, beatIndex, beatPhase, beatsPerSec };
}

/**
 * Evaluates target gate gain (0..1) for a given continuous beat position and VocalGateMode.
 */
export function evalVocalGateGain(
  mode: VocalGateMode,
  totalBeats: number,
  shape = 0.5
): number {
  if (mode === 'off') return 1;
  const duty = Math.max(0.15, Math.min(0.88, 0.25 + shape * 0.55));
  const frac = (v: number) => v - Math.floor(v);

  switch (mode) {
    case '1/4': {
      const p = frac(totalBeats);
      return p < duty ? 1 : 0.02;
    }
    case '1/8': {
      const p = frac(totalBeats * 2);
      return p < duty ? 1 : 0.02;
    }
    case '1/16': {
      const p = frac(totalBeats * 4);
      return p < duty ? 1 : 0.02;
    }
    case '1/32': {
      const p = frac(totalBeats * 8);
      return p < duty ? 1 : 0.02;
    }
    case '1/8T': {
      const p = frac(totalBeats * 3);
      return p < duty ? 1 : 0.02;
    }
    case 'shutter': {
      const stepFloat = totalBeats * 4;
      const stepIdx = Math.floor(stepFloat) % 16;
      const inStep = frac(stepFloat);
      const active = SHUTTER_16_PATTERN[stepIdx] === 1;
      return active && inStep < Math.max(0.45, duty) ? 1 : 0.03;
    }
    case 'pump': {
      // Classic sidechain compressor swell: dips sharply on beat downbeat and curves up
      const p = frac(totalBeats);
      const curve = Math.pow(p, 0.55 + (1 - shape) * 0.7);
      return 0.06 + 0.94 * curve;
    }
    case 'upbeat': {
      const p = frac(totalBeats);
      return p >= 0.45 && p < 0.45 + duty * 0.55 ? 1 : 0.03;
    }
    default: {
      const pat = SL_PATTERNS[mode];
      if (pat) {
        const stepFloat = totalBeats * 4;
        const stepIdx = Math.floor(stepFloat) % 16;
        const inStep = frac(stepFloat);
        const active = pat[stepIdx] === 1;
        return active && inStep < Math.max(0.42, duty) ? 1 : 0.03;
      }
      return 1;
    }
  }
}
