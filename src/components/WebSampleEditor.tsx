import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  Mic,
  Pause,
  Play,
  Radio,
  Repeat,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { CassetteTapeLoop } from './CassetteTapeLoop';
import { RingKnob } from './RingKnob';
import { Sl2SlicerPanel } from './Sl2SlicerPanel';
import {
  DEFAULT_WEB_MIXER_STATE,
  WebMixerPanel,
  type MixerMeters,
  type WebMixerState,
} from './WebMixerPanel';
import { type LinkSharedProps } from '../utils/abletonLink';
import {
  SL2_FILTER_MODES,
  SL2_STEP_SIZES,
  SL2_STEP_TYPES,
  createDefaultSl2Params,
  getSl2PatternById,
  cloneSteps,
  type Sl2Params,
} from '../utils/sl2Slicer';
import {
  buildAutoCueProfiles,
  createDefaultCueProfile,
  formatCueCompactMeta,
  migrateCueData,
  type CueEngineMode,
  type CueFxSnapshot,
  type CueProfile,
} from '../utils/cueProfiles';

export type LiveMediaSourceKind = 'video' | 'radio';
export type LiveRouteFilter = 'all' | 'video' | 'radio';

export interface WebSampleEditorHandle {
  captureStreamUrl: (url: string, label: string, maxSeconds?: number) => Promise<void>;
  loadBuffer: (buffer: AudioBuffer, label: string) => void;
  attachLiveMediaElement: (el: HTMLMediaElement | null, kind: LiveMediaSourceKind, label: string) => Promise<void>;
  isLiveInputEnabled: () => boolean;
}

interface WebSampleEditorProps extends Partial<LinkSharedProps> {
  ensureAudioContext: () => Promise<AudioContext>;
  audioContext: AudioContext | null;
  themeLight: boolean;
  onToggleTheme: () => void;
  onJumpToMic: () => void;
  onJumpToArchive: () => void;
  onSyncLiveMediaElements?: () => void;
}

type FilterMode = 'off' | 'lowpass' | 'highpass' | 'bandpass';
type DeckPage = 'SAMPLE' | 'FILTER' | 'DELAY' | 'GRAIN' | 'STRETCH' | 'SL-2' | 'SL-FLT' | 'CUES';

const DECK_PAGES: DeckPage[] = [
  'SAMPLE',
  'FILTER',
  'DELAY',
  'GRAIN',
  'STRETCH',
  'SL-2',
  'SL-FLT',
  'CUES',
];
const FILTER_MODES: FilterMode[] = ['off', 'lowpass', 'highpass', 'bandpass'];
const PS_WINDOWS = [1024, 2048, 4096, 8192] as const;

interface PaulStretchParams {
  enabled: boolean;
  freeze: boolean;
  stretch: number; // 1..64 or 1000 (inf)
  windowSize: (typeof PS_WINDOWS)[number];
  spread: number; // 0..1 stereo phase decorrelation
  mix: number; // 0..1 dry/wet
}

const DEFAULT_PAULSTRETCH: PaulStretchParams = {
  enabled: false,
  freeze: false,
  stretch: 4,
  windowSize: 4096,
  spread: 0.75,
  mix: 1.0,
};

function createPlateImpulse(ac: BaseAudioContext, seconds = 2.4, decay = 2.8): AudioBuffer {
  const length = Math.floor(ac.sampleRate * seconds);
  const impulse = ac.createBuffer(2, length, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return impulse;
}

function makeDriveCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 256;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  const k = amount * 40;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = k <= 0.1 ? x : ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

function reverseBuffer(ac: BaseAudioContext, src: AudioBuffer): AudioBuffer {
  const copy = ac.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const s = src.getChannelData(ch);
    const d = copy.getChannelData(ch);
    for (let i = 0; i < src.length; i++) {
      d[i] = s[src.length - 1 - i];
    }
  }
  return copy;
}

