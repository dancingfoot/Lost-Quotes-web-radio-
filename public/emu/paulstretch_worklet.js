// Real-time Stereo PaulStretch / Spectral Freeze AudioWorkletProcessor
// Inspired by ferluht/fm1-sampler (KissFFT windowed OLA) and twaroshinto/AEther (long windows,
// preserved magnitudes, branchless randomized interior-bin phases, stretch 1x->inf, freeze hold).
// Zero external dependencies — pure in-place radix-2 Cooley-Tukey FFT.

const RING_SIZE = 131072; // ~2.97s @ 44.1 kHz
const RING_MASK = RING_SIZE - 1;
const MAX_WIN = 8192;

function createHannSqrt(N) {
  const w = new Float32Array(N);
  const k = Math.PI / N;
  for (let i = 0; i < N; i++) {
    w[i] = Math.sin(k * (i + 0.5));
  }
  return w;
}

function buildBitRev(N) {
  const bits = Math.round(Math.log2(N));
  const rev = new Uint16Array(N);
  for (let i = 0; i < N; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    rev[i] = r;
  }
  return rev;
}

function buildTwiddles(N) {
  const half = N >> 1;
  const cos = new Float32Array(half);
  const sin = new Float32Array(half);
  const scale = (-2 * Math.PI) / N;
  for (let i = 0; i < half; i++) {
    cos[i] = Math.cos(scale * i);
    sin[i] = Math.sin(scale * i);
  }
  return { cos, sin };
}

