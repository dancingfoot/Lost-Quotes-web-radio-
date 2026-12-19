export type Sl2Type = 'single' | 'dual' | 'tremolo' | 'harmonic' | 'sfx';

export type Sl2OutputMode =
  | 'fixed'
  | 'efx_direct'
  | 'random'
  | 'ping_pong'
  | 'auto'
  | '3d_cross'
  | '3d_rotate';

export type Sl2FxMode = 'none' | 'lp' | 'hp' | 'bp' | 'pitch' | 'ring' | 'reverse';

export type Sl2StepSize = '1/4' | '1/8' | '1/8T' | '1/16' | '1/16T' | '1/32' | '1/32T';
export type Sl2StepType = 'gate' | 'pluck' | 'swell' | 'wave' | 'ramp' | 'acid';
export type Sl2FilterMode = 'off' | 'lp' | 'bp' | 'hp' | 'step';
export type Sl2StepFilterType = 'lp' | 'bp' | 'hp';

export interface Sl2Step {
  level: number; // 0..1 accent/velocity level
  tie: boolean; // merges smoothly into the next step
  filterHz?: number; // 180..6000 Hz for SFX filter modes
  filterType?: Sl2StepFilterType; // per-step filter type when filterMode === 'step'
  pitchSemi?: number; // -12..+12 semitones for Harmonic mode
}

export interface Sl2Pattern {
  id: string;
  type: Sl2Type;
  variation: number; // 1-based within type
  name: string;
  desc: string;
  stepsCount: 16 | 24;
  stepsA: Sl2Step[];
  stepsB: Sl2Step[];
  dualMix: number; // 0 = Lane A only, 0.5 = equal, 1 = Lane B only
  fxMode: Sl2FxMode;
  defaultAttack: number; // 0..1
  defaultDuty: number; // 0..1
}

export interface Sl2Params {
  enabled: boolean;
  type: Sl2Type;
  patternId: string;
  stepSize: Sl2StepSize; // musical rate synced to Ableton Link
  stepType: Sl2StepType; // per-step envelope character
  attack: number; // 0..1 (CCW sharp clickless chop -> CW soft swelling fade)
  duty: number; // 0..1 (CCW staccato ticks -> CW legato connected slices)
  balance: number; // 0..1 (0 = dry, 1 = 100% wet with up to +12 dB makeup)
  makeupBoost: boolean; // authentic SL-2 +12 dB wet boost compensation
  outputMode: Sl2OutputMode;
  filterMode: Sl2FilterMode; // always-available 4-pole (24 dB/oct) filter track
  cutoffHz: number; // 180..6000 Hz base filter cutoff
  resonance: number; // 0..0.95 resonant peak + subtle drive
  filterEnv: number; // 0..1 per-step resonant filter envelope depth
  filterSpread: number; // 0..1 stereo L/R cutoff offset spread
  crossoverHz: number; // 0 = full-range chop, 180..800 = keep lows steady below cutoff
  stepsCount: 16 | 24;
  stepsA: Sl2Step[];
  stepsB: Sl2Step[];
  dualMix: number; // 0..1 blend between Lane A and Lane B
  fxMode: Sl2FxMode;
}

export const SL2_TYPES: { id: Sl2Type; label: string; desc: string }[] = [
  { id: 'single', label: 'SINGLE', desc: 'Single-path rhythmic slicer chops' },
  { id: 'dual', label: 'DUAL', desc: 'Two parallel interlocking slicer paths (Divider/Mixer)' },
  { id: 'tremolo', label: 'TREMOLO', desc: 'Smooth wave-shaped rhythmic volume swells' },
  { id: 'harmonic', label: 'HARMONIC', desc: 'Pitch-shifted granular melodic slices' },
  { id: 'sfx', label: 'SFX', desc: 'Filter sweeps, ring mod, and reverse-feel grooves' },
];

export const SL2_OUTPUT_MODES: { id: Sl2OutputMode; label: string; desc: string }[] = [
  { id: 'fixed', label: 'FIXED', desc: 'Centered mono/dual-mono output' },
  { id: 'efx_direct', label: 'EFX / DRY', desc: 'Sliced wet on Left, dry direct on Right' },
  { id: 'ping_pong', label: 'PING-PONG', desc: 'Alternates slices between Left and Right' },
  { id: 'random', label: 'RANDOM', desc: 'Scatters slices across L / C / R' },
  { id: 'auto', label: 'AUTO PAN', desc: 'Smooth continuous stereo pan sweep' },
  { id: '3d_cross', label: '3D CROSS', desc: 'Spatial ITD cross-field movement' },
  { id: '3d_rotate', label: '3D ROTATE', desc: 'Circular 3D rotation around stereo field' },
];