function encodeWav(buffer: AudioBuffer): Blob {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const dataBytes = length * numCh * 2;
  const ab = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(ab);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

function buildEvenCues(dur: number, startFrac = 0, endFrac = 1): number[] {
  if (!dur || dur <= 0) return Array(8).fill(0);
  const startSec = Math.max(0, startFrac * dur);
  const endSec = Math.max(startSec + 0.05, Math.min(dur, endFrac * dur));
  const span = endSec - startSec;
  return Array.from({ length: 8 }, (_, idx) => Number((startSec + (span * idx) / 8).toFixed(2)));
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export const WebSampleEditor = React.forwardRef<WebSampleEditorHandle, WebSampleEditorProps>(
  (
    {
      ensureAudioContext,
      themeLight,
      onToggleTheme,
      onJumpToMic,
      onJumpToArchive,
      onSyncLiveMediaElements,
      linkEnabled = true,
      linkBpm = 120,
      linkBeatEpoch = 0,
    },
    ref
  ) => {
    const [viewMode, setViewMode] = useState<'deck' | 'edit'>('deck');
    const [deckPage, setDeckPage] = useState<DeckPage>('SAMPLE');

    const [sampleLabel, setSampleLabel] = useState('Empty');
    const [loadingMsg, setLoadingMsg] = useState('');
    const [errorMsg, setErrorMsg] = useState('');
    const [duration, setDuration] = useState(0);
    const [trimStart, setTrimStart] = useState(0);
    const [trimEnd, setTrimEnd] = useState(1);
    const [isPlaying, setIsPlaying] = useState(false);
    const [loop, setLoop] = useState(true);
    const [reversed, setReversed] = useState(false);
    const [playbackRate, setPlaybackRate] = useState(1.0);
    const [grainMode, setGrainMode] = useState(false);
    const [grainSizeMs, setGrainSizeMs] = useState(140);
    const [grainScatter, setGrainScatter] = useState(0.35);

    const [cueProfiles, setCueProfiles] = useState<CueProfile[]>(() =>
      Array.from({ length: 8 }, () => createDefaultCueProfile(0, 0))
    );
    const cuePoints = cueProfiles.map((c) => c.startSec);
    const [activeCueIdx, setActiveCueIdx] = useState<number>(0);
    const [cuePlayState, setCuePlayState] = useState<{
      cueIdx: number;
      mode: 'stopped' | 'playing' | 'paused';
      pausedSec: number;
    }>({ cueIdx: 0, mode: 'stopped', pausedSec: 0 });
    const suppressCueSyncRef = useRef(false);
    const cuePressRef = useRef<{
      cueIdx: number;
      downAt: number;
      wasPlayingSame: boolean;
      shiftKey: boolean;
      pointerId: number | null;
    } | null>(null);
    const CUE_HOLD_MS = 280;

    const [filterMode, setFilterMode] = useState<FilterMode>('off');
    const [filterCutoff, setFilterCutoff] = useState(4200);
    const [filterQ, setFilterQ] = useState(2.2);
    const [delayTimeMs, setDelayTimeMs] = useState(280);
    const [delayFeedback, setDelayFeedback] = useState(0.38);
    const [delayMix, setDelayMix] = useState(0.22);
    const [reverbMix, setReverbMix] = useState(0.32);
    const [drive, setDrive] = useState(0.1);
    const [outputGain, setOutputGain] = useState(0.9);

    const [playheadNorm, setPlayheadNorm] = useState(0);
    const [liveInputFxEnabled, setLiveInputFxEnabled] = useState(false);
    const [liveRouteFilter, setLiveRouteFilter] = useState<LiveRouteFilter>('all');
    const [liveVideoLabel, setLiveVideoLabel] = useState('');
    const [liveRadioLabel, setLiveRadioLabel] = useState('');

    const [sl2Params, setSl2Params] = useState<Sl2Params>(() => createDefaultSl2Params('single-2'));
    const [sl2ActiveStep, setSl2ActiveStep] = useState(-1);
    const [psParams, setPsParams] = useState<PaulStretchParams>(DEFAULT_PAULSTRETCH);
    const [mixerState, setMixerState] = useState<WebMixerState>(DEFAULT_WEB_MIXER_STATE);
    const mixerStateRef = useRef<WebMixerState>(mixerState);
    mixerStateRef.current = mixerState;

    const effectiveBpm = linkEnabled ? linkBpm : 120;

    const liveInputFxRef = useRef(false);
    liveInputFxRef.current = liveInputFxEnabled;
    const liveRouteFilterRef = useRef<LiveRouteFilter>('all');
    liveRouteFilterRef.current = liveRouteFilter;

    const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const timelineCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const rawBufferRef = useRef<AudioBuffer | null>(null);
    const revBufferRef = useRef<AudioBuffer | null>(null);
    const playheadRef = useRef<number>(0);
    const liveTurnRef = useRef<number>(0);
    const captureAbortRef = useRef<AbortController | null>(null);
    const mediaSourceMapRef = useRef<WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>>(new WeakMap());

    const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
    const grainTimerRef = useRef<number | null>(null);
    const fxNodesRef = useRef<{
      input: GainNode;
      filter: BiquadFilterNode;
      driveNode: WaveShaperNode;
      delay: DelayNode;
      delayFb: GainNode;
      delayWet: GainNode;
      reverbWet: GainNode;
      master: GainNode;
      liveDryThru: GainNode;
      liveFxSend: GainNode;
      videoFxGate: GainNode;
      radioFxGate: GainNode;
      liveAnalyser: AnalyserNode;
      psNode: AudioWorkletNode | null;
      sl2Node: AudioWorkletNode | null;
      sl2FallbackGain: GainNode;
      // Approved 4-CH Mixer: CH 1 Deck+FX, CH 2 Quotes Dry, CH 3 Radio Dry, CH 4 Synth (later)
      deckIn: GainNode;
      deckToCh2Gain: GainNode;
      ch1Gain: GainNode;
      ch1Pan: StereoPannerNode;
      ch1Analyser: AnalyserNode;
      ch2In: GainNode;
      ch2Fader: GainNode;
      ch2DryGate: GainNode;
      ch2SendGate: GainNode;
      ch2Pan: StereoPannerNode;
      ch2Analyser: AnalyserNode;
      ch3In: GainNode;
      ch3Fader: GainNode;
      ch3DryGate: GainNode;
      ch3SendGate: GainNode;
      ch3Pan: StereoPannerNode;
      ch3Analyser: AnalyserNode;
      masterOut: GainNode;
      masterAnalyser: AnalyserNode;
    } | null>(null);
    const sl2WorkletLoadedRef = useRef(false);
    const psWorkletLoadedRef = useRef(false);
    const sl2ParamsRef = useRef<Sl2Params>(sl2Params);
    sl2ParamsRef.current = sl2Params;
    const psParamsRef = useRef<PaulStretchParams>(psParams);
    psParamsRef.current = psParams;
    const effectiveBpmRef = useRef(effectiveBpm);
    effectiveBpmRef.current = effectiveBpm;
    const lastEpochRef = useRef(linkBeatEpoch);

    const playStateRef = useRef({
      startedAt: 0,
      offsetSec: 0,
      trimStartSec: 0,
      trimEndSec: 0,
      rate: 1,
      loop: true,
    });

    const ensureFxGraph = async () => {
      const ac = await ensureAudioContext();
      if (fxNodesRef.current) return { ac, fx: fxNodesRef.current };

      const input = ac.createGain();
      const filter = ac.createBiquadFilter();
      const driveNode = ac.createWaveShaper();
      const delay = ac.createDelay(2.0);
      const delayFb = ac.createGain();
      const delayWet = ac.createGain();
      const convolver = ac.createConvolver();
      convolver.buffer = createPlateImpulse(ac);
      const reverbWet = ac.createGain();
      const master = ac.createGain();
      master.gain.value = 1;

      // Master Bus Soft-Clip Limiter + Output + Meter
      const masterLimiter = ac.createDynamicsCompressor();
      masterLimiter.threshold.value = -2;
      masterLimiter.knee.value = 6;
      masterLimiter.ratio.value = 12;
      masterLimiter.attack.value = 0.003;
      masterLimiter.release.value = 0.1;
      const masterOut = ac.createGain();
      masterOut.gain.value = outputGain;
      const masterAnalyser = ac.createAnalyser();
      masterAnalyser.fftSize = 128;
      masterLimiter.connect(masterOut);
      masterOut.connect(masterAnalyser);
      masterAnalyser.connect(ac.destination);

      // CH 1 — Tape Deck + FX (Filter -> Drive -> Delay/Reverb -> PaulStretch/Freeze -> SL-2)
      const ch1Gain = ac.createGain();
      const ch1Pan = ac.createStereoPanner();
      const ch1Analyser = ac.createAnalyser();
      ch1Analyser.fftSize = 128;
      ch1Gain.connect(ch1Pan);
      ch1Pan.connect(ch1Analyser);
      ch1Analyser.connect(masterLimiter);

      // Deck sample source splits into CH 1 FX (always) + optional dry tap to CH 2 Quotes Dry
      const deckIn = ac.createGain();
      const deckToCh2Gain = ac.createGain();
      deckIn.connect(input);

      // CH 2 — Quotes (Dry): Archive video + optional dry Tape Deck tap + → FX send to CH 1
      const ch2In = ac.createGain();
      const ch2Fader = ac.createGain();
      const ch2DryGate = ac.createGain();
      const ch2SendGate = ac.createGain();
      const ch2Pan = ac.createStereoPanner();
      const ch2Analyser = ac.createAnalyser();
      ch2Analyser.fftSize = 128;
      deckIn.connect(deckToCh2Gain);
      deckToCh2Gain.connect(ch2In);
      ch2In.connect(ch2Fader);
      ch2Fader.connect(ch2Analyser);
      ch2Fader.connect(ch2DryGate);
      ch2DryGate.connect(ch2Pan);
      ch2Pan.connect(masterLimiter);
      ch2Fader.connect(ch2SendGate);
      ch2SendGate.connect(input);

      // CH 3 — Radio (Dry): Live Talk Radio + → FX send to CH 1
      const ch3In = ac.createGain();
      const ch3Fader = ac.createGain();
      const ch3DryGate = ac.createGain();
      const ch3SendGate = ac.createGain();
      const ch3Pan = ac.createStereoPanner();
      const ch3Analyser = ac.createAnalyser();
      ch3Analyser.fftSize = 128;
      ch3In.connect(ch3Fader);
      ch3Fader.connect(ch3Analyser);
      ch3Fader.connect(ch3DryGate);
      ch3DryGate.connect(ch3Pan);
      ch3Pan.connect(masterLimiter);
      ch3Fader.connect(ch3SendGate);
      ch3SendGate.connect(input);

      // Legacy live bus references kept for compatibility
      const liveDryThru = ac.createGain();
      liveDryThru.gain.value = 0;
      const liveFxSend = ac.createGain();
      liveFxSend.gain.value = 0;
      const videoFxGate = ac.createGain();
      videoFxGate.gain.value = 0;
      const radioFxGate = ac.createGain();
      radioFxGate.gain.value = 0;
      const liveAnalyser = ac.createAnalyser();
      liveAnalyser.fftSize = 256;
      input.connect(liveAnalyser);

      // CH 1 FX chain: input -> filter -> drive -> (dry + delay + reverb) -> master
      input.connect(filter);
      filter.connect(driveNode);
      driveNode.connect(master);

      driveNode.connect(delay);
      delay.connect(delayFb);
      delayFb.connect(delay);
      delay.connect(delayWet);
      delayWet.connect(master);

      driveNode.connect(convolver);
      convolver.connect(reverbWet);
      reverbWet.connect(master);

      // Load real-time stereo PaulStretch / Freeze AudioWorklet
      let psNode: AudioWorkletNode | null = null;
      try {
        if (!psWorkletLoadedRef.current && ac.audioWorklet) {
          await ac.audioWorklet.addModule('/emu/paulstretch_worklet.js');
          psWorkletLoadedRef.current = true;
        }
        if (psWorkletLoadedRef.current) {
          psNode = new AudioWorkletNode(ac, 'paulstretch', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
          psNode.port.postMessage({
            ...psParamsRef.current,
            type: 'paulstretch',
          });
        }
      } catch {
        psNode = null;
      }

      // Load SL-2 Slicer AudioWorklet
      const sl2FallbackGain = ac.createGain();
      sl2FallbackGain.gain.value = 1;
      let sl2Node: AudioWorkletNode | null = null;
      try {
        if (!sl2WorkletLoadedRef.current && ac.audioWorklet) {
          await ac.audioWorklet.addModule('/emu/sl2_slicer_worklet.js');
          sl2WorkletLoadedRef.current = true;
        }
        if (sl2WorkletLoadedRef.current) {
          sl2Node = new AudioWorkletNode(ac, 'sl2-slicer', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
          sl2Node.port.onmessage = (e) => {
            if (e.data?.type === 'step' && typeof e.data.stepIdx === 'number') {
              setSl2ActiveStep(e.data.stepIdx);
            }
          };
          sl2Node.port.postMessage({
            ...sl2ParamsRef.current,
            type: 'sl2',
            bpm: effectiveBpmRef.current,
          });
        }
      } catch {
        sl2Node = null;
      }

      // Series chain on CH 1: master -> [paulstretch] -> [sl2] -> ch1Gain
      const preSl2: AudioNode = psNode ? (master.connect(psNode), psNode) : master;
      if (sl2Node) {
        preSl2.connect(sl2Node);
        sl2Node.connect(ch1Gain);
      } else {
        preSl2.connect(sl2FallbackGain);
        sl2FallbackGain.connect(ch1Gain);
      }

      // Apply initial mixer levels & routing
      const m = mixerStateRef.current;
      const anySolo = m.ch1.solo || m.ch2.solo || m.ch3.solo;
      const ch1Audible =
        !m.ch1.mute &&
        (!anySolo ||
          m.ch1.solo ||
          (m.ch2.solo && m.ch2.sendToFx) ||
          (m.ch3.solo && m.ch3.sendToFx));
      deckToCh2Gain.gain.value = m.ch2.deckTap ? 1 : 0;
      ch1Gain.gain.value = ch1Audible ? m.ch1.level : 0;
      ch1Pan.pan.value = m.ch1.pan;
      ch2Fader.gain.value = m.ch2.mute ? 0 : m.ch2.level;
      ch2DryGate.gain.value = !anySolo || m.ch2.solo ? 1 : 0;
      ch2SendGate.gain.value = m.ch2.sendToFx ? 1 : 0;
      ch2Pan.pan.value = m.ch2.pan;
      ch3Fader.gain.value = m.ch3.mute ? 0 : m.ch3.level;
      ch3DryGate.gain.value = !anySolo || m.ch3.solo ? 1 : 0;
      ch3SendGate.gain.value = m.ch3.sendToFx ? 1 : 0;
      ch3Pan.pan.value = m.ch3.pan;

      const now = ac.currentTime;
      if (filterMode === 'off') {
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(20000, now);
        filter.Q.setValueAtTime(0.7, now);
      } else {
        filter.type = filterMode;
        filter.frequency.setValueAtTime(filterCutoff, now);
        filter.Q.setValueAtTime(filterQ, now);
      }
      driveNode.curve = makeDriveCurve(drive);
      delay.delayTime.setValueAtTime(delayTimeMs / 1000, now);
      delayFb.gain.setValueAtTime(delayFeedback, now);
      delayWet.gain.setValueAtTime(delayMix, now);
      reverbWet.gain.setValueAtTime(reverbMix, now);

      fxNodesRef.current = {
        input,
        filter,
        driveNode,
        delay,
        delayFb,
        delayWet,
        reverbWet,
        master,
        liveDryThru,
        liveFxSend,
        videoFxGate,
        radioFxGate,
        liveAnalyser,
        psNode,
        sl2Node,
        sl2FallbackGain,
        deckIn,
        deckToCh2Gain,
        ch1Gain,
        ch1Pan,
        ch1Analyser,
        ch2In,
        ch2Fader,
        ch2DryGate,
        ch2SendGate,
        ch2Pan,
        ch2Analyser,
        ch3In,
        ch3Fader,
        ch3DryGate,
        ch3SendGate,
        ch3Pan,
        ch3Analyser,
        masterOut,
        masterAnalyser,
      };
      return { ac, fx: fxNodesRef.current };
    };

    // Push sample-accurate SL-2 Slicer parameters & Ableton Link BPM/phase directly to AudioWorklet
    useEffect(() => {
      const epochChanged = lastEpochRef.current !== linkBeatEpoch;
      lastEpochRef.current = linkBeatEpoch;
      const node = fxNodesRef.current?.sl2Node;
      if (node) {
        node.port.postMessage({
          ...sl2Params,
          type: 'sl2',
          bpm: effectiveBpm,
          beatReset: epochChanged,
        });
      }
      if (!sl2Params.enabled) {
        setSl2ActiveStep(-1);
      }
    }, [sl2Params, effectiveBpm, linkBeatEpoch]);

    const attachLiveMediaElement = async (
      el: HTMLMediaElement | null,
      kind: LiveMediaSourceKind,
      label: string
    ) => {
      if (kind === 'video' && label) setLiveVideoLabel(label);
      if (kind === 'radio' && label) setLiveRadioLabel(label);
      if (!el) return;

      const { ac, fx } = await ensureFxGraph();
      if (ac.state === 'suspended') {
        await ac.resume().catch(() => {});
      }

      if (!mediaSourceMapRef.current.has(el)) {
        try {
          const src = ac.createMediaElementSource(el);
          mediaSourceMapRef.current.set(el, src);
          src.connect(kind === 'video' ? fx.ch2In : fx.ch3In);
        } catch {
          // Element may already be bound in an older context; ignore safely
        }
      }
    };

    // Push PaulStretch / Freeze params directly to AudioWorklet
    useEffect(() => {
      const node = fxNodesRef.current?.psNode;
      if (node) {
        node.port.postMessage({
          ...psParams,
          type: 'paulstretch',
        });
      }
    }, [psParams]);

    const getMixerAnalysers = useCallback((): MixerMeters => {
      const fx = fxNodesRef.current;
      return {
        ch1: fx?.ch1Analyser ?? null,
        ch2: fx?.ch2Analyser ?? null,
        ch3: fx?.ch3Analyser ?? null,
        master: fx?.masterAnalyser ?? null,
      };
    }, []);

    const toggleLiveInputFx = async () => {
      const next = !liveInputFxEnabled;
      setLiveInputFxEnabled(next);
      liveInputFxRef.current = next;
      if (next) {
        const { ac } = await ensureFxGraph();
        if (ac.state === 'suspended') {
          await ac.resume().catch(() => {});
        }
        onSyncLiveMediaElements?.();
      }
    };

    // Sync Live FX quick button / route filter cleanly into CH 2 & CH 3 → FX sends
    useEffect(() => {
      if (!liveInputFxEnabled) {
        setMixerState((prev) => ({
          ...prev,
          ch2: { ...prev.ch2, sendToFx: false },
          ch3: { ...prev.ch3, sendToFx: false },
        }));
        return;
      }
      const routeRadio = liveRouteFilter === 'all' || liveRouteFilter === 'radio';
      const routeVideo = liveRouteFilter === 'all' || liveRouteFilter === 'video';
      setMixerState((prev) => ({
        ...prev,
        ch2: { ...prev.ch2, sendToFx: routeVideo },
        ch3: { ...prev.ch3, sendToFx: routeRadio },
      }));
    }, [liveInputFxEnabled, liveRouteFilter]);

    // Apply approved 4-CH Mixer gains, pans, sends, mute & solo in real time
    useEffect(() => {
      const fx = fxNodesRef.current;
      if (!fx) return;
      const now = fx.input.context.currentTime;
      const anySolo = mixerState.ch1.solo || mixerState.ch2.solo || mixerState.ch3.solo;
      const ch1Audible =
        !mixerState.ch1.mute &&
        (!anySolo ||
          mixerState.ch1.solo ||
          (mixerState.ch2.solo && mixerState.ch2.sendToFx) ||
          (mixerState.ch3.solo && mixerState.ch3.sendToFx));
      fx.deckToCh2Gain.gain.setTargetAtTime(mixerState.ch2.deckTap ? 1 : 0, now, 0.015);
      fx.ch1Gain.gain.setTargetAtTime(ch1Audible ? mixerState.ch1.level : 0, now, 0.015);
      fx.ch1Pan.pan.setTargetAtTime(mixerState.ch1.pan, now, 0.015);

      fx.ch2Fader.gain.setTargetAtTime(mixerState.ch2.mute ? 0 : mixerState.ch2.level, now, 0.015);
      fx.ch2DryGate.gain.setTargetAtTime(!anySolo || mixerState.ch2.solo ? 1 : 0, now, 0.015);
      fx.ch2SendGate.gain.setTargetAtTime(mixerState.ch2.sendToFx ? 1 : 0, now, 0.015);
      fx.ch2Pan.pan.setTargetAtTime(mixerState.ch2.pan, now, 0.015);

      fx.ch3Fader.gain.setTargetAtTime(mixerState.ch3.mute ? 0 : mixerState.ch3.level, now, 0.015);
      fx.ch3DryGate.gain.setTargetAtTime(!anySolo || mixerState.ch3.solo ? 1 : 0, now, 0.015);
      fx.ch3SendGate.gain.setTargetAtTime(mixerState.ch3.sendToFx ? 1 : 0, now, 0.015);
      fx.ch3Pan.pan.setTargetAtTime(mixerState.ch3.pan, now, 0.015);
    }, [mixerState]);

    useEffect(() => {
      const fx = fxNodesRef.current;
      if (!fx) return;
      const now = fx.input.context.currentTime;
      if (filterMode === 'off') {
        fx.filter.type = 'lowpass';
        fx.filter.frequency.setTargetAtTime(20000, now, 0.02);
        fx.filter.Q.setTargetAtTime(0.7, now, 0.02);
      } else {
        fx.filter.type = filterMode;
        fx.filter.frequency.setTargetAtTime(filterCutoff, now, 0.02);
        fx.filter.Q.setTargetAtTime(filterQ, now, 0.02);
      }
      fx.driveNode.curve = makeDriveCurve(drive);
      fx.delay.delayTime.setTargetAtTime(delayTimeMs / 1000, now, 0.03);
      fx.delayFb.gain.setTargetAtTime(delayFeedback, now, 0.02);
      fx.delayWet.gain.setTargetAtTime(delayMix, now, 0.02);
      fx.reverbWet.gain.setTargetAtTime(reverbMix, now, 0.02);
      fx.masterOut.gain.setTargetAtTime(outputGain, now, 0.02);
    }, [
      filterMode,
      filterCutoff,
      filterQ,
      drive,
      delayTimeMs,
      delayFeedback,
      delayMix,
      reverbMix,
      outputGain,
    ]);

    const stopPlayback = () => {
      if (grainTimerRef.current !== null) {
        window.clearInterval(grainTimerRef.current);
        grainTimerRef.current = null;
      }
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.stop();
        } catch {
          // Ignore already stopped
        }
        sourceNodeRef.current.disconnect();
        sourceNodeRef.current = null;
      }
      setIsPlaying(false);
    };

    const getCurrentPlayheadSec = (): number => {
      const raw = rawBufferRef.current;
      if (!raw) return 0;
      if (isPlaying && !grainMode && fxNodesRef.current) {
        const st = playStateRef.current;
        const elapsed = (fxNodesRef.current.input.context.currentTime - st.startedAt) * st.rate;
        const span = Math.max(0.05, st.trimEndSec - st.trimStartSec);
        if (st.loop) {
          const offsetWithinTrim = Math.max(0, st.offsetSec - st.trimStartSec);
          return st.trimStartSec + ((offsetWithinTrim + elapsed) % span);
        }
        return Math.min(st.trimEndSec, st.offsetSec + elapsed);
      }
      return playheadRef.current * raw.duration;
    };

    const startPlayback = async (
      overrideStartSec?: number,
      overrides?: {
        loopStartSec?: number;
        endSec?: number;
        rate?: number;
        loop?: boolean;
        reversed?: boolean;
        grainMode?: boolean;
        grainSizeMs?: number;
        grainScatter?: number;
        fx?: CueFxSnapshot;
      }
    ) => {
      const raw = rawBufferRef.current;
      if (!raw) return;
      stopPlayback();
      const { ac, fx } = await ensureFxGraph();
      await ac.resume();

      const effFilterMode = overrides?.fx?.filterMode ?? filterMode;
      const effFilterCutoff = overrides?.fx?.filterCutoff ?? filterCutoff;
      const effFilterQ = overrides?.fx?.filterQ ?? filterQ;
      const effDrive = overrides?.fx?.drive ?? drive;
      const effDelayTimeMs = overrides?.fx?.delayTimeMs ?? delayTimeMs;
      const effDelayFb = overrides?.fx?.delayFeedback ?? delayFeedback;
      const effDelayMix = overrides?.fx?.delayMix ?? delayMix;
      const effReverbMix = overrides?.fx?.reverbMix ?? reverbMix;
      const effRate = overrides?.rate ?? playbackRate;
      const effLoop = overrides?.loop ?? loop;
      const effReversed = overrides?.reversed ?? reversed;
      const effGrainMode = overrides?.grainMode ?? grainMode;
      const effGrainSizeMs = overrides?.grainSizeMs ?? grainSizeMs;
      const effGrainScatter = overrides?.grainScatter ?? grainScatter;

      const now = ac.currentTime;
      fx.filter.type = effFilterMode === 'off' ? 'lowpass' : effFilterMode;
      fx.filter.frequency.setValueAtTime(effFilterMode === 'off' ? 20000 : effFilterCutoff, now);
      fx.filter.Q.setValueAtTime(effFilterMode === 'off' ? 0.7 : effFilterQ, now);
      fx.driveNode.curve = makeDriveCurve(effDrive);
      fx.delay.delayTime.setValueAtTime(effDelayTimeMs / 1000, now);
      fx.delayFb.gain.setValueAtTime(effDelayFb, now);
      fx.delayWet.gain.setValueAtTime(effDelayMix, now);
      fx.reverbWet.gain.setValueAtTime(effReverbMix, now);
      fx.masterOut.gain.setValueAtTime(outputGain, now);

      const buf = effReversed ? revBufferRef.current || raw : raw;
      const effLoopStart =
        overrides?.loopStartSec !== undefined
          ? Math.max(0, Math.min(buf.duration - 0.05, overrides.loopStartSec))
          : Math.max(0, Math.min(buf.duration - 0.05, trimStart * buf.duration));
      const trimStartSec = effLoopStart;
      const baseEndSec =
        overrides?.endSec !== undefined && overrides.endSec > 0.05
          ? overrides.endSec
          : trimEnd * buf.duration;
      const initialPos =
        overrideStartSec !== undefined
          ? Math.max(0, Math.min(buf.duration - 0.04, overrideStartSec))
          : effLoopStart;
      const trimEndSec = Math.max(
        Math.min(buf.duration, Math.max(effLoopStart, initialPos) + 0.05),
        Math.min(buf.duration, baseEndSec)
      );

      if (effGrainMode) {
        setIsPlaying(true);
        const anchor = overrideStartSec !== undefined ? initialPos : trimStartSec;
        const span = Math.max(0.05, trimEndSec - anchor);
        const intervalMs = Math.max(45, Math.round(effGrainSizeMs * 0.55));
        grainTimerRef.current = window.setInterval(() => {
          const gDur = Math.max(0.04, effGrainSizeMs / 1000);
          const gGain = ac.createGain();
          const t0 = ac.currentTime;
          gGain.gain.setValueAtTime(0.0001, t0);
          gGain.gain.linearRampToValueAtTime(0.75, t0 + gDur * 0.35);
          gGain.gain.exponentialRampToValueAtTime(0.0001, t0 + gDur);

          const src = ac.createBufferSource();
          src.buffer = buf;
          src.playbackRate.value = effRate;
          const pos = anchor + Math.random() * Math.max(0, span - gDur * 0.5) * effGrainScatter;
          playheadRef.current = pos / buf.duration;
          src.connect(gGain).connect(fx.deckIn);
          src.start(t0, Math.min(buf.duration - 0.04, pos), gDur);
        }, intervalMs);
        return;
      }

      const src = ac.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = effRate;
      src.loop = effLoop;
      src.loopStart = effLoopStart;
      src.loopEnd = trimEndSec;
      src.connect(fx.deckIn);

      src.onended = () => {
        if (!effLoop && sourceNodeRef.current === src) {
          setIsPlaying(false);
          setCuePlayState((prev) =>
            prev.mode === 'playing' ? { ...prev, mode: 'stopped', pausedSec: 0 } : prev
          );
        }
      };

      const endForSingle = Math.max(initialPos + 0.05, trimEndSec);
      playStateRef.current = {
        startedAt: ac.currentTime,
        offsetSec: initialPos,
        trimStartSec: src.loopStart,
        trimEndSec: endForSingle,
        rate: effRate,
        loop: effLoop,
      };
      playheadRef.current = initialPos / buf.duration;

      src.start(0, initialPos, effLoop ? undefined : endForSingle - initialPos);
      sourceNodeRef.current = src;
      setIsPlaying(true);
    };

    useEffect(() => {
      if (sourceNodeRef.current) {
        sourceNodeRef.current.playbackRate.value = playbackRate;
        sourceNodeRef.current.loop = loop;
      }
      playStateRef.current.rate = playbackRate;
      playStateRef.current.loop = loop;
    }, [playbackRate, loop]);

    useEffect(() => {
      if (!duration || !sourceNodeRef.current) return;
      const sSec = Math.max(0, Math.min(duration - 0.05, trimStart * duration));
      const eSec = Math.max(Math.min(duration, sSec + 0.05), Math.min(duration, trimEnd * duration));
      sourceNodeRef.current.loopStart = sSec;
      sourceNodeRef.current.loopEnd = eSec;
      playStateRef.current.trimStartSec = sSec;
      playStateRef.current.trimEndSec = eSec;
    }, [trimStart, trimEnd, duration]);

    const loadAudioBuffer = (buffer: AudioBuffer, label: string) => {
      stopPlayback();
      rawBufferRef.current = buffer;
      const acLike = {
        createBuffer: (ch: number, len: number, sr: number) =>
          new AudioBuffer({ numberOfChannels: ch, length: len, sampleRate: sr }),
      } as unknown as BaseAudioContext;
      revBufferRef.current = reverseBuffer(acLike, buffer);
      setSampleLabel(label);
      setDuration(buffer.duration);
      setTrimStart(0);
      setTrimEnd(1);
      let nextCues = buildAutoCueProfiles(buffer.duration, 0, 1);
      try {
        const saved = localStorage.getItem(`rtd-deck-cues-${label}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          nextCues = migrateCueData(parsed, buffer.duration);
        }
      } catch {}
      suppressCueSyncRef.current = true;
      setCueProfiles(nextCues);
      setActiveCueIdx(0);
      setCuePlayState({ cueIdx: 0, mode: 'stopped', pausedSec: nextCues[0]?.startSec ?? 0 });
      window.setTimeout(() => {
        suppressCueSyncRef.current = false;
      }, 0);
      setErrorMsg('');
      setLoadingMsg('');
      playheadRef.current = 0;
      setPlayheadNorm(0);
    };

    const clearSample = () => {
      stopPlayback();
      rawBufferRef.current = null;
      revBufferRef.current = null;
      setSampleLabel('Empty');
      setDuration(0);
      setTrimStart(0);
      setTrimEnd(1);
      setCueProfiles(Array.from({ length: 8 }, () => createDefaultCueProfile(0, 0)));
      setActiveCueIdx(0);
      setCuePlayState({ cueIdx: 0, mode: 'stopped', pausedSec: 0 });
      setErrorMsg('');
      setLoadingMsg('');
      playheadRef.current = 0;
      setPlayheadNorm(0);
    };

    const captureStreamUrl = async (url: string, label: string, maxSeconds = 12) => {
      captureAbortRef.current?.abort();
      setErrorMsg('');
      setLoadingMsg(`Recording ${maxSeconds}s from "${label}"...`);

      const controller = new AbortController();
      captureAbortRef.current = controller;

      const maxBytes = maxSeconds * 24000;
      let stoppedByCap = false;
      let timedOut = false;

      const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, (maxSeconds + 10) * 1000);

      const chunks: Uint8Array[] = [];
      let total = 0;

      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok || !res.body) {
          throw new Error(`Stream returned HTTP ${res.status}`);
        }
        const reader = res.body.getReader();
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            chunks.push(value);
            total += value.length;
          }
        }
        if (total >= maxBytes) {
          stoppedByCap = true;
          controller.abort();
        }
      } catch (err) {
        const isAbort = (err as Error)?.name === 'AbortError';
        if (!isAbort) {
          window.clearTimeout(timer);
          setLoadingMsg('');
          setErrorMsg(err instanceof Error ? err.message : 'Failed to capture stream');
          return;
        }
        if (timedOut && total < 1024) {
          window.clearTimeout(timer);
          setLoadingMsg('');
          setErrorMsg('Stream capture timed out before audio arrived.');
          return;
        }
        if (!stoppedByCap && !timedOut && captureAbortRef.current !== controller) {
          window.clearTimeout(timer);
          return;
        }
      } finally {
        window.clearTimeout(timer);
      }

      if (total < 1024) {
        setLoadingMsg('');
        setErrorMsg('Captured audio was empty.');
        return;
      }

      try {
        const combined = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          combined.set(c, offset);
          offset += c.length;
        }
        const ac = await ensureAudioContext();
        const decoded = await ac.decodeAudioData(combined.buffer.slice(0));
        loadAudioBuffer(decoded, label);
      } catch {
        setLoadingMsg('');
        setErrorMsg('Could not decode captured audio.');
      }
    };

    useImperativeHandle(ref, () => ({
      captureStreamUrl,
      loadBuffer: loadAudioBuffer,
      attachLiveMediaElement,
      isLiveInputEnabled: () => liveInputFxRef.current,
    }));

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setLoadingMsg(`Decoding ${file.name}...`);
      setErrorMsg('');
      try {
        const ac = await ensureAudioContext();
        const arr = await file.arrayBuffer();
        const decoded = await ac.decodeAudioData(arr);
        loadAudioBuffer(decoded, file.name);
      } catch {
        setLoadingMsg('');
        setErrorMsg('Could not decode audio file.');
      }
    };

    const captureCurrentFxSnapshot = (): CueFxSnapshot => ({
      filterMode,
      filterCutoff,
      filterQ,
      drive,
      delayTimeMs,
      delayFeedback,
      delayMix,
      reverbMix,
      sl2Enabled: sl2Params.enabled,
      sl2PatternId: sl2Params.patternId,
      sl2StepSize: sl2Params.stepSize,
      sl2StepType: sl2Params.stepType,
      sl2FilterMode: sl2Params.filterMode,
      sl2CutoffHz: sl2Params.cutoffHz,
      sl2Resonance: sl2Params.resonance,
      sl2Balance: sl2Params.balance,
    });

    const applyCueProfileState = (cue: CueProfile) => {
      suppressCueSyncRef.current = true;
      if (duration > 0) {
        const sFrac = Math.max(0, Math.min(0.99, cue.startSec / duration));
        const eSec = cue.endSec > cue.startSec + 0.05 ? cue.endSec : duration;
        const eFrac = Math.max(sFrac + 0.01, Math.min(1, eSec / duration));
        setTrimStart(sFrac);
        setTrimEnd(eFrac);
      }
      setPlaybackRate(cue.speed);
      setLoop(cue.loop);
      setReversed(cue.reversed);
      setGrainMode(cue.engine === 'grain');
      setGrainSizeMs(cue.grainSizeMs);
      setGrainScatter(cue.grainScatter);
      setPsParams((prev) => ({
        ...prev,
        enabled: cue.engine === 'stretch',
        freeze: cue.engine === 'stretch' ? cue.freeze : false,
        stretch: cue.stretch,
        windowSize: cue.windowSize,
        spread: cue.spread,
      }));
      // Option B: apply FX snapshot ONLY if fxLock is enabled on this cue
      if (cue.fxLock && cue.fx) {
        const snap = cue.fx;
        setFilterMode(snap.filterMode);
        setFilterCutoff(snap.filterCutoff);
        setFilterQ(snap.filterQ);
        setDrive(snap.drive);
        setDelayTimeMs(snap.delayTimeMs);
        setDelayFeedback(snap.delayFeedback);
        setDelayMix(snap.delayMix);
        setReverbMix(snap.reverbMix);
        const pat = getSl2PatternById(snap.sl2PatternId);
        setSl2Params((prev) => ({
          ...prev,
          enabled: snap.sl2Enabled,
          patternId: snap.sl2PatternId,
          stepSize: snap.sl2StepSize,
          stepType: snap.sl2StepType,
          filterMode: snap.sl2FilterMode,
          cutoffHz: snap.sl2CutoffHz,
          resonance: snap.sl2Resonance,
          balance: snap.sl2Balance,
          ...(pat
            ? {
                type: pat.type,
                stepsCount: pat.stepsCount,
                stepsA: cloneSteps(pat.stepsA),
                stepsB: cloneSteps(pat.stepsB),
                dualMix: pat.dualMix,
                fxMode: pat.fxMode,
              }
            : {}),
        }));
      }
      window.setTimeout(() => {
        suppressCueSyncRef.current = false;
      }, 0);
    };

    const updateActiveCue = (patch: Partial<CueProfile>) => {
      setCueProfiles((prev) => {
        const next = [...prev];
        const cur = next[activeCueIdx];
        if (!cur) return prev;
        next[activeCueIdx] = { ...cur, ...patch };
        return next;
      });
    };

    // Keep the currently active cue profile synced live as user tweaks playback/engine/FX knobs
    useEffect(() => {
      if (suppressCueSyncRef.current || !duration) return;
      const engine: CueEngineMode = psParams.enabled
        ? 'stretch'
        : grainMode
          ? 'grain'
          : 'normal';
      setCueProfiles((prev) => {
        const cur = prev[activeCueIdx];
        if (!cur) return prev;
        const startSec = Number(Math.max(0, Math.min(duration - 0.04, trimStart * duration)).toFixed(2));
        const endSec = Number(Math.max(startSec + 0.05, Math.min(duration, trimEnd * duration)).toFixed(2));
        const nextFx = cur.fxLock ? captureCurrentFxSnapshot() : cur.fx;
        const next: CueProfile = {
          ...cur,
          startSec,
          endSec,
          speed: playbackRate,
          loop,
          reversed,
          engine,
          grainSizeMs,
          grainScatter,
          stretch: psParams.stretch,
          windowSize: psParams.windowSize,
          freeze: psParams.freeze,
          spread: psParams.spread,
          fx: nextFx,
        };
        const out = [...prev];
        out[activeCueIdx] = next;
        return out;
      });
    }, [
      activeCueIdx,
      duration,
      trimStart,
      trimEnd,
      playbackRate,
      loop,
      reversed,
      grainMode,
      grainSizeMs,
      grainScatter,
      psParams,
      filterMode,
      filterCutoff,
      filterQ,
      drive,
      delayTimeMs,
      delayFeedback,
      delayMix,
      reverbMix,
      sl2Params.enabled,
      sl2Params.patternId,
      sl2Params.stepSize,
      sl2Params.stepType,
      sl2Params.filterMode,
      sl2Params.cutoffHz,
      sl2Params.resonance,
      sl2Params.balance,
    ]);

    // 280ms Tap-Toggle (PLAY -> PAUSE -> RESUME) / Hold-Gate (Hold -> release STOP)
    const handleCuePointerDown = (idx: number, e: React.PointerEvent) => {
      if (!duration) return;
      if (e.shiftKey) {
        const curSec = Number(getCurrentPlayheadSec().toFixed(2));
        setCueProfiles((prev) => {
          const next = [...prev];
          const cur = next[idx];
          if (!cur) return prev;
          next[idx] = {
            ...cur,
            startSec: curSec,
            endSec: Math.max(curSec + 0.05, cur.endSec > curSec ? cur.endSec : duration),
          };
          return next;
        });
        setActiveCueIdx(idx);
        cuePressRef.current = {
          cueIdx: idx,
          downAt: performance.now(),
          wasPlayingSame: false,
          shiftKey: true,
          pointerId: e.pointerId,
        };
        return;
      }

      const cue = cueProfiles[idx];
      if (!cue) return;
      const isSamePlaying = isPlaying && cuePlayState.cueIdx === idx && cuePlayState.mode === 'playing';
      const isSamePaused = cuePlayState.cueIdx === idx && cuePlayState.mode === 'paused';

      cuePressRef.current = {
        cueIdx: idx,
        downAt: performance.now(),
        wasPlayingSame: isSamePlaying,
        shiftKey: false,
        pointerId: e.pointerId,
      };
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {}

      if (isSamePlaying) {
        // Stay playing until pointerUp decides tap-to-PAUSE vs hold-to-STOP
        return;
      }

      setActiveCueIdx(idx);
      applyCueProfileState(cue);

      const startAt = isSamePaused
        ? Math.max(cue.startSec, Math.min(duration - 0.04, cuePlayState.pausedSec))
        : Math.max(0, Math.min(duration - 0.04, cue.startSec));
      const endAt = cue.endSec > cue.startSec + 0.05 ? cue.endSec : duration;

      setCuePlayState({ cueIdx: idx, mode: 'playing', pausedSec: startAt });
      void startPlayback(startAt, {
        loopStartSec: cue.startSec,
        endSec: endAt,
        rate: cue.speed,
        loop: cue.loop,
        reversed: cue.reversed,
        grainMode: cue.engine === 'grain',
        grainSizeMs: cue.grainSizeMs,
        grainScatter: cue.grainScatter,
        fx: cue.fxLock ? cue.fx : undefined,
      });
    };

    const handleCuePointerUp = (idx: number, e: React.PointerEvent) => {
      const press = cuePressRef.current;
      if (!press || press.cueIdx !== idx || press.pointerId !== e.pointerId) return;
      cuePressRef.current = null;
      if (press.shiftKey || !duration) return;
      const cue = cueProfiles[idx];
      if (!cue) return;

      const heldMs = performance.now() - press.downAt;
      const endAt = cue.endSec > cue.startSec + 0.05 ? cue.endSec : duration;

      if (heldMs >= CUE_HOLD_MS) {
        // Press & hold -> on release: STOP & reset to cue start
        stopPlayback();
        playheadRef.current = cue.startSec / duration;
        setPlayheadNorm(cue.startSec / duration);
        setCuePlayState({ cueIdx: idx, mode: 'stopped', pausedSec: cue.startSec });
        return;
      }

      if (press.wasPlayingSame) {
        // Quick tap while playing -> PAUSE at current spot until next tap (or end of cue)
        const curSec = getCurrentPlayheadSec();
        stopPlayback();
        if (curSec >= endAt - 0.04) {
          playheadRef.current = cue.startSec / duration;
          setPlayheadNorm(cue.startSec / duration);
          setCuePlayState({ cueIdx: idx, mode: 'stopped', pausedSec: cue.startSec });
        } else {
          playheadRef.current = curSec / duration;
          setPlayheadNorm(curSec / duration);
          setCuePlayState({ cueIdx: idx, mode: 'paused', pausedSec: curSec });
        }
      }
      // Otherwise: quick tap from stopped/paused -> stay PLAYING (latched)
    };

    const handleMarkActiveCue = () => {
      if (!duration) return;
      const curSec = Number(getCurrentPlayheadSec().toFixed(2));
      updateActiveCue({
        startSec: curSec,
        endSec: Math.max(curSec + 0.05, duration),
      });
    };

    const handleDuplicateActiveCue = () => {
      const nextIdx = (activeCueIdx + 1) % 8;
      const src = cueProfiles[activeCueIdx];
      if (!src) return;
      setCueProfiles((prev) => {
        const next = [...prev];
        next[nextIdx] = {
          ...src,
          fx: src.fx ? { ...src.fx } : undefined,
        };
        return next;
      });
      setActiveCueIdx(nextIdx);
      applyCueProfileState(src);
    };

    const handleToggleActiveCueFxLock = () => {
      const cur = cueProfiles[activeCueIdx];
      if (!cur) return;
      const nextLock = !cur.fxLock;
      updateActiveCue({
        fxLock: nextLock,
        fx: nextLock ? captureCurrentFxSnapshot() : undefined,
      });
    };

    const handleAutoSliceTrim = () => {
      if (!duration) return;
      const sliced = buildAutoCueProfiles(duration, trimStart, trimEnd);
      setCueProfiles(sliced);
      setActiveCueIdx(0);
      setCuePlayState({ cueIdx: 0, mode: 'stopped', pausedSec: sliced[0]?.startSec ?? 0 });
    };

    const handleWaveformSeek = (frac: number) => {
      if (!duration) return;
      const f = Math.max(0, Math.min(1, frac));
      playheadRef.current = f;
      setPlayheadNorm(f);
      void startPlayback(Number((f * duration).toFixed(2)));
    };

    const handleExportWav = async () => {
      const raw = rawBufferRef.current;
      if (!raw) return;
      const buf = reversed ? revBufferRef.current || raw : raw;
      const startSec = trimStart * buf.duration;
      const endSec = Math.max(startSec + 0.05, trimEnd * buf.duration);
      const regionDur = (endSec - startSec) / playbackRate;
      const tailSec = reverbMix > 0.05 || delayMix > 0.05 ? 1.5 : 0.1;
      const totalLen = Math.ceil((regionDur + tailSec) * buf.sampleRate);

      const offline = new OfflineAudioContext(2, totalLen, buf.sampleRate);
      const src = offline.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = playbackRate;

      const filter = offline.createBiquadFilter();
      filter.type = filterMode === 'off' ? 'lowpass' : filterMode;
      filter.frequency.value = filterMode === 'off' ? 20000 : filterCutoff;
      filter.Q.value = filterMode === 'off' ? 0.7 : filterQ;

      const driveNode = offline.createWaveShaper();
      driveNode.curve = makeDriveCurve(drive);

      const delay = offline.createDelay(2.0);
      delay.delayTime.value = delayTimeMs / 1000;
      const delayFb = offline.createGain();
      delayFb.gain.value = delayFeedback;
      const delayWet = offline.createGain();
      delayWet.gain.value = delayMix;

      const convolver = offline.createConvolver();
      convolver.buffer = createPlateImpulse(offline);
      const revWet = offline.createGain();
      revWet.gain.value = reverbMix;

      const master = offline.createGain();
      master.gain.value = outputGain;

      src.connect(filter);
      filter.connect(driveNode);
      driveNode.connect(master);
      driveNode.connect(delay);
      delay.connect(delayFb);
      delayFb.connect(delay);
      delay.connect(delayWet);
      delayWet.connect(master);
      driveNode.connect(convolver);
      convolver.connect(revWet);
      revWet.connect(master);
      master.connect(offline.destination);

      src.start(0, startSec, endSec - startSec);
      const rendered = await offline.startRendering();
      const wavBlob = encodeWav(rendered);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(wavBlob);
      a.download = `${sampleLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32)}_fx.wav`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };

    // Draw crisp SamplerUI::sampleView bar waveform + live input meter + bottom SamplerUI::timeline ruler
    useEffect(() => {
      let raf = 0;
      let tick = 0;
      const liveBuf = new Float32Array(256);

      const draw = () => {
        const raw = rawBufferRef.current;
        const buf = reversed ? revBufferRef.current || raw : raw;

        const cs = getComputedStyle(document.documentElement);
        const colBg = cs.getPropertyValue('--bg').trim() || '#f1efe9';
        const colText = cs.getPropertyValue('--text').trim() || '#111111';
        const colDim = cs.getPropertyValue('--dim').trim() || '#6e6a61';
        const colTrack = cs.getPropertyValue('--track').trim() || '#d6d3c9';
        const colAccent = cs.getPropertyValue('--accent').trim() || '#ff5a0a';

        let liveRms = 0;
        const analyser = fxNodesRef.current?.liveAnalyser;
        if (liveInputFxRef.current && analyser) {
          analyser.getFloatTimeDomainData(liveBuf);
          let sumSq = 0;
          for (let i = 0; i < liveBuf.length; i++) sumSq += liveBuf[i] * liveBuf[i];
          liveRms = Math.sqrt(sumSq / liveBuf.length);
          if (!isPlaying && liveRms > 0.0025) {
            liveTurnRef.current = (liveTurnRef.current + 0.0035) % 1;
            playheadRef.current = liveTurnRef.current;
          }
        }

        if (buf && isPlaying && !grainMode && fxNodesRef.current) {
          const st = playStateRef.current;
          const elapsed = (fxNodesRef.current.input.context.currentTime - st.startedAt) * st.rate;
          const span = Math.max(0.05, st.trimEndSec - st.trimStartSec);
          const posSec = st.loop
            ? st.trimStartSec + (((st.offsetSec - st.trimStartSec) + elapsed) % span)
            : Math.min(st.trimEndSec, st.offsetSec + elapsed);
          playheadRef.current = posSec / buf.duration;
        }

        if (tick++ % 3 === 0) {
          setPlayheadNorm((prev) => (Math.abs(prev - playheadRef.current) > 0.002 ? playheadRef.current : prev));
        }

        const drawBars = (canvas: HTMLCanvasElement | null, isTimeline: boolean) => {
          if (!canvas) return;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          const w = canvas.width;
          const h = canvas.height;
          ctx.fillStyle = colBg;
          ctx.fillRect(0, 0, w, h);

          // Real-time live audio bars when Audio Input -> FX is active without a static sample playing
          if (liveInputFxRef.current && (!buf || !isPlaying)) {
            const bins = Math.min(64, Math.floor(w / 7));
            const step = Math.max(1, Math.floor(liveBuf.length / bins));
            const bw = w / bins;
            const cy = h / 2;

            for (let i = 0; i < bins; i++) {
              let peak = 0;
              const base = i * step;
              for (let j = 0; j < step; j++) {
                const a = Math.abs(liveBuf[base + j] || 0);
                if (a > peak) peak = a;
              }
              const barH = Math.max(3, Math.min(1, peak * 3.4) * (h - 16));
              ctx.fillStyle = liveRms > 0.003 ? colAccent : colTrack;
              ctx.fillRect(i * bw, cy - barH / 2, Math.max(2, bw * 0.6), barH);
            }

            ctx.fillStyle = colText;
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.fillText(
              liveRms > 0.003 ? 'LIVE AUDIO IN → FX ACTIVE' : 'LIVE AUDIO IN READY — PLAY VIDEO OR RADIO',
              8,
              14
            );
            return;
          }

          if (!buf) {
            ctx.fillStyle = colDim;
            ctx.font = '700 12px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(
              isTimeline ? 'NO LOOP: GRAB A QUOTE, RADIO CLIP, OR TOGGLE AUDIO IN' : 'NO SAMPLE',
              w / 2,
              h / 2 + 4
            );
            return;
          }

          const rulerH = isTimeline ? 18 : 0;
          const waveY = rulerH;
          const waveH = h - rulerH;
          const cy = waveY + waveH / 2;

          if (isTimeline) {
            ctx.strokeStyle = colTrack;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, rulerH);
            ctx.lineTo(w, rulerH);
            ctx.stroke();

            const stepSec = buf.duration > 20 ? 5 : buf.duration > 8 ? 2 : 1;
            ctx.fillStyle = colDim;
            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            for (let s = 0; s <= buf.duration; s += stepSec) {
              const rx = (s / buf.duration) * w;
              ctx.fillRect(rx, 10, 1, 8);
              if (rx < w - 26) ctx.fillText(`${s}s`, rx + 3, 12);
            }
          }

          // Vertical peak bars like SamplerUI::sampleView
          const bins = Math.max(40, Math.floor(w / 5));
          const ch = buf.getChannelData(0);
          const step = Math.max(1, Math.floor(ch.length / bins));
          const bw = w / bins;

          for (let i = 0; i < bins; i++) {
            let peak = 0;
            const base = i * step;
            for (let j = 0; j < step; j++) {
              const a = Math.abs(ch[base + j] || 0);
              if (a > peak) peak = a;
            }
            const pos = (i + 0.5) / bins;
            const inRange = pos >= trimStart && pos <= trimEnd;
            const barH = Math.max(2, Math.min(1, peak * 1.1) * (waveH - 6));
            ctx.fillStyle = inRange ? colText : colTrack;
            ctx.fillRect(i * bw, cy - barH / 2, Math.max(1.5, bw * 0.58), barH);
          }

          // Trim window markers
          ctx.fillStyle = colText;
          ctx.fillRect(trimStart * w, waveY, 2, waveH);
          ctx.fillRect(Math.max(0, trimEnd * w - 2), waveY, 2, waveH);

          // 8 Orange Cue cut lines
          cuePoints.forEach((sec, idx) => {
            const frac = buf.duration > 0 ? Math.max(0, Math.min(1, sec / buf.duration)) : 0;
            const cx = frac * w;
            const isActive = idx === activeCueIdx;
            ctx.fillStyle = isActive ? colAccent : colDim;
            ctx.fillRect(cx - (isActive ? 1 : 0.5), waveY, isActive ? 2 : 1, waveH);
            if (!isTimeline) {
              ctx.fillStyle = isActive ? colAccent : colDim;
              ctx.font = '700 10px "JetBrains Mono", monospace';
              ctx.textAlign = 'left';
              ctx.fillText(String(idx + 1), Math.min(w - 12, cx + 4), waveY + 11);
            }
          });

          // Live orange playhead bar
          const px = Math.max(0, Math.min(w - 2, playheadRef.current * w));
          ctx.fillStyle = colAccent;
          ctx.fillRect(px - 1, 0, 2.5, h);
        };

        drawBars(waveCanvasRef.current, false);
        drawBars(timelineCanvasRef.current, true);
        raf = requestAnimationFrame(draw);
      };
      raf = requestAnimationFrame(draw);
      return () => cancelAnimationFrame(raf);
    }, [trimStart, trimEnd, reversed, isPlaying, grainMode, cuePoints, activeCueIdx, themeLight, viewMode, liveInputFxEnabled]);

    useEffect(() => {
      if (!duration || !sampleLabel || sampleLabel === 'Empty') return;
      try {
        localStorage.setItem(`rtd-deck-cues-${sampleLabel}`, JSON.stringify(cueProfiles));
      } catch {}
    }, [cueProfiles, duration, sampleLabel]);

    useEffect(() => {
      return () => {
        captureAbortRef.current?.abort();
        stopPlayback();
      };
    }, []);

    const hasSample = duration > 0;
    const currentSec = playheadNorm * duration;

    // Map active DeckPage to 4 RingKnob configurations
    const renderDeckKnobs = () => {
      if (deckPage === 'SAMPLE') {
        return (
          <>
            <RingKnob
              label="SPEED"
              valueLabel={`${playbackRate.toFixed(2)}x`}
              norm={(playbackRate - 0.25) / 1.75}
              onChange={(u) => setPlaybackRate(Number((0.25 + u * 1.75).toFixed(2)))}
            />
            <RingKnob
              label="START"
              valueLabel={`${Math.round(trimStart * 100)}%`}
              norm={trimStart}
              onChange={(u) => setTrimStart(Math.min(u, trimEnd - 0.02))}
            />
            <RingKnob
              label="END"
              valueLabel={`${Math.round(trimEnd * 100)}%`}
              norm={trimEnd}
              onChange={(u) => setTrimEnd(Math.max(u, trimStart + 0.02))}
            />
            <RingKnob
              label="LEVEL"
              valueLabel={`${Math.round(outputGain * 100)}%`}
              norm={outputGain / 1.2}
              onChange={(u) => setOutputGain(Number((u * 1.2).toFixed(2)))}
            />
          </>
        );
      }
      if (deckPage === 'FILTER') {
        const modeIdx = FILTER_MODES.indexOf(filterMode);
        return (
          <>
            <RingKnob
              label="MODE"
              valueLabel={filterMode.toUpperCase()}
              norm={modeIdx / 3}
              step={0.34}
              onChange={(u) => setFilterMode(FILTER_MODES[Math.round(u * 3)] || 'off')}
            />
            <RingKnob
              label="CUTOFF"
              valueLabel={filterCutoff >= 1000 ? `${(filterCutoff / 1000).toFixed(1)}k` : `${filterCutoff}`}
              norm={(filterCutoff - 80) / (12000 - 80)}
              onChange={(u) => setFilterCutoff(Math.round(80 + u * (12000 - 80)))}
            />
            <RingKnob
              label="RESO"
              valueLabel={filterQ.toFixed(1)}
              norm={(filterQ - 0.5) / 13.5}
              onChange={(u) => setFilterQ(Number((0.5 + u * 13.5).toFixed(1)))}
            />
            <RingKnob
              label="DRIVE"
              valueLabel={`${Math.round(drive * 100)}%`}
              norm={drive}
              onChange={(u) => setDrive(Number(u.toFixed(2)))}
            />
          </>
        );
      }
      if (deckPage === 'DELAY') {
        return (
          <>
            <RingKnob
              label="DLY TIME"
              valueLabel={`${delayTimeMs}ms`}
              norm={(delayTimeMs - 40) / 810}
              onChange={(u) => setDelayTimeMs(Math.round(40 + u * 810))}
            />
            <RingKnob
              label="FEEDBK"
              valueLabel={`${Math.round(delayFeedback * 100)}%`}
              norm={delayFeedback / 0.85}
              onChange={(u) => setDelayFeedback(Number((u * 0.85).toFixed(2)))}
            />
            <RingKnob
              label="REV MIX"
              valueLabel={`${Math.round(reverbMix * 100)}%`}
              norm={reverbMix}
              onChange={(u) => setReverbMix(Number(u.toFixed(2)))}
            />
            <RingKnob
              label="DLY MIX"
              valueLabel={`${Math.round(delayMix * 100)}%`}
              norm={delayMix}
              onChange={(u) => setDelayMix(Number(u.toFixed(2)))}
            />
          </>
        );
      }
      if (deckPage === 'GRAIN') {
        return (
          <>
            <RingKnob
              label="CLOUD"
              valueLabel={grainMode ? 'ON' : 'OFF'}
              norm={grainMode ? 1 : 0}
              step={1}
              onChange={(u) => {
                const next = u >= 0.5;
                if (next !== grainMode) {
                  setGrainMode(next);
                  if (isPlaying) stopPlayback();
                }
              }}
            />
            <RingKnob
              label="GRAIN MS"
              valueLabel={`${grainSizeMs}ms`}
              norm={(grainSizeMs - 45) / (420 - 45)}
              onChange={(u) => setGrainSizeMs(Math.round(45 + u * (420 - 45)))}
            />
            <RingKnob
              label="SCATTER"
              valueLabel={`${Math.round(grainScatter * 100)}%`}
              norm={grainScatter}
              onChange={(u) => setGrainScatter(Number(u.toFixed(2)))}
            />
            <RingKnob
              label="REVERSE"
              valueLabel={reversed ? 'REV' : 'FWD'}
              norm={reversed ? 1 : 0}
              step={1}
              onChange={(u) => setReversed(u >= 0.5)}
            />
          </>
        );
      }
      if (deckPage === 'STRETCH') {
        const stretchSteps = [1, 2, 4, 8, 16, 32, 1000];
        const sIdx = Math.max(
          0,
          stretchSteps.findIndex((v) => v >= psParams.stretch)
        );
        const maxSIdx = stretchSteps.length - 1;
        const wIdx = Math.max(0, PS_WINDOWS.indexOf(psParams.windowSize));
        const maxWIdx = PS_WINDOWS.length - 1;
        const curStretch = stretchSteps[sIdx] ?? 4;
        return (
          <>
            <RingKnob
              label="STRETCH"
              valueLabel={curStretch >= 999 ? '∞' : `${curStretch}×`}
              norm={sIdx / maxSIdx}
              step={1 / maxSIdx}
              onChange={(u) =>
                setPsParams((prev) => ({
                  ...prev,
                  enabled: true,
                  stretch: stretchSteps[Math.round(u * maxSIdx)] ?? 4,
                }))
              }
            />
            <RingKnob
              label="WINDOW"
              valueLabel={`${psParams.windowSize}`}
              norm={wIdx / maxWIdx}
              step={1 / maxWIdx}
              onChange={(u) =>
                setPsParams((prev) => ({
                  ...prev,
                  enabled: true,
                  windowSize: PS_WINDOWS[Math.round(u * maxWIdx)] ?? 4096,
                }))
              }
            />
            <RingKnob
              label="FREEZE"
              valueLabel={psParams.freeze ? 'HOLD' : 'OFF'}
              norm={psParams.freeze ? 1 : 0}
              step={1}
              onChange={(u) => {
                const next = u >= 0.5;
                setPsParams((prev) => ({
                  ...prev,
                  enabled: next ? true : prev.enabled,
                  freeze: next,
                }));
              }}
            />
            <RingKnob
              label="SPREAD"
              valueLabel={`${Math.round(psParams.spread * 100)}%`}
              norm={psParams.spread}
              onChange={(u) =>
                setPsParams((prev) => ({
                  ...prev,
                  enabled: true,
                  spread: Number(u.toFixed(2)),
                }))
              }
            />
          </>
        );
      }
      if (deckPage === 'SL-2') {
        const szIdx = Math.max(0, SL2_STEP_SIZES.findIndex((s) => s.id === sl2Params.stepSize));
        const maxSzIdx = Math.max(1, SL2_STEP_SIZES.length - 1);
        const stIdx = Math.max(0, SL2_STEP_TYPES.findIndex((s) => s.id === sl2Params.stepType));
        const maxStIdx = Math.max(1, SL2_STEP_TYPES.length - 1);
        return (
          <>
            <RingKnob
              label="STEP SIZE"
              valueLabel={SL2_STEP_SIZES[szIdx]?.label || '1/16'}
              norm={szIdx / maxSzIdx}
              step={1 / maxSzIdx}
              onChange={(u) =>
                setSl2Params((prev) => ({
                  ...prev,
                  enabled: true,
                  stepSize: SL2_STEP_SIZES[Math.round(u * maxSzIdx)]?.id || '1/16',
                }))
              }
            />
            <RingKnob
              label="STEP TYPE"
              valueLabel={SL2_STEP_TYPES[stIdx]?.label || 'GATE'}
              norm={stIdx / maxStIdx}
              step={1 / maxStIdx}
              onChange={(u) =>
                setSl2Params((prev) => ({
                  ...prev,
                  enabled: true,
                  stepType: SL2_STEP_TYPES[Math.round(u * maxStIdx)]?.id || 'gate',
                }))
              }
            />
            <RingKnob
              label="ATTACK"
              valueLabel={`${Math.round(sl2Params.attack * 100)}%`}
              norm={sl2Params.attack}
              onChange={(u) => setSl2Params((prev) => ({ ...prev, attack: Number(u.toFixed(2)) }))}
            />
            <RingKnob
              label="DUTY"
              valueLabel={`${Math.round(sl2Params.duty * 100)}%`}
              norm={(sl2Params.duty - 0.12) / 0.88}
              onChange={(u) =>
                setSl2Params((prev) => ({ ...prev, duty: Number((0.12 + u * 0.88).toFixed(2)) }))
              }
            />
          </>
        );
      }
      if (deckPage === 'SL-FLT') {
        const fmIdx = Math.max(0, SL2_FILTER_MODES.findIndex((m) => m.id === sl2Params.filterMode));
        const maxFmIdx = Math.max(1, SL2_FILTER_MODES.length - 1);
        const minHz = 180;
        const maxHz = 6000;
        const cutNorm = Math.max(
          0,
          Math.min(1, Math.log(Math.max(minHz, sl2Params.cutoffHz) / minHz) / Math.log(maxHz / minHz))
        );
        return (
          <>
            <RingKnob
              label="FLT MODE"
              valueLabel={SL2_FILTER_MODES[fmIdx]?.label || 'OFF'}
              norm={fmIdx / maxFmIdx}
              step={1 / maxFmIdx}
              onChange={(u) =>
                setSl2Params((prev) => ({
                  ...prev,
                  enabled: true,
                  filterMode: SL2_FILTER_MODES[Math.round(u * maxFmIdx)]?.id || 'off',
                }))
              }
            />
            <RingKnob
              label="CUTOFF"
              valueLabel={
                sl2Params.cutoffHz >= 1000
                  ? `${(sl2Params.cutoffHz / 1000).toFixed(1)}kHz`
                  : `${Math.round(sl2Params.cutoffHz)}Hz`
              }
              norm={cutNorm}
              onChange={(u) => {
                const hz = Math.round(minHz * Math.pow(maxHz / minHz, u));
                setSl2Params((prev) => ({
                  ...prev,
                  enabled: true,
                  filterMode: prev.filterMode === 'off' ? 'lp' : prev.filterMode,
                  cutoffHz: hz,
                }));
              }}
            />
            <RingKnob
              label="RESO"
              valueLabel={`${Math.round(sl2Params.resonance * 100)}%`}
              norm={sl2Params.resonance / 0.95}
              onChange={(u) =>
                setSl2Params((prev) => ({
                  ...prev,
                  enabled: true,
                  filterMode: prev.filterMode === 'off' ? 'lp' : prev.filterMode,
                  resonance: Number((u * 0.95).toFixed(2)),
                }))
              }
            />
            <RingKnob
              label="FLT ENV"
              valueLabel={`${Math.round(sl2Params.filterEnv * 100)}%`}
              norm={sl2Params.filterEnv}
              onChange={(u) =>
                setSl2Params((prev) => ({
                  ...prev,
                  enabled: true,
                  filterMode: prev.filterMode === 'off' ? 'lp' : prev.filterMode,
                  filterEnv: Number(u.toFixed(2)),
                }))
              }
            />
          </>
        );
      }
      const activeCue = cueProfiles[activeCueIdx] ?? createDefaultCueProfile(0, duration);
      return (
        <>
          <RingKnob
            label="CUE PAD"
            valueLabel={`C${activeCueIdx + 1}`}
            norm={activeCueIdx / 7}
            step={1 / 7}
            onChange={(u) => {
              const nextIdx = Math.round(u * 7);
              setActiveCueIdx(nextIdx);
              const target = cueProfiles[nextIdx];
              if (target) applyCueProfileState(target);
            }}
          />
          <RingKnob
            label="START"
            valueLabel={`${activeCue.startSec.toFixed(1)}s`}
            norm={duration > 0 ? activeCue.startSec / duration : 0}
            onChange={(u) => {
              if (!duration) return;
              const endLim = Math.max(0.05, (activeCue.endSec || duration) - 0.05);
              const sec = Number(Math.min(endLim, u * duration).toFixed(2));
              setTrimStart(sec / duration);
            }}
          />
          <RingKnob
            label="END"
            valueLabel={`${(activeCue.endSec || duration).toFixed(1)}s`}
            norm={duration > 0 ? (activeCue.endSec || duration) / duration : 1}
            onChange={(u) => {
              if (!duration) return;
              const minEnd = Math.min(duration, activeCue.startSec + 0.05);
              const sec = Number(Math.max(minEnd, u * duration).toFixed(2));
              setTrimEnd(sec / duration);
            }}
          />
          <RingKnob
            label="SPEED"
            valueLabel={`${activeCue.speed.toFixed(2)}×`}
            norm={(activeCue.speed - 0.25) / 1.75}
            onChange={(u) => setPlaybackRate(Number((0.25 + u * 1.75).toFixed(2)))}
          />
        </>
      );
    };

    return (
      <section
        id="web-editor"
        className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-4 sm:p-6 flex flex-col gap-5"
      >
        {viewMode === 'deck' ? (
          /* ===================== CASSETTE DECK VIEW (SamplerUI::deck) ===================== */
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* LEFT ZONE: Track/Cue Number + Sample Title + Cassette Loop + 4 Transport Icons */}
              <div className="lg:col-span-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-baseline gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveCueIdx((i) => (i + 1) % 8)}
                      title="Cycle active cue slot (1–8)"
                      className="font-display text-3xl font-bold text-[var(--accent)] leading-none cursor-pointer hover:opacity-80 shrink-0"
                    >
                      {activeCueIdx + 1}
                    </button>
                    <button
                      type="button"
                      onClick={onJumpToArchive}
                      title="Browse Quote Sources"
                      className="font-display text-2xl sm:text-[28px] font-bold text-[var(--text)] leading-none tracking-tight truncate text-left cursor-pointer hover:text-[var(--accent)]"
                    >
                      {sampleLabel}
                    </button>
                  </div>
                  <div
                    className={`mt-2 text-xs font-mono-num font-bold ${
                      errorMsg
                        ? 'text-[var(--bad)]'
                        : loadingMsg || liveInputFxEnabled
                        ? 'text-[var(--accent)]'
                        : 'text-[var(--dim)]'
                    }`}
                  >
                    {loadingMsg ||
                      errorMsg ||
                      (liveInputFxEnabled
                        ? `LIVE FX IN (${liveRouteFilter.toUpperCase()}) · ${
                            liveRouteFilter === 'radio'
                              ? liveRadioLabel || 'Talk Radio'
                              : liveRouteFilter === 'video'
                              ? liveVideoLabel || 'Video Player'
                              : [liveVideoLabel, liveRadioLabel].filter(Boolean).join(' + ') || 'Video & Radio'
                          }`
                        : hasSample
                        ? `${formatClock(currentSec)} / ${formatClock(duration)}`
                        : 'No sample')}
                  </div>
                </div>

                {/* Animated Closed Tape Loop over Two Wheels */}
                <div className="flex items-center justify-center py-1">
                  <CassetteTapeLoop
                    progress={playheadNorm}
                    hasSample={hasSample || liveInputFxEnabled}
                    isPlaying={isPlaying || liveInputFxEnabled}
                    isRecording={Boolean(loadingMsg) || liveInputFxEnabled}
                    onScrub={(normPos) => handleWaveformSeek(normPos)}
                  />
                </div>

                {/* Real-Time Audio Input -> FX Toggle Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--outline)] bg-[var(--surface)] rounded-[2px] px-2.5 py-2">
                  <button
                    type="button"
                    onClick={() => void toggleLiveInputFx()}
                    aria-pressed={liveInputFxEnabled}
                    title="Send live signal from Video Player & Radio straight into Tape Deck FX in real time"
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap transition-colors ${
                      liveInputFxEnabled
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5" />
                    {liveInputFxEnabled ? 'Audio Input → FX: ON' : 'Audio Input → FX: OFF'}
                  </button>

                  <div className="flex items-center gap-1" role="group" aria-label="Live input source filter">
                    {(['all', 'video', 'radio'] as LiveRouteFilter[]).map((srcMode) => (
                      <button
                        key={srcMode}
                        type="button"
                        onClick={() => setLiveRouteFilter(srcMode)}
                        className={`px-2 py-1 text-[10px] font-mono-num font-bold uppercase rounded-[2px] border cursor-pointer whitespace-nowrap ${
                          liveRouteFilter === srcMode
                            ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                            : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        {srcMode}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 4 Minimalist Geometric Transport Icons with Active Orange Underline */}
                <div className="flex items-center justify-between max-w-[300px] pt-1">
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={() => void startPlayback()}
                    aria-label="Play"
                    title="Play sample"
                    className="flex flex-col items-center gap-1.5 w-14 py-1 cursor-pointer disabled:opacity-35"
                  >
                    <Play
                      className={`w-5 h-5 fill-current ${
                        isPlaying ? 'text-[var(--accent)]' : 'text-[var(--text)]'
                      }`}
                    />
                    <span
                      className={`h-[3px] w-6 ${isPlaying ? 'bg-[var(--accent)]' : 'bg-transparent'}`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={stopPlayback}
                    aria-label="Stop"
                    title="Stop playback"
                    className="flex flex-col items-center gap-1.5 w-14 py-1 cursor-pointer"
                  >
                    <Square className="w-5 h-5 fill-current text-[var(--text)]" />
                    <span className="h-[3px] w-6 bg-transparent" />
                  </button>

                  <button
                    type="button"
                    onClick={onJumpToMic}
                    aria-label="Record input"
                    title="Record from USB / Microphone"
                    className="flex flex-col items-center gap-1.5 w-14 py-1 cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-full bg-[var(--accent)] inline-block" />
                    <span
                      className={`h-[3px] w-6 ${loadingMsg ? 'bg-[var(--accent)]' : 'bg-transparent'}`}
                    />
                  </button>

                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={clearSample}
                    aria-label="Clear sample"
                    title="Clear current sample"
                    className="flex flex-col items-center gap-1.5 w-14 py-1 cursor-pointer disabled:opacity-35"
                  >
                    <X className="w-6 h-6 stroke-[3] text-[var(--text)]" />
                    <span className="h-[3px] w-6 bg-transparent" />
                  </button>
                </div>
              </div>

              {/* MIDDLE TOOLS COLUMN: Theme Switch, Mic, Disk/Archive, Deck/Edit */}
              <div className="lg:col-span-1 flex lg:flex-col items-center justify-around py-1 border-y lg:border-y-0 lg:border-x border-[var(--track)]">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  title={themeLight ? 'Switch to Pitch Black Dark Mode' : 'Switch to Warm Paper Light Mode'}
                  aria-label="Toggle Light/Dark Theme"
                  className="p-2.5 cursor-pointer hover:opacity-75"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" className="text-[var(--text)]">
                    <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
                    <path d="M12 2.5 A9.5 9.5 0 0 1 12 21.5 Z" fill="currentColor" />
                  </svg>
                </button>

                <button
                  type="button"
                  onClick={onJumpToMic}
                  title="Jump to USB / Microphone Audio Input"
                  aria-label="Microphone Input"
                  className="p-2.5 text-[var(--text)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <Mic className="w-5 h-5" />
                </button>

                <label
                  title="Load local WAV/MP3 audio file"
                  aria-label="Load File from Disk"
                  className="p-2.5 text-[var(--text)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <FolderOpen className="w-5 h-5" />
                  <input type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" />
                </label>

                <button
                  type="button"
                  onClick={() => setViewMode('edit')}
                  title="Open Full 3-Pane Edit & Export View"
                  aria-label="Switch to Edit View"
                  className="p-2.5 text-[var(--text)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <SlidersHorizontal className="w-5 h-5" />
                </button>
              </div>

              {/* RIGHT ZONE: Waveform + Orange Page Name & Notches + 4 Vector Ring Knobs */}
              <div className="lg:col-span-6 flex flex-col justify-between gap-4">
                {/* Crisp Bar Waveform */}
                <div className="border border-[var(--track)] rounded-[2px] overflow-hidden bg-[var(--bg)]">
                  <canvas
                    ref={waveCanvasRef}
                    width={640}
                    height={118}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      handleWaveformSeek((e.clientX - r.left) / r.width);
                    }}
                    title="Click waveform to audition from that spot"
                    className="w-full h-[118px] block cursor-crosshair"
                  />
                </div>

                {/* FX Anchor: Page Title + Clickable FX Selector Bars + 4 Ring Knobs + SL-2 Slicer Strip */}
                <div id="deck-fx" className="scroll-mt-28 flex flex-col gap-3">
                  {/* Page Title + Clickable Horizontal Page Notches */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-base font-bold tracking-wide text-[var(--accent)] whitespace-nowrap">
                      {deckPage}
                    </span>
                    <div className="flex items-center gap-1 sm:gap-1.5" role="tablist" aria-label="Deck knob pages">
                      {DECK_PAGES.map((pg) => {
                        const active = deckPage === pg;
                        return (
                          <button
                            key={pg}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-label={pg}
                            title={`${pg} knobs`}
                            onClick={() => setDeckPage(pg)}
                            className="py-2 px-0.5 cursor-pointer group"
                          >
                            <span
                              className={`block w-5 sm:w-6 h-1.5 transition-colors rounded-[2px] ${
                                active
                                  ? 'bg-[var(--accent)]'
                                  : 'bg-[var(--track)] group-hover:bg-[var(--dim)]'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 4 Authentic Ring Knobs */}
                  <div className="grid grid-cols-4 gap-2 pt-1">{renderDeckKnobs()}</div>

                  {/* Quick PaulStretch / Freeze Toggle Bar + SL-2 Slicer FX Strip */}
                  <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void ensureFxGraph();
                          setPsParams((prev) => ({
                            ...prev,
                            enabled: !prev.enabled,
                            freeze: prev.enabled ? false : prev.freeze,
                          }));
                        }}
                        aria-pressed={psParams.enabled}
                        title="Toggle real-time PaulStretch spectral smear (AEther / fm1-sampler style)"
                        className={`px-2 py-1 text-[10px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
                          psParams.enabled
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                            : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        PAULSTRETCH {psParams.enabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void ensureFxGraph();
                          setPsParams((prev) => ({
                            ...prev,
                            enabled: !prev.freeze ? true : prev.enabled,
                            freeze: !prev.freeze,
                          }));
                        }}
                        aria-pressed={psParams.freeze}
                        title="Freeze current spectral window into an endless ambient drone"
                        className={`px-2 py-1 text-[10px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
                          psParams.freeze
                            ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                            : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        {psParams.freeze ? 'FROZEN' : 'FREEZE'}
                      </button>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono-num text-[var(--dim)]">
                      <span>{psParams.stretch >= 999 ? '∞' : `${psParams.stretch}×`}</span>
                      <span>W:{psParams.windowSize}</span>
                      <button
                        type="button"
                        onClick={() => setDeckPage('STRETCH')}
                        className="text-[var(--accent)] font-bold hover:underline cursor-pointer"
                      >
                        KNOBS
                      </button>
                    </div>
                  </div>

                  {/* SL-2 Slicer FX Strip */}
                  <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-2.5">
                    <Sl2SlicerPanel
                      title="SL-2 SLICER"
                      params={sl2Params}
                      bpm={effectiveBpm}
                      activeStep={sl2ActiveStep}
                      onChange={setSl2Params}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Approved 4-Channel Web Mixer (CH 1 Deck+FX, CH 2 Quotes Dry, CH 3 Radio Dry, CH 4 Synth later) */}
            <WebMixerPanel
              state={mixerState}
              onChange={setMixerState}
              masterGain={outputGain}
              onMasterGainChange={setOutputGain}
              getAnalysers={getMixerAnalysers}
              ch1Badges={[
                ...(psParams.enabled ? ['PS'] : []),
                ...(psParams.freeze ? ['FRZ'] : []),
                ...(sl2Params.enabled ? ['SL-2'] : []),
              ]}
              ch2Label={liveVideoLabel || 'Archive / Quotes'}
              ch3Label={liveRadioLabel || 'Talk Radio'}
            />

            {/* FULL-WIDTH BOTTOM SCRUBBABLE TIMELINE (SamplerUI::timeline) */}
            <div className="border-t border-[var(--track)] pt-3">
              <canvas
                ref={timelineCanvasRef}
                width={1080}
                height={56}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  handleWaveformSeek((e.clientX - r.left) / r.width);
                }}
                title="Scrub loop timeline"
                className="w-full h-14 block cursor-ew-resize"
              />
            </div>

            {/* Upgraded 8-Cue Pads Strip (Per-Cue Profile + Tap-Pause / Hold-Stop + Option B FX Lock) */}
            <div className="flex flex-col gap-2 border-t border-[var(--track)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-[var(--accent)]">C{activeCueIdx + 1}</span>
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={() => setLoop((v) => !v)}
                    aria-pressed={loop}
                    className={`px-1.5 py-0.5 font-bold rounded-[2px] border cursor-pointer disabled:opacity-40 ${
                      loop
                        ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)]'
                    }`}
                  >
                    {loop ? 'LOOP' : 'ONCE'}
                  </button>
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={() => setReversed((v) => !v)}
                    aria-pressed={reversed}
                    className={`px-1.5 py-0.5 font-bold rounded-[2px] border cursor-pointer disabled:opacity-40 ${
                      reversed
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)]'
                    }`}
                  >
                    {reversed ? 'REV' : 'FWD'}
                  </button>
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={() => {
                      const nextMode: CueEngineMode = psParams.enabled
                        ? 'normal'
                        : grainMode
                          ? 'stretch'
                          : 'grain';
                      setGrainMode(nextMode === 'grain');
                      setPsParams((prev) => ({
                        ...prev,
                        enabled: nextMode === 'stretch',
                        freeze: nextMode === 'stretch' ? prev.freeze : false,
                      }));
                    }}
                    className="px-1.5 py-0.5 font-bold rounded-[2px] border bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-40"
                    title="Cycle playback engine for this cue (Normal / Grain / PaulStretch)"
                  >
                    {psParams.enabled ? 'STRETCH' : grainMode ? 'GRAIN' : 'NORMAL'}
                  </button>
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={handleToggleActiveCueFxLock}
                    aria-pressed={Boolean(cueProfiles[activeCueIdx]?.fxLock)}
                    title="Option B: Lock & recall a custom FX snapshot (Filter/Delay/Rev/SL-2) on this cue"
                    className={`px-1.5 py-0.5 font-bold rounded-[2px] border cursor-pointer disabled:opacity-40 ${
                      cueProfiles[activeCueIdx]?.fxLock
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    FX {cueProfiles[activeCueIdx]?.fxLock ? 'LOCKED' : 'LOCK'}
                  </button>
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={handleDuplicateActiveCue}
                    title="Duplicate active cue onto next pad"
                    className="px-1.5 py-0.5 font-bold rounded-[2px] border bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer disabled:opacity-40"
                  >
                    DUP→
                  </button>
                </div>
                <span className="text-[var(--dim)] hidden sm:inline">
                  Tap: Play/Pause · Hold: Stop · Shift+Click: Mark
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 flex-1 min-w-[260px]">
                  {cueProfiles.map((cue, idx) => {
                    const isActive = idx === activeCueIdx;
                    const isPadPlaying =
                      isPlaying && cuePlayState.cueIdx === idx && cuePlayState.mode === 'playing';
                    const isPadPaused =
                      !isPlaying && cuePlayState.cueIdx === idx && cuePlayState.mode === 'paused';
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={!hasSample}
                        onPointerDown={(e) => handleCuePointerDown(idx, e)}
                        onPointerUp={(e) => handleCuePointerUp(idx, e)}
                        onPointerCancel={(e) => handleCuePointerUp(idx, e)}
                        title={`Cue ${idx + 1}: ${cue.startSec.toFixed(2)}s–${(cue.endSec || duration).toFixed(2)}s @ ${cue.speed.toFixed(2)}× (Tap play/pause, hold stop)`}
                        className={`px-2 py-1.5 rounded-[2px] border text-left transition-colors cursor-pointer select-none touch-none disabled:opacity-40 ${
                          isPadPlaying
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                            : isPadPaused
                              ? 'bg-[var(--raised)] border-[var(--accent)] border-dashed text-[var(--text)]'
                              : isActive
                                ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--text)]'
                                : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono-num font-bold">
                          <span className={isPadPlaying ? 'text-[var(--on-accent)]' : 'text-[var(--accent)]'}>
                            C{idx + 1}
                          </span>
                          <span className={isPadPlaying ? 'text-[var(--on-accent)]/90' : 'text-[var(--dim)]'}>
                            {isPadPlaying ? '▶' : isPadPaused ? '⏸' : hasSample ? `${cue.startSec.toFixed(1)}s` : '--'}
                          </span>
                        </div>
                        <div
                          className={`font-mono-num text-[9px] font-bold mt-0.5 truncate ${
                            isPadPlaying ? 'text-[var(--on-accent)]' : 'text-[var(--dim)]'
                          }`}
                        >
                          {hasSample ? formatCueCompactMeta(cue) : 'IDLE'}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={handleAutoSliceTrim}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Scissors className="w-3.5 h-3.5 text-[var(--accent)]" />
                    Slice 8
                  </button>
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={() => void handleExportWav()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export WAV
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* ===================== 3-PANE EDIT VIEW (SamplerUI::frame editor_) ===================== */
          <div className="flex flex-col gap-4">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--outline)] bg-[var(--surface)] -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-3">
              <div className="flex flex-wrap items-center gap-2">
                {!isPlaying ? (
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={() => void startPlayback()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--raised)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" /> Play
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopPlayback}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] cursor-pointer whitespace-nowrap"
                  >
                    <Pause className="w-3.5 h-3.5 fill-current" /> Stop
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void toggleLiveInputFx()}
                  aria-pressed={liveInputFxEnabled}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                    liveInputFxEnabled
                      ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                      : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  {liveInputFxEnabled ? `Live FX: ${liveRouteFilter.toUpperCase()}` : 'Audio Input → FX'}
                </button>

                <button
                  type="button"
                  onClick={() => setViewMode('deck')}
                  className="px-3.5 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 cursor-pointer whitespace-nowrap"
                >
                  DECK
                </button>

                <button
                  type="button"
                  disabled={!hasSample}
                  onClick={() => void handleExportWav()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" /> Export WAV
                </button>

                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" /> Load
                  <input type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" />
                </label>
              </div>

              <span className="text-xs font-mono-num text-[var(--dim)] truncate max-w-md">
                {loadingMsg || errorMsg || `${sampleLabel}${hasSample ? ` · ${duration.toFixed(2)}s` : ''}`}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left 8-Slot Cue Pad List (like SamplerUI::trackList) */}
              <div className="lg:col-span-3 flex flex-col gap-1.5">
                {cueProfiles.map((cue, i) => {
                  const sel = i === activeCueIdx;
                  const isPadPlaying =
                    isPlaying && cuePlayState.cueIdx === i && cuePlayState.mode === 'playing';
                  const isPadPaused =
                    !isPlaying && cuePlayState.cueIdx === i && cuePlayState.mode === 'paused';
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={!hasSample}
                      onPointerDown={(e) => handleCuePointerDown(i, e)}
                      onPointerUp={(e) => handleCuePointerUp(i, e)}
                      onPointerCancel={(e) => handleCuePointerUp(i, e)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-[2px] border text-left cursor-pointer select-none touch-none disabled:opacity-40 ${
                        isPadPlaying
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                          : isPadPaused
                            ? 'bg-[var(--raised)] border-[var(--accent)] border-dashed'
                            : sel
                              ? 'bg-[var(--raised)] border-[var(--accent)]'
                              : 'bg-[var(--surface)] border-[var(--outline)] hover:border-[var(--accent)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`font-display text-base font-bold ${
                            isPadPlaying ? 'text-[var(--on-accent)]' : sel ? 'text-[var(--accent)]' : 'text-[var(--text)]'
                          }`}
                        >
                          {i + 1}
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className={`text-xs font-bold ${isPadPlaying ? 'text-[var(--on-accent)]' : 'text-[var(--text)]'}`}>
                            CUE PAD {i + 1}
                          </span>
                          <span className={`text-[9px] font-mono-num ${isPadPlaying ? 'text-[var(--on-accent)]/90' : 'text-[var(--dim)]'}`}>
                            {hasSample ? formatCueCompactMeta(cue) : '--'}
                          </span>
                        </div>
                      </div>
                      <span className={`text-xs font-mono-num ${isPadPlaying ? 'text-[var(--on-accent)]' : 'text-[var(--dim)]'}`}>
                        {isPadPlaying ? '▶' : isPadPaused ? '⏸' : hasSample ? `${cue.startSec.toFixed(2)}s` : '--.--'}
                      </span>
                    </button>
                  );
                })}
                <div className="flex gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={handleMarkActiveCue}
                    className="flex-1 py-1.5 text-[11px] font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 cursor-pointer"
                  >
                    Mark C{activeCueIdx + 1}
                  </button>
                  <button
                    type="button"
                    disabled={!hasSample}
                    onClick={handleAutoSliceTrim}
                    className="flex-1 py-1.5 text-[11px] font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-40 cursor-pointer"
                  >
                    Slice 8
                  </button>
                </div>
              </div>

              {/* Center Sample Waveform + Engine Modes + Trim */}
              <div className="lg:col-span-5 flex flex-col gap-3">
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLoop((v) => !v)}
                    className={`py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer ${
                      loop
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)]'
                    }`}
                  >
                    <Repeat className="w-3.5 h-3.5 inline mr-1" /> Loop
                  </button>
                  <button
                    type="button"
                    onClick={() => setReversed((v) => !v)}
                    className={`py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer ${
                      reversed
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)]'
                    }`}
                  >
                    <RotateCcw className="w-3.5 h-3.5 inline mr-1" /> Reverse
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGrainMode((v) => !v);
                      if (isPlaying) stopPlayback();
                    }}
                    className={`py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer ${
                      grainMode
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)]'
                    }`}
                  >
                    Granular
                  </button>
                </div>

                <div className="border border-[var(--outline)] rounded-[2px] overflow-hidden bg-[var(--bg)]">
                  <canvas
                    ref={waveCanvasRef}
                    width={640}
                    height={145}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      handleWaveformSeek((e.clientX - r.left) / r.width);
                    }}
                    className="w-full h-[145px] block cursor-crosshair"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-3">
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>START</span>
                      <span className="text-[var(--text)] font-bold">{(trimStart * duration).toFixed(2)}s</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, trimEnd - 0.02)}
                      step={0.005}
                      value={trimStart}
                      onChange={(e) => setTrimStart(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>END</span>
                      <span className="text-[var(--text)] font-bold">{(trimEnd * duration).toFixed(2)}s</span>
                    </span>
                    <input
                      type="range"
                      min={Math.min(1, trimStart + 0.02)}
                      max={1}
                      step={0.005}
                      value={trimEnd}
                      onChange={(e) => setTrimEnd(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>SPEED</span>
                      <span className="text-[var(--text)] font-bold">{playbackRate.toFixed(2)}×</span>
                    </span>
                    <input
                      type="range"
                      min={0.25}
                      max={2.0}
                      step={0.01}
                      value={playbackRate}
                      onChange={(e) => setPlaybackRate(Number(e.target.value))}
                    />
                  </label>
                </div>
              </div>

              {/* Right FX Parameter Panel (like SamplerUI::pagePanel) */}
              <div className="lg:col-span-4 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-3.5 flex flex-col gap-3 text-xs">
                <div className="flex items-center justify-between border-b border-[var(--outline)] pb-2">
                  <span className="font-bold text-[var(--accent)]">FILTER · DELAY · REVERB</span>
                  <div className="flex items-center gap-1">
                    {FILTER_MODES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setFilterMode(m)}
                        className={`px-2 py-0.5 rounded-[2px] text-[10px] font-bold uppercase cursor-pointer ${
                          filterMode === m
                            ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                            : 'text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        {m === 'lowpass' ? 'LP' : m === 'highpass' ? 'HP' : m === 'bandpass' ? 'BP' : 'OFF'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>CUTOFF</span>
                      <span className="text-[var(--text)] font-bold">{filterCutoff} Hz</span>
                    </span>
                    <input
                      type="range"
                      min={80}
                      max={12000}
                      step={20}
                      value={filterCutoff}
                      onChange={(e) => setFilterCutoff(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>DRIVE</span>
                      <span className="text-[var(--text)] font-bold">{Math.round(drive * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={drive}
                      onChange={(e) => setDrive(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>DELAY MS</span>
                      <span className="text-[var(--text)] font-bold">{delayTimeMs} ms</span>
                    </span>
                    <input
                      type="range"
                      min={40}
                      max={850}
                      step={10}
                      value={delayTimeMs}
                      onChange={(e) => setDelayTimeMs(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>DELAY MIX</span>
                      <span className="text-[var(--text)] font-bold">{Math.round(delayMix * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={delayMix}
                      onChange={(e) => setDelayMix(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>FEEDBACK</span>
                      <span className="text-[var(--text)] font-bold">{Math.round(delayFeedback * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.01}
                      value={delayFeedback}
                      onChange={(e) => setDelayFeedback(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>REVERB MIX</span>
                      <span className="text-[var(--text)] font-bold">{Math.round(reverbMix * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={reverbMix}
                      onChange={(e) => setReverbMix(Number(e.target.value))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>SL-2 ATTACK</span>
                      <span className="text-[var(--text)] font-bold">
                        {Math.round(sl2Params.attack * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={sl2Params.attack}
                      onChange={(e) =>
                        setSl2Params((prev) => ({ ...prev, attack: Number(e.target.value) }))
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[var(--dim)]">
                    <span className="flex justify-between font-mono-num">
                      <span>SL-2 BALANCE</span>
                      <span className="text-[var(--text)] font-bold">
                        {Math.round(sl2Params.balance * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={sl2Params.balance}
                      onChange={(e) =>
                        setSl2Params((prev) => ({ ...prev, balance: Number(e.target.value) }))
                      }
                    />
                  </label>
                </div>

                <div className="border-t border-[var(--outline)] pt-2.5">
                  <Sl2SlicerPanel
                    title="SL-2 SLICER"
                    params={sl2Params}
                    bpm={effectiveBpm}
                    activeStep={sl2ActiveStep}
                    onChange={setSl2Params}
                    compact
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }
);

WebSampleEditor.displayName = 'WebSampleEditor';