function fftInPlace(re, im, N, rev, tw, inverse) {
  // Bit-reversal permutation
  for (let i = 0; i < N; i++) {
    const j = rev[i];
    if (j > i) {
      let tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      let ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  const cosTab = tw.cos;
  const sinTab = tw.sin;
  const sign = inverse ? -1 : 1;

  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1;
    const step = N / len;
    for (let i = 0; i < N; i += len) {
      let k = 0;
      for (let j = 0; j < half; j++) {
        const wr = cosTab[k];
        const wi = sign * sinTab[k];
        const idxA = i + j;
        const idxB = idxA + half;
        const tr = wr * re[idxB] - wi * im[idxB];
        const ti = wr * im[idxB] + wi * re[idxB];
        re[idxB] = re[idxA] - tr;
        im[idxB] = im[idxA] - ti;
        re[idxA] += tr;
        im[idxA] += ti;
        k += step;
      }
    }
  }

  if (inverse) {
    const invN = 1 / N;
    for (let i = 0; i < N; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

class PaulStretchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Parameters
    this.enabled = false;
    this.freeze = false;
    this.stretch = 4; // 1..64 (or >= 64 treated as near-infinite drift)
    this.windowSize = 4096; // 1024 | 2048 | 4096 | 8192
    this.spread = 0.75; // 0 = mono random phase, 1 = full stereo L/R phase decorrelation
    this.mix = 1.0; // 0..1 dry/wet crossfade

    // Smooth wet bypass gain so toggling never clicks
    this.wetGain = 0;

    // Input circular ring buffer (captures live Deck / sent Radio / sent Quotes)
    this.ringL = new Float32Array(RING_SIZE);
    this.ringR = new Float32Array(RING_SIZE);
    this.writePos = 0;

    // Output overlap-add buffers (size >= MAX_WIN * 2 for safe wrapping)
    this.olaSize = MAX_WIN * 2;
    this.olaMask = this.olaSize - 1;
    this.olaL = new Float32Array(this.olaSize);
    this.olaR = new Float32Array(this.olaSize);
    this.olaRead = 0;
    this.olaWrite = 0;
    this.hopCounter = 0;

    // Spectral read head in the input ring buffer (floating-point for slow stretch)
    this.readPos = 0;
    this.freezeAnchor = 0;
    this.freezeDrift = 0;
    this.filledSamples = 0;

    // Fast branchless xorshift32 PRNG (AEther-style)
    this.rngState = 0x6d2b79f5;

    // Precomputed FFT scratch buffers & tables per window size
    this.reL = new Float32Array(MAX_WIN);
    this.imL = new Float32Array(MAX_WIN);
    this.reR = new Float32Array(MAX_WIN);
    this.imR = new Float32Array(MAX_WIN);
    this.tables = {
      1024: {
        win: createHannSqrt(1024),
        rev: buildBitRev(1024),
        tw: buildTwiddles(1024),
      },
      2048: {
        win: createHannSqrt(2048),
        rev: buildBitRev(2048),
        tw: buildTwiddles(2048),
      },
      4096: {
        win: createHannSqrt(4096),
        rev: buildBitRev(4096),
        tw: buildTwiddles(4096),
      },
      8192: {
        win: createHannSqrt(8192),
        rev: buildBitRev(8192),
        tw: buildTwiddles(8192),
      },
    };

    this.port.onmessage = (e) => {
      const m = e.data;
      if (!m || m.type !== 'paulstretch') return;
      if (typeof m.enabled === 'boolean') {
        if (m.enabled && !this.enabled) {
          this.olaL.fill(0);
          this.olaR.fill(0);
          this.olaRead = 0;
          this.olaWrite = 0;
          this.hopCounter = 0;
          const N = this.windowSize;
          this.readPos = (this.writePos - N + RING_SIZE) & RING_MASK;
        }
        this.enabled = m.enabled;
      }
      if (typeof m.freeze === 'boolean') {
        if (m.freeze && !this.freeze) {
          const N = this.windowSize;
          this.freezeAnchor = (this.writePos - N + RING_SIZE) & RING_MASK;
          this.readPos = this.freezeAnchor;
          this.freezeDrift = 0;
        }
        this.freeze = m.freeze;
      }
      if (typeof m.stretch === 'number' && Number.isFinite(m.stretch)) {
        this.stretch = Math.max(1, Math.min(1000, m.stretch));
      }
      if (typeof m.windowSize === 'number' && this.tables[m.windowSize]) {
        if (m.windowSize !== this.windowSize) {
          this.windowSize = m.windowSize;
          this.olaL.fill(0);
          this.olaR.fill(0);
          this.olaRead = 0;
          this.olaWrite = 0;
          this.hopCounter = 0;
          this.readPos = (this.writePos - this.windowSize + RING_SIZE) & RING_MASK;
        }
      }
      if (typeof m.spread === 'number' && Number.isFinite(m.spread)) {
        this.spread = Math.max(0, Math.min(1, m.spread));
      }
      if (typeof m.mix === 'number' && Number.isFinite(m.mix)) {
        this.mix = Math.max(0, Math.min(1, m.mix));
      }
    };
  }

  nextRandUnit() {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x | 0;
    return (x >>> 0) / 4294967296;
  }

  processFrame() {
    const N = this.windowSize;
    const half = N >> 1;
    const tbl = this.tables[N];
    const win = tbl.win;
    const rev = tbl.rev;
    const tw = tbl.tw;
    const reL = this.reL;
    const imL = this.imL;
    const reR = this.reR;
    const imR = this.imR;
    const ringL = this.ringL;
    const ringR = this.ringR;

    // Pick analysis start position in input ring buffer
    let startIdx;
    if (this.freeze) {
      // Gentle micro-jitter inside frozen window avoids static ringing artifacts
      const jitter = Math.floor((this.nextRandUnit() - 0.5) * 64);
      startIdx = (Math.floor(this.freezeAnchor) + jitter + RING_SIZE) & RING_MASK;
    } else {
      // Distance behind live write head
      const avail = (this.writePos - Math.floor(this.readPos) + RING_SIZE) & RING_MASK;
      // Keep readPos safely behind writePos without falling off the ring buffer tail
      if (avail < N || avail > RING_SIZE - N * 2) {
        this.readPos = (this.writePos - N + RING_SIZE) & RING_MASK;
      }
      startIdx = Math.floor(this.readPos) & RING_MASK;
    }

    // 1. Window the input frame
    for (let i = 0; i < N; i++) {
      const idx = (startIdx + i) & RING_MASK;
      const w = win[i];
      reL[i] = ringL[idx] * w;
      imL[i] = 0;
      reR[i] = ringR[idx] * w;
      imR[i] = 0;
    }

    // 2. Forward FFT
    fftInPlace(reL, imL, N, rev, tw, false);
    fftInPlace(reR, imR, N, rev, tw, false);

    // 3. Preserve magnitudes, randomize interior-bin phases (keep DC & Nyquist real)
    const twoPi = 2 * Math.PI;
    const spread = this.spread;
    imL[0] = 0;
    imR[0] = 0;
    imL[half] = 0;
    imR[half] = 0;

    for (let k = 1; k < half; k++) {
      const magL = Math.hypot(reL[k], imL[k]);
      const magR = Math.hypot(reR[k], imR[k]);

      const phL = this.nextRandUnit() * twoPi;
      const randR = this.nextRandUnit() * twoPi;
      const phR = spread > 0.001 ? phL + (randR - phL) * spread : phL;

      const cL = Math.cos(phL);
      const sL = Math.sin(phL);
      const cR = Math.cos(phR);
      const sR = Math.sin(phR);

      const nReL = magL * cL;
      const nImL = magL * sL;
      const nReR = magR * cR;
      const nImR = magR * sR;

      // Enforce Hermitian symmetry so IFFT returns strictly real time-domain audio
      const mirror = N - k;
      reL[k] = nReL;
      imL[k] = nImL;
      reL[mirror] = nReL;
      imL[mirror] = -nImL;

      reR[k] = nReR;
      imR[k] = nImR;
      reR[mirror] = nReR;
      imR[mirror] = -nImR;
    }

    // 4. Inverse FFT
    fftInPlace(reL, imL, N, rev, tw, true);
    fftInPlace(reR, imR, N, rev, tw, true);

    // 5. Re-window & Overlap-Add (50% overlap; sqrt-Hann^2 sums to unity!)
    // Slight makeup gain (~1.18) compensates random-phase crest factor smoothing
    const normGain = 1.18;
    const olaL = this.olaL;
    const olaR = this.olaR;
    const olaMask = this.olaMask;
    const wp = this.olaWrite;
    for (let i = 0; i < N; i++) {
      const w = win[i] * normGain;
      const outIdx = (wp + i) & olaMask;
      olaL[outIdx] += reL[i] * w;
      olaR[outIdx] += reR[i] * w;
    }

    this.olaWrite = (wp + half) & olaMask;

    // Advance slow read head for time-stretching (when not frozen)
    if (!this.freeze) {
      const hopIn = this.stretch >= 999 ? 0 : half / this.stretch;
      this.readPos = (this.readPos + hopIn) % RING_SIZE;
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const inBus = inputs[0];
    const inL = inBus && inBus[0] ? inBus[0] : null;
    const inR = inBus && inBus[1] ? inBus[1] : inL;
    const frames = outL.length;

    const targetWet = this.enabled || this.freeze ? this.mix : 0;
    const ringL = this.ringL;
    const ringR = this.ringR;
    const olaL = this.olaL;
    const olaR = this.olaR;
    const olaMask = this.olaMask;
    const half = this.windowSize >> 1;

    for (let i = 0; i < frames; i++) {
      const dryL = inL ? inL[i] : 0;
      const dryR = inR ? inR[i] : 0;

      // Always keep the input ring warm so pressing FREEZE captures audio instantaneously!
      if (!this.freeze) {
        ringL[this.writePos] = dryL;
        ringR[this.writePos] = dryR;
        this.writePos = (this.writePos + 1) & RING_MASK;
        if (this.filledSamples < RING_SIZE) this.filledSamples++;
      }

      // Smooth crossfade coefficient (~18 ms)
      this.wetGain += (targetWet - this.wetGain) * 0.0025;

      if (this.wetGain < 0.0005 && targetWet === 0) {
        outL[i] = dryL;
        outR[i] = dryR;
        continue;
      }

      if (this.hopCounter <= 0) {
        this.processFrame();
        this.hopCounter = half;
      }
      this.hopCounter--;

      const rIdx = this.olaRead & olaMask;
      let wetL = olaL[rIdx];
      let wetR = olaR[rIdx];
      olaL[rIdx] = 0;
      olaR[rIdx] = 0;
      this.olaRead = (this.olaRead + 1) & olaMask;

      // Gentle soft limiter on spectral output prevents high-energy bin spikes
      if (wetL > 1.0 || wetL < -1.0) wetL = Math.tanh(wetL);
      if (wetR > 1.0 || wetR < -1.0) wetR = Math.tanh(wetR);

      const g = this.wetGain;
      const invG = 1 - g;
      outL[i] = dryL * invG + wetL * g;
      outR[i] = dryR * invG + wetR * g;
    }

    return true;
  }
}

registerProcessor('paulstretch', PaulStretchProcessor);