export const SL2_STEP_SIZES: { id: Sl2StepSize; label: string; stepsPerBeat: number }[] = [
  { id: '1/4', label: '1/4', stepsPerBeat: 1 },
  { id: '1/8', label: '1/8', stepsPerBeat: 2 },
  { id: '1/8T', label: '1/8T', stepsPerBeat: 3 },
  { id: '1/16', label: '1/16', stepsPerBeat: 4 },
  { id: '1/16T', label: '1/16T', stepsPerBeat: 6 },
  { id: '1/32', label: '1/32', stepsPerBeat: 8 },
  { id: '1/32T', label: '1/32T', stepsPerBeat: 12 },
];

export const SL2_STEP_TYPES: { id: Sl2StepType; label: string; desc: string }[] = [
  { id: 'gate', label: 'GATE', desc: 'Crisp square-edge rhythmic cut' },
  { id: 'pluck', label: 'PLUCK', desc: 'Sharp transient hit with tight exponential decay' },
  { id: 'swell', label: 'SWELL', desc: 'Slow ramp-in with abrupt cutoff (reverse feel)' },
  { id: 'wave', label: 'WAVE', desc: 'Smooth rounded triangle/sine chop' },
  { id: 'ramp', label: 'RAMP', desc: 'Sawtooth downward pump per slice' },
  { id: 'acid', label: 'ACID', desc: 'Punchy gate paired with snappy resonant filter blip' },
];

export const SL2_FILTER_MODES: { id: Sl2FilterMode; label: string; desc: string }[] = [
  { id: 'off', label: 'OFF', desc: '4-pole step filter bypassed' },
  { id: 'lp', label: 'LP 24', desc: '24 dB/oct resonant low-pass sweep' },
  { id: 'bp', label: 'BP 24', desc: '24 dB/oct talking band-pass sweep' },
  { id: 'hp', label: 'HP 24', desc: '24 dB/oct crisp high-pass sweep' },
  { id: 'step', label: 'STEP', desc: 'Per-step LP / BP / HP switching' },
];

function mkSteps(
  levels: number[],
  options?: { ties?: number[]; filters?: number[]; pitches?: number[] }
): Sl2Step[] {
  return levels.map((lvl, idx) => ({
    level: Math.max(0, Math.min(1, lvl)),
    tie: Boolean(options?.ties?.includes(idx)),
    filterHz: options?.filters ? options.filters[idx % options.filters.length] : undefined,
    pitchSemi: options?.pitches ? options.pitches[idx % options.pitches.length] : undefined,
  }));
}

function emptySteps(count: 16 | 24, level = 0): Sl2Step[] {
  return Array.from({ length: count }, () => ({ level, tie: false }));
}

