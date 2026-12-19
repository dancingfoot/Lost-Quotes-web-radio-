// Real-time 16-key Punch-In FX & Ableton Link BPM-Synced Vocal Gate AudioWorkletProcessor
const RING_LEN = 44100; // 1s stereo ring buffer
const SHUTTER_16 = [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0];

const SL_PATTERNS = {
  'sl-seq':    [1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 0],
  'sl-shuf':   [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1],
  'sl-skip':   [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0],
  'sl-square': [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
  'sl-patt5':  [1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0],
  'sl-patt9':  [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1, 0, 0, 1],
};

class Fm1PunchFxProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mask = 0;
    this.bpm = 120;
    this.gateMode = 'off';
    this.gateMix = 0.85;
    this.beatSamplesAcc = 0;
    this.gateEnv = 1.0;

    this.ringL = new Float32Array(RING_LEN);
    this.ringR = new Float32Array(RING_LEN);
    this.writeIdx = 0;

    // Time-effect read state
    this.timeMode = 0; // 0=pass, 1..4=stutter, 5=tapestop, 6=reverse, 7=half
    this.readPos = 0;
    this.stutterStart = 0;
    this.stutterLen = 5512;
    this.stutterOffset = 0;
    this.tapeSpeed = 1.0;

    // Chop & RingMod phases
    this.chopPhase = 0;
    this.ringPhase = 0;

    // Bitcrush S&H state
    this.crushCount = 0;
    this.holdL = 0;
    this.holdR = 0;

    // Filter state (simple 1-pole / 2-pole SVF stereo)
    this.lp1L = 0; this.lp1R = 0;
    this.lp2L = 0; this.lp2R = 0;
    this.hp1L = 0; this.hp1R = 0;
    this.prevInL = 0; this.prevInR = 0;

    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'fx') {
        if (typeof m.bpm === 'number' && Number.isFinite(m.bpm)) {
          this.bpm = Math.max(50, Math.min(220, m.bpm));
        }
        if (typeof m.gateMode === 'string') {
          this.gateMode = m.gateMode;
        }
        if (typeof m.gateMix === 'number' && Number.isFinite(m.gateMix)) {
          this.gateMix = Math.max(0, Math.min(1, m.gateMix));
        }
        if (m.beatReset) {
          this.beatSamplesAcc = 0;
          this.chopPhase = 0;
        }
        const nextMask = m.mask !== undefined ? m.mask >>> 0 : this.mask;
        this.updateTimeMode(nextMask);
        this.mask = nextMask;
      }
    };
  }

  updateTimeMode(nextMask) {
    // Keys 5..8 stutter, 9 tape stop, 10 reverse, 14 half-speed
    let nextTime = 0;
    if (nextMask & (1 << 4)) nextTime = 1;       // 1/8
    else if (nextMask & (1 << 5)) nextTime = 2;  // 1/16
    else if (nextMask & (1 << 6)) nextTime = 3;  // 1/32
    else if (nextMask & (1 << 7)) nextTime = 4;  // 1/64
    else if (nextMask & (1 << 8)) nextTime = 5;  // Tape stop
    else if (nextMask & (1 << 9)) nextTime = 6;  // Reverse
    else if (nextMask & (1 << 13)) nextTime = 7; // Half speed

    if (nextTime !== this.timeMode) {
      this.timeMode = nextTime;
      const quarterSamples = (sampleRate * 60) / this.bpm;
      if (nextTime >= 1 && nextTime <= 4) {
        const div = 1 << nextTime; // 2, 4, 8, 16
        this.stutterLen = Math.max(256, Math.min(RING_LEN - 64, Math.floor(quarterSamples / div)));
        this.stutterStart = (this.writeIdx - this.stutterLen + RING_LEN) % RING_LEN;
        this.stutterOffset = 0;
      } else if (nextTime === 5) {
        this.tapeSpeed = 1.0;
        this.readPos = (this.writeIdx - 64 + RING_LEN) % RING_LEN;
      } else if (nextTime === 6 || nextTime === 7) {
        this.readPos = (this.writeIdx - 64 + RING_LEN) % RING_LEN;
      }
    }
  }

  readInterpolated(buf, pos) {
    const p = ((pos % RING_LEN) + RING_LEN) % RING_LEN;
    const i0 = Math.floor(p);
    const i1 = (i0 + 1) % RING_LEN;
    const frac = p - i0;
    return buf[i0] * (1 - frac) + buf[i1] * frac;
  }

  evalBpmGateTarget(totalBeats) {
    const frac = (v) => v - Math.floor(v);
    switch (this.gateMode) {
      case '1/4':
        return frac(totalBeats) < 0.52 ? 1.0 : 0.02;
      case '1/8':
        return frac(totalBeats * 2) < 0.52 ? 1.0 : 0.02;
      case '1/16':
        return frac(totalBeats * 4) < 0.52 ? 1.0 : 0.02;
      case '1/32':
        return frac(totalBeats * 8) < 0.52 ? 1.0 : 0.02;
      case '1/8T':
        return frac(totalBeats * 3) < 0.52 ? 1.0 : 0.02;
      case 'shutter': {
        const sFloat = totalBeats * 4;
        const sIdx = Math.floor(sFloat) % 16;
        return SHUTTER_16[sIdx] === 1 && frac(sFloat) < 0.7 ? 1.0 : 0.03;
      }
      case 'pump': {
        const p = frac(totalBeats);
        return 0.06 + 0.94 * Math.pow(p, 0.7);
      }
      case 'upbeat': {
        const p = frac(totalBeats);
        return p >= 0.45 && p < 0.85 ? 1.0 : 0.03;
      }
      default: {
        const pat = SL_PATTERNS[this.gateMode];
        if (pat) {
          const sFloat = totalBeats * 4;
          const sIdx = Math.floor(sFloat) % 16;
          return pat[sIdx] === 1 && frac(sFloat) < 0.7 ? 1.0 : 0.03;
        }
        return 1.0;
      }
    }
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
    const mask = this.mask;
    const hasLp = (mask & (1 << 0)) !== 0;
    const hasHp = (mask & (1 << 1)) !== 0;
    const hasTel = (mask & (1 << 2)) !== 0;
    const hasCrush = (mask & (1 << 3)) !== 0;
    const hasChop8 = (mask & (1 << 10)) !== 0;
    const hasChop16 = (mask & (1 << 11)) !== 0;
    const hasRing = (mask & (1 << 12)) !== 0;
    const hasMute = (mask & (1 << 14)) !== 0;
    const hasLofi = (mask & (1 << 15)) !== 0;

    const beatSamples = (sampleRate * 60) / this.bpm;
    const ringInc = (2 * Math.PI * 185) / sampleRate;
    const gateActive = this.gateMode !== 'off' && this.gateMix > 0.005;

    for (let i = 0; i < len; i++) {
      const rawL = inL ? inL[i] : 0;
      const rawR = inR ? inR[i] : 0;

      // Always write live input into the ring buffer
      this.ringL[this.writeIdx] = rawL;
      this.ringR[this.writeIdx] = rawR;

      let l = rawL;
      let r = rawR;

      // Time-based FX (stutter / tape stop / reverse / half speed)
      if (this.timeMode >= 1 && this.timeMode <= 4) {
        const idx = (this.stutterStart + this.stutterOffset) % RING_LEN;
        l = this.ringL[idx];
        r = this.ringR[idx];
        if (this.stutterOffset < 48) {
          const g = this.stutterOffset / 48;
          l *= g; r *= g;
        } else if (this.stutterOffset > this.stutterLen - 48) {
          const g = (this.stutterLen - this.stutterOffset) / 48;
          l *= g; r *= g;
        }
        this.stutterOffset = (this.stutterOffset + 1) % this.stutterLen;
      } else if (this.timeMode === 5) {
        // Tape stop deceleration
        l = this.readInterpolated(this.ringL, this.readPos);
        r = this.readInterpolated(this.ringR, this.readPos);
        this.readPos = (this.readPos + this.tapeSpeed) % RING_LEN;
        this.tapeSpeed = Math.max(0.0, this.tapeSpeed * 0.99975 - 0.000018);
        if (this.tapeSpeed < 0.02) {
          const tail = this.tapeSpeed / 0.02;
          l *= tail; r *= tail;
        }
      } else if (this.timeMode === 6) {
        // Reverse
        l = this.readInterpolated(this.ringL, this.readPos);
        r = this.readInterpolated(this.ringR, this.readPos);
        this.readPos -= 1.0;
        if (this.readPos < 0) this.readPos += RING_LEN;
      } else if (this.timeMode === 7) {
        // Half speed
        l = this.readInterpolated(this.ringL, this.readPos);
        r = this.readInterpolated(this.ringR, this.readPos);
        this.readPos = (this.readPos + 0.5) % RING_LEN;
      }

      this.writeIdx = (this.writeIdx + 1) % RING_LEN;

      // Spectral & character FX stack cleanly on top
      if (hasLp) {
        const a = 0.085;
        this.lp1L += a * (l - this.lp1L);
        this.lp1R += a * (r - this.lp1R);
        this.lp2L += a * (this.lp1L - this.lp2L);
        this.lp2R += a * (this.lp1R - this.lp2R);
        l = this.lp2L * 1.2;
        r = this.lp2R * 1.2;
      }

      if (hasHp) {
        const a = 0.84;
        this.hp1L = a * (this.hp1L + l - this.prevInL);
        this.hp1R = a * (this.hp1R + r - this.prevInR);
        this.prevInL = l;
        this.prevInR = r;
        l = this.hp1L;
        r = this.hp1R;
      } else {
        this.prevInL = l;
        this.prevInR = r;
      }

      if (hasTel || hasLofi) {
        const aLo = hasTel ? 0.24 : 0.16;
        this.lp1L += aLo * (l - this.lp1L);
        this.lp1R += aLo * (r - this.lp1R);
        const driveAmt = hasTel ? 2.8 : 2.1;
        l = Math.tanh(this.lp1L * driveAmt) * 0.85;
        r = Math.tanh(this.lp1R * driveAmt) * 0.85;
      }

      if (hasCrush) {
        this.crushCount++;
        if (this.crushCount >= 7) {
          this.crushCount = 0;
          this.holdL = Math.round(l * 10) / 10;
          this.holdR = Math.round(r * 10) / 10;
        }
        l = this.holdL;
        r = this.holdR;
      }

      if (hasRing) {
        const mod = Math.sin(this.ringPhase);
        this.ringPhase += ringInc;
        if (this.ringPhase > Math.PI * 2) this.ringPhase -= Math.PI * 2;
        l *= mod;
        r *= mod;
      }

      if (hasChop8 || hasChop16) {
        const period = hasChop16 ? beatSamples / 4 : beatSamples / 2;
        this.chopPhase = (this.chopPhase + 1) % period;
        const gate = this.chopPhase < period * 0.5 ? 1.0 : 0.04;
        l *= gate;
        r *= gate;
      } else {
        this.chopPhase = 0;
      }

      // Ableton Link BPM-synced Vocal Gate FX with anti-click smoothing & Mix control
      const totalBeats = this.beatSamplesAcc / beatSamples;
      this.beatSamplesAcc += 1;
      if (gateActive) {
        const target = this.evalBpmGateTarget(totalBeats);
        this.gateEnv += 0.014 * (target - this.gateEnv);
        const wetGain = (1.0 - this.gateMix) + this.gateMix * this.gateEnv;
        l *= wetGain;
        r *= wetGain;
      } else {
        this.gateEnv += 0.02 * (1.0 - this.gateEnv);
      }

      if (hasMute) {
        l = 0;
        r = 0;
      }

      outL[i] = l;
      outR[i] = r;
    }

    return true;
  }
}

registerProcessor('fm1-punch-fx', Fm1PunchFxProcessor);
