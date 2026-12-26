// Glitch FX Stereo AudioWorkletProcessor
// Beat-synced stutter, reverse slice, bit/SR crush, and chaos glitch processor
// with momentary hold-freeze loop, click-free crossfade, and tanh safety limiter.

const BUFFER_LEN = 131072; // ~2.97s @ 44.1kHz, ~2.73s @ 48kHz
const BUFFER_MASK = BUFFER_LEN - 1;
const FADE_LEN = 64; // ~1.4ms de-click crossfade

const RATE_BEATS = {
  '1/4': 1.0,
  '1/8': 0.5,
  '1/8T': 1 / 3,
  '1/16': 0.25,
  '1/16T': 1 / 6,
  '1/32': 0.125,
  '1/64': 0.0625,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

class GlitchFxProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.bufL = new Float32Array(BUFFER_LEN);
    this.bufR = new Float32Array(BUFFER_LEN);
    this.writeIdx = 0;

    // Params
    this.enabled = false;
    this.hold = false;
    this.mode = 'stutter'; // 'stutter' | 'reverse' | 'crush' | 'chaos'
    this.rate = '1/16';
    this.mix = 0.75;
    this.chaos = 0.45;
    this.grit = 0.25;
    this.bpm = 120;

    // Smoothed wet gain for click-free bypass/toggle
    this.wetSmooth = 0;

    // Beat / slice engine state
    this.sampleInSlice = 0;
    this.sliceLen = Math.max(128, Math.floor((sampleRate * 60) / 120 * 0.25));
    this.active = false;
    this.activeMode = 'stutter';
    this.anchorIdx = 0;
    this.readPos = 0;
    this.playbackRate = 1.0;
    this.prevOutL = 0;
    this.prevOutR = 0;
    this.fadeCount = 0;
    this.wasHold = false;

    // Bit-crush / sample-rate decimation state
    this.crushHoldL = 0;
    this.crushHoldR = 0;
    this.crushCounter = 0;
    this.crushEvery = 1;
    this.crushSteps = 256;

    // Deterministic fast PRNG (xorshift32)
    this.seed = 0x9e3779b9;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.type !== 'glitch') return;
      if (typeof msg.enabled === 'boolean') this.enabled = msg.enabled;
      if (typeof msg.hold === 'boolean') this.hold = msg.hold;
      if (typeof msg.mode === 'string') {
        if (
          msg.mode === 'stutter' ||
          msg.mode === 'reverse' ||
          msg.mode === 'crush' ||
          msg.mode === 'chaos'
        ) {
          this.mode = msg.mode;
        }
      }
      if (typeof msg.rate === 'string' && RATE_BEATS[msg.rate]) {
        this.rate = msg.rate;
      }
      if (typeof msg.mix === 'number' && Number.isFinite(msg.mix)) {
        this.mix = clamp(msg.mix, 0, 1);
      }
      if (typeof msg.chaos === 'number' && Number.isFinite(msg.chaos)) {
        this.chaos = clamp(msg.chaos, 0, 1);
      }
      if (typeof msg.grit === 'number' && Number.isFinite(msg.grit)) {
        this.grit = clamp(msg.grit, 0, 1);
      }
      if (typeof msg.bpm === 'number' && Number.isFinite(msg.bpm)) {
        this.bpm = clamp(msg.bpm, 40, 240);
      }
      this._updateSliceLen();
      if (msg.beatReset) {
        this.sampleInSlice = 0;
        if (this.enabled || this.hold) {
          this._triggerSlice(true);
        }
      }
    };

    this._updateSliceLen();
  }

  _rand() {
    let x = this.seed | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x | 0;
    return (x >>> 0) / 4294967296;
  }

  _updateSliceLen() {
    const beats = RATE_BEATS[this.rate] || 0.25;
    const raw = Math.floor((sampleRate * 60 * beats) / this.bpm);
    this.sliceLen = clamp(raw, 128, Math.floor(BUFFER_LEN * 0.45));
  }

  _readBuf(buf, pos) {
    const i0 = Math.floor(pos) & BUFFER_MASK;
    const i1 = (i0 + 1) & BUFFER_MASK;
    const frac = pos - Math.floor(pos);
    return buf[i0] + (buf[i1] - buf[i0]) * frac;
  }

  _triggerSlice(forceActive) {
    // Capture anchor from just behind current write head
    const len = this.sliceLen;
    this.anchorIdx = (this.writeIdx - len + BUFFER_LEN) & BUFFER_MASK;

    // Probability check (hold always locks active)
    if (this.hold) {
      this.active = true;
      if (!this.wasHold) {
        this.wasHold = true;
        this.readPos = 0;
        this.playbackRate = this.mode === 'reverse' ? -1.0 : 1.0;
        this.activeMode = this.mode;
        this.fadeCount = FADE_LEN;
      } else {
        // Keep looping the locked slice, optionally flipping in chaos/reverse
        this.readPos = this.activeMode === 'reverse' ? len - 1 : 0;
        this.fadeCount = FADE_LEN;
      }
      return;
    }

    this.wasHold = false;
    const prob = forceActive ? 1.0 : 0.28 + this.chaos * 0.72;
    this.active = this._rand() < prob;

    if (!this.active) {
      this.playbackRate = 1.0;
      return;
    }

    let subMode = this.mode;
    if (this.mode === 'chaos') {
      const r = this._rand();
      if (r < 0.38) subMode = 'stutter';
      else if (r < 0.65) subMode = 'reverse';
      else if (r < 0.85) subMode = 'crush';
      else subMode = 'pitch';
    }
    this.activeMode = subMode;

    // De-click transition
    this.fadeCount = FADE_LEN;

    if (subMode === 'reverse') {
      this.readPos = len - 1;
      this.playbackRate = -1.0;
    } else if (subMode === 'pitch') {
      // Tape pitch drop / double-speed jump scaled by grit & chaos
      const r = this._rand();
      if (r < 0.5) {
        this.readPos = 0;
        this.playbackRate = 0.5 + (1 - this.grit) * 0.35;
      } else {
        this.readPos = 0;
        this.playbackRate = 1.25 + this.grit * 0.75;
      }
    } else if (subMode === 'stutter') {
      this.readPos = 0;
      // Optional micro tape wobble when grit is raised
      if (this.grit > 0.35 && this._rand() < this.grit * 0.5) {
        this.playbackRate = this._rand() < 0.5 ? 0.5 : 1.0 + this.grit * 0.25;
      } else {
        this.playbackRate = 1.0;
      }
    } else {
      // crush
      this.readPos = 0;
      this.playbackRate = 1.0;
    }

    // Update crush coefficients per slice
    const crushStrength =
      subMode === 'crush' ? Math.max(0.35, this.grit) : this.grit * 0.75;
    this.crushEvery = 1 + Math.floor(crushStrength * crushStrength * 28);
    const bits = 16 - crushStrength * 12.2; // down to ~3.8 bits
    this.crushSteps = Math.max(8, Math.pow(2, bits));
    this.crushCounter = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || output[0];
    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;

    const blockLen = outL.length;
    const isEffectOn = this.enabled || this.hold;
    const targetWet = isEffectOn ? (this.hold ? Math.max(this.mix, 0.85) : this.mix) : 0;

    for (let i = 0; i < blockLen; i++) {
      const dryL = inL ? inL[i] : 0;
      const dryR = inR ? inR[i] : 0;

      // Always keep circular buffer warm when not holding so toggling/holding is instant
      if (!this.hold) {
        this.bufL[this.writeIdx] = dryL;
        this.bufR[this.writeIdx] = dryR;
        this.writeIdx = (this.writeIdx + 1) & BUFFER_MASK;
      } else if (!this.wasHold) {
        // Lock snapshot when entering hold
        this._triggerSlice(true);
      }

      // Smooth wet gain (~2ms ramp)
      this.wetSmooth += (targetWet - this.wetSmooth) * 0.015;

      // Fast path when fully bypassed
      if (this.wetSmooth < 0.0005 && !isEffectOn) {
        outL[i] = dryL;
        outR[i] = dryR;
        this.prevOutL = dryL;
        this.prevOutR = dryR;
        this.wasHold = false;
        continue;
      }

      // Advance beat slice clock
      this.sampleInSlice++;
      if (this.sampleInSlice >= this.sliceLen) {
        this.sampleInSlice = 0;
        if (this.hold) {
          this.readPos = this.activeMode === 'reverse' ? this.sliceLen - 1 : 0;
          this.fadeCount = FADE_LEN;
        } else {
          this._triggerSlice(false);
        }
      }

      let wetL = dryL;
      let wetR = dryR;

      if (this.active || this.hold) {
        let pos = this.anchorIdx + this.readPos;
        if (pos < 0) pos += BUFFER_LEN;
        if (pos >= BUFFER_LEN) pos -= BUFFER_LEN;

        wetL = this._readBuf(this.bufL, pos);
        wetR = this._readBuf(this.bufR, pos);

        this.readPos += this.playbackRate;
        if (this.readPos >= this.sliceLen) {
          // Micro-repeat inside slice for rapid CD-skip stutters
          this.readPos -= this.sliceLen;
          this.fadeCount = FADE_LEN;
        } else if (this.readPos < 0) {
          this.readPos += this.sliceLen;
          this.fadeCount = FADE_LEN;
        }

        // Apply bitcrush / SR decimation
        const applyCrush =
          this.activeMode === 'crush' || (this.grit > 0.12 && this.activeMode !== 'reverse');
        if (applyCrush) {
          if (this.crushCounter <= 0) {
            const steps = this.crushSteps;
            this.crushHoldL = Math.round(wetL * steps) / steps;
            this.crushHoldR = Math.round(wetR * steps) / steps;
            this.crushCounter = this.crushEvery;
          }
          this.crushCounter--;
          const crushBlend = this.activeMode === 'crush' ? 1.0 : clamp(this.grit * 0.65, 0, 1);
          wetL = wetL + (this.crushHoldL - wetL) * crushBlend;
          wetR = wetR + (this.crushHoldR - wetR) * crushBlend;
        }

        // Subtle stereo jitter on chaos/crush with grit
        if ((this.activeMode === 'chaos' || this.activeMode === 'crush') && this.grit > 0.4) {
          const j = (this.grit - 0.4) * 0.28;
          const tmpL = wetL;
          wetL = wetL * (1 - j) + wetR * j;
          wetR = wetR * (1 - j) - tmpL * j * 0.35;
        }
      }

      // Click-free fade on slice jumps
      if (this.fadeCount > 0) {
        const t = 1 - this.fadeCount / FADE_LEN;
        wetL = this.prevOutL + (wetL - this.prevOutL) * t;
        wetR = this.prevOutR + (wetR - this.prevOutR) * t;
        this.fadeCount--;
      }

      const w = this.wetSmooth;
      const mixL = dryL * (1 - w) + wetL * w;
      const mixR = dryR * (1 - w) + wetR * w;

      this.prevOutL = mixL;
      this.prevOutR = mixR;

      // Soft-clip safety limiter
      outL[i] = Math.tanh(mixL * 0.96);
      outR[i] = Math.tanh(mixR * 0.96);
    }

    return true;
  }
}

registerProcessor('glitch-fx', GlitchFxProcessor);
