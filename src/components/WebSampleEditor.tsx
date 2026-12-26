import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  Headphones,
  Mic,
  Monitor,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Repeat,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Square,
  Upload,
  Volume2,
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
import { getLinkBeatState, type LinkSharedProps } from '../utils/abletonLink';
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
import {
  clearLocalDeckSample,
  loadLocalDeckSample,
  loadLocalYoutubeDeck,
  saveLocalDeckSample,
  saveLocalYoutubeDeck,
} from '../utils/localDeckStore';

export type LiveMediaSourceKind = 'video' | 'radio';
export type LiveRecMode = 'mix' | 'tab' | null;

export interface LiveRecStatus {
  mode: LiveRecMode;
  elapsedSec: number;
  error: string;
  getAnalyser: () => AnalyserNode | null;
}

export interface DeckCuePlacement {
  startSec: number;
  endSec?: number;
  label?: string;
}

export interface WebSampleEditorHandle {
  captureStreamUrl: (
    url: string,
    label: string,
    maxSeconds?: number,
    customCues?: DeckCuePlacement[]
  ) => Promise<void>;
  captureMultipleClipsToDeck: (
    clips: Array<{ url: string; label?: string }>,
    deckLabel: string
  ) => Promise<void>;
  loadBuffer: (buffer: AudioBuffer, label: string, customCues?: DeckCuePlacement[]) => void;
  loadYoutubeCues: (videoId: string, title: string, cues: number[]) => void;
  attachLiveMediaElement: (el: HTMLMediaElement | null, kind: LiveMediaSourceKind, label: string) => Promise<void>;
  startMixRecord: () => Promise<void>;
  startTabRecord: () => Promise<void>;
  stopLiveRecord: () => void;
  togglePassMic: (deviceId?: string) => Promise<void>;
}

interface WebSampleEditorProps extends Partial<LinkSharedProps> {
  ensureAudioContext: () => Promise<AudioContext>;
  audioContext: AudioContext | null;
  themeLight: boolean;
  onToggleTheme: () => void;
  onJumpToMic: () => void;
  onJumpToArchive: () => void;
  onLiveRecStatusChange?: (status: LiveRecStatus) => void;
  inputDevices?: MediaDeviceInfo[];
  outputDevices?: MediaDeviceInfo[];
  selectedInputId?: string;
  onSelectedInputChange?: (deviceId: string) => void;
  outputDeviceId?: string;
  onOutputDeviceChange?: (deviceId: string) => void;
  outputDeviceError?: string;
  supportsOutputRouting?: boolean;
  onRefreshDevices?: () => void;
  onUnlockDevices?: () => void;
}

type FilterMode = 'off' | 'lowpass' | 'highpass' | 'bandpass';
type DeckPage =
  | 'SAMPLE'
  | 'FILTER'
  | 'DELAY'
  | 'GRAIN'
  | 'GLITCH'
  | 'STRETCH'
  | 'SL-2'
  | 'SL-FLT'
  | 'CUES';

const DECK_PAGES: DeckPage[] = [
  'SAMPLE',
  'FILTER',
  'DELAY',
  'GRAIN',
  'GLITCH',
  'STRETCH',
  'SL-2',
  'SL-FLT',
  'CUES',
];

type GlitchMode = 'stutter' | 'reverse' | 'crush' | 'chaos';
type GlitchRate = '1/4' | '1/8' | '1/8T' | '1/16' | '1/16T' | '1/32' | '1/64';

const GLITCH_RATES: GlitchRate[] = ['1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32', '1/64'];
const GLITCH_MODES: { id: GlitchMode; label: string }[] = [
  { id: 'stutter', label: 'STUTTER' },
  { id: 'reverse', label: 'REV' },
  { id: 'crush', label: 'CRUSH' },
  { id: 'chaos', label: 'CHAOS' },
];

interface GlitchParams {
  enabled: boolean;
  hold: boolean;
  mode: GlitchMode;
  rate: GlitchRate;
  mix: number; // 0..1 dry/wet
  chaos: number; // 0..1 probability / event frequency
  grit: number; // 0..1 bitcrush / SR decimation / pitch wobble depth
}

const DEFAULT_GLITCH: GlitchParams = {
  enabled: false,
  hold: false,
  mode: 'stutter',
  rate: '1/16',
  mix: 0.75,
  chaos: 0.45,
  grit: 0.25,
};
const FILTER_MODES: FilterMode[] = ['off', 'lowpass', 'highpass', 'bandpass'];
const PS_WINDOWS = [1024, 2048, 4096, 8192] as const;