export const SL2_PATTERNS: Sl2Pattern[] = [
  // SINGLE (16-step & 24-step classic chops)
  {
    id: 'single-1',
    type: 'single',
    variation: 1,
    name: 'S1 · Straight 8th',
    desc: 'Punchy quarter & eighth-note classic slicer',
    stepsCount: 16,
    stepsA: mkSteps([1, 0, 0.9, 0, 1, 0, 0.9, 0, 1, 0, 0.9, 0, 1, 0, 0.9, 0]),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.12,
    defaultDuty: 0.55,
  },
  {
    id: 'single-2',
    type: 'single',
    variation: 2,
    name: 'S2 · Trance 16th',
    desc: 'Driving 16th-note trance/vocal chop with accents',
    stepsCount: 16,
    stepsA: mkSteps([1, 0.65, 0.9, 0.5, 1, 0.7, 0.95, 0.45, 1, 0.6, 0.9, 0.55, 1, 0.75, 0.9, 0.8]),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.08,
    defaultDuty: 0.48,
  },
  {
    id: 'single-3',
    type: 'single',
    variation: 3,
    name: 'S3 · Shutter Sync',
    desc: 'Syncopated 16-step vocal shutter groove',
    stepsCount: 16,
    stepsA: mkSteps([1, 0, 0.85, 1, 0, 0.9, 0, 0.75, 1, 0, 0.85, 0, 1, 0.7, 0.95, 0]),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.1,
    defaultDuty: 0.6,
  },
  {
    id: 'single-4',
    type: 'single',
    variation: 4,
    name: 'S4 · Triplet 24',
    desc: '24-step compound shuffle slice groove',
    stepsCount: 24,
    stepsA: mkSteps([
      1, 0, 0.8, 0.6, 0, 0.9,
      1, 0, 0.75, 0.95, 0, 0.6,
      1, 0, 0.85, 0.5, 0, 0.9,
      1, 0.65, 0, 0.95, 0.55, 0,
    ]),
    stepsB: emptySteps(24),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.12,
    defaultDuty: 0.52,
  },
  {
    id: 'single-5',
    type: 'single',
    variation: 5,
    name: 'S5 · Skip Drop',
    desc: 'Sparse skipping rhythm with tied hits',
    stepsCount: 16,
    stepsA: mkSteps([1, 0, 0, 0.9, 0.95, 0, 0, 0.8, 1, 0, 0.85, 0, 0, 0.95, 0.8, 0], {
      ties: [4, 13],
    }),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.1,
    defaultDuty: 0.62,
  },

  // DUAL (parallel interlocking Divider/Mixer lanes A & B)
  {
    id: 'dual-1',
    type: 'dual',
    variation: 1,
    name: 'D1 · Interlock A/B',
    desc: 'Lane A holds 8ths while Lane B weaves accented 16ths',
    stepsCount: 16,
    stepsA: mkSteps([1, 0, 0.85, 0, 1, 0, 0.85, 0, 1, 0, 0.85, 0, 1, 0, 0.85, 0]),
    stepsB: mkSteps([0, 0.75, 0, 0.95, 0, 0.65, 0, 1, 0, 0.8, 0, 0.65, 0, 0.95, 0, 0.7]),
    dualMix: 0.5,
    fxMode: 'none',
    defaultAttack: 0.14,
    defaultDuty: 0.58,
  },
  {
    id: 'dual-2',
    type: 'dual',
    variation: 2,
    name: 'D2 · Poly 3 vs 4',
    desc: '3-against-4 polyrhythmic dual slicer',
    stepsCount: 24,
    stepsA: mkSteps([
      1, 0, 0, 0.9, 0, 0,
      1, 0, 0, 0.9, 0, 0,
      1, 0, 0, 0.9, 0, 0,
      1, 0, 0, 0.9, 0, 0,
    ]),
    stepsB: mkSteps([
      0.8, 0, 0.75, 0, 0.85, 0,
      0.95, 0, 0.75, 0, 0.8, 0,
      0.9, 0, 0.7, 0, 0.85, 0,
      1, 0, 0.8, 0, 0.6, 0,
    ]),
    dualMix: 0.5,
    fxMode: 'none',
    defaultAttack: 0.16,
    defaultDuty: 0.52,
  },
  {
    id: 'dual-3',
    type: 'dual',
    variation: 3,
    name: 'D3 · Ghost Echo',
    desc: 'Strong downbeats paired with quiet ghost echoes on Lane B',
    stepsCount: 16,
    stepsA: mkSteps([1, 0, 0, 0, 0.9, 0, 0, 0, 1, 0, 0, 0, 0.95, 0, 0.75, 0], { ties: [0, 8] }),
    stepsB: mkSteps([0, 0, 0.5, 0.35, 0, 0.55, 0.3, 0.6, 0, 0.45, 0.35, 0.55, 0, 0.4, 0, 0.5]),
    dualMix: 0.45,
    fxMode: 'none',
    defaultAttack: 0.2,
    defaultDuty: 0.65,
  },

  // TREMOLO (smooth wave-shaped swells)
  {
    id: 'tremolo-1',
    type: 'tremolo',
    variation: 1,
    name: 'T1 · Pump Swell',
    desc: 'Sidechain ducking vocal/pad pulse',
    stepsCount: 16,
    stepsA: mkSteps([0.1, 0.45, 0.85, 1, 0.1, 0.45, 0.85, 1, 0.1, 0.45, 0.85, 1, 0.1, 0.45, 0.85, 1]),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.68,
    defaultDuty: 0.88,
  },
  {
    id: 'tremolo-2',
    type: 'tremolo',
    variation: 2,
    name: 'T2 · Wave 8th',
    desc: 'Soft vintage tremolo breathing in 8ths',
    stepsCount: 16,
    stepsA: mkSteps([1, 0.55, 0.2, 0.55, 1, 0.55, 0.2, 0.55, 1, 0.55, 0.2, 0.55, 1, 0.55, 0.2, 0.55]),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.78,
    defaultDuty: 0.92,
  },
  {
    id: 'tremolo-3',
    type: 'tremolo',
    variation: 3,
    name: 'T3 · Triplet Tide',
    desc: 'Rolling 24-step triplet amplitude wave',
    stepsCount: 24,
    stepsA: mkSteps([
      0.2, 0.65, 1, 0.7, 0.25, 0.15,
      0.2, 0.65, 1, 0.7, 0.25, 0.15,
      0.2, 0.65, 1, 0.7, 0.25, 0.15,
      0.2, 0.65, 1, 0.8, 0.45, 0.2,
    ]),
    stepsB: emptySteps(24),
    dualMix: 0,
    fxMode: 'none',
    defaultAttack: 0.72,
    defaultDuty: 0.85,
  },

  // HARMONIC (pitch-shifted granular slices)
  {
    id: 'harmonic-1',
    type: 'harmonic',
    variation: 1,
    name: 'H1 · Octave Bounce',
    desc: 'Bounces vocals & drones between root, +12st, and -12st',
    stepsCount: 16,
    stepsA: mkSteps(
      [1, 0.8, 0.95, 0.7, 1, 0.85, 0.95, 0.75, 1, 0.8, 0.9, 0.65, 1, 0.9, 0.95, 0.8],
      { pitches: [0, 12, 0, -12, 0, 12, 7, 12, 0, 12, 0, -12, 0, 7, 12, 7] }
    ),
    stepsB: mkSteps(
      [0.6, 0, 0.5, 0, 0.6, 0, 0.5, 0, 0.6, 0, 0.5, 0, 0.6, 0, 0.5, 0],
      { pitches: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }
    ),
    dualMix: 0.25,
    fxMode: 'pitch',
    defaultAttack: 0.14,
    defaultDuty: 0.62,
  },
  {
    id: 'harmonic-2',
    type: 'harmonic',
    variation: 2,
    name: 'H2 · Fifth Arp',
    desc: 'Melodic root / fifth / octave arpeggio sequence',
    stepsCount: 16,
    stepsA: mkSteps(
      [1, 0.75, 0.9, 0.7, 0.95, 0.7, 0.85, 0.8, 1, 0.75, 0.9, 0.65, 0.95, 0.85, 1, 0.75],
      { pitches: [0, 7, 12, 7, 5, 12, 7, 0, 0, 7, 12, 10, 7, 5, 12, 7] }
    ),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'pitch',
    defaultAttack: 0.18,
    defaultDuty: 0.68,
  },
  {
    id: 'harmonic-3',
    type: 'harmonic',
    variation: 3,
    name: 'H3 · Sub Drop',
    desc: 'Deep -12st octave steps interlaced with dry unity hits',
    stepsCount: 16,
    stepsA: mkSteps(
      [1, 0, 0.9, 0.85, 1, 0, 0.95, 0.7, 1, 0, 0.85, 0.9, 1, 0.8, 0.95, 0],
      { pitches: [0, 0, -12, -5, 0, 0, -12, 0, 0, 0, -12, -7, 0, -12, 12, 0] }
    ),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'pitch',
    defaultAttack: 0.1,
    defaultDuty: 0.58,
  },

  // SFX (filter sweeps, ring mod, reverse-feel grooves)
  {
    id: 'sfx-1',
    type: 'sfx',
    variation: 1,
    name: 'X1 · Acid LP Sweep',
    desc: 'Resonant low-pass filter jumping across 16 steps',
    stepsCount: 16,
    stepsA: mkSteps(
      [1, 0.75, 0.9, 0.65, 1, 0.8, 0.95, 0.6, 1, 0.7, 0.9, 0.75, 1, 0.85, 0.95, 0.9],
      {
        filters: [
          320, 680, 1400, 2600,
          420, 1100, 3200, 900,
          280, 1800, 950, 3800,
          520, 2200, 4400, 1200,
        ],
      }
    ),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'lp',
    defaultAttack: 0.14,
    defaultDuty: 0.6,
  },
  {
    id: 'sfx-2',
    type: 'sfx',
    variation: 2,
    name: 'X2 · Formant BP',
    desc: 'Talking band-pass vocal filter sequence',
    stepsCount: 16,
    stepsA: mkSteps(
      [1, 0.8, 0.95, 0.8, 1, 0.7, 0.9, 0.85, 1, 0.8, 0.95, 0.7, 1, 0.9, 0.85, 0.75],
      {
        filters: [
          450, 900, 1800, 1200,
          600, 2400, 1500, 750,
          500, 1300, 2800, 980,
          420, 1900, 3400, 1100,
        ],
      }
    ),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'bp',
    defaultAttack: 0.18,
    defaultDuty: 0.68,
  },
  {
    id: 'sfx-3',
    type: 'sfx',
    variation: 3,
    name: 'X3 · Reverse Chop',
    desc: 'Reverse-style swelling gate envelopes with crisp cutoffs',
    stepsCount: 16,
    stepsA: mkSteps([0.95, 0, 0.85, 0, 1, 0, 0.9, 0.6, 0.95, 0, 0.85, 0, 1, 0.7, 0.95, 0]),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'reverse',
    defaultAttack: 0.75,
    defaultDuty: 0.72,
  },
  {
    id: 'sfx-4',
    type: 'sfx',
    variation: 4,
    name: 'X4 · Ring Stutter',
    desc: 'Metallic ring-modulator slices on accented steps',
    stepsCount: 16,
    stepsA: mkSteps(
      [1, 0.35, 0.95, 0.25, 1, 0.5, 0.9, 0.25, 1, 0.4, 0.95, 0.3, 1, 0.6, 0.9, 0.8],
      {
        filters: [
          600, 1200, 2200, 800,
          750, 1800, 3000, 900,
          550, 1500, 2600, 1100,
          650, 2100, 3600, 1400,
        ],
      }
    ),
    stepsB: emptySteps(16),
    dualMix: 0,
    fxMode: 'ring',
    defaultAttack: 0.08,
    defaultDuty: 0.48,
  },
];

