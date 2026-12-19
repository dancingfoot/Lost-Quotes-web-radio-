// Sample-accurate BOSS SL-2 Full Hardware Deep-Dive Stereo Dual-Path Slicer AudioWorkletProcessor
// Features:
// - Musical STEP SIZE subdivision locked to Ableton Link (1/4, 1/8, 1/8T, 1/16, 1/16T, 1/32, 1/32T)
// - STEP TYPE per-slice envelope character (gate, pluck, swell, wave, ramp, acid)
// - 16 or 24 step dual parallel paths (Lane A / Lane B + dualMix Divider/Mixer) with accents & ties
// - Always-available 4-pole (24 dB/oct) resonant SVF filter with analog tanh drive, per-step filter envelope,
//   stereo L/R cutoff spread, and per-step LP / BP / HP mode switching
// - Low/High Crossover Divider (keeps low body steady below crossoverHz while mids/highs chop & sweep)
// - Balance dry/wet mix with authentic +12 dB wet makeup boost + soft safety limiter
// - 7 stereo output modes: fixed, efx_direct, ping_pong, random, auto, 3d_cross, 3d_rotate
// - Granular Hann-windowed pitch shifter (Harmonic) + ring modulator (SFX)

const PITCH_BUF_LEN = 8192;
const ITD_BUF_LEN = 1024;
const GRAIN_LEN = 1400;

const STEP_SIZE_RATE = {
  '1/4': 1,
  '1/8': 2,
  '1/8T': 3,
  '1/16': 4,
  '1/16T': 6,
  '1/32': 8,
  '1/32T': 12,
};