type GrainSyncDiv = 'free' | '1/2' | '1/4' | '1/4T' | '1/8' | '1/8T' | '1/16' | '1/16T' | '1/32';
const GRAIN_SYNC_OPTIONS: { id: GrainSyncDiv; label: string; beatsPerGrain: number }[] = [
  { id: 'free', label: 'FREE', beatsPerGrain: 0 },
  { id: '1/2', label: '1/2', beatsPerGrain: 2 },
  { id: '1/4', label: '1/4', beatsPerGrain: 1 },
  { id: '1/4T', label: '1/4T', beatsPerGrain: 2 / 3 },
  { id: '1/8', label: '1/8', beatsPerGrain: 0.5 },
  { id: '1/8T', label: '1/8T', beatsPerGrain: 1 / 3 },
  { id: '1/16', label: '1/16', beatsPerGrain: 0.25 },
  { id: '1/16T', label: '1/16T', beatsPerGrain: 1 / 6 },
  { id: '1/32', label: '1/32', beatsPerGrain: 0.125 },
];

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
      onLiveRecStatusChange,
      inputDevices = [],
      outputDevices = [],
      selectedInputId = '',
      onSelectedInputChange,
      outputDeviceId = '',
      onOutputDeviceChange,
      outputDeviceError = '',
      supportsOutputRouting = false,
      onRefreshDevices,
      onUnlockDevices,
      linkEnabled = true,
      linkBpm = 120,
      linkBeatEpoch = 0,
    },
    ref
  ) => {
    const selectedInputIdRef = useRef(selectedInputId);
    selectedInputIdRef.current = selectedInputId;
    const [viewMode, setViewMode] = useState<'deck' | 'edit'>('deck');
    const [deckPage, setDeckPage] = useState<DeckPage>('SAMPLE');

    const [sampleLabel, setSampleLabel] = useState('Empty');
    const [loadingMsg, setLoadingMsg] = useState('');
    const [errorMsg, setErrorMsg] = useState('');
    const [duration, setDuration] = useState(0);
    const [liveRecMode, setLiveRecMode] = useState<LiveRecMode>(null);
    const [liveRecElapsed, setLiveRecElapsed] = useState(0);
    const [liveRecError, setLiveRecError] = useState('');
    const onLiveRecStatusChangeRef = useRef(onLiveRecStatusChange);
    onLiveRecStatusChangeRef.current = onLiveRecStatusChange;
    const liveRecRef = useRef<{
      mode: LiveRecMode;
      ac: AudioContext | null;
      processor: ScriptProcessorNode | null;
      silentGain: GainNode | null;
      sourceNode: AudioNode | null;
      tabStream: MediaStream | null;
      tabAnalyser: AnalyserNode | null;
      chunksL: Float32Array[];
      chunksR: Float32Array[];
      totalFrames: number;
      startedAt: number;
      finalizing: boolean;
    }>({
      mode: null,
      ac: null,
      processor: null,
      silentGain: null,
      sourceNode: null,
      tabStream: null,
      tabAnalyser: null,
      chunksL: [],
      chunksR: [],
      totalFrames: 0,
      startedAt: 0,
      finalizing: false,
    });
    const liveRecTimerRef = useRef<number | null>(null);
    const [youtubeDeck, setYoutubeDeck] = useState<{
      videoId: string;
      title: string;
      cues: number[];
      startSec: number;
      autoplay: boolean;
      seq: number;
    } | null>(null);
    const [trimStart, setTrimStart] = useState(0);
    const [trimEnd, setTrimEnd] = useState(1);
    const [isPlaying, setIsPlaying] = useState(false);
    const [loop, setLoop] = useState(true);
    const [reversed, setReversed] = useState(false);
    const [playbackRate, setPlaybackRate] = useState(1.0);
    const [grainMode, setGrainMode] = useState(false);
    const [grainSizeMs, setGrainSizeMs] = useState(140);
    const [grainScatter, setGrainScatter] = useState(0.35);
    const [grainSync, setGrainSync] = useState<GrainSyncDiv>('1/8');
    const grainParamsRef = useRef({
      grainSizeMs: 140,
      grainScatter: 0.35,
      grainSync: '1/8' as GrainSyncDiv,
      playbackRate: 1.0,
      reversed: false,
    });
    grainParamsRef.current = { grainSizeMs, grainScatter, grainSync, playbackRate, reversed };

    const [cueProfiles, setCueProfiles] = useState<CueProfile[]>(() =>
      Array.from({ length: 8 }, () => createDefaultCueProfile(0, 0))
    );
    const cuePoints = useMemo(() => cueProfiles.map((c) => c.startSec), [cueProfiles]);
    const cuePointsRef = useRef<number[]>(cuePoints);
    cuePointsRef.current = cuePoints;
    const lastPlayheadPushRef = useRef<number>(0);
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
    const [liveVideoLabel, setLiveVideoLabel] = useState('');
    const [liveRadioLabel, setLiveRadioLabel] = useState('');

    const [sl2Params, setSl2Params] = useState<Sl2Params>(() => createDefaultSl2Params('single-2'));
    const [sl2ActiveStep, setSl2ActiveStep] = useState(-1);
    const [psParams, setPsParams] = useState<PaulStretchParams>(DEFAULT_PAULSTRETCH);
    const [glitchParams, setGlitchParams] = useState<GlitchParams>(DEFAULT_GLITCH);
    const [mixerState, setMixerState] = useState<WebMixerState>(DEFAULT_WEB_MIXER_STATE);
    const mixerStateRef = useRef<WebMixerState>(mixerState);
    mixerStateRef.current = mixerState;

    // Live Passthrough -> FX (routes Video, Radio, Mic/USB, or Desktop Tab directly into fx.input)
    const [passActive, setPassActive] = useState(false);
    const [passMicOn, setPassMicOn] = useState(false);
    const [passTabOn, setPassTabOn] = useState(false);
    const [passGain, setPassGain] = useState(1.0);
    const [passError, setPassError] = useState('');
    const [passLevel, setPassLevel] = useState(0);
    const passMicRef = useRef<{
      stream: MediaStream | null;
      source: MediaStreamAudioSourceNode | null;
      gain: GainNode | null;
    }>({ stream: null, source: null, gain: null });
    const passTabRef = useRef<{
      stream: MediaStream | null;
      source: MediaStreamAudioSourceNode | null;
      gain: GainNode | null;
    }>({ stream: null, source: null, gain: null });
    const passPrevMixerRef = useRef<{
      ch3Send: boolean;
      ch3Mix: number;
      ch4Send: boolean;
      ch4Mix: number;
    } | null>(null);
    const passGainRef = useRef(passGain);
    passGainRef.current = passGain;

    const effectiveBpm = linkEnabled ? linkBpm : 120;

    const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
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
      glitchNode: AudioWorkletNode | null;
      psNode: AudioWorkletNode | null;
      sl2Node: AudioWorkletNode | null;
      sl2FallbackGain: GainNode;
      // 4-CH Mixer: CH 1 FX Return (regular FX + dedicated SL-2), CH 2 Deck Dry, CH 3 Quotes Dry, CH 4 Radio Dry
      ch1DryGain: GainNode;
      ch1Sl2Gain: GainNode;
      ch1Fader: GainNode;
      ch1Analyser: AnalyserNode;
      deckIn: GainNode;
      ch2Fader: GainNode;
      ch2DryGate: GainNode;
      ch2SendGain: GainNode;
      ch2Analyser: AnalyserNode;
      ch3In: GainNode;
      ch3Fader: GainNode;
      ch3DryGate: GainNode;
      ch3SendGain: GainNode;
      ch3Analyser: AnalyserNode;
      ch4In: GainNode;
      ch4Fader: GainNode;
      ch4DryGate: GainNode;
      ch4SendGain: GainNode;
      ch4Analyser: AnalyserNode;
      masterOut: GainNode;
      masterAnalyser: AnalyserNode;
    } | null>(null);
    const sl2WorkletLoadedRef = useRef(false);
    const psWorkletLoadedRef = useRef(false);
    const glitchWorkletLoadedRef = useRef(false);
    const sl2ParamsRef = useRef<Sl2Params>(sl2Params);
    sl2ParamsRef.current = sl2Params;
    const psParamsRef = useRef<PaulStretchParams>(psParams);
    psParamsRef.current = psParams;
    const glitchParamsRef = useRef<GlitchParams>(glitchParams);
    glitchParamsRef.current = glitchParams;
    const effectiveBpmRef = useRef(effectiveBpm);
    effectiveBpmRef.current = effectiveBpm;
    const lastEpochRef = useRef(linkBeatEpoch);
    const lastGlitchEpochRef = useRef(linkBeatEpoch);
    const linkEpochRef = useRef(linkBeatEpoch);
    linkEpochRef.current = linkBeatEpoch;

    const playStateRef = useRef({
      startedAt: 0,
      offsetSec: 0,
      trimStartSec: 0,
      trimEndSec: 0,
      rate: 1,
      loop: true,
      reversed: false,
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

      // CH 1 — FX RETURN (Regular FX + Dedicated SL-2 volume summed into mute/solo gate)
      const ch1DryGain = ac.createGain();
      const ch1Sl2Gain = ac.createGain();
      const ch1Fader = ac.createGain();
      const ch1Analyser = ac.createAnalyser();
      ch1Analyser.fftSize = 128;
      ch1DryGain.connect(ch1Fader);
      ch1Sl2Gain.connect(ch1Fader);
      ch1Fader.connect(ch1Analyser);
      ch1Analyser.connect(masterLimiter);

      // CH 2 — DECK (Dry Tape Deck + → FX send to CH 1)
      const deckIn = ac.createGain();
      const ch2Fader = ac.createGain();
      const ch2DryGate = ac.createGain();
      const ch2SendGain = ac.createGain();
      const ch2Analyser = ac.createAnalyser();
      ch2Analyser.fftSize = 128;
      deckIn.connect(ch2Fader);
      ch2Fader.connect(ch2Analyser);
      ch2Fader.connect(ch2DryGate);
      ch2DryGate.connect(masterLimiter);
      ch2Fader.connect(ch2SendGain);
      ch2SendGain.connect(input);

      // CH 3 — QUOTES (Dry Archive Video/Audio + → FX send to CH 1)
      const ch3In = ac.createGain();
      const ch3Fader = ac.createGain();
      const ch3DryGate = ac.createGain();
      const ch3SendGain = ac.createGain();
      const ch3Analyser = ac.createAnalyser();
      ch3Analyser.fftSize = 128;
      ch3In.connect(ch3Fader);
      ch3Fader.connect(ch3Analyser);
      ch3Fader.connect(ch3DryGate);
      ch3DryGate.connect(masterLimiter);
      ch3Fader.connect(ch3SendGain);
      ch3SendGain.connect(input);

      // CH 4 — RADIO (Dry Talk Radio + → FX send to CH 1)
      const ch4In = ac.createGain();
      const ch4Fader = ac.createGain();
      const ch4DryGate = ac.createGain();
      const ch4SendGain = ac.createGain();
      const ch4Analyser = ac.createAnalyser();
      ch4Analyser.fftSize = 128;
      ch4In.connect(ch4Fader);
      ch4Fader.connect(ch4Analyser);
      ch4Fader.connect(ch4DryGate);
      ch4DryGate.connect(masterLimiter);
      ch4Fader.connect(ch4SendGain);
      ch4SendGain.connect(input);

      // Live Passthrough -> FX bus (feeds Mic/USB & Tab audio directly into fx.input)
      const liveDryThru = ac.createGain();
      liveDryThru.gain.value = 0;
      const liveFxSend = ac.createGain();
      liveFxSend.gain.value = 1;
      liveFxSend.connect(input);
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

      // Load real-time stereo Glitch FX AudioWorklet
      let glitchNode: AudioWorkletNode | null = null;
      try {
        if (!glitchWorkletLoadedRef.current && ac.audioWorklet) {
          await ac.audioWorklet.addModule('/emu/glitch_worklet.js');
          glitchWorkletLoadedRef.current = true;
        }
        if (glitchWorkletLoadedRef.current) {
          glitchNode = new AudioWorkletNode(ac, 'glitch-fx', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
          glitchNode.port.postMessage({
            ...glitchParamsRef.current,
            type: 'glitch',
            bpm: effectiveBpmRef.current,
          });
        }
      } catch {
        glitchNode = null;
      }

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

      // Parallel CH 1 FX Return:
      //   master -> glitchNode -> psNode -> preSl2 -> ch1DryGain (regular FX level) -> ch1Fader
      //   preSl2 -> sl2Node -> ch1Sl2Gain (SL-2 level, gated 0 when disabled) -> ch1Fader
      const postGlitch: AudioNode = glitchNode
        ? (master.connect(glitchNode), glitchNode)
        : master;
      const preSl2: AudioNode = psNode ? (postGlitch.connect(psNode), psNode) : postGlitch;
      preSl2.connect(ch1DryGain);
      if (sl2Node) {
        preSl2.connect(sl2Node);
        sl2Node.connect(ch1Sl2Gain);
      } else {
        preSl2.connect(sl2FallbackGain);
        sl2FallbackGain.connect(ch1Sl2Gain);
      }

      // Apply initial mixer levels & dry/wet routing
      const m = mixerStateRef.current;
      const anySolo = m.ch1.solo || m.ch2.solo || m.ch3.solo || m.ch4.solo;
      const ch1Audible =
        !m.ch1.mute &&
        (!anySolo ||
          m.ch1.solo ||
          (m.ch2.solo && m.ch2.sendToFx && m.ch2.fxMix > 0) ||
          (m.ch3.solo && m.ch3.sendToFx && m.ch3.fxMix > 0) ||
          (m.ch4.solo && m.ch4.sendToFx && m.ch4.fxMix > 0));
      ch1DryGain.gain.value = m.ch1.level;
      ch1Sl2Gain.gain.value = sl2ParamsRef.current.enabled ? m.ch1.sl2Level : 0;
      ch1Fader.gain.value = ch1Audible ? 1 : 0;

      const dryAmt = (ch: WebMixerState['ch2']) => (ch.sendToFx ? 1 - ch.fxMix : 1);
      const wetAmt = (ch: WebMixerState['ch2']) => (ch.sendToFx ? ch.fxMix : 0);

      ch2Fader.gain.value = m.ch2.mute ? 0 : m.ch2.level;
      ch2DryGate.gain.value = !anySolo || m.ch2.solo ? dryAmt(m.ch2) : 0;
      ch2SendGain.gain.value = !anySolo || m.ch2.solo || m.ch1.solo ? wetAmt(m.ch2) : 0;

      ch3Fader.gain.value = m.ch3.mute ? 0 : m.ch3.level;
      ch3DryGate.gain.value = !anySolo || m.ch3.solo ? dryAmt(m.ch3) : 0;
      ch3SendGain.gain.value = !anySolo || m.ch3.solo || m.ch1.solo ? wetAmt(m.ch3) : 0;

      ch4Fader.gain.value = m.ch4.mute ? 0 : m.ch4.level;
      ch4DryGate.gain.value = !anySolo || m.ch4.solo ? dryAmt(m.ch4) : 0;
      ch4SendGain.gain.value = !anySolo || m.ch4.solo || m.ch1.solo ? wetAmt(m.ch4) : 0;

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
        glitchNode,
        psNode,
        sl2Node,
        sl2FallbackGain,
        ch1DryGain,
        ch1Sl2Gain,
        ch1Fader,
        ch1Analyser,
        deckIn,
        ch2Fader,
        ch2DryGate,
        ch2SendGain,
        ch2Analyser,
        ch3In,
        ch3Fader,
        ch3DryGate,
        ch3SendGain,
        ch3Analyser,
        ch4In,
        ch4Fader,
        ch4DryGate,
        ch4SendGain,
        ch4Analyser,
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
          src.connect(kind === 'video' ? fx.ch3In : fx.ch4In);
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

    // Push Glitch FX params & Ableton Link BPM/phase directly to AudioWorklet
    useEffect(() => {
      const epochChanged = lastGlitchEpochRef.current !== linkBeatEpoch;
      lastGlitchEpochRef.current = linkBeatEpoch;
      const node = fxNodesRef.current?.glitchNode;
      if (node) {
        node.port.postMessage({
          ...glitchParams,
          type: 'glitch',
          bpm: effectiveBpm,
          beatReset: epochChanged,
        });
      }
    }, [glitchParams, effectiveBpm, linkBeatEpoch]);

    const getMixerAnalysers = useCallback((): MixerMeters => {
      const fx = fxNodesRef.current;
      return {
        ch1: fx?.ch1Analyser ?? null,
        ch2: fx?.ch2Analyser ?? null,
        ch3: fx?.ch3Analyser ?? null,
        ch4: fx?.ch4Analyser ?? null,
      };
    }, []);

    // Apply 4-CH Mixer gains, dry/wet mix blend, mute & solo in real time
    useEffect(() => {
      const fx = fxNodesRef.current;
      if (!fx) return;
      const now = fx.input.context.currentTime;
      const anySolo =
        mixerState.ch1.solo || mixerState.ch2.solo || mixerState.ch3.solo || mixerState.ch4.solo;
      const ch1Audible =
        !mixerState.ch1.mute &&
        (!anySolo ||
          mixerState.ch1.solo ||
          (mixerState.ch2.solo && mixerState.ch2.sendToFx && mixerState.ch2.fxMix > 0) ||
          (mixerState.ch3.solo && mixerState.ch3.sendToFx && mixerState.ch3.fxMix > 0) ||
          (mixerState.ch4.solo && mixerState.ch4.sendToFx && mixerState.ch4.fxMix > 0));

      fx.ch1DryGain.gain.setTargetAtTime(mixerState.ch1.level, now, 0.015);
      fx.ch1Sl2Gain.gain.setTargetAtTime(
        sl2Params.enabled ? mixerState.ch1.sl2Level : 0,
        now,
        0.015
      );
      fx.ch1Fader.gain.setTargetAtTime(ch1Audible ? 1 : 0, now, 0.015);

      const dryAmt = (ch: WebMixerState['ch2']) => (ch.sendToFx ? 1 - ch.fxMix : 1);
      const wetAmt = (ch: WebMixerState['ch2']) => (ch.sendToFx ? ch.fxMix : 0);

      fx.ch2Fader.gain.setTargetAtTime(mixerState.ch2.mute ? 0 : mixerState.ch2.level, now, 0.015);
      fx.ch2DryGate.gain.setTargetAtTime(
        !anySolo || mixerState.ch2.solo ? dryAmt(mixerState.ch2) : 0,
        now,
        0.015
      );
      fx.ch2SendGain.gain.setTargetAtTime(
        !anySolo || mixerState.ch2.solo || mixerState.ch1.solo ? wetAmt(mixerState.ch2) : 0,
        now,
        0.015
      );

      fx.ch3Fader.gain.setTargetAtTime(mixerState.ch3.mute ? 0 : mixerState.ch3.level, now, 0.015);
      fx.ch3DryGate.gain.setTargetAtTime(
        !anySolo || mixerState.ch3.solo ? dryAmt(mixerState.ch3) : 0,
        now,
        0.015
      );
      fx.ch3SendGain.gain.setTargetAtTime(
        !anySolo || mixerState.ch3.solo || mixerState.ch1.solo ? wetAmt(mixerState.ch3) : 0,
        now,
        0.015
      );

      fx.ch4Fader.gain.setTargetAtTime(mixerState.ch4.mute ? 0 : mixerState.ch4.level, now, 0.015);
      fx.ch4DryGate.gain.setTargetAtTime(
        !anySolo || mixerState.ch4.solo ? dryAmt(mixerState.ch4) : 0,
        now,
        0.015
      );
      fx.ch4SendGain.gain.setTargetAtTime(
        !anySolo || mixerState.ch4.solo || mixerState.ch1.solo ? wetAmt(mixerState.ch4) : 0,
        now,
        0.015
      );
    }, [mixerState, sl2Params.enabled]);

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
        if (st.reversed) {
          if (st.loop) {
            const backOffset = Math.max(0, st.trimEndSec - st.offsetSec);
            return st.trimEndSec - ((backOffset + elapsed) % span);
          }
          return Math.max(st.trimStartSec, st.offsetSec - elapsed);
        }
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

      const dur = raw.duration;
      const fwdStart =
        overrides?.loopStartSec !== undefined
          ? Math.max(0, Math.min(dur - 0.05, overrides.loopStartSec))
          : Math.max(0, Math.min(dur - 0.05, trimStart * dur));
      const baseEndSec =
        overrides?.endSec !== undefined && overrides.endSec > 0.05
          ? overrides.endSec
          : trimEnd * dur;
      const fwdEnd = Math.max(Math.min(dur, fwdStart + 0.05), Math.min(dur, baseEndSec));
      const fwdInitialPos =
        overrideStartSec !== undefined
          ? Math.max(fwdStart, Math.min(fwdEnd - 0.02, overrideStartSec))
          : effReversed
            ? fwdEnd - 0.01
            : fwdStart;

      const buf = effReversed ? revBufferRef.current || raw : raw;

      if (effGrainMode) {
        setIsPlaying(true);
        const span = Math.max(0.05, fwdEnd - fwdStart);
        let lastStepIdx = -1;
        let lastFreeFireMs = 0;

        const fireGrain = () => {
          const live = grainParamsRef.current;
          const activeBuf = live.reversed ? revBufferRef.current || raw : raw;
          const gDur = Math.max(0.04, live.grainSizeMs / 1000);
          const gGain = ac.createGain();
          const t0 = ac.currentTime;
          gGain.gain.setValueAtTime(0.0001, t0);
          gGain.gain.linearRampToValueAtTime(0.75, t0 + gDur * 0.35);
          gGain.gain.exponentialRampToValueAtTime(0.0001, t0 + gDur);

          const src = ac.createBufferSource();
          src.buffer = activeBuf;
          src.playbackRate.value = overrides?.rate ?? live.playbackRate;

          // Pick grain inside the exact forward cue region [fwdStart, fwdEnd]
          const maxShift = Math.max(0, span - Math.min(span * 0.5, gDur * 0.5));
          const fwdAnchor =
            overrideStartSec !== undefined
              ? Math.max(fwdStart, Math.min(fwdEnd - 0.02, overrideStartSec))
              : live.reversed
                ? fwdEnd
                : fwdStart;
          const rawShift = Math.random() * maxShift * live.grainScatter;
          const fwdPos = live.reversed
            ? Math.max(fwdStart, fwdAnchor - rawShift)
            : Math.min(fwdEnd - 0.02, fwdAnchor + rawShift);
          const bufOffset = live.reversed
            ? Math.max(0, Math.min(activeBuf.duration - 0.04, dur - fwdPos))
            : Math.max(0, Math.min(activeBuf.duration - 0.04, fwdPos));

          playheadRef.current = fwdPos / dur;
          src.connect(gGain).connect(fx.deckIn);
          src.start(t0, bufOffset, gDur);
        };

        playStateRef.current = {
          ...playStateRef.current,
          trimStartSec: fwdStart,
          trimEndSec: fwdEnd,
          offsetSec: fwdInitialPos,
          rate: effRate,
          loop: effLoop,
          reversed: effReversed,
        };

        // Fire first grain immediately, then stay tightly phase-locked to Ableton Link / BPM
        fireGrain();
        lastFreeFireMs = performance.now();
        {
          const initOpt = GRAIN_SYNC_OPTIONS.find((o) => o.id === grainParamsRef.current.grainSync);
          if (initOpt && initOpt.beatsPerGrain > 0) {
            const { totalBeats } = getLinkBeatState(effectiveBpmRef.current, linkEpochRef.current);
            lastStepIdx = Math.floor(totalBeats / initOpt.beatsPerGrain);
          }
        }
        grainTimerRef.current = window.setInterval(() => {
          const live = grainParamsRef.current;
          const opt = GRAIN_SYNC_OPTIONS.find((o) => o.id === live.grainSync);
          if (opt && opt.beatsPerGrain > 0) {
            const { totalBeats } = getLinkBeatState(effectiveBpmRef.current, linkEpochRef.current);
            const stepIdx = Math.floor(totalBeats / opt.beatsPerGrain);
            if (stepIdx !== lastStepIdx) {
              lastStepIdx = stepIdx;
              fireGrain();
            }
          } else {
            const nowMs = performance.now();
            const intervalMs = Math.max(40, Math.round(live.grainSizeMs * 0.55));
            if (nowMs - lastFreeFireMs >= intervalMs) {
              lastFreeFireMs = nowMs;
              fireGrain();
            }
          }
        }, 12);
        return;
      }

      const src = ac.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = effRate;
      src.loop = effLoop;

      const bufLoopStart = effReversed ? Math.max(0, dur - fwdEnd) : fwdStart;
      const bufLoopEnd = effReversed ? Math.min(dur, dur - fwdStart) : fwdEnd;
      const bufStartPos = effReversed
        ? Math.max(bufLoopStart, Math.min(bufLoopEnd - 0.01, dur - fwdInitialPos))
        : Math.max(bufLoopStart, Math.min(bufLoopEnd - 0.01, fwdInitialPos));

      src.loopStart = bufLoopStart;
      src.loopEnd = bufLoopEnd;
      src.connect(fx.deckIn);

      src.onended = () => {
        if (!effLoop && sourceNodeRef.current === src) {
          setIsPlaying(false);
          setCuePlayState((prev) =>
            prev.mode === 'playing' ? { ...prev, mode: 'stopped', pausedSec: 0 } : prev
          );
        }
      };

      playStateRef.current = {
        startedAt: ac.currentTime,
        offsetSec: fwdInitialPos,
        trimStartSec: fwdStart,
        trimEndSec: fwdEnd,
        rate: effRate,
        loop: effLoop,
        reversed: effReversed,
      };
      playheadRef.current = fwdInitialPos / dur;

      src.start(0, bufStartPos, effLoop ? undefined : Math.max(0.01, bufLoopEnd - bufStartPos));
      sourceNodeRef.current = src;
      setIsPlaying(true);
    };

    const toggleReversedLive = (nextRev: boolean) => {
      setReversed(nextRev);
      if (isPlaying && rawBufferRef.current) {
        const curSec = getCurrentPlayheadSec();
        void startPlayback(curSec, {
          reversed: nextRev,
          loopStartSec: playStateRef.current.trimStartSec,
          endSec: playStateRef.current.trimEndSec,
        });
      }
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
      if (playStateRef.current.reversed) {
        sourceNodeRef.current.loopStart = Math.max(0, duration - eSec);
        sourceNodeRef.current.loopEnd = Math.min(duration, duration - sSec);
      } else {
        sourceNodeRef.current.loopStart = sSec;
        sourceNodeRef.current.loopEnd = eSec;
      }
      playStateRef.current.trimStartSec = sSec;
      playStateRef.current.trimEndSec = eSec;
    }, [trimStart, trimEnd, duration]);

    const loadAudioBuffer = (
      buffer: AudioBuffer,
      label: string,
      customCues?: DeckCuePlacement[]
    ) => {
      stopPlayback();
      setYoutubeDeck(null);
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
      if (customCues && customCues.length > 0) {
        const dur = buffer.duration;
        nextCues = Array.from({ length: 8 }, (_, idx) => {
          const item = customCues[idx];
          if (!item) {
            return createDefaultCueProfile(0, dur);
          }
          const s = Math.max(0, Math.min(dur, item.startSec));
          const fallbackEnd =
            customCues[idx + 1] && customCues[idx + 1].startSec > s
              ? Math.min(dur, customCues[idx + 1].startSec)
              : dur;
          const e =
            typeof item.endSec === 'number' && item.endSec > s
              ? Math.min(dur, item.endSec)
              : fallbackEnd;
          const p = createDefaultCueProfile(s, dur);
          p.endSec = Math.max(s, e);
          return p;
        });
      } else {
        try {
          const saved = localStorage.getItem(`rtd-deck-cues-${label}`);
          if (saved) {
            const parsed = JSON.parse(saved);
            nextCues = migrateCueData(parsed, buffer.duration);
          }
        } catch {}
      }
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
      saveLocalYoutubeDeck(null);
      void saveLocalDeckSample(buffer, label, nextCues, 0, 1);
    };

    const clearSample = () => {
      stopPlayback();
      setYoutubeDeck(null);
      saveLocalYoutubeDeck(null);
      void clearLocalDeckSample();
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

    const captureStreamUrl = async (
      url: string,
      label: string,
      maxSeconds = 12,
      customCues?: DeckCuePlacement[]
    ) => {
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
        loadAudioBuffer(decoded, label, customCues);
      } catch {
        setLoadingMsg('');
        setErrorMsg('Could not decode captured audio.');
      }
    };

    const captureMultipleClipsToDeck = async (
      clips: Array<{ url: string; label?: string }>,
      deckLabel: string
    ) => {
      const targetClips = clips.slice(0, 8);
      if (targetClips.length === 0) return;

      captureAbortRef.current?.abort();
      const controller = new AbortController();
      captureAbortRef.current = controller;
      setErrorMsg('');

      try {
        const ac = await ensureAudioContext();
        const decodedClips: AudioBuffer[] = [];

        for (let i = 0; i < targetClips.length; i++) {
          if (captureAbortRef.current !== controller) return;
          setLoadingMsg(`Sampling cue ${i + 1}/${targetClips.length} from "${deckLabel}"...`);
          const res = await fetch(targetClips[i].url, {
            signal: controller.signal,
            cache: 'no-store',
          });
          if (!res.ok) continue;
          const arr = await res.arrayBuffer();
          if (arr.byteLength < 512) continue;
          const decoded = await ac.decodeAudioData(arr);
          decodedClips.push(decoded);
        }

        if (decodedClips.length === 0) {
          setLoadingMsg('');
          setErrorMsg('Could not capture audio for those cue points.');
          return;
        }

        const sampleRate = decodedClips[0].sampleRate;
        const totalFrames = decodedClips.reduce((sum, b) => sum + b.length, 0);
        const merged = new AudioBuffer({
          numberOfChannels: 2,
          length: totalFrames,
          sampleRate,
        });
        const outL = merged.getChannelData(0);
        const outR = merged.getChannelData(1);

        let writeFrame = 0;
        const cuePlacements: DeckCuePlacement[] = [];
        for (const buf of decodedClips) {
          const startSec = writeFrame / sampleRate;
          const srcL = buf.getChannelData(0);
          const srcR = buf.numberOfChannels > 1 ? buf.getChannelData(1) : srcL;
          const copyLen = Math.min(buf.length, totalFrames - writeFrame);
          outL.set(srcL.subarray(0, copyLen), writeFrame);
          outR.set(srcR.subarray(0, copyLen), writeFrame);
          writeFrame += copyLen;
          cuePlacements.push({
            startSec,
            endSec: writeFrame / sampleRate,
          });
        }

        loadAudioBuffer(merged, deckLabel, cuePlacements);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setLoadingMsg('');
        setErrorMsg(err instanceof Error ? err.message : 'Failed to send cues to deck.');
      }
    };

    const loadYoutubeCues = (videoId: string, title: string, cues: number[]) => {
      if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return;
      const cleanCues = cues
        .filter((ts) => Number.isFinite(ts) && ts >= 0)
        .slice(0, 8)
        .map((ts) => Math.floor(ts));
      if (cleanCues.length === 0) return;

      stopPlayback();
      rawBufferRef.current = null;
      revBufferRef.current = null;
      setDuration(0);
      setTrimStart(0);
      setTrimEnd(1);
      setErrorMsg('');
      setLoadingMsg('');
      setSampleLabel(title);
      void clearLocalDeckSample();
      setYoutubeDeck({
        videoId,
        title,
        cues: cleanCues,
        startSec: cleanCues[0],
        autoplay: false,
        seq: Date.now(),
      });
      saveLocalYoutubeDeck({
        videoId,
        title,
        cues: cleanCues,
        startSec: cleanCues[0],
      });

      const nextProfiles = Array.from({ length: 8 }, (_, idx) => {
        const s = cleanCues[idx] ?? 0;
        const p = createDefaultCueProfile(s, Math.max(s + 1, 60));
        p.endSec = cleanCues[idx + 1] && cleanCues[idx + 1] > s ? cleanCues[idx + 1] : s + 10;
        return p;
      });
      suppressCueSyncRef.current = true;
      setCueProfiles(nextProfiles);
      setActiveCueIdx(0);
      setCuePlayState({ cueIdx: 0, mode: 'stopped', pausedSec: cleanCues[0] });
      window.setTimeout(() => {
        suppressCueSyncRef.current = false;
      }, 0);
    };

    const triggerYoutubeCue = (idx: number, autoPlay = true) => {
      if (!youtubeDeck) return;
      const ts = youtubeDeck.cues[idx];
      if (typeof ts !== 'number') return;
      setActiveCueIdx(idx);
      setYoutubeDeck((prev) =>
        prev
          ? {
              ...prev,
              startSec: ts,
              autoplay: autoPlay,
              seq: prev.seq + 1,
            }
          : null
      );
      setCuePlayState({
        cueIdx: idx,
        mode: autoPlay ? 'playing' : 'stopped',
        pausedSec: ts,
      });
    };

    const MAX_LIVE_REC_SEC = 180;

    const getLiveRecAnalyser = useCallback((): AnalyserNode | null => {
      const r = liveRecRef.current;
      if (r.mode === 'tab') return r.tabAnalyser;
      if (r.mode === 'mix') return fxNodesRef.current?.masterAnalyser ?? null;
      return null;
    }, []);

    useEffect(() => {
      onLiveRecStatusChangeRef.current?.({
        mode: liveRecMode,
        elapsedSec: liveRecElapsed,
        error: liveRecError,
        getAnalyser: getLiveRecAnalyser,
      });
    }, [liveRecMode, liveRecElapsed, liveRecError, getLiveRecAnalyser]);

    const cleanupLiveRecNodes = () => {
      if (liveRecTimerRef.current !== null) {
        window.clearInterval(liveRecTimerRef.current);
        liveRecTimerRef.current = null;
      }
      const r = liveRecRef.current;
      if (r.processor) {
        r.processor.onaudioprocess = null;
        try {
          r.processor.disconnect();
        } catch {}
      }
      if (r.sourceNode) {
        try {
          if (r.processor) r.sourceNode.disconnect(r.processor);
        } catch {}
        try {
          if (r.tabAnalyser) r.sourceNode.disconnect(r.tabAnalyser);
        } catch {}
      }
      if (r.silentGain) {
        try {
          r.silentGain.disconnect();
        } catch {}
      }
      if (r.tabAnalyser) {
        try {
          r.tabAnalyser.disconnect();
        } catch {}
      }
      if (r.tabStream) {
        r.tabStream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      }
      r.processor = null;
      r.sourceNode = null;
      r.silentGain = null;
      r.tabStream = null;
      r.tabAnalyser = null;
      r.ac = null;
    };

    const stopLiveRecord = () => {
      const r = liveRecRef.current;
      if (!r.mode || r.finalizing) return;
      r.finalizing = true;

      const mode = r.mode;
      const ac = r.ac;
      const chunksL = r.chunksL;
      const chunksR = r.chunksR;
      const totalFrames = r.totalFrames;

      cleanupLiveRecNodes();
      r.mode = null;
      r.chunksL = [];
      r.chunksR = [];
      r.totalFrames = 0;
      r.startedAt = 0;
      r.finalizing = false;

      setLiveRecMode(null);
      setLiveRecElapsed(0);

      if (!ac || totalFrames < 512) {
        setLiveRecError('Recording too short — hold record for at least a moment.');
        return;
      }

      const buf = ac.createBuffer(2, totalFrames, ac.sampleRate);
      const outL = buf.getChannelData(0);
      const outR = buf.getChannelData(1);
      let offset = 0;
      for (let i = 0; i < chunksL.length; i++) {
        const cL = chunksL[i];
        const cR = chunksR[i] || cL;
        outL.set(cL, offset);
        outR.set(cR, offset);
        offset += cL.length;
      }
      const secs = totalFrames / ac.sampleRate;
      const prefix = mode === 'tab' ? 'Tab Rec' : 'Mix Rec';
      setLiveRecError('');
      loadAudioBuffer(buf, `${prefix} ${secs.toFixed(1)}s`);
    };

    const attachLiveRecRecorder = (
      mode: Exclude<LiveRecMode, null>,
      ac: AudioContext,
      sourceNode: AudioNode,
      tabStream: MediaStream | null,
      tabAnalyser: AnalyserNode | null
    ) => {
      const proc = ac.createScriptProcessor(2048, 2, 2);
      const silent = ac.createGain();
      silent.gain.value = 0;

      const r = liveRecRef.current;
      r.mode = mode;
      r.ac = ac;
      r.processor = proc;
      r.silentGain = silent;
      r.sourceNode = sourceNode;
      r.tabStream = tabStream;
      r.tabAnalyser = tabAnalyser;
      r.chunksL = [];
      r.chunksR = [];
      r.totalFrames = 0;
      r.startedAt = performance.now();
      r.finalizing = false;

      proc.onaudioprocess = (e) => {
        if (r.mode !== mode || r.finalizing) return;
        const inL = e.inputBuffer.getChannelData(0);
        const inR = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : inL;
        r.chunksL.push(new Float32Array(inL));
        r.chunksR.push(new Float32Array(inR));
        r.totalFrames += inL.length;
        if (r.totalFrames / ac.sampleRate >= MAX_LIVE_REC_SEC) {
          stopLiveRecord();
        }
      };

      sourceNode.connect(proc);
      proc.connect(silent);
      silent.connect(ac.destination);

      setLiveRecError('');
      setLiveRecMode(mode);
      setLiveRecElapsed(0);
      liveRecTimerRef.current = window.setInterval(() => {
        if (!liveRecRef.current.mode) return;
        setLiveRecElapsed(Math.max(0, (performance.now() - liveRecRef.current.startedAt) / 1000));
      }, 200);
    };

    const startMixRecord = async () => {
      if (liveRecRef.current.mode) {
        stopLiveRecord();
        return;
      }
      setLiveRecError('');
      try {
        const { ac, fx } = await ensureFxGraph();
        if (ac.state === 'suspended') {
          await ac.resume();
        }
        attachLiveRecRecorder('mix', ac, fx.masterOut, null, null);
      } catch {
        cleanupLiveRecNodes();
        liveRecRef.current.mode = null;
        setLiveRecMode(null);
        setLiveRecError('Could not start mixer recording.');
      }
    };

    const startTabRecord = async () => {
      if (liveRecRef.current.mode) {
        stopLiveRecord();
        return;
      }
      setLiveRecError('');
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getDisplayMedia !== 'function'
      ) {
        setLiveRecError(
          'Tab audio capture needs desktop Chrome or Edge. On mobile, use REC MIX.'
        );
        return;
      }
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError') {
          setLiveRecError(
            'Screen/tab capture cancelled or blocked — if inside an embedded preview, open the app in a standalone tab.'
          );
        } else {
          setLiveRecError('Could not open tab audio capture.');
        }
        return;
      }

      const audioTrack = stream.getAudioTracks()[0];
      if (!audioTrack) {
        stream.getTracks().forEach((t) => t.stop());
        setLiveRecError("No audio track shared — check 'Share tab audio' in the picker.");
        return;
      }

      // Stop video track immediately to save CPU while keeping tab audio alive
      stream.getVideoTracks().forEach((t) => t.stop());

      try {
        const ac = await ensureAudioContext();
        if (ac.state === 'suspended') {
          await ac.resume();
        }
        const audioOnlyStream = new MediaStream([audioTrack]);
        const source = ac.createMediaStreamSource(audioOnlyStream);
        const analyser = ac.createAnalyser();
        analyser.fftSize = 128;
        source.connect(analyser);

        audioTrack.onended = () => {
          stopLiveRecord();
        };

        attachLiveRecRecorder('tab', ac, source, audioOnlyStream, analyser);
      } catch {
        stream.getTracks().forEach((t) => t.stop());
        cleanupLiveRecNodes();
        liveRecRef.current.mode = null;
        setLiveRecMode(null);
        setLiveRecError('Failed to connect tab audio stream.');
      }
    };

    const stopPassMic = () => {
      const r = passMicRef.current;
      try {
        r.source?.disconnect();
      } catch {}
      try {
        r.gain?.disconnect();
      } catch {}
      r.stream?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      r.stream = null;
      r.source = null;
      r.gain = null;
      setPassMicOn(false);
    };

    const stopPassTab = () => {
      const r = passTabRef.current;
      try {
        r.source?.disconnect();
      } catch {}
      try {
        r.gain?.disconnect();
      } catch {}
      r.stream?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      r.stream = null;
      r.source = null;
      r.gain = null;
      setPassTabOn(false);
    };

    const startPassMicStream = async (deviceId?: string) => {
      setPassError('');
      try {
        const { ac, fx } = await ensureFxGraph();
        if (ac.state === 'suspended') {
          await ac.resume();
        }
        const effId = deviceId !== undefined ? deviceId : selectedInputIdRef.current || undefined;
        const audioConstraint: MediaTrackConstraints = {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          ...(effId ? { deviceId: { exact: effId } } : {}),
        };
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
        const source = ac.createMediaStreamSource(stream);
        const gain = ac.createGain();
        gain.gain.value = passGainRef.current;
        source.connect(gain);
        gain.connect(fx.liveFxSend);

        const track = stream.getAudioTracks()[0];
        if (track) {
          track.onended = () => stopPassMic();
        }

        passMicRef.current = { stream, source, gain };
        setPassMicOn(true);
        setPassActive(true);
        onRefreshDevices?.();
      } catch (err) {
        stopPassMic();
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError') {
          setPassError('Microphone permission denied — allow mic access to route live input into FX.');
        } else {
          setPassError('Could not open microphone or USB audio input.');
        }
      }
    };

    const togglePassMic = async (deviceId?: string) => {
      if (passMicRef.current.stream) {
        stopPassMic();
        return;
      }
      await startPassMicStream(deviceId);
    };

    const handleDeckInputSelect = (nextId: string) => {
      onSelectedInputChange?.(nextId);
      if (passMicRef.current.stream) {
        stopPassMic();
        void startPassMicStream(nextId || '');
      }
    };

    // Quick-match Headphones and USB / FM-1 output buttons for one-tap switching
    const headphonesOut = outputDevices.find(
      (d) =>
        d.deviceId &&
        d.deviceId !== 'default' &&
        /headphone|earpod|airpod|buds|headset|external/i.test(d.label)
    );
    const usbOut = outputDevices.find(
      (d) =>
        d.deviceId &&
        d.deviceId !== 'default' &&
        /fm-?1|m-?vave|cuvave|usb|interface|dac|audio device/i.test(d.label)
    );
    const hasDeviceLabels =
      inputDevices.some((d) => Boolean(d.label)) || outputDevices.some((d) => Boolean(d.label));

    const togglePassTab = async () => {
      if (passTabRef.current.stream) {
        stopPassTab();
        return;
      }
      setPassError('');
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getDisplayMedia !== 'function'
      ) {
        setPassError(
          'Tab audio passthrough needs desktop Chrome/Edge. On phones, use MIC / USB, RADIO, or VIDEO.'
        );
        return;
      }
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      } catch (err) {
        const name = (err as { name?: string })?.name;
        setPassError(
          name === 'NotAllowedError'
            ? 'Tab capture cancelled or blocked — open the app in a standalone tab if inside an embedded preview.'
            : 'Could not open tab audio capture.'
        );
        return;
      }
      const audioTrack = stream.getAudioTracks()[0];
      if (!audioTrack) {
        stream.getTracks().forEach((t) => t.stop());
        setPassError("No audio track shared — check 'Share tab audio' in the picker.");
        return;
      }
      stream.getVideoTracks().forEach((t) => t.stop());

      try {
        const { ac, fx } = await ensureFxGraph();
        if (ac.state === 'suspended') {
          await ac.resume();
        }
        const audioOnlyStream = new MediaStream([audioTrack]);
        const source = ac.createMediaStreamSource(audioOnlyStream);
        const gain = ac.createGain();
        gain.gain.value = passGainRef.current;
        source.connect(gain);
        gain.connect(fx.liveFxSend);

        audioTrack.onended = () => stopPassTab();

        passTabRef.current = { stream: audioOnlyStream, source, gain };
        setPassTabOn(true);
        setPassActive(true);
      } catch {
        stream.getTracks().forEach((t) => t.stop());
        stopPassTab();
        setPassError('Failed to connect tab audio to FX.');
      }
    };

    const toggleMasterPassthrough = () => {
      setPassError('');
      if (!passActive) {
        void ensureFxGraph();
        const cur = mixerStateRef.current;
        passPrevMixerRef.current = {
          ch3Send: cur.ch3.sendToFx,
          ch3Mix: cur.ch3.fxMix,
          ch4Send: cur.ch4.sendToFx,
          ch4Mix: cur.ch4.fxMix,
        };
        setMixerState((prev) => ({
          ...prev,
          ch2: {
            ...prev.ch2,
            sendToFx: true,
            fxMix: prev.ch2.fxMix <= 0.005 ? 1 : prev.ch2.fxMix,
          },
          ch3: { ...prev.ch3, sendToFx: true, fxMix: 1 },
          ch4: { ...prev.ch4, sendToFx: true, fxMix: 1 },
        }));
        setPassActive(true);
      } else {
        stopPassMic();
        stopPassTab();
        const restore = passPrevMixerRef.current;
        passPrevMixerRef.current = null;
        setMixerState((prev) => ({
          ...prev,
          ch3: {
            ...prev.ch3,
            sendToFx: restore ? restore.ch3Send : false,
            fxMix: restore ? restore.ch3Mix : 0.5,
          },
          ch4: {
            ...prev.ch4,
            sendToFx: restore ? restore.ch4Send : false,
            fxMix: restore ? restore.ch4Mix : 0.5,
          },
        }));
        setPassActive(false);
      }
    };

    useEffect(() => {
      const fx = fxNodesRef.current;
      const now = fx?.input.context.currentTime ?? 0;
      if (passMicRef.current.gain && fx) {
        passMicRef.current.gain.gain.setTargetAtTime(passGain, now, 0.02);
      }
      if (passTabRef.current.gain && fx) {
        passTabRef.current.gain.gain.setTargetAtTime(passGain, now, 0.02);
      }
    }, [passGain]);

    useEffect(() => {
      if (!passActive && !passMicOn && !passTabOn) {
        setPassLevel(0);
        return;
      }
      const scratch = new Uint8Array(new ArrayBuffer(256));
      const id = window.setInterval(() => {
        const an = fxNodesRef.current?.liveAnalyser;
        if (!an) return;
        an.getByteTimeDomainData(scratch);
        let peak = 0;
        for (let i = 0; i < scratch.length; i++) {
          const v = Math.abs(scratch[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        setPassLevel(Math.min(1, peak * 1.6));
      }, 60);
      return () => window.clearInterval(id);
    }, [passActive, passMicOn, passTabOn]);

    useImperativeHandle(ref, () => ({
      captureStreamUrl,
      captureMultipleClipsToDeck,
      loadBuffer: loadAudioBuffer,
      loadYoutubeCues,
      attachLiveMediaElement,
      startMixRecord,
      startTabRecord,
      stopLiveRecord,
      togglePassMic,
    }));

    const loadLocalAudioFile = async (file: File, keepYoutubeCues?: number[]) => {
      setLoadingMsg(`Decoding ${file.name}...`);
      setErrorMsg('');
      try {
        const ac = await ensureAudioContext();
        const arr = await file.arrayBuffer();
        const decoded = await ac.decodeAudioData(arr);
        const mappedCues =
          keepYoutubeCues && keepYoutubeCues.length > 0
            ? keepYoutubeCues
                .filter((ts) => Number.isFinite(ts) && ts >= 0 && ts < decoded.duration)
                .map((ts) => ({ startSec: ts }))
            : undefined;
        loadAudioBuffer(decoded, file.name, mappedCues);
      } catch {
        setLoadingMsg('');
        setErrorMsg('Could not decode audio file.');
      }
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      await loadLocalAudioFile(file);
    };

    const handleAttachAudioToYoutubeCues = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      await loadLocalAudioFile(file, youtubeDeck?.cues);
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
        const fxUnchanged =
          cur.fx === nextFx ||
          (cur.fx &&
            nextFx &&
            cur.fx.filterMode === nextFx.filterMode &&
            cur.fx.filterCutoff === nextFx.filterCutoff &&
            cur.fx.filterQ === nextFx.filterQ &&
            cur.fx.drive === nextFx.drive &&
            cur.fx.delayTimeMs === nextFx.delayTimeMs &&
            cur.fx.delayFeedback === nextFx.delayFeedback &&
            cur.fx.delayMix === nextFx.delayMix &&
            cur.fx.reverbMix === nextFx.reverbMix &&
            cur.fx.sl2Enabled === nextFx.sl2Enabled &&
            cur.fx.sl2PatternId === nextFx.sl2PatternId &&
            cur.fx.sl2StepSize === nextFx.sl2StepSize &&
            cur.fx.sl2StepType === nextFx.sl2StepType &&
            cur.fx.sl2FilterMode === nextFx.sl2FilterMode &&
            cur.fx.sl2CutoffHz === nextFx.sl2CutoffHz &&
            cur.fx.sl2Resonance === nextFx.sl2Resonance &&
            cur.fx.sl2Balance === nextFx.sl2Balance);
        if (
          cur.startSec === startSec &&
          cur.endSec === endSec &&
          cur.speed === playbackRate &&
          cur.loop === loop &&
          cur.reversed === reversed &&
          cur.engine === engine &&
          cur.grainSizeMs === grainSizeMs &&
          cur.grainScatter === grainScatter &&
          cur.stretch === psParams.stretch &&
          cur.windowSize === psParams.windowSize &&
          cur.freeze === psParams.freeze &&
          cur.spread === psParams.spread &&
          fxUnchanged
        ) {
          return prev;
        }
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
      const liveBuf = new Float32Array(256);

      const draw = () => {
        const raw = rawBufferRef.current;
        const buf = raw;

        const cs = getComputedStyle(document.documentElement);
        const colBg = cs.getPropertyValue('--bg').trim() || '#f1efe9';
        const colText = cs.getPropertyValue('--text').trim() || '#111111';
        const colDim = cs.getPropertyValue('--dim').trim() || '#6e6a61';
        const colTrack = cs.getPropertyValue('--track').trim() || '#d6d3c9';
        const colAccent = cs.getPropertyValue('--accent').trim() || '#ff5a0a';

        if (buf && isPlaying && !grainMode && fxNodesRef.current) {
          const st = playStateRef.current;
          const elapsed = (fxNodesRef.current.input.context.currentTime - st.startedAt) * st.rate;
          const span = Math.max(0.05, st.trimEndSec - st.trimStartSec);
          let posSec: number;
          if (st.reversed) {
            posSec = st.loop
              ? st.trimEndSec - ((Math.max(0, st.trimEndSec - st.offsetSec) + elapsed) % span)
              : Math.max(st.trimStartSec, st.offsetSec - elapsed);
          } else {
            posSec = st.loop
              ? st.trimStartSec + ((Math.max(0, st.offsetSec - st.trimStartSec) + elapsed) % span)
              : Math.min(st.trimEndSec, st.offsetSec + elapsed);
          }
          playheadRef.current = posSec / buf.duration;
        }

        const nowMs = performance.now();
        if (nowMs - lastPlayheadPushRef.current > 60) {
          lastPlayheadPushRef.current = nowMs;
          setPlayheadNorm((prev) => (Math.abs(prev - playheadRef.current) > 0.002 ? playheadRef.current : prev));
        }

        const drawBars = (canvas: HTMLCanvasElement | null) => {
          if (!canvas) return;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          const w = canvas.width;
          const h = canvas.height;
          ctx.fillStyle = colBg;
          ctx.fillRect(0, 0, w, h);

          if (!buf) {
            ctx.fillStyle = colDim;
            ctx.font = '700 11px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('NO SAMPLE — GRAB A QUOTE, RADIO CLIP, OR LOAD FILE', w / 2, h / 2 + 4);
            return;
          }

          const rulerH = 16;
          const waveY = rulerH;
          const waveH = h - rulerH;
          const cy = waveY + waveH / 2;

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
            ctx.fillRect(rx, 10, 1, 6);
            if (rx < w - 26) ctx.fillText(`${s}s`, rx + 3, 11);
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

          // 8 Orange Cue cut lines + numbers
          cuePointsRef.current.forEach((sec, idx) => {
            const frac = buf.duration > 0 ? Math.max(0, Math.min(1, sec / buf.duration)) : 0;
            const cx = frac * w;
            const isActive = idx === activeCueIdx;
            ctx.fillStyle = isActive ? colAccent : colDim;
            ctx.fillRect(cx - (isActive ? 1 : 0.5), waveY, isActive ? 2 : 1, waveH);
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.fillText(String(idx + 1), Math.min(w - 12, cx + 4), waveY + 11);
          });

          // Live orange playhead bar
          const px = Math.max(0, Math.min(w - 2, playheadRef.current * w));
          ctx.fillStyle = colAccent;
          ctx.fillRect(px - 1, 0, 2.5, h);
        };

        drawBars(waveCanvasRef.current);
        raf = requestAnimationFrame(draw);
      };
      raf = requestAnimationFrame(draw);
      return () => cancelAnimationFrame(raf);
    }, [trimStart, trimEnd, reversed, isPlaying, grainMode, activeCueIdx, themeLight, viewMode]);

    useEffect(() => {
      if (!duration || !sampleLabel || sampleLabel === 'Empty') return;
      try {
        localStorage.setItem(`rtd-deck-cues-${sampleLabel}`, JSON.stringify(cueProfiles));
      } catch {}
      const buf = rawBufferRef.current;
      if (buf) {
        const id = window.setTimeout(() => {
          void saveLocalDeckSample(buf, sampleLabel, cueProfiles, trimStart, trimEnd);
        }, 400);
        return () => window.clearTimeout(id);
      }
    }, [cueProfiles, duration, sampleLabel, trimStart, trimEnd]);

    useEffect(() => {
      let cancelled = false;
      void (async () => {
        if (rawBufferRef.current) return;
        const saved = await loadLocalDeckSample();
        if (cancelled || rawBufferRef.current) return;
        if (saved) {
          const { buffer, entry } = saved;
          rawBufferRef.current = buffer;
          const acLike = {
            createBuffer: (ch: number, len: number, sr: number) =>
              new AudioBuffer({ numberOfChannels: ch, length: len, sampleRate: sr }),
          } as unknown as BaseAudioContext;
          revBufferRef.current = reverseBuffer(acLike, buffer);
          setSampleLabel(entry.label);
          setDuration(buffer.duration);
          setTrimStart(Number.isFinite(entry.trimStart) ? entry.trimStart : 0);
          setTrimEnd(Number.isFinite(entry.trimEnd) ? entry.trimEnd : 1);
          const restoredCues = migrateCueData(entry.cueProfiles, buffer.duration);
          suppressCueSyncRef.current = true;
          setCueProfiles(restoredCues);
          setActiveCueIdx(0);
          setCuePlayState({ cueIdx: 0, mode: 'stopped', pausedSec: restoredCues[0]?.startSec ?? 0 });
          window.setTimeout(() => {
            suppressCueSyncRef.current = false;
          }, 0);
          return;
        }
        const savedYt = loadLocalYoutubeDeck();
        if (!cancelled && savedYt) {
          loadYoutubeCues(savedYt.videoId, savedYt.title, savedYt.cues);
        }
      })();
      return () => {
        cancelled = true;
        captureAbortRef.current?.abort();
        cleanupLiveRecNodes();
        stopPassMic();
        stopPassTab();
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
                  if (isPlaying) {
                    const curSec = getCurrentPlayheadSec();
                    void startPlayback(curSec, {
                      grainMode: next,
                      loopStartSec: playStateRef.current.trimStartSec,
                      endSec: playStateRef.current.trimEndSec,
                    });
                  }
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
              label="SYNC"
              valueLabel={GRAIN_SYNC_OPTIONS.find((o) => o.id === grainSync)?.label ?? '1/8'}
              norm={
                Math.max(
                  0,
                  GRAIN_SYNC_OPTIONS.findIndex((o) => o.id === grainSync)
                ) /
                (GRAIN_SYNC_OPTIONS.length - 1)
              }
              step={1 / (GRAIN_SYNC_OPTIONS.length - 1)}
              onChange={(u) => {
                const idx = Math.round(u * (GRAIN_SYNC_OPTIONS.length - 1));
                const next = GRAIN_SYNC_OPTIONS[idx];
                if (next) setGrainSync(next.id);
              }}
            />
          </>
        );
      }
      if (deckPage === 'GLITCH') {
        const rIdx = Math.max(0, GLITCH_RATES.indexOf(glitchParams.rate));
        const maxRIdx = Math.max(1, GLITCH_RATES.length - 1);
        return (
          <>
            <RingKnob
              label="MIX"
              valueLabel={`${Math.round(glitchParams.mix * 100)}%`}
              norm={glitchParams.mix}
              onChange={(u) =>
                setGlitchParams((prev) => ({
                  ...prev,
                  enabled: true,
                  mix: Number(u.toFixed(2)),
                }))
              }
            />
            <RingKnob
              label="RATE"
              valueLabel={glitchParams.rate}
              norm={rIdx / maxRIdx}
              step={1 / maxRIdx}
              onChange={(u) =>
                setGlitchParams((prev) => ({
                  ...prev,
                  enabled: true,
                  rate: GLITCH_RATES[Math.round(u * maxRIdx)] ?? '1/16',
                }))
              }
            />
            <RingKnob
              label="CHAOS"
              valueLabel={`${Math.round(glitchParams.chaos * 100)}%`}
              norm={glitchParams.chaos}
              onChange={(u) =>
                setGlitchParams((prev) => ({
                  ...prev,
                  enabled: true,
                  chaos: Number(u.toFixed(2)),
                }))
              }
            />
            <RingKnob
              label="GRIT"
              valueLabel={`${Math.round(glitchParams.grit * 100)}%`}
              norm={glitchParams.grit}
              onChange={(u) =>
                setGlitchParams((prev) => ({
                  ...prev,
                  enabled: true,
                  grit: Number(u.toFixed(2)),
                }))
              }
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
        className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-3 sm:p-4 flex flex-col gap-3.5"
      >
        {viewMode === 'deck' ? (
          /* ===================== CASSETTE DECK VIEW (SamplerUI::deck) ===================== */
          <div className="flex flex-col gap-3.5">
            {/* TOP SETTINGS / TOOLS BAR: Theme, Mic, Load File, Edit View */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--track)]">
              <span className="text-[10px] font-mono-num font-bold uppercase tracking-wider text-[var(--dim)] truncate">
                Tape Deck &amp; 8-Cue Quote Sampler
              </span>
              <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  title={themeLight ? 'Switch to Pitch Black Dark Mode' : 'Switch to Warm Paper Light Mode'}
                  aria-label="Toggle Light/Dark Theme"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[2px] text-[10px] font-mono-num font-bold text-[var(--text)] hover:text-[var(--accent)] hover:bg-[var(--surface)] cursor-pointer transition-colors"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" className="shrink-0">
                    <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
                    <path d="M12 2.5 A9.5 9.5 0 0 1 12 21.5 Z" fill="currentColor" />
                  </svg>
                  <span className="hidden sm:inline">{themeLight ? 'LIGHT' : 'DARK'}</span>
                </button>

                <button
                  type="button"
                  onClick={onJumpToMic}
                  title="Jump to USB / Microphone Audio Input"
                  aria-label="Microphone Input"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[2px] text-[10px] font-mono-num font-bold text-[var(--text)] hover:text-[var(--accent)] hover:bg-[var(--surface)] cursor-pointer transition-colors"
                >
                  <Mic className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">INPUT</span>
                </button>

                <label
                  title="Load local WAV/MP3/M4A audio file"
                  aria-label="Load File from Disk"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[2px] text-[10px] font-mono-num font-bold text-[var(--accent)] border border-[var(--accent)]/60 bg-[var(--surface)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] cursor-pointer transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>LOAD</span>
                  <input type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" />
                </label>

                <button
                  type="button"
                  onClick={() => setViewMode('edit')}
                  title="Open Full 3-Pane Edit & Export View"
                  aria-label="Switch to Edit View"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[2px] text-[10px] font-mono-num font-bold text-[var(--text)] hover:text-[var(--accent)] hover:bg-[var(--surface)] cursor-pointer transition-colors"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">EDIT</span>
                </button>
              </div>
            </div>

            {/* Big Horizontal Master Fader */}
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.01}
              value={outputGain}
              aria-label="Master volume"
              title={`Master volume: ${Math.round(outputGain * 100)}%`}
              onChange={(e) => setOutputGain(Number(e.target.value))}
              className="w-full h-5 accent-[var(--accent)] cursor-pointer"
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* LEFT ZONE: Cassette Loop pushed up + Live Input Bar + 4 Transport Icons */}
              <div className="lg:col-span-5 flex flex-col justify-between gap-2.5">
                {/* Animated Closed Tape Loop over Two Wheels */}
                <div className="flex items-center justify-center">
                  <CassetteTapeLoop
                    progress={playheadNorm}
                    hasSample={hasSample}
                    isPlaying={isPlaying}
                    isRecording={Boolean(loadingMsg) || liveRecMode !== null}
                    onScrub={(normPos) => handleWaveformSeek(normPos)}
                  />
                </div>

                {/* 4 Minimalist Geometric Transport Icons with Active Orange Underline */}
                <div className="flex items-center justify-between max-w-[300px]">
                  <button
                    type="button"
                    disabled={!hasSample && !youtubeDeck}
                    onClick={() => {
                      if (youtubeDeck) {
                        triggerYoutubeCue(activeCueIdx, true);
                      } else {
                        void startPlayback();
                      }
                    }}
                    aria-label="Play"
                    title="Play sample or active YouTube cue"
                    className="flex flex-col items-center gap-1 w-14 py-0.5 cursor-pointer disabled:opacity-35"
                  >
                    <Play
                      className={`w-5 h-5 fill-current ${
                        isPlaying || (youtubeDeck && youtubeDeck.autoplay)
                          ? 'text-[var(--accent)]'
                          : 'text-[var(--text)]'
                      }`}
                    />
                    <span
                      className={`h-[3px] w-6 ${
                        isPlaying || (youtubeDeck && youtubeDeck.autoplay)
                          ? 'bg-[var(--accent)]'
                          : 'bg-transparent'
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (youtubeDeck) {
                        setYoutubeDeck((prev) =>
                          prev ? { ...prev, autoplay: false, seq: prev.seq + 1 } : null
                        );
                        setCuePlayState((prev) => ({ ...prev, mode: 'stopped' }));
                      } else {
                        stopPlayback();
                      }
                    }}
                    aria-label="Stop"
                    title="Stop playback"
                    className="flex flex-col items-center gap-1 w-14 py-0.5 cursor-pointer"
                  >
                    <Square className="w-5 h-5 fill-current text-[var(--text)]" />
                    <span className="h-[3px] w-6 bg-transparent" />
                  </button>

                  <button
                    type="button"
                    onClick={onJumpToMic}
                    aria-label="Record input"
                    title="Record from USB / Microphone"
                    className="flex flex-col items-center gap-1 w-14 py-0.5 cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-full bg-[var(--accent)] inline-block" />
                    <span
                      className={`h-[3px] w-6 ${loadingMsg ? 'bg-[var(--accent)]' : 'bg-transparent'}`}
                    />
                  </button>

                  <button
                    type="button"
                    disabled={!hasSample && !youtubeDeck}
                    onClick={clearSample}
                    aria-label="Clear sample"
                    title="Clear current sample"
                    className="flex flex-col items-center gap-1 w-14 py-0.5 cursor-pointer disabled:opacity-35"
                  >
                    <X className="w-6 h-6 stroke-[3] text-[var(--text)]" />
                    <span className="h-[3px] w-6 bg-transparent" />
                  </button>
                </div>

                {/* Live Recording: App Mixer or Browser Tab Audio */}
                <div className="flex flex-col gap-1.5 max-w-[300px]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (liveRecMode === 'mix') stopLiveRecord();
                        else void startMixRecord();
                      }}
                      title="Record this app's 4-channel mixer output in real time (works on desktop & mobile)"
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-[10px] font-mono-num font-bold rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
                        liveRecMode === 'mix'
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)] animate-pulse'
                          : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                      }`}
                    >
                      <Radio className="w-3 h-3 shrink-0" />
                      <span>
                        {liveRecMode === 'mix' ? `● ${formatClock(liveRecElapsed)}` : 'REC MIX'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (liveRecMode === 'tab') stopLiveRecord();
                        else void startTabRecord();
                      }}
                      title="Record audio from any desktop browser tab (including YouTube) via Share Tab Audio"
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-[10px] font-mono-num font-bold rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
                        liveRecMode === 'tab'
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)] animate-pulse'
                          : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                      }`}
                    >
                      <Monitor className="w-3 h-3 shrink-0" />
                      <span>
                        {liveRecMode === 'tab' ? `● ${formatClock(liveRecElapsed)}` : 'REC TAB'}
                      </span>
                    </button>
                  </div>
                  {liveRecError && (
                    <p className="text-[10px] leading-snug text-[var(--bad)] bg-[var(--surface)] border border-[var(--bad)]/60 rounded-[2px] px-2 py-1">
                      {liveRecError}
                    </p>
                  )}
                </div>
              </div>

              {/* RIGHT ZONE: Compact Cue # & Name + Thinner Bar Waveform + Scrubbable Timeline */}
              <div className="lg:col-span-7 flex flex-col gap-2 min-w-0">
                <div className="flex items-baseline justify-between gap-2 min-w-0">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setActiveCueIdx((i) => (i + 1) % 8)}
                      title="Cycle active cue slot (1–8)"
                      className="font-display text-sm font-bold text-[var(--accent)] leading-none cursor-pointer hover:opacity-80 shrink-0"
                    >
                      C{activeCueIdx + 1}
                    </button>
                    <button
                      type="button"
                      onClick={onJumpToArchive}
                      title="Browse Quote Sources"
                      className="font-display text-sm sm:text-base font-bold text-[var(--text)] leading-tight tracking-tight truncate text-left cursor-pointer hover:text-[var(--accent)]"
                    >
                      {sampleLabel}
                    </button>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      className={`text-[11px] font-mono-num font-bold whitespace-nowrap shrink-0 ${
                        errorMsg
                          ? 'text-[var(--bad)]'
                          : loadingMsg
                          ? 'text-[var(--accent)]'
                          : 'text-[var(--dim)]'
                      }`}
                    >
                      {loadingMsg ||
                        errorMsg ||
                        (hasSample
                          ? `${formatClock(currentSec)} / ${formatClock(duration)}`
                          : 'No sample')}
                    </div>
                    <label
                      title="Load local audio file (MP3, WAV, M4A, OGG, FLAC)"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono-num font-bold rounded-[2px] border border-[var(--outline)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <FolderOpen className="w-3 h-3 shrink-0" />
                      <span>LOAD FILE</span>
                      <input type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" />
                    </label>
                  </div>
                </div>

                {/* Single Medium Waveform with Drag-and-Drop (or YouTube Cue Embed when YouTube cues loaded) */}
                {youtubeDeck ? (
                  <div className="flex flex-col gap-1">
                    <div className="border border-[var(--accent)]/60 rounded-[2px] overflow-hidden bg-black h-[140px] sm:h-[168px]">
                      <iframe
                        key={`${youtubeDeck.videoId}-${youtubeDeck.seq}`}
                        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeDeck.videoId)}?start=${youtubeDeck.startSec}&autoplay=${youtubeDeck.autoplay ? 1 : 0}&rel=0`}
                        title={youtubeDeck.title}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num text-[var(--dim)]">
                      <span>
                        Saved locally · YouTube blocks direct audio download here; attach a local audio file to run FX, grain &amp; reverse on these exact cues.
                      </span>
                      <label className="inline-flex items-center gap-1 px-2 py-0.5 font-bold rounded-[2px] border border-[var(--accent)]/60 bg-[var(--surface)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] cursor-pointer whitespace-nowrap shrink-0 transition-colors">
                        <FolderOpen className="w-3 h-3 shrink-0" />
                        <span>ATTACH AUDIO</span>
                        <input
                          type="file"
                          accept="audio/*"
                          onChange={handleAttachAudioToYoutubeCues}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file && (file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i.test(file.name))) {
                        void loadLocalAudioFile(file);
                      }
                    }}
                    className="border border-[var(--track)] rounded-[2px] overflow-hidden bg-[var(--bg)] hover:border-[var(--accent)]/60 transition-colors"
                  >
                    <canvas
                      ref={waveCanvasRef}
                      width={960}
                      height={78}
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        handleWaveformSeek((e.clientX - r.left) / r.width);
                      }}
                      title="Click waveform to scrub, or drop an audio file here to load"
                      className="w-full h-[78px] block cursor-crosshair"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* PROMINENT LIVE PASSTHROUGH → FX BAR */}
            <div className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMasterPassthrough}
                  aria-pressed={passActive}
                  title="Send all active audio (Deck, Quotes/Video, Talk Radio, Mic/USB, Tab) straight into the FX chain"
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-display font-bold tracking-wider uppercase rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    passActive || passMicOn || passTabOn
                      ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                      : 'bg-[var(--bg)] border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)]'
                  }`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      passActive || passMicOn || passTabOn
                        ? 'bg-current animate-pulse'
                        : 'border border-current'
                    }`}
                  />
                  <span>
                    {passActive || passMicOn || passTabOn
                      ? 'PASSTHROUGH ON → FX'
                      : 'PASSTHROUGH → FX'}
                  </span>
                </button>

                <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[200px]">
                  <button
                    type="button"
                    onClick={() => {
                      void ensureFxGraph();
                      setMixerState((prev) => ({
                        ...prev,
                        ch3: {
                          ...prev.ch3,
                          sendToFx: !prev.ch3.sendToFx,
                          fxMix: !prev.ch3.sendToFx ? 1 : prev.ch3.fxMix,
                        },
                      }));
                    }}
                    aria-pressed={mixerState.ch3.sendToFx}
                    className={`px-2.5 py-1.5 text-[10px] font-mono-num font-bold rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
                      mixerState.ch3.sendToFx
                        ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                        : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    VIDEO
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void ensureFxGraph();
                      setMixerState((prev) => ({
                        ...prev,
                        ch4: {
                          ...prev.ch4,
                          sendToFx: !prev.ch4.sendToFx,
                          fxMix: !prev.ch4.sendToFx ? 1 : prev.ch4.fxMix,
                        },
                      }));
                    }}
                    aria-pressed={mixerState.ch4.sendToFx}
                    className={`px-2.5 py-1.5 text-[10px] font-mono-num font-bold rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
                      mixerState.ch4.sendToFx
                        ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                        : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    RADIO
                  </button>
                  <button
                    type="button"
                    onClick={() => void togglePassMic()}
                    aria-pressed={passMicOn}
                    title="Route live Microphone / USB-C audio straight into the FX chain (use headphones)"
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-mono-num font-bold rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
                      passMicOn
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Mic className="w-3 h-3 shrink-0" />
                    <span>MIC / USB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void togglePassTab()}
                    aria-pressed={passTabOn}
                    title="Route any desktop browser tab's live audio (e.g. YouTube) straight into the FX chain"
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-mono-num font-bold rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
                      passTabOn
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Monitor className="w-3 h-3 shrink-0" />
                    <span>TAB</span>
                  </button>
                </div>

                {/* Live FX Input Signal Bar */}
                <div
                  className="flex items-center gap-2 shrink-0 min-w-[110px]"
                  title="Live signal entering FX bus"
                >
                  <div className="w-24 h-2.5 bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] overflow-hidden">
                    <div
                      className="h-full bg-[var(--accent)] transition-[width] duration-75"
                      style={{ width: `${Math.round(passLevel * 100)}%` }}
                    />
                  </div>
                  <span className="text-[9px] font-mono-num font-bold text-[var(--dim)] uppercase whitespace-nowrap">
                    FX IN
                  </span>
                </div>
              </div>

              {(passMicOn || passTabOn) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--track)]">
                  <label className="flex items-center gap-2 text-[10px] font-mono-num font-bold text-[var(--text)]">
                    <span>LIVE IN GAIN</span>
                    <input
                      type="range"
                      min={0}
                      max={1.8}
                      step={0.05}
                      value={passGain}
                      onChange={(e) => setPassGain(Number(e.target.value))}
                      className="w-28 h-4 accent-[var(--accent)] cursor-pointer"
                    />
                    <span className="tabular-nums text-[var(--accent)]">
                      {Math.round(passGain * 100)}%
                    </span>
                  </label>
                  <span className="text-[10px] text-[var(--dim)]">
                    Use headphones when routing MIC / USB to avoid speaker feedback.
                  </span>
                </div>
              )}

              {/* Quick Audio I/O Switcher: IN (Mic/FM-1/USB) & OUT (Headphones / USB-C) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--track)]">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1 text-[9px] font-mono-num font-bold uppercase text-[var(--dim)] shrink-0">
                    <Mic className="w-3 h-3" /> IN
                  </span>
                  <select
                    value={selectedInputId}
                    onChange={(e) => handleDeckInputSelect(e.target.value)}
                    aria-label="Passthrough audio input device"
                    className="max-w-[165px] px-1.5 py-1 text-[10px] font-mono-num bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  >
                    <option value="">Default Mic / Input</option>
                    {inputDevices.map((dev, i) => (
                      <option key={`${dev.deviceId || 'in'}-${i}`} value={dev.deviceId}>
                        {dev.label || `Audio Input ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1 text-[9px] font-mono-num font-bold uppercase text-[var(--dim)] shrink-0">
                    <Volume2 className="w-3 h-3" /> OUT
                  </span>
                  {supportsOutputRouting ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onOutputDeviceChange?.('')}
                        aria-pressed={outputDeviceId === ''}
                        className={`px-2 py-1 text-[9px] font-mono-num font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                          outputDeviceId === ''
                            ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                            : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        DEFAULT
                      </button>
                      {headphonesOut && (
                        <button
                          type="button"
                          onClick={() => onOutputDeviceChange?.(headphonesOut.deviceId)}
                          aria-pressed={outputDeviceId === headphonesOut.deviceId}
                          title={`Route audio to ${headphonesOut.label}`}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[9px] font-mono-num font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                            outputDeviceId === headphonesOut.deviceId
                              ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                              : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                          }`}
                        >
                          <Headphones className="w-3 h-3 shrink-0" />
                          <span>PHONES</span>
                        </button>
                      )}
                      {usbOut && (
                        <button
                          type="button"
                          onClick={() => onOutputDeviceChange?.(usbOut.deviceId)}
                          aria-pressed={outputDeviceId === usbOut.deviceId}
                          title={`Route audio to ${usbOut.label}`}
                          className={`px-2 py-1 text-[9px] font-mono-num font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                            outputDeviceId === usbOut.deviceId
                              ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                              : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                          }`}
                        >
                          {/fm-?1/i.test(usbOut.label) ? 'FM-1 USB' : 'USB-C'}
                        </button>
                      )}
                      <select
                        value={outputDeviceId}
                        onChange={(e) => onOutputDeviceChange?.(e.target.value)}
                        aria-label="Audio output device"
                        className="max-w-[165px] px-1.5 py-1 text-[10px] font-mono-num bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      >
                        <option value="">Default System Output</option>
                        {outputDevices.map((dev, i) => (
                          <option key={`${dev.deviceId || 'out'}-${i}`} value={dev.deviceId}>
                            {dev.label || `Audio Output ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </>
                  ) : (
                    <span
                      title="Mobile browsers control speaker/headphones/USB-C output from your phone's OS audio menu"
                      className="px-2 py-1 text-[9px] font-mono-num font-bold rounded-[2px] border border-[var(--outline)] bg-[var(--bg)] text-[var(--dim)] whitespace-nowrap"
                    >
                      OS AUDIO MENU
                    </span>
                  )}

                  {!hasDeviceLabels ? (
                    <button
                      type="button"
                      onClick={() => onUnlockDevices?.()}
                      title="Grant brief mic permission to reveal USB/FM-1 and headphone device names"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[9px] font-mono-num font-bold rounded-[2px] border border-[var(--accent)]/70 bg-[var(--bg)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className="w-2.5 h-2.5" />
                      <span>DETECT USB</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onRefreshDevices?.()}
                      title="Refresh connected audio devices"
                      aria-label="Refresh connected audio devices"
                      className="p-1 text-[var(--dim)] hover:text-[var(--accent)] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {(passError || outputDeviceError) && (
                <p className="text-[10px] leading-snug text-[var(--bad)] bg-[var(--bg)] border border-[var(--bad)]/60 rounded-[2px] px-2 py-1">
                  {passError || outputDeviceError}
                </p>
              )}
            </div>

            {/* 8-CUE PADS STRIP — Immediately after the Tape Deck */}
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
                    onClick={() => toggleReversedLive(!reversed)}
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
                      const nextGrain = nextMode === 'grain';
                      const wasGrain = grainMode;
                      setGrainMode(nextGrain);
                      setPsParams((prev) => ({
                        ...prev,
                        enabled: nextMode === 'stretch',
                        freeze: nextMode === 'stretch' ? prev.freeze : false,
                      }));
                      if (isPlaying && nextGrain !== wasGrain) {
                        const curSec = getCurrentPlayheadSec();
                        void startPlayback(curSec, {
                          grainMode: nextGrain,
                          loopStartSec: playStateRef.current.trimStartSec,
                          endSec: playStateRef.current.trimEndSec,
                        });
                      }
                    }}
                    className="px-1.5 py-0.5 font-bold rounded-[2px] border bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-40"
                    title="Cycle playback engine for this cue (Normal / Grain / PaulStretch)"
                  >
                    {psParams.enabled ? 'STRETCH' : grainMode ? 'GRAIN' : 'NORMAL'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setMixerState((prev) => {
                        const nextSend = !prev.ch2.sendToFx;
                        return {
                          ...prev,
                          ch2: {
                            ...prev.ch2,
                            sendToFx: nextSend,
                            fxMix: nextSend && prev.ch2.fxMix <= 0.005 ? 1 : prev.ch2.fxMix,
                          },
                        };
                      })
                    }
                    aria-pressed={mixerState.ch2.sendToFx}
                    title="Pass Tape Deck audio through the FX chain (synced with Mixer CH 2 → FX)"
                    className={`px-1.5 py-0.5 font-bold rounded-[2px] border cursor-pointer ${
                      mixerState.ch2.sendToFx
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    FX THRU {mixerState.ch2.sendToFx ? 'ON' : 'OFF'}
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
                    const isYt = Boolean(youtubeDeck);
                    const hasYtCue = isYt && typeof youtubeDeck?.cues[idx] === 'number';
                    const isActive = idx === activeCueIdx;
                    const isPadPlaying =
                      (isPlaying && cuePlayState.cueIdx === idx && cuePlayState.mode === 'playing') ||
                      (isYt && youtubeDeck?.autoplay && cuePlayState.cueIdx === idx);
                    const isPadPaused =
                      !isYt && !isPlaying && cuePlayState.cueIdx === idx && cuePlayState.mode === 'paused';
                    const padDisabled = isYt ? !hasYtCue : !hasSample;
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={padDisabled}
                        onClick={() => {
                          if (isYt && hasYtCue) triggerYoutubeCue(idx, true);
                        }}
                        onPointerDown={(e) => {
                          if (!isYt) handleCuePointerDown(idx, e);
                        }}
                        onPointerUp={(e) => {
                          if (!isYt) handleCuePointerUp(idx, e);
                        }}
                        onPointerCancel={(e) => {
                          if (!isYt) handleCuePointerUp(idx, e);
                        }}
                        title={
                          isYt
                            ? hasYtCue
                              ? `YouTube Cue ${idx + 1}: @ ${formatClock(youtubeDeck!.cues[idx])}`
                              : `Empty cue slot ${idx + 1}`
                            : `Cue ${idx + 1}: ${cue.startSec.toFixed(2)}s–${(cue.endSec || duration).toFixed(2)}s @ ${cue.speed.toFixed(2)}× (Tap play/pause, hold stop)`
                        }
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
                            {isPadPlaying
                              ? '▶'
                              : isPadPaused
                                ? '⏸'
                                : hasYtCue
                                  ? formatClock(youtubeDeck!.cues[idx])
                                  : hasSample
                                    ? `${cue.startSec.toFixed(1)}s`
                                    : '--'}
                          </span>
                        </div>
                        <div
                          className={`font-mono-num text-[9px] font-bold mt-0.5 truncate ${
                            isPadPlaying ? 'text-[var(--on-accent)]' : 'text-[var(--dim)]'
                          }`}
                        >
                          {hasYtCue ? 'YT CUE' : hasSample ? formatCueCompactMeta(cue) : 'IDLE'}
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

            {/* FX Anchor: Page Title + Clickable FX Selector Bars + 4 Ring Knobs + PaulStretch/Freeze + SL-2 Slicer */}
            <div id="deck-fx" className="scroll-mt-28 flex flex-col gap-3 border-t border-[var(--track)] pt-3">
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
                          className={`block w-5 sm:w-7 h-1.5 transition-colors rounded-[2px] ${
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

              {deckPage === 'GRAIN' && (() => {
                const syncOpt = GRAIN_SYNC_OPTIONS.find((o) => o.id === grainSync) ?? GRAIN_SYNC_OPTIONS[0];
                const ms =
                  syncOpt.beatsPerGrain > 0
                    ? Math.round((60000 / Math.max(50, Math.min(220, effectiveBpm))) * syncOpt.beatsPerGrain)
                    : Math.max(40, Math.round(grainSizeMs * 0.55));
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] px-2.5 py-1.5 text-[10px] font-mono-num">
                    <span className="text-[var(--dim)]">
                      {syncOpt.beatsPerGrain > 0
                        ? `LINK ${effectiveBpm} BPM · ${syncOpt.label} (${ms}ms)`
                        : `FREE · ${ms}ms density`}
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {GRAIN_SYNC_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setGrainSync(opt.id)}
                          className={`px-1.5 py-0.5 text-[9px] font-bold rounded-[2px] border cursor-pointer ${
                            grainSync === opt.id
                              ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                              : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Quick PaulStretch / Freeze Toggle Bar */}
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

              {/* Quick Glitch FX Toggle Bar */}
              <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void ensureFxGraph();
                      setGlitchParams((prev) => ({
                        ...prev,
                        enabled: !prev.enabled,
                        hold: prev.enabled ? false : prev.hold,
                      }));
                    }}
                    aria-pressed={glitchParams.enabled}
                    title="Toggle BPM-synced stereo Glitch FX (stutter, reverse, bitcrush, chaos)"
                    className={`px-2 py-1 text-[10px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
                      glitchParams.enabled
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    GLITCH {glitchParams.enabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void ensureFxGraph();
                      setGlitchParams((prev) => ({
                        ...prev,
                        enabled: !prev.hold ? true : prev.enabled,
                        hold: !prev.hold,
                      }));
                    }}
                    aria-pressed={glitchParams.hold}
                    title="Lock and repeat the current beat slice"
                    className={`px-2 py-1 text-[10px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
                      glitchParams.hold
                        ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    {glitchParams.hold ? 'STUTTERING' : 'STUTTER'}
                  </button>
                  <div className="flex items-center gap-1">
                    {GLITCH_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          void ensureFxGraph();
                          setGlitchParams((prev) => ({
                            ...prev,
                            enabled: true,
                            mode: m.id,
                          }));
                        }}
                        aria-pressed={glitchParams.mode === m.id}
                        className={`px-1.5 py-0.5 text-[9px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
                          glitchParams.mode === m.id
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                            : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 text-[10px] font-mono-num text-[var(--dim)]">
                  <span>{glitchParams.rate}</span>
                  <span>{effectiveBpm} BPM</span>
                  <button
                    type="button"
                    onClick={() => setDeckPage('GLITCH')}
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

            {/* 4-Channel Web Mixer (CH 1 FX Return, CH 2 Deck, CH 3 Quotes, CH 4 Radio) */}
            <WebMixerPanel
              state={mixerState}
              onChange={setMixerState}
              getAnalysers={getMixerAnalysers}
              ch1Badges={[
                ...(glitchParams.enabled || glitchParams.hold ? ['GLITCH'] : []),
                ...(psParams.enabled ? ['PS'] : []),
                ...(psParams.freeze ? ['FRZ'] : []),
                ...(sl2Params.enabled ? ['SL-2'] : []),
              ]}
              sl2Enabled={sl2Params.enabled}
              ch2Label={hasSample ? sampleLabel : 'Tape Deck'}
              ch3Label={liveVideoLabel || 'Archive / Quotes'}
              ch4Label={liveRadioLabel || 'Talk Radio'}
            />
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
                    onClick={() => toggleReversedLive(!reversed)}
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
                      const nextGrain = !grainMode;
                      setGrainMode(nextGrain);
                      if (isPlaying) {
                        const curSec = getCurrentPlayheadSec();
                        void startPlayback(curSec, {
                          grainMode: nextGrain,
                          loopStartSec: playStateRef.current.trimStartSec,
                          endSec: playStateRef.current.trimEndSec,
                        });
                      }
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