export function getSl2PatternById(id: string): Sl2Pattern {
  return SL2_PATTERNS.find((p) => p.id === id) || SL2_PATTERNS[0];
}

export function getSl2PatternsByType(type: Sl2Type): Sl2Pattern[] {
  return SL2_PATTERNS.filter((p) => p.type === type);
}

const DEFAULT_STEP_FILTER_TYPES: Sl2StepFilterType[] = [
  'lp', 'lp', 'bp', 'lp', 'hp', 'lp', 'bp', 'hp',
];

export function cloneSteps(steps: Sl2Step[]): Sl2Step[] {
  return steps.map((s, idx) => ({
    ...s,
    filterType: s.filterType || DEFAULT_STEP_FILTER_TYPES[idx % DEFAULT_STEP_FILTER_TYPES.length],
  }));
}

export function resizeSteps(steps: Sl2Step[], count: 16 | 24): Sl2Step[] {
  if (steps.length === count) return cloneSteps(steps);
  const out: Sl2Step[] = [];
  for (let i = 0; i < count; i++) {
    const srcIdx = Math.min(steps.length - 1, Math.floor((i * steps.length) / count));
    out.push({
      ...steps[srcIdx],
      filterType:
        steps[srcIdx]?.filterType || DEFAULT_STEP_FILTER_TYPES[i % DEFAULT_STEP_FILTER_TYPES.length],
    });
  }
  return out;
}

export function createDefaultSl2Params(patternId = 'single-2'): Sl2Params {
  const pat = getSl2PatternById(patternId);
  const inferredFilterMode: Sl2FilterMode =
    pat.fxMode === 'lp' || pat.fxMode === 'bp' || pat.fxMode === 'hp' ? pat.fxMode : 'lp';
  return {
    enabled: false,
    type: pat.type,
    patternId: pat.id,
    stepSize: pat.stepsCount === 24 ? '1/16T' : '1/16',
    stepType: pat.fxMode === 'reverse' ? 'swell' : pat.type === 'tremolo' ? 'wave' : 'pluck',
    attack: pat.defaultAttack,
    duty: pat.defaultDuty,
    balance: 0.9,
    makeupBoost: true,
    outputMode: 'ping_pong',
    filterMode: inferredFilterMode,
    cutoffHz: 1100,
    resonance: 0.42,
    filterEnv: 0.65,
    filterSpread: 0.35,
    crossoverHz: 0,
    stepsCount: pat.stepsCount,
    stepsA: cloneSteps(pat.stepsA),
    stepsB: cloneSteps(pat.stepsB),
    dualMix: pat.dualMix,
    fxMode: pat.fxMode,
  };
}