class Sl2SlicerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.bpm = 120;
    this.stepSize = '1/16';
    this.stepType = 'pluck';
    this.attack = 0.14;
    this.duty = 0.56;
    this.balance = 0.9;
    this.makeupBoost = true;
    this.outputMode = 'ping_pong';
    this.filterMode = 'lp';
    this.cutoffHz = 1100;
    this.resonance = 0.42;
    this.filterEnv = 0.65;
    this.filterSpread = 0.35;
    this.crossoverHz = 0;

    this.stepsCount = 16;
    this.dualMix = 0;
    this.fxMode = 'none';

    this.stepsA = Array.from({ length: 16 }, () => ({
      level: 1,
      tie: false,
      filterHz: 1400,
      filterType: 'lp',
      pitchSemi: 0,
    }));
    this.stepsB = Array.from({ length: 16 }, () => ({
      level: 0,
      tie: false,
      filterHz: 1400,
      filterType: 'lp',
      pitchSemi: 0,
    }));

    this.beatSamplesAcc = 0;
    this.lastStepReported = -1;
    this.lastStepIdx = -1;
    this.stepRandomPan = 0;
    this.lastStepForPan = -1;

    // Envelopes
    this.envA = 0;
    this.envB = 0;
    this.fltEnv = 0;
    this.wetGainSmooth = 1;

    // Low/High Crossover 1-pole state
    this.xoverLpL = 0;
    this.xoverLpR = 0;

    // Cascaded 4-pole (24 dB/oct) stereo State-Variable Filter state (Stage 1 & Stage 2)
    this.s1LpL = 0; this.s1BpL = 0;
    this.s1LpR = 0; this.s1BpR = 0;
    this.s2LpL = 0; this.s2BpL = 0;
    this.s2LpR = 0; this.s2BpR = 0;
    this.smoothCutL = 1100;
    this.smoothCutR = 1100;

    // Ring mod phase
    this.ringPhase = 0;

    // Granular pitch shifter
    this.pitchBufL = new Float32Array(PITCH_BUF_LEN);
    this.pitchBufR = new Float32Array(PITCH_BUF_LEN);
    this.pitchWrite = 0;
    this.delayHead0 = GRAIN_LEN * 0.5;
    this.delayHead1 = GRAIN_LEN;
    this.smoothPitchRatio = 1.0;

    // ITD spatial buffer for 3D modes
    this.itdBufL = new Float32Array(ITD_BUF_LEN);
    this.itdBufR = new Float32Array(ITD_BUF_LEN);
    this.itdWrite = 0;

    this.framesSincePost = 0;

    this.port.onmessage = (e) => {
      const m = e.data;
      if (!m || m.type !== 'sl2') return;
      if (typeof m.enabled === 'boolean') this.enabled = m.enabled;
      if (typeof m.bpm === 'number' && Number.isFinite(m.bpm)) {
        this.bpm = Math.max(50, Math.min(220, m.bpm));
      }
      if (typeof m.stepSize === 'string' && STEP_SIZE_RATE[m.stepSize]) this.stepSize = m.stepSize;
      if (typeof m.stepType === 'string') this.stepType = m.stepType;
      if (typeof m.attack === 'number') this.attack = Math.max(0, Math.min(1, m.attack));
      if (typeof m.duty === 'number') this.duty = Math.max(0.05, Math.min(1, m.duty));
      if (typeof m.balance === 'number') this.balance = Math.max(0, Math.min(1, m.balance));
      if (typeof m.makeupBoost === 'boolean') this.makeupBoost = m.makeupBoost;
      if (typeof m.outputMode === 'string') this.outputMode = m.outputMode;
      if (typeof m.filterMode === 'string') this.filterMode = m.filterMode;
      if (typeof m.cutoffHz === 'number') this.cutoffHz = Math.max(180, Math.min(6000, m.cutoffHz));
      if (typeof m.resonance === 'number') this.resonance = Math.max(0, Math.min(0.95, m.resonance));
      if (typeof m.filterEnv === 'number') this.filterEnv = Math.max(0, Math.min(1, m.filterEnv));
      if (typeof m.filterSpread === 'number') this.filterSpread = Math.max(0, Math.min(1, m.filterSpread));
      if (typeof m.crossoverHz === 'number') this.crossoverHz = Math.max(0, Math.min(800, m.crossoverHz));
      if (typeof m.dualMix === 'number') this.dualMix = Math.max(0, Math.min(1, m.dualMix));
      if (typeof m.fxMode === 'string') this.fxMode = m.fxMode;
      if (m.stepsCount === 16 || m.stepsCount === 24) this.stepsCount = m.stepsCount;
      if (Array.isArray(m.stepsA) && m.stepsA.length > 0) this.stepsA = m.stepsA;
      if (Array.isArray(m.stepsB) && m.stepsB.length > 0) this.stepsB = m.stepsB;
      if (m.beatReset) {
        this.beatSamplesAcc = 0;
        this.lastStepReported = -1;
        this.lastStepIdx = -1;
        this.lastStepForPan = -1;
      }
    };
  }

  readInterp(buf, len, pos) {
    const p = ((pos % len) + len) % len;
    const i0 = Math.floor(p);
    const i1 = (i0 + 1) % len;
    const frac = p - i0;
    return buf[i0] * (1 - frac) + buf[i1] * frac;
  }

  evalStepShape(stepArr, stepIdx, inStepFrac, reverseOverride) {
    const count = stepArr.length || 1;
    const s = stepArr[stepIdx % count] || { level: 0, tie: false };
    const lvl = s.level || 0;
    if (lvl <= 0.001) return 0;

    const gateEnd = s.tie ? 1.0 : Math.max(0.12, Math.min(1.0, this.duty));
    if (inStepFrac > gateEnd) return 0;

    const p = inStepFrac / gateEnd; // 0..1 inside active slice
    const shape = reverseOverride ? 'swell' : this.stepType;

    switch (shape) {
      case 'pluck':
        return lvl * Math.pow(1 - p, 1.35);
      case 'swell':
        if (p > 0.94) return lvl * ((1 - p) / 0.06);
        return lvl * Math.pow(p, 1.55 + this.attack * 1.3);
      case 'wave':
        return lvl * Math.sin(p * Math.PI);
      case 'ramp':
        return lvl * (1 - p * 0.88);
      case 'acid':
        return lvl * (p < 0.1 ? p / 0.1 : Math.pow(1 - (p - 0.1) / 0.9, 1.9));
      case 'gate':
      default:
        return lvl;
    }
  }

  hashRandomPan(stepIdx, cycleIdx) {
    const x = Math.sin((stepIdx + 1) * 12.9898 + (cycleIdx + 1) * 78.233) * 43758.5453;
    const r = x - Math.floor(x);
    if (r < 0.33) return -0.9;
    if (r > 0.67) return 0.9;
    return 0;
  }

  runSvf4Pole(x, lp1, bp1, lp2, bp2, f, damp, mode, drive) {
    // Stage 1 with gentle analog tanh drive inside the resonant loop
    const satIn = Math.tanh(x * drive);
    const hp1 = satIn - lp1 - damp * bp1;
    let nBp1 = bp1 + f * hp1;
    let nLp1 = lp1 + f * nBp1;
    nBp1 = Math.max(-4, Math.min(4, nBp1));
    nLp1 = Math.max(-4, Math.min(4, nLp1));

    const stage1Out = mode === 'hp' ? hp1 : mode === 'bp' ? nBp1 * 1.35 : nLp1;

    // Stage 2 (cascaded for steep 24 dB/oct hardware character)
    const hp2 = stage1Out - lp2 - damp * bp2;
    let nBp2 = bp2 + f * hp2;
    let nLp2 = lp2 + f * nBp2;
    nBp2 = Math.max(-4, Math.min(4, nBp2));
    nLp2 = Math.max(-4, Math.min(4, nLp2));

    const out = mode === 'hp' ? hp2 : mode === 'bp' ? nBp2 * 1.4 : nLp2;
    return [out, nLp1, nBp1, nLp2, nBp2];
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || output[0];
    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;
    const len = outL.length;

    const sr = sampleRate || 44100;
    const beatSamples = (sr * 60) / this.bpm;
    const stepsPerBeat = STEP_SIZE_RATE[this.stepSize] || 4;
    const stepsCount = this.stepsCount === 24 ? 24 : 16;

    // Attack/release slew
    const atkMs = 1.0 + Math.pow(this.attack, 1.8) * 90;
    const atkCoeff = 1 - Math.exp(-1 / Math.max(1, (sr * atkMs) / 1000));
    const relMs = 2.0 + this.attack * 34;
    const relCoeff = 1 - Math.exp(-1 / Math.max(1, (sr * relMs) / 1000));

    // Filter envelope decay (~25ms tight acid blip up to ~280ms liquid sweep)
    const fltDecayMs = this.stepType === 'acid' ? 42 : 70 + this.duty * 180;
    const fltRelCoeff = Math.exp(-1 / Math.max(1, (sr * fltDecayMs) / 1000));

    // Authentic SL-2 wet makeup boost up to +12 dB
    const targetWetMakeup = this.makeupBoost ? 1 + this.balance * 2.15 : 1.0;

    // Crossover 1-pole alpha
    const xoverEnabled = this.crossoverHz >= 120;
    const xoverAlpha = xoverEnabled
      ? 1 - Math.exp((-2 * Math.PI * this.crossoverHz) / sr)
      : 0;

    // Resonance damping (higher resonance -> lower damping, subtle drive scales up)
    const damp = Math.max(0.16, 1.15 - this.resonance * 0.98);
    const drive = 1.0 + this.resonance * 0.95;

    for (let i = 0; i < len; i++) {
      const dryL = inL ? inL[i] : 0;
      const dryR = inR ? inR[i] : 0;

      // Always keep pitch buffer warm
      this.pitchBufL[this.pitchWrite] = dryL;
      this.pitchBufR[this.pitchWrite] = dryR;

      if (!this.enabled) {
        this.pitchWrite = (this.pitchWrite + 1) % PITCH_BUF_LEN;
        outL[i] = dryL;
        outR[i] = dryR;
        continue;
      }

      const totalBeats = this.beatSamplesAcc / beatSamples;
      this.beatSamplesAcc += 1;

      const stepTotal = totalBeats * stepsPerBeat;
      const stepIdx = Math.floor(stepTotal) % stepsCount;
      const cycleIdx = Math.floor(stepTotal / stepsCount);
      const inStepFrac = stepTotal - Math.floor(stepTotal);
      const barPhase = ((stepIdx + inStepFrac) / stepsCount);

      if (stepIdx !== this.lastStepForPan) {
        this.lastStepForPan = stepIdx;
        this.stepRandomPan = this.hashRandomPan(stepIdx, cycleIdx);
      }

      const reverseOverride = this.fxMode === 'reverse';
      const targetA = this.evalStepShape(this.stepsA, stepIdx, inStepFrac, reverseOverride);
      const targetB = this.evalStepShape(this.stepsB, stepIdx, inStepFrac, reverseOverride);

      this.envA += (targetA > this.envA ? atkCoeff : relCoeff) * (targetA - this.envA);
      this.envB += (targetB > this.envB ? atkCoeff : relCoeff) * (targetB - this.envB);

      const mixB = this.dualMix;
      const gateGain = this.envA * (1 - mixB) + this.envB * mixB;

      const activeStep = mixB > 0.55 && this.stepsB[stepIdx] ? this.stepsB[stepIdx] : this.stepsA[stepIdx];
      const stepLevel = activeStep ? activeStep.level || 0 : 0;

      // Retrigger filter envelope on every new active slice step
      if (stepIdx !== this.lastStepIdx) {
        this.lastStepIdx = stepIdx;
        if (stepLevel > 0.05) {
          this.fltEnv = Math.max(this.fltEnv, stepLevel);
        }
      }
      this.fltEnv *= fltRelCoeff;

      // Optional Low/High Crossover Divider: keep sub/lows solid while chopping mids/highs
      let lowL = 0, lowR = 0;
      let fxL = dryL, fxR = dryR;
      if (xoverEnabled) {
        this.xoverLpL += xoverAlpha * (dryL - this.xoverLpL);
        this.xoverLpR += xoverAlpha * (dryR - this.xoverLpR);
        lowL = this.xoverLpL;
        lowR = this.xoverLpR;
        fxL = dryL - lowL;
        fxR = dryR - lowR;
      }

      // Harmonic Granular Pitch Shifter
      if (this.fxMode === 'pitch') {
        const semi = activeStep && typeof activeStep.pitchSemi === 'number' ? activeStep.pitchSemi : 0;
        const targetRatio = Math.pow(2, semi / 12);
        this.smoothPitchRatio += 0.015 * (targetRatio - this.smoothPitchRatio);

        const rateDelta = 1 - this.smoothPitchRatio;
        this.delayHead0 += rateDelta;
        this.delayHead1 += rateDelta;
        if (this.delayHead0 < 32) this.delayHead0 += GRAIN_LEN;
        if (this.delayHead0 > GRAIN_LEN + 32) this.delayHead0 -= GRAIN_LEN;
        if (this.delayHead1 < 32) this.delayHead1 += GRAIN_LEN;
        if (this.delayHead1 > GRAIN_LEN + 32) this.delayHead1 -= GRAIN_LEN;

        const ph0 = Math.max(0, Math.min(1, (this.delayHead0 - 32) / GRAIN_LEN));
        const ph1 = Math.max(0, Math.min(1, (this.delayHead1 - 32) / GRAIN_LEN));
        const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * ph0));
        const w1 = 0.5 * (1 - Math.cos(2 * Math.PI * ph1));
        const wSum = Math.max(0.001, w0 + w1);

        const p0L = this.readInterp(this.pitchBufL, PITCH_BUF_LEN, this.pitchWrite - this.delayHead0);
        const p0R = this.readInterp(this.pitchBufR, PITCH_BUF_LEN, this.pitchWrite - this.delayHead0);
        const p1L = this.readInterp(this.pitchBufL, PITCH_BUF_LEN, this.pitchWrite - this.delayHead1);
        const p1R = this.readInterp(this.pitchBufR, PITCH_BUF_LEN, this.pitchWrite - this.delayHead1);

        const wetPitchedL = (p0L * w0 + p1L * w1) / wSum;
        const wetPitchedR = (p0R * w0 + p1R * w1) / wSum;
        fxL = fxL * 0.15 + wetPitchedL * 0.85;
        fxR = fxR * 0.15 + wetPitchedR * 0.85;
      }

      // SFX Ring Modulator
      if (this.fxMode === 'ring') {
        const carrierHz = 140 + (stepIdx % 4) * 55;
        const mod = Math.sin(this.ringPhase);
        this.ringPhase += (2 * Math.PI * carrierHz) / sr;
        if (this.ringPhase > Math.PI * 2) this.ringPhase -= Math.PI * 2;
        const amt = gateGain > 0.5 ? 0.72 : 0.25;
        fxL = fxL * (1 - amt + amt * mod);
        fxR = fxR * (1 - amt + amt * mod);
      }

      // Always-available 4-Pole Resonant Stereo Filter with Per-Step Envelope & L/R Spread
      const resolvedFilterMode =
        this.filterMode === 'step'
          ? (activeStep && activeStep.filterType ? activeStep.filterType : 'lp')
          : this.filterMode;

      if (resolvedFilterMode !== 'off') {
        const stepCut =
          activeStep && typeof activeStep.filterHz === 'number'
            ? activeStep.filterHz
            : this.cutoffHz;
        // Blend base cutoff slider with per-step variation + punchy filter envelope boost
        const envDepth = this.stepType === 'acid' ? Math.max(0.75, this.filterEnv) : this.filterEnv;
        const baseTarget = this.fxMode === 'lp' || this.fxMode === 'bp' || this.fxMode === 'hp'
          ? stepCut * (0.45 + (this.cutoffHz / 2200))
          : this.cutoffHz * (0.55 + stepLevel * 0.65);

        const envOctaves = this.fltEnv * envDepth * 3.1; // up to +3 octaves sweep on accented hits
        const spreadSign = stepIdx % 2 === 0 ? 1 : -1;
        const spreadOct = this.filterSpread * 0.75 * spreadSign;

        const targetCutL = Math.max(120, Math.min(sr * 0.36, baseTarget * Math.pow(2, envOctaves + spreadOct)));
        const targetCutR = Math.max(120, Math.min(sr * 0.36, baseTarget * Math.pow(2, envOctaves - spreadOct)));

        this.smoothCutL += 0.035 * (targetCutL - this.smoothCutL);
        this.smoothCutR += 0.035 * (targetCutR - this.smoothCutR);

        const fL = Math.min(0.78, 2 * Math.sin((Math.PI * this.smoothCutL) / sr));
        const fR = Math.min(0.78, 2 * Math.sin((Math.PI * this.smoothCutR) / sr));

        const resL = this.runSvf4Pole(fxL, this.s1LpL, this.s1BpL, this.s2LpL, this.s2BpL, fL, damp, resolvedFilterMode, drive);
        fxL = resL[0];
        this.s1LpL = resL[1]; this.s1BpL = resL[2];
        this.s2LpL = resL[3]; this.s2BpL = resL[4];

        const resR = this.runSvf4Pole(fxR, this.s1LpR, this.s1BpR, this.s2LpR, this.s2BpR, fR, damp, resolvedFilterMode, drive);
        fxR = resR[0];
        this.s1LpR = resR[1]; this.s1BpR = resR[2];
        this.s2LpR = resR[3]; this.s2BpR = resR[4];
      }

      this.pitchWrite = (this.pitchWrite + 1) % PITCH_BUF_LEN;

      // Apply Slicer Envelope + Makeup Gain Boost (and re-sum un-chopped low band if crossover active)
      this.wetGainSmooth += 0.01 * (targetWetMakeup - this.wetGainSmooth);
      const slicedL = lowL + fxL * gateGain * this.wetGainSmooth;
      const slicedR = lowR + fxR * gateGain * this.wetGainSmooth;

      this.itdBufL[this.itdWrite] = slicedL;
      this.itdBufR[this.itdWrite] = slicedR;

      // 7 BOSS SL-2 Stereo Output Modes
      let wetOutL = slicedL;
      let wetOutR = slicedR;
      const wetMix = this.balance;
      const dryMix = 1 - wetMix;

      if (this.outputMode === 'ping_pong') {
        const pan = stepIdx % 2 === 0 ? -0.88 : 0.88;
        const gL = Math.cos(((pan + 1) * Math.PI) / 4);
        const gR = Math.sin(((pan + 1) * Math.PI) / 4);
        wetOutL = slicedL * gL * 1.35;
        wetOutR = slicedR * gR * 1.35;
      } else if (this.outputMode === 'random') {
        const pan = this.stepRandomPan;
        const gL = Math.cos(((pan + 1) * Math.PI) / 4);
        const gR = Math.sin(((pan + 1) * Math.PI) / 4);
        wetOutL = slicedL * gL * 1.3;
        wetOutR = slicedR * gR * 1.3;
      } else if (this.outputMode === 'auto') {
        const pan = Math.sin(barPhase * Math.PI * 2) * 0.92;
        const gL = Math.cos(((pan + 1) * Math.PI) / 4);
        const gR = Math.sin(((pan + 1) * Math.PI) / 4);
        wetOutL = slicedL * gL * 1.35;
        wetOutR = slicedR * gR * 1.35;
      } else if (this.outputMode === '3d_cross') {
        const angle = barPhase * Math.PI * 2;
        const dL = 10 + (0.5 + 0.5 * Math.sin(angle)) * 22;
        const dR = 10 + (0.5 - 0.5 * Math.sin(angle)) * 22;
        const itdL = this.readInterp(this.itdBufL, ITD_BUF_LEN, this.itdWrite - dL);
        const itdR = this.readInterp(this.itdBufR, ITD_BUF_LEN, this.itdWrite - dR);
        const cross = 0.28 * Math.cos(angle);
        wetOutL = itdL * 1.05 - itdR * cross;
        wetOutR = itdR * 1.05 + itdL * cross;
      } else if (this.outputMode === '3d_rotate') {
        const angle = barPhase * Math.PI * 4;
        const dL = 6 + (0.5 + 0.5 * Math.cos(angle)) * 34;
        const dR = 6 + (0.5 - 0.5 * Math.cos(angle)) * 34;
        const itdL = this.readInterp(this.itdBufL, ITD_BUF_LEN, this.itdWrite - dL);
        const itdR = this.readInterp(this.itdBufR, ITD_BUF_LEN, this.itdWrite - dR);
        const pan = Math.sin(angle) * 0.85;
        const gL = Math.cos(((pan + 1) * Math.PI) / 4);
        const gR = Math.sin(((pan + 1) * Math.PI) / 4);
        wetOutL = itdL * gL * 1.35 + itdR * 0.18;
        wetOutR = itdR * gR * 1.35 - itdL * 0.18;
      }

      this.itdWrite = (this.itdWrite + 1) % ITD_BUF_LEN;

      if (this.outputMode === 'efx_direct') {
        outL[i] = Math.tanh(wetOutL * 0.92);
        outR[i] = dryR;
      } else {
        const mixL = dryL * dryMix + wetOutL * wetMix;
        const mixR = dryR * dryMix + wetOutR * wetMix;
        outL[i] = Math.tanh(mixL * 0.92);
        outR[i] = Math.tanh(mixR * 0.92);
      }

      this.framesSincePost++;
      if (stepIdx !== this.lastStepReported && this.framesSincePost >= 512) {
        this.lastStepReported = stepIdx;
        this.framesSincePost = 0;
        this.port.postMessage({ type: 'step', stepIdx, stepsCount });
      }
    }

    return true;
  }
}

registerProcessor('sl2-slicer', Sl2SlicerProcessor);
