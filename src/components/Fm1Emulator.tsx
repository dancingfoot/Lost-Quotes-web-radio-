import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { BookOpen, Link2, Maximize2, Minimize2, Power, Radio, RotateCcw, Sliders, Volume2, VolumeX, Zap } from 'lucide-react';
import {
  getLinkBeatState,
  type LinkSharedProps,
} from '../utils/abletonLink';
import {
  createDefaultSl2Params,
  type Sl2Params,
} from '../utils/sl2Slicer';
import { Sl2SlicerPanel } from './Sl2SlicerPanel';

const BTN = {
  FX: 0,
  SEL: 1,
  ENV: 2,
  LFO: 3,
  EDIT: 4,
  GLO: 5,
  HOME: 6,
  SAVE: 7,
  ARP: 8,
  SEQ: 9,
  PLAY: 10,
  REC: 11,
  'OCT-': 12,
  'OCT+': 13,
} as const;

type ButtonLabel = keyof typeof BTN;

const ENC = {
  SELECT: 0,
  ALGORITHM: 1,
  PRESETS: 2,
  KNOB1: 3,
  KNOB2: 4,
  KNOB3: 5,
  KNOB4: 6,
} as const;

const WHITE_K = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19, 21, 23, 24, 26];
const BLACK_K = [1, 3, 5, 8, 10, 13, 15, 17, 20, 22, 25];
const BLACK_AFTER = [0, 1, 2, 4, 5, 7, 8, 9, 11, 12, 14];

// 16 Punch-In FX mapped to the 16 white keys (inspired by charlesvestal/fm1-radio)
export const PUNCH_FX_LIST = [
  { idx: 0, keyNum: 1, label: 'LP FLT', desc: 'Low-Pass 460Hz' },
  { idx: 1, keyNum: 2, label: 'HP FLT', desc: 'High-Pass 1.8kHz' },
  { idx: 2, keyNum: 3, label: 'PHONE', desc: 'Driven Telephone Band' },
  { idx: 3, keyNum: 4, label: 'CRUSH', desc: '4-Bit Sample Crush' },
  { idx: 4, keyNum: 5, label: 'STUT 1/8', desc: 'Stutter 1/8 Beat' },
  { idx: 5, keyNum: 6, label: 'STUT 1/16', desc: 'Stutter 1/16 Beat' },
  { idx: 6, keyNum: 7, label: 'STUT 1/32', desc: 'Stutter 1/32 Beat' },
  { idx: 7, keyNum: 8, label: 'STUT 1/64', desc: 'Stutter 1/64 Buzz' },
  { idx: 8, keyNum: 9, label: 'TAPE STOP', desc: 'Turntable Tape Stop' },
  { idx: 9, keyNum: 10, label: 'REVERSE', desc: 'Reverse Buffer' },
  { idx: 10, keyNum: 11, label: 'CHOP 1/8', desc: '1/8 Rhythm Gate' },
  { idx: 11, keyNum: 12, label: 'CHOP 1/16', desc: '1/16 Rhythm Gate' },
  { idx: 12, keyNum: 13, label: 'RING MOD', desc: '185Hz Ring Mod' },
  { idx: 13, keyNum: 14, label: 'HALF SPD', desc: '0.5x Pitch Down' },
  { idx: 14, keyNum: 15, label: 'MUTE', desc: 'Signal Kill Switch' },
  { idx: 15, keyNum: 16, label: 'LO-FI', desc: 'Warm Lo-Fi Tape' },
] as const;

// fm1-sampler Theme-synced Hardware Casing Palette
const BODY = 'var(--surface)';
const TRAY = 'var(--bg)';
const KEY_W = 'var(--raised)';
const KEY_B = 'var(--text)';
const KNOB_COLOR = 'var(--raised)';
const BTNC = 'var(--bg)';
const LABEL = 'var(--text)';

const STORE_KEY = 'rtd-studio-fm1-store';

export interface Fm1EmulatorHandle {
  switchOn: () => Promise<void>;
  tuneExternalStream: (streamUrl: string, label: string) => void;
  isOn: boolean;
}

interface Fm1EmulatorProps extends Partial<LinkSharedProps> {
  onStatusChange?: (isOn: boolean) => void;
  audioContext: AudioContext | null;
  ensureAudioContext: () => Promise<AudioContext>;
  themeLight?: boolean;
}

interface ActiveStream {
  generation: number;
  abort: AbortController;
  cancelled: boolean;
  next?: () => void;
}

function loadStore(): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Record<string, number[]>;
  } catch {
    return {};
  }
}

function saveStore(raw: Record<string, Uint8Array>) {
  try {
    const out: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = Array.from(v);
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(out));
  } catch {
    // Ignore storage quota errors
  }
}

function makeSoftClipCurve(): Float32Array<ArrayBuffer> {
  const n = 256;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * 1.45);
  }
  return curve;
}

// Convert raw 240x240 RGB565 firmware screen into bold, rounded 480x480 Paper/Ink/Orange display synced with Theme.h
function renderThemeScreenFrame(
  fb: Uint16Array,
  lumMap: Float32Array,
  accentMap: Uint8Array,
  outImg: ImageData,
  light: boolean
) {
  for (let i = 0; i < 240 * 240; i++) {
    const v = fb[i];
    const p = ((v >> 8) | (v << 8)) & 0xffff;
    const r = ((p >> 11) & 31) / 31;
    const g = ((p >> 5) & 63) / 63;
    const b = (p & 31) / 31;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    lumMap[i] = lum < 0.08 ? 0 : lum;
    // Detect colored highlights/markers in firmware framebuffer to map to signature orange accent
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    accentMap[i] = maxC - minC > 0.28 && lum >= 0.15 ? 1 : 0;
  }

  const d = outImg.data;
  const W = 240;
  const W2 = 480;

  const bg: [number, number, number] = light ? [241, 239, 233] : [0, 0, 0];
  const track: [number, number, number] = light ? [196, 192, 180] : [64, 64, 64];
  const fg: [number, number, number] = light ? [17, 17, 17] : [255, 255, 255];
  const acc: [number, number, number] = light ? [255, 90, 10] : [255, 106, 31];

  for (let y = 0; y < 240; y++) {
    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y < 239 ? y + 1 : 239;

    for (let x = 0; x < 240; x++) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x < 239 ? x + 1 : 239;

      const idx0 = y * W + x;
      const c = lumMap[idx0];
      const n = lumMap[ym1 * W + x];
      const s = lumMap[yp1 * W + x];
      const w = lumMap[y * W + xm1];
      const e = lumMap[y * W + xp1];
      const nw = lumMap[ym1 * W + xm1];
      const ne = lumMap[ym1 * W + xp1];
      const sw = lumMap[yp1 * W + xm1];
      const se = lumMap[yp1 * W + xp1];

      const isAccent =
        accentMap[idx0] ||
        accentMap[ym1 * W + x] ||
        accentMap[yp1 * W + x] ||
        accentMap[y * W + xm1] ||
        accentMap[y * W + xp1];

      const subValues = [
        c > 0 ? Math.min(1, c * 1.18) : Math.max(n * 0.6, w * 0.6, nw * 0.34),
        c > 0 ? Math.min(1, c * 1.18) : Math.max(n * 0.6, e * 0.6, ne * 0.34),
        c > 0 ? Math.min(1, c * 1.18) : Math.max(s * 0.6, w * 0.6, sw * 0.34),
        c > 0 ? Math.min(1, c * 1.18) : Math.max(s * 0.6, e * 0.6, se * 0.34),
      ];

      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const val = subValues[sy * 2 + sx];
          const pxIdx = ((y * 2 + sy) * W2 + (x * 2 + sx)) * 4;
          if (val <= 0.05) {
            d[pxIdx] = bg[0];
            d[pxIdx + 1] = bg[1];
            d[pxIdx + 2] = bg[2];
            d[pxIdx + 3] = 255;
          } else if (isAccent && val >= 0.35) {
            const blend = Math.min(1, (val - 0.35) / 0.4 + 0.45);
            d[pxIdx] = Math.round(bg[0] + (acc[0] - bg[0]) * blend);
            d[pxIdx + 1] = Math.round(bg[1] + (acc[1] - bg[1]) * blend);
            d[pxIdx + 2] = Math.round(bg[2] + (acc[2] - bg[2]) * blend);
            d[pxIdx + 3] = 255;
          } else if (val < 0.44) {
            const t = val / 0.44;
            d[pxIdx] = Math.round(bg[0] + (track[0] - bg[0]) * t);
            d[pxIdx + 1] = Math.round(bg[1] + (track[1] - bg[1]) * t);
            d[pxIdx + 2] = Math.round(bg[2] + (track[2] - bg[2]) * t);
            d[pxIdx + 3] = 255;
          } else {
            const t = Math.min(1, (val - 0.44) / 0.42);
            d[pxIdx] = Math.round(track[0] + (fg[0] - track[0]) * t);
            d[pxIdx + 1] = Math.round(track[1] + (fg[1] - track[1]) * t);
            d[pxIdx + 2] = Math.round(track[2] + (fg[2] - track[2]) * t);
            d[pxIdx + 3] = 255;
          }
        }
      }
    }
  }
}

const ROW1: ButtonLabel[] = ['FX', 'SEL', 'ENV', 'LFO', 'EDIT', 'GLO'];
const ROW2: ButtonLabel[] = ['HOME', 'SAVE', 'ARP', 'SEQ', 'PLAY', 'REC'];

const BUTTON_MANUAL: Record<ButtonLabel, { role: string; desc: string }> = {
  FX: { role: 'Punch FX Shift', desc: 'Hold + White Keys 1–16 trigger live Punch-In DSP FX' },
  SEL: { role: 'Select / Page', desc: 'Cycle station bank or parameter focus' },
  ENV: { role: 'Envelope', desc: 'Amp/Mod envelope page on FM-1' },
  LFO: { role: 'LFO Mod', desc: 'LFO shape & depth page' },
  EDIT: { role: 'Patch Edit', desc: 'Enter operator / track edit view' },
  GLO: { role: 'Global', desc: 'Device tuning, Link & output settings' },
  HOME: { role: 'Radio Home', desc: 'Return to main radio tuner screen' },
  SAVE: { role: 'Save Slot', desc: 'Store preset / station bookmark to flash' },
  ARP: { role: 'Arpeggiator', desc: 'Toggle pattern arpeggiator' },
  SEQ: { role: 'Sequencer', desc: 'Open step sequencer view' },
  PLAY: { role: 'Play / Stop', desc: 'Start or stop transport / radio stream' },
  REC: { role: 'Record / Arm', desc: 'Arm loop capture / overdub' },
  'OCT-': { role: 'Octave -', desc: 'Shift keyboard range down one octave' },
  'OCT+': { role: 'Octave +', desc: 'Shift keyboard range up one octave' },
};

const KNOB_MANUAL = [
  { id: 'MASTER', role: 'Master Gain', desc: 'Main stereo hardware output volume', leftPct: 9.8, topPct: 15.3 },
  { id: 'SELECT', role: 'Browser / Value', desc: 'Scroll radio stations or menu items', leftPct: 20.4, topPct: 15.3 },
  { id: 'PRESETS', role: 'Preset Dial', desc: 'Jump between factory & saved patches', leftPct: 9.8, topPct: 31.9 },
  { id: 'ALGORITHM', role: 'FM Algo', desc: 'Select FM routing algorithm', leftPct: 20.4, topPct: 31.9 },
  { id: 'KNOB1', role: 'Param 1', desc: 'Context page parameter 1', leftPct: 61.8, topPct: 15.3 },
  { id: 'KNOB2', role: 'Param 2', desc: 'Context page parameter 2', leftPct: 72.0, topPct: 15.3 },
  { id: 'KNOB3', role: 'Param 3', desc: 'Context page parameter 3', leftPct: 82.2, topPct: 15.3 },
  { id: 'KNOB4', role: 'Param 4', desc: 'Context page parameter 4', leftPct: 92.4, topPct: 15.3 },
] as const;

type DelaySyncMode = 'free' | '1/4' | '1/8D' | '1/8';

export const Fm1Emulator = React.forwardRef<Fm1EmulatorHandle, Fm1EmulatorProps>(
  (
    {
      onStatusChange,
      ensureAudioContext,
      themeLight = true,
      linkEnabled = true,
      linkBpm = 120,
      linkBeatEpoch = 0,
      linkPeerCount = 1,
      onToggleLink,
      onLinkBpmChange,
      onLinkTap,
      onLinkResync,
    },
    ref
  ) => {
    const svgRef = useRef<SVGSVGElement | null>(null);
    const screenRef = useRef<HTMLCanvasElement | null>(null);
    const zoomScreenRef = useRef<HTMLCanvasElement | null>(null);
    const controlsRef = useRef<HTMLDivElement | null>(null);
    const deviceRef = useRef<HTMLDivElement | null>(null);

    const [isOn, setIsOn] = useState(false);
    const [starting, setStarting] = useState(false);
    const [muted, setMuted] = useState(false);
    const [shortcutsEnabled, setShortcutsEnabled] = useState(true);
    const [screenZoomed, setScreenZoomed] = useState(false);
    const [fxKeysMode, setFxKeysMode] = useState(false);
    const [fxButtonHeld, setFxButtonHeld] = useState(false);
    const [activeFxMask, setActiveFxMask] = useState(0);

    // Key Aftertouch -> Delay Send & Feedback states
    const [aftertouchEnabled, setAftertouchEnabled] = useState(true);
    const [delaySendButtonHeld, setDelaySendButtonHeld] = useState(false);
    const [delaySyncMode, setDelaySyncMode] = useState<DelaySyncMode>('free');
    const [delayTimeMs, setDelayTimeMs] = useState(310);
    const [baseDelayFeedback, setBaseDelayFeedback] = useState(0.28);
    const [delayWetMix, setDelayWetMix] = useState(0.85);
    const [livePressure, setLivePressure] = useState(0);
    const [liveDelaySend, setLiveDelaySend] = useState(0);
    const [liveDelayFeedback, setLiveDelayFeedback] = useState(0.28);

    // Ableton Link & BPM-synced Vocal Gate FX
    const [localBpm, setLocalBpm] = useState(120);
    const [sl2Params, setSl2Params] = useState<Sl2Params>(() => createDefaultSl2Params('single-2'));
    const [sl2ActiveStep, setSl2ActiveStep] = useState(-1);
    const [linkBeatIdx, setLinkBeatIdx] = useState(0);

    const effectiveBpm = linkEnabled ? linkBpm : localBpm;
    const setEffectiveBpm = (next: number) => {
      const clamped = Math.max(50, Math.min(220, Math.round(next)));
      if (linkEnabled && onLinkBpmChange) onLinkBpmChange(clamped);
      else setLocalBpm(clamped);
    };

    const effectiveDelayTimeMs =
      delaySyncMode === 'free'
        ? delayTimeMs
        : Math.max(
            80,
            Math.min(
              1400,
              Math.round(
                (60000 / effectiveBpm) *
                  (delaySyncMode === '1/4' ? 1 : delaySyncMode === '1/8D' ? 0.75 : 0.5)
              )
            )
          );

    const [statusText, setStatusText] = useState('OFF · Switch on M-VAVE FM-1 companion');
    const [streamLabel, setStreamLabel] = useState('Default station');
    const [alertText, setAlertText] = useState('');
    const [cpuLoad, setCpuLoad] = useState<number | null>(null);
    const [saidText, setSaidText] = useState('');
    const [resetArmed, setResetArmed] = useState(false);
    const [manualOverlayOn, setManualOverlayOn] = useState(false);
    const [chunksIn, setChunksIn] = useState(0);
    const [outLevelPct, setOutLevelPct] = useState(0);

    const nodeRef = useRef<AudioWorkletNode | null>(null);
    const punchFxNodeRef = useRef<AudioWorkletNode | null>(null);
    const sl2NodeRef = useRef<AudioWorkletNode | null>(null);
    const preampRef = useRef<GainNode | null>(null);
    const gainRef = useRef<GainNode | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null);
    const outLevelPeakRef = useRef(0);
    const delayNodesRef = useRef<{
      delay: DelayNode;
      send: GainNode;
      feedback: GainNode;
      wet: GainNode;
    } | null>(null);

    const activeStreamRef = useRef<ActiveStream | undefined>(undefined);
    const overrideStreamRef = useRef<{ url: string; label: string } | null>(null);
    const currentGenerationRef = useRef<number>(-1);
    const currentWasmUrlRef = useRef<string | null>(null);
    const chunksInRef = useRef(0);
    const bootFallbackUsedRef = useRef(false);
    const externalTunedRef = useRef(false);

    // Mutable refs accessed synchronously inside DOM listeners
    const shortcutsRef = useRef(true);
    shortcutsRef.current = shortcutsEnabled;
    const fxKeysModeRef = useRef(false);
    fxKeysModeRef.current = fxKeysMode;
    const activeFxMaskRef = useRef(0);
    activeFxMaskRef.current = activeFxMask;
    const aftertouchEnabledRef = useRef(true);
    aftertouchEnabledRef.current = aftertouchEnabled;
    const delaySendBtnRef = useRef(false);
    delaySendBtnRef.current = delaySendButtonHeld;
    const baseDelayFbRef = useRef(0.28);
    baseDelayFbRef.current = baseDelayFeedback;
    const effectiveBpmRef = useRef(120);
    effectiveBpmRef.current = effectiveBpm;
    const sl2ParamsRef = useRef<Sl2Params>(sl2Params);
    sl2ParamsRef.current = sl2Params;
    const lastFbRef = useRef<Uint16Array | null>(null);
    const lastEpochRef = useRef<number>(linkBeatEpoch);

    const panelApiRef = useRef<{
      syncLights: (btnBits: number, keyBits: number) => void;
      refreshLights: () => void;
      pulseButtons: (bits: number[], durationMs?: number) => void;
      setExternalFxMask: (mask: number) => void;
    } | null>(null);

    // Push live Punch-In FX bitmask to Punch FX worklet (legacy gate off; SL-2 Slicer handles gating)
    const pushFxMaskToWorklet = (mask: number) => {
      activeFxMaskRef.current = mask;
      setActiveFxMask(mask);
      punchFxNodeRef.current?.port.postMessage({
        type: 'fx',
        mask,
        bpm: effectiveBpmRef.current,
        gateMode: 'off',
        gateMix: 0,
      });
    };

    // Keep Punch FX BPM & SL-2 Slicer AudioWorklet synced with Ableton Link
    useEffect(() => {
      const epochChanged = lastEpochRef.current !== linkBeatEpoch;
      lastEpochRef.current = linkBeatEpoch;
      punchFxNodeRef.current?.port.postMessage({
        type: 'fx',
        mask: activeFxMaskRef.current,
        bpm: effectiveBpm,
        gateMode: 'off',
        gateMix: 0,
        beatReset: epochChanged,
      });
      sl2NodeRef.current?.port.postMessage({
        ...sl2Params,
        type: 'sl2',
        bpm: effectiveBpm,
        beatReset: epochChanged,
      });
      if (!sl2Params.enabled) {
        setSl2ActiveStep(-1);
      }
    }, [effectiveBpm, sl2Params, linkBeatEpoch, isOn]);

    // Ableton Link 4/4 Quantum Beat LED ticker
    useEffect(() => {
      const id = window.setInterval(() => {
        const { beatIndex } = getLinkBeatState(effectiveBpm, linkBeatEpoch || 0);
        setLinkBeatIdx((prev) => (prev === beatIndex ? prev : beatIndex));
      }, 32);
      return () => clearInterval(id);
    }, [effectiveBpm, linkBeatEpoch]);

    // Live Output Level Telemetry while FM-1 is active
    useEffect(() => {
      if (!isOn) {
        setOutLevelPct(0);
        return;
      }
      const id = window.setInterval(() => {
        const an = analyserRef.current;
        if (!an) return;
        const buf = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          const a = Math.abs(buf[i]);
          if (a > peak) peak = a;
        }
        outLevelPeakRef.current = peak;
        const pct = Math.min(100, Math.round(peak * 140));
        setOutLevelPct(pct);
      }, 90);
      return () => clearInterval(id);
    }, [isOn]);

    // Push live Key Pressure -> Delay Send & Feedback to Web Audio Delay
    const applyAftertouchDelay = (pressure: number, keysDownCount: number) => {
      const dn = delayNodesRef.current;
      const p = Math.max(0, Math.min(1, pressure));
      const sendActive =
        delaySendBtnRef.current || (aftertouchEnabledRef.current && keysDownCount > 0);

      const sendAmount = sendActive ? (keysDownCount > 0 ? 0.3 + p * 0.7 : 0.75) : 0;
      const fbAmount =
        keysDownCount > 0 && aftertouchEnabledRef.current
          ? Math.min(0.92, 0.14 + p * 0.78)
          : baseDelayFbRef.current;

      setLivePressure(keysDownCount > 0 ? p : 0);
      setLiveDelaySend(sendAmount);
      setLiveDelayFeedback(fbAmount);

      if (dn) {
        const now = dn.send.context.currentTime;
        dn.send.gain.setTargetAtTime(sendAmount, now, 0.015);
        dn.feedback.gain.setTargetAtTime(fbAmount, now, 0.02);
      }
    };

    // Sync effectiveDelayTimeMs, delayWetMix & baseDelayFeedback when changed via sliders or BPM sync
    useEffect(() => {
      const dn = delayNodesRef.current;
      if (!dn) return;
      const now = dn.delay.context.currentTime;
      dn.delay.delayTime.setTargetAtTime(effectiveDelayTimeMs / 1000, now, 0.03);
      dn.wet.gain.setTargetAtTime(delayWetMix, now, 0.02);
      if (livePressure === 0) {
        dn.feedback.gain.setTargetAtTime(baseDelayFeedback, now, 0.02);
        setLiveDelayFeedback(baseDelayFeedback);
      }
    }, [effectiveDelayTimeMs, baseDelayFeedback, delayWetMix, livePressure]);

    useEffect(() => {
      const dn = delayNodesRef.current;
      if (!dn) return;
      const sendActive = delaySendButtonHeld;
      const now = dn.send.context.currentTime;
      if (sendActive) {
        dn.send.gain.setTargetAtTime(0.75, now, 0.015);
        setLiveDelaySend(0.75);
      } else if (livePressure === 0) {
        dn.send.gain.setTargetAtTime(0, now, 0.03);
        setLiveDelaySend(0);
      }
    }, [delaySendButtonHeld, livePressure]);

    useEffect(() => {
      panelApiRef.current?.refreshLights();
    }, [fxKeysMode, fxButtonHeld]);

    const cancelActiveStream = () => {
      const cur = activeStreamRef.current;
      if (!cur) return;
      cur.cancelled = true;
      cur.abort.abort();
      cur.next?.();
      activeStreamRef.current = undefined;
    };

    const loadDemoAudio = (label?: string) => {
      if (!nodeRef.current) return;
      void ensureAudioContext().catch(() => {});
      cancelActiveStream();
      bootFallbackUsedRef.current = true;
      currentWasmUrlRef.current = null;
      chunksInRef.current = 0;
      setChunksIn(0);
      setAlertText('');
      setStreamLabel(label || 'Built-in Demo Channel');
      nodeRef.current.port.postMessage({ type: 'app', op: 'demo' });
    };

    const startStreamForGeneration = async (
      generation: number,
      rawUrl: string,
      isExternalOverride = false
    ) => {
      cancelActiveStream();
      if (!rawUrl || !nodeRef.current) return;
      setAlertText('');
      chunksInRef.current = 0;
      setChunksIn(0);

      const stream: ActiveStream = {
        generation,
        abort: new AbortController(),
        cancelled: false,
      };
      activeStreamRef.current = stream;

      const sendToWorklet = (op: string, detail: Record<string, unknown>, transfer: Transferable[] = []) => {
        if (activeStreamRef.current === stream && !stream.cancelled && nodeRef.current) {
          nodeRef.current.port.postMessage(
            { type: 'app', op, generation: stream.generation, ...detail },
            transfer
          );
        }
      };

      const canAutoFallback =
        !isExternalOverride &&
        !externalTunedRef.current &&
        !bootFallbackUsedRef.current &&
        generation <= 1;

      const bootWatchdog = canAutoFallback
        ? window.setTimeout(() => {
            if (
              activeStreamRef.current === stream &&
              !stream.cancelled &&
              chunksInRef.current === 0
            ) {
              loadDemoAudio('Built-in Demo Channel (Default stream slow)');
            }
          }, 5500)
        : null;

      try {
        const fetchTarget = rawUrl.startsWith('/')
          ? rawUrl
          : `/api/radio-stream?url=${encodeURIComponent(rawUrl)}`;

        const timeout = setTimeout(() => stream.abort.abort(), 16000);
        let response: Response;
        try {
          response = await fetch(fetchTarget, {
            signal: stream.abort.signal,
            credentials: 'omit',
            cache: 'no-store',
          });
        } finally {
          clearTimeout(timeout);
        }

        if (response.status === 415) {
          if (bootWatchdog) clearTimeout(bootWatchdog);
          stream.abort.abort();
          sendToWorklet('end', { status: 2 });
          if (canAutoFallback) {
            loadDemoAudio('Built-in Demo Channel');
          } else {
            setAlertText('Unsupported audio stream format.');
          }
          return;
        }
        if (!response.ok || !response.body) {
          if (bootWatchdog) clearTimeout(bootWatchdog);
          sendToWorklet('end', { status: 1 });
          if (canAutoFallback) {
            loadDemoAudio('Built-in Demo Channel');
          } else {
            setAlertText(`Stream unavailable (HTTP ${response.status}).`);
          }
          return;
        }

        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stream.cancelled) break;
          if (bootWatchdog) clearTimeout(bootWatchdog);
          for (let offset = 0; offset < value.length && !stream.cancelled; offset += 4096) {
            const bytes = value.slice(offset, offset + 4096);
            chunksInRef.current += 1;
            if (chunksInRef.current <= 3 || chunksInRef.current % 8 === 0) {
              setChunksIn(chunksInRef.current);
            }
            await new Promise<void>((resolve) => {
              stream.next = resolve;
              sendToWorklet('chunk', { bytes }, [bytes.buffer]);
            });
          }
        }
        if (bootWatchdog) clearTimeout(bootWatchdog);
        sendToWorklet('end', { status: 0 });
      } catch {
        if (bootWatchdog) clearTimeout(bootWatchdog);
        if (stream.cancelled) return;
        sendToWorklet('end', { status: 1 });
        if (canAutoFallback) {
          loadDemoAudio('Built-in Demo Channel (Offline fallback)');
        } else {
          setAlertText('Could not reach stream. Try another station or quote.');
        }
      }
    };

    // Build authentic Green-on-Black Terminal SVG Hardware Panel
    useEffect(() => {
      const svg = svgRef.current;
      const controls = controlsRef.current;
      const device = deviceRef.current;
      if (!svg || !controls || !device) return;

      svg.innerHTML = '';
      controls.innerHTML = '';

      const NS = 'http://www.w3.org/2000/svg';
      const el = (tag: string, attrs: Record<string, string | number>, parent: Element = svg) => {
        const e = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
        parent.appendChild(e);
        return e;
      };
      const svgText = (
        parent: Element,
        x: number,
        y: number,
        s: string,
        size: number,
        fill = LABEL,
        weight = 700
      ) => {
        const t = el(
          'text',
          {
            x,
            y,
            'text-anchor': 'middle',
            'font-family': '"Outfit", sans-serif',
            'font-size': size,
            'font-weight': weight,
            fill,
            'letter-spacing': '.04em',
            class: 'fm1-btn',
            'pointer-events': 'none',
          },
          parent
        );
        t.textContent = s;
        return t;
      };

      el('rect', {
        x: 4,
        y: 4,
        width: 992,
        height: 632,
        rx: 12,
        fill: BODY,
        stroke: 'var(--outline)',
        'stroke-width': 2,
      });

      interface KnobObj {
        g: Element;
        ind: Element;
        x: number;
        y: number;
        angle: number;
        role: number | 'master';
        name: string;
        hit?: HTMLDivElement;
      }

      const knobs: Record<string, KnobObj> = {};
      const addKnob = (x: number, y: number, r: number, label: string, role: number | 'master', name?: string) => {
        const g = el('g', { class: 'ctl knob' });
        el('circle', { cx: x, cy: y, r: r + 5, fill: TRAY }, g);
        el('circle', { cx: x, cy: y, r, fill: KNOB_COLOR, stroke: 'var(--outline)', 'stroke-width': 2 }, g);
        const ind = el(
          'line',
          {
            x1: x,
            y1: y - r + 5,
            x2: x,
            y2: y - r + 15,
            stroke: 'var(--accent)',
            'stroke-width': 3.5,
            'stroke-linecap': 'round',
          },
          g
        );
        svgText(g, x, y - r - 11, label, 15, 'var(--dim)');
        el('circle', { cx: x, cy: y, r: r + 14, fill: 'transparent' }, g);
        knobs[label] = { g, ind, x, y, angle: 0, role, name: name || label };
      };

      addKnob(98, 98, 24, 'MASTER', 'master');
      addKnob(204, 98, 24, 'SELECT', ENC.SELECT);
      addKnob(98, 204, 24, 'PRESETS', ENC.PRESETS);
      addKnob(204, 204, 24, 'ALGORITHM', ENC.ALGORITHM);
      for (let i = 0; i < 4; i++) {
        addKnob(618 + i * 102, 98, 22, `KNOB${i + 1}`, ENC[`KNOB${i + 1}` as keyof typeof ENC], `KNOB ${i + 1}`);
      }

      interface BtnObj {
        g: Element;
        bit: number;
        name: string;
        hit?: HTMLDivElement;
      }
      const buttons: Record<string, BtnObj> = {};
      const addButton = (x: number, y: number, w: number, h: number, label: ButtonLabel, two?: string) => {
        const g = el('g', { class: 'ctl' });
        el(
          'rect',
          { x, y, width: w, height: h, rx: 4, fill: BTNC, stroke: 'var(--outline)', 'stroke-width': 1.5, class: 'fm1-btnface' },
          g
        );
        if (two) {
          svgText(g, x + w / 2, y + h / 2 - 1, label, 12);
          svgText(g, x + w / 2, y + h / 2 + 12, two, 12);
        } else {
          svgText(g, x + w / 2, y + h / 2 + 5, label, 15);
        }
        buttons[label] = {
          g,
          bit: BTN[label],
          name: label === 'OCT-' ? 'OCT minus' : label === 'OCT+' ? 'OCT plus' : label,
        };
      };

      el('rect', { x: 52, y: 258, width: 204, height: 58, rx: 6, fill: TRAY });
      addButton(64, 268, 82, 38, 'OCT-');
      addButton(160, 268, 82, 38, 'OCT+');

      // Enlarged Screen Bezel Container
      el('rect', { x: 274, y: 28, width: 280, height: 280, rx: 8, fill: 'var(--bg)', stroke: 'var(--outline)', 'stroke-width': 2 });

      el('rect', { x: 572, y: 160, width: 396, height: 140, rx: 6, fill: TRAY });
      for (let i = 0; i < 6; i++) addButton(584 + i * 63, 174, 54, 48, ROW1[i]);
      for (let i = 0; i < 6; i++) {
        addButton(584 + i * 63, 236, 54, 48, ROW2[i], ROW2[i] === 'PLAY' ? 'STOP' : undefined);
      }

      interface KeyObj {
        g: Element;
        name: string;
        hit?: HTMLDivElement;
        whiteIdx?: number;
      }
      const keys: KeyObj[] = [];
      (function keybed(x0: number, y0: number, w: number, h: number) {
        el('rect', { x: x0, y: y0, width: w, height: h, rx: 6, fill: TRAY });
        const pitch = (w - 24) / 16;
        const kw = pitch * 0.78;
        BLACK_AFTER.forEach((a, k) => {
          const g = el('g', { class: 'ctl' });
          el(
            'rect',
            {
              x: x0 + 12 + (a + 1) * pitch - kw / 2,
              y: y0 + h * 0.06,
              width: kw,
              height: h * 0.33,
              rx: 4,
              fill: KEY_B,
              stroke: 'var(--outline)',
              'stroke-width': 1.5,
              class: 'fm1-keyface black',
            },
            g
          );
          keys[BLACK_K[k]] = { g, name: `Black key ${k + 1}` };
        });
        for (let i = 0; i < 16; i++) {
          const g = el('g', { class: 'ctl' });
          const kx = x0 + 12 + i * pitch + (pitch - kw) / 2;
          const ky = y0 + h * 0.43;
          const kh = h * 0.52;
          el(
            'rect',
            {
              x: kx,
              y: ky,
              width: kw,
              height: kh,
              rx: 4,
              fill: KEY_W,
              stroke: 'var(--outline)',
              'stroke-width': 1.5,
              class: 'fm1-keyface white',
            },
            g
          );
          svgText(g, kx + kw / 2, ky + kh - 14, String(i + 1), 11, 'var(--dim)', 700);
          keys[WHITE_K[i]] = { g, name: `White key ${i + 1}`, whiteIdx: i };
        }
      })(36, 340, 928, 270);

      const makeHit = (
        c: { g: Element; hit?: HTMLDivElement },
        parent: HTMLElement,
        attrs: Record<string, string | number>,
        cls?: string
      ) => {
        const b = (c.g as SVGGraphicsElement).getBBox();
        const d = document.createElement('div');
        d.className = 'fm1-hit' + (cls ? ' ' + cls : '');
        Object.assign(d.style, {
          left: `${b.x / 10}%`,
          top: `${b.y / 6.4}%`,
          width: `${b.width / 10}%`,
          height: `${b.height / 6.4}%`,
        });
        d.tabIndex = 0;
        for (const [k, v] of Object.entries(attrs)) d.setAttribute(k, String(v));
        d.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
        d.addEventListener('pointerdown', () => d.focus({ preventScroll: true }));
        parent.appendChild(d);
        c.hit = d;
      };

      const makeGroup = (label: string) => {
        const d = document.createElement('div');
        d.setAttribute('role', 'group');
        d.setAttribute('aria-label', label);
        controls.appendChild(d);
        return d;
      };

      const gKnobs = makeGroup('Knobs');
      const gButtons = makeGroup('Buttons');
      const gBlack = makeGroup('Black keys');
      const gWhite = makeGroup('White keys');

      let master = 3600;
      const masterPct = () => Math.round((master * 100) / 4096);
      for (const k of Object.values(knobs)) {
        if (k.role === 'master') {
          makeHit(
            k,
            gKnobs,
            {
              role: 'slider',
              'aria-label': 'MASTER',
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': masterPct(),
            },
            'knob'
          );
        } else {
          makeHit(
            k,
            gKnobs,
            { role: 'button', 'aria-label': k.name, title: 'Drag, scroll, or use Arrow keys' },
            'knob'
          );
        }
      }
      for (const lbl of ['OCT-', 'OCT+', ...ROW1, ...ROW2]) {
        makeHit(buttons[lbl], gButtons, { role: 'button', 'aria-label': buttons[lbl].name, 'aria-pressed': 'false' });
      }
      BLACK_K.forEach((n) =>
        makeHit(keys[n], gBlack, { role: 'button', 'aria-label': keys[n].name, 'aria-pressed': 'false' })
      );
      WHITE_K.forEach((n) =>
        makeHit(keys[n], gWhite, { role: 'button', 'aria-label': keys[n].name, 'aria-pressed': 'false' })
      );

      let btnMask = 0;
      let keyMask = 0;
      let latched = 0;
      let keyLatched = 0;
      let fxLatchMask = 0;
      const btnHeldBy = new Map<string, number>();
      const keyHeldBy = new Map<string, number>();
      const fxHeldBy = new Map<string, number>(); // pointerId -> white key index (0..15)
      const keyPressureById = new Map<string, { downY: number; pressure: number }>();
      const downAt = new Map<string, number>();
      let fxUsedForPunch = false;

      const post = (m: Record<string, unknown>) => {
        nodeRef.current?.port.postMessage(m);
      };

      const isOctaveButton = (bit: number) => bit === BTN['OCT-'] || bit === BTN['OCT+'];

      const isFxActiveNow = () => {
        let m = latched;
        for (const b of btnHeldBy.values()) m |= 1 << b;
        return fxKeysModeRef.current || (m & (1 << BTN.FX)) !== 0;
      };

      const syncPunchFx = () => {
        let fMask = fxLatchMask;
        for (const wi of fxHeldBy.values()) fMask |= 1 << wi;
        pushFxMaskToWorklet(fMask);
        keys.forEach((k) => {
          if (!k || k.whiteIdx === undefined) return;
          const isFxHeld = (fMask & (1 << k.whiteIdx)) !== 0;
          k.g.classList.toggle('fm1-latched', isFxHeld);
        });
      };

      const syncAftertouch = () => {
        const count = keyPressureById.size;
        if (count === 0) {
          applyAftertouchDelay(0, 0);
          return;
        }
        let maxP = 0;
        for (const info of keyPressureById.values()) {
          if (info.pressure > maxP) maxP = info.pressure;
        }
        applyAftertouchDelay(maxP, count);
      };

      const syncButtons = () => {
        let m = latched;
        for (const b of btnHeldBy.values()) m |= 1 << b;
        setFxButtonHeld((m & (1 << BTN.FX)) !== 0);
        if (m !== btnMask) {
          btnMask = m;
          post({ type: 'buttons', mask: m });
        }
        for (const b of Object.values(buttons)) {
          b.g.classList.toggle('fm1-held', !!(m & (1 << b.bit)));
          b.g.classList.toggle('fm1-latched', !!(latched & (1 << b.bit)));
          b.hit?.setAttribute('aria-pressed', m & (1 << b.bit) ? 'true' : 'false');
        }
      };

      const syncKeys = () => {
        let m = keyLatched;
        for (const k of keyHeldBy.values()) m |= 1 << k;
        if (m !== keyMask) {
          keyMask = m;
          post({ type: 'keys', mask: m });
        }
        keys.forEach((k, i) => {
          if (!k) return;
          k.g.classList.toggle('fm1-held', !!(m & (1 << i)));
          if (k.whiteIdx === undefined) {
            k.g.classList.toggle('fm1-latched', !!(keyLatched & (1 << i)));
          }
          k.hit?.setAttribute('aria-pressed', m & (1 << i) ? 'true' : 'false');
        });
      };

      const holdDown = (
        id: string,
        kind: 'btn' | 'key',
        v: number,
        downY = 0,
        initPressure = 0.42
      ) => {
        downAt.set(id, performance.now());
        if (kind === 'btn') {
          if (v === BTN.FX) {
            fxUsedForPunch = false;
          }
          btnHeldBy.set(id, v);
          syncButtons();
        } else {
          const whiteIdx = keys[v]?.whiteIdx;
          if (isFxActiveNow() && whiteIdx !== undefined) {
            fxUsedForPunch = true;
            fxHeldBy.set(id, whiteIdx);
            syncPunchFx();
          } else {
            keyHeldBy.set(id, v);
            // Continuous pressure/aftertouch is hardware-equipped on the 16 White Keys only (charlesvestal/fm1-velocity)
            if (whiteIdx !== undefined) {
              keyPressureById.set(id, { downY, pressure: initPressure });
              syncAftertouch();
            }
            syncKeys();
          }
        }
      };

      const letGo = (id: string) => {
        const hasBtn = btnHeldBy.has(id);
        const hasKey = keyHeldBy.has(id);
        const hasFx = fxHeldBy.has(id);
        if (!hasBtn && !hasKey && !hasFx) return;

        const at = downAt.get(id);
        const go = () => {
          if (downAt.get(id) !== at) return;
          downAt.delete(id);
          if (btnHeldBy.delete(id)) syncButtons();
          if (keyHeldBy.delete(id)) syncKeys();
          if (keyPressureById.delete(id)) syncAftertouch();
          if (fxHeldBy.delete(id)) syncPunchFx();
        };

        // Keep short tap minimum 55ms so firmware registers quick button clicks reliably
        const minWait = hasBtn && btnHeldBy.get(id) === BTN.FX && fxUsedForPunch ? 0 : 55;
        const wait = minWait - (performance.now() - (at ?? 0));
        if (wait > 0) setTimeout(go, wait);
        else go();
      };

      for (const b of Object.values(buttons)) {
        b.hit?.addEventListener('contextmenu', (e) => e.preventDefault());
        b.hit?.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (e.shiftKey || e.button === 2 || (e.button === 0 && isOctaveButton(b.bit))) {
            latched ^= 1 << b.bit;
            syncButtons();
            if (b.bit === BTN.FX) setFxKeysMode((latched & (1 << BTN.FX)) !== 0);
            return;
          }
          if (latched & (1 << b.bit)) {
            latched &= ~(1 << b.bit);
            syncButtons();
            if (b.bit === BTN.FX) setFxKeysMode(false);
            return;
          }
          b.hit?.setPointerCapture(e.pointerId);
          holdDown('p' + e.pointerId, 'btn', b.bit);
        });
      }

      keys.forEach((k, i) => {
        if (!k?.hit) return;
        k.hit.addEventListener('contextmenu', (e) => e.preventDefault());
        k.hit.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          const pid = 'p' + e.pointerId;
          // Shift+click or right-click latches FX punch key (when FX active) or latches key note
          if (e.shiftKey || e.button === 2) {
            if (isFxActiveNow() && k.whiteIdx !== undefined) {
              fxLatchMask ^= 1 << k.whiteIdx;
              syncPunchFx();
            } else {
              keyLatched ^= 1 << i;
              syncKeys();
            }
            return;
          }
          if (!isFxActiveNow() && (keyLatched & (1 << i))) {
            keyLatched &= ~(1 << i);
            syncKeys();
            return;
          }
          k.hit?.setPointerCapture(e.pointerId);
          const hwP = e.pressure > 0 && e.pressure !== 0.5 ? e.pressure : 0.42;
          holdDown(pid, 'key', i, e.clientY, hwP);
        });

        // Dynamic Aftertouch pressure while holding key: hardware e.pressure OR vertical press depth
        k.hit.addEventListener('pointermove', (e) => {
          const pid = 'p' + e.pointerId;
          const pInfo = keyPressureById.get(pid);
          if (pInfo) {
            const dragPressure = Math.max(0.05, Math.min(1.0, 0.42 + (e.clientY - pInfo.downY) / 52));
            const nextP =
              e.pressure > 0 && e.pressure !== 0.5
                ? Math.max(e.pressure, dragPressure)
                : dragPressure;
            pInfo.pressure = nextP;
            syncAftertouch();
          }
          // Slide across white keys if dragging horizontally while holding a white key
          if (WHITE_K.includes(i) && keyHeldBy.has(pid) && !isFxActiveNow()) {
            for (const w of WHITE_K) {
              const r = keys[w]?.hit?.getBoundingClientRect();
              if (r && e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top - 40 && e.clientY < r.bottom + 40) {
                if (keyHeldBy.get(pid) !== w) {
                  keyHeldBy.set(pid, w);
                  syncKeys();
                }
                return;
              }
            }
          }
        });

        // Wheel over held key fine-tunes pressure -> delay feedback
        k.hit.addEventListener(
          'wheel',
          (e) => {
            if (!keyPressureById.size) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.08 : -0.08;
            for (const info of keyPressureById.values()) {
              info.pressure = Math.max(0.05, Math.min(1, info.pressure + delta));
            }
            syncAftertouch();
          },
          { passive: false }
        );
      });

      const onPointerUp = (e: PointerEvent) => letGo('p' + e.pointerId);
      device.addEventListener('pointerup', onPointerUp);
      device.addEventListener('pointercancel', onPointerUp);
      device.addEventListener('lostpointercapture', onPointerUp);

      const drawKnob = (k: KnobObj) => {
        k.ind.setAttribute('transform', `rotate(${k.angle} ${k.x} ${k.y})`);
      };
      const turn = (k: KnobObj, n: number) => {
        if (!n) return;
        if (k.role === 'master') {
          master = Math.max(0, Math.min(4096, master + n * 64));
          k.angle = -135 + (270 * master) / 4096;
          k.hit?.setAttribute('aria-valuenow', String(masterPct()));
          post({ type: 'master', value: master });
        } else {
          k.angle = (k.angle + n * 18) % 360;
          post({ type: 'enc', role: k.role, n });
        }
        drawKnob(k);
      };

      for (const k of Object.values(knobs)) {
        if (k.role === 'master') {
          k.angle = -135 + (270 * master) / 4096;
          drawKnob(k);
        }
        let drag: { y: number; acc: number } | null = null;
        let wheel = 0;
        k.hit?.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          k.hit?.setPointerCapture(e.pointerId);
          drag = { y: e.clientY, acc: 0 };
        });
        k.hit?.addEventListener('pointermove', (e) => {
          if (!drag) return;
          drag.acc += drag.y - e.clientY;
          drag.y = e.clientY;
          const step = k.role === 'master' ? 3 : 7;
          const n = Math.trunc(drag.acc / step);
          if (n) {
            drag.acc -= n * step;
            turn(k, n);
          }
        });
        const endDrag = () => {
          drag = null;
        };
        k.hit?.addEventListener('pointerup', endDrag);
        k.hit?.addEventListener('pointercancel', endDrag);
        k.hit?.addEventListener(
          'wheel',
          (e) => {
            e.preventDefault();
            const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
            if (Math.abs(dy) >= 50) {
              turn(k, dy < 0 ? 1 : -1);
              wheel = 0;
              return;
            }
            wheel -= dy;
            const n = Math.trunc(wheel / 25);
            if (n) {
              wheel -= n * 25;
              turn(k, n);
            }
          },
          { passive: false }
        );
        k.hit?.addEventListener('keydown', (e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const big = k.role === 'master' ? 8 : 5;
          const deltaMap: Record<string, number> = {
            ArrowUp: 1,
            ArrowRight: 1,
            ArrowDown: -1,
            ArrowLeft: -1,
            PageUp: big,
            PageDown: -big,
          };
          const n = deltaMap[e.key];
          if (n) {
            turn(k, n);
            e.preventDefault();
            e.stopPropagation();
          }
        });
      }

      const KEYMAP: Record<string, { key?: number; btn?: number }> = {};
      'qwertyui'.split('').forEach((c, i) => (KEYMAP['Key' + c.toUpperCase()] = { key: WHITE_K[i] }));
      'asdfghjk'.split('').forEach((c, i) => (KEYMAP['Key' + c.toUpperCase()] = { key: WHITE_K[8 + i] }));
      '1234567890'.split('').forEach((c, i) => (KEYMAP['Digit' + c] = { key: BLACK_K[i] }));
      KEYMAP.Minus = { key: BLACK_K[10] };
      Object.assign(KEYMAP, {
        KeyP: { btn: BTN.PLAY },
        KeyO: { btn: BTN.REC },
        KeyB: { btn: BTN.FX }, // Hold B + press Q..K for quick Punch FX
        Escape: { btn: BTN.HOME },
        KeyZ: { btn: BTN['OCT-'] },
        KeyX: { btn: BTN['OCT+'] },
      });

      const onControlsKeyDown = (e: KeyboardEvent) => {
        if (!nodeRef.current || !shortcutsRef.current || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
          turn(knobs.SELECT, e.code === 'ArrowUp' ? 1 : -1);
          e.preventDefault();
          return;
        }
        const m = KEYMAP[e.code];
        if (!m || e.repeat) return;
        e.preventDefault();
        if (m.key !== undefined) {
          holdDown('k' + e.code, 'key', m.key, 0, e.shiftKey ? 0.9 : 0.55);
        } else if (m.btn !== undefined) {
          holdDown('k' + e.code, 'btn', m.btn);
        }
      };

      const onKeyUp = (e: KeyboardEvent) => letGo('k' + e.code);
      controls.addEventListener('keydown', onControlsKeyDown);
      window.addEventListener('keyup', onKeyUp);

      let lastFrameBtnBits = 0;
      let lastFrameKeyBits = 0;

      panelApiRef.current = {
        syncLights(btnBits: number, keyBits: number) {
          lastFrameBtnBits = btnBits;
          lastFrameKeyBits = keyBits;
          for (const b of Object.values(buttons)) {
            b.g.classList.toggle('fm1-lit', !!(btnBits & (1 << b.bit)));
          }
          const fMask = activeFxMaskRef.current;
          const fxLive = isFxActiveNow();
          keys.forEach((k, i) => {
            if (!k) return;
            const punchHighlighted =
              fxLive && k.whiteIdx !== undefined && (fMask === 0 || (fMask & (1 << k.whiteIdx)) !== 0);
            k.g.classList.toggle('fm1-lit', punchHighlighted || !!(keyBits & (1 << i)));
          });
        },
        refreshLights() {
          this.syncLights(lastFrameBtnBits, lastFrameKeyBits);
        },
        pulseButtons(bits: number[], durationMs = 70) {
          bits.forEach((bit, idx) => {
            setTimeout(() => {
              const id = `auto-${bit}`;
              holdDown(id, 'btn', bit);
              setTimeout(() => letGo(id), durationMs);
            }, idx * (durationMs + 45));
          });
        },
        setExternalFxMask(mask: number) {
          fxLatchMask = mask >>> 0;
          syncPunchFx();
          panelApiRef.current?.syncLights(lastFrameBtnBits, lastFrameKeyBits);
        },
      };

      return () => {
        device.removeEventListener('pointerup', onPointerUp);
        device.removeEventListener('pointercancel', onPointerUp);
        device.removeEventListener('lostpointercapture', onPointerUp);
        controls.removeEventListener('keydown', onControlsKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      };
    }, []);

    // Theme-Synced Bold & Rounded Supersampled Display Renderer
    const drawFbRef = useRef<((fb: Uint16Array) => void) | null>(null);
    useEffect(() => {
      const screenEl = screenRef.current;
      if (!screenEl) return;
      const ctx = screenEl.getContext('2d');
      if (!ctx) return;

      const lcd480 = document.createElement('canvas');
      lcd480.width = 480;
      lcd480.height = 480;
      const lctx = lcd480.getContext('2d');
      if (!lctx) return;

      const outImg = lctx.createImageData(480, 480);
      const lumMap = new Float32Array(240 * 240);
      const accentMap = new Uint8Array(240 * 240);

      const blitTo = (target: HTMLCanvasElement | null) => {
        if (!target) return;
        const tctx = target.getContext('2d');
        if (!tctx) return;
        tctx.imageSmoothingEnabled = true;
        tctx.imageSmoothingQuality = 'high';
        tctx.clearRect(0, 0, target.width, target.height);
        tctx.drawImage(lcd480, 0, 0, target.width, target.height);
      };

      const fit = () => {
        const px = screenEl.getBoundingClientRect().width * (window.devicePixelRatio || 1);
        const n = Math.max(480, Math.round(px));
        if (screenEl.width !== n) {
          screenEl.width = n;
          screenEl.height = n;
          blitTo(screenEl);
        }
      };
      const ro = new ResizeObserver(fit);
      ro.observe(screenEl);

      drawFbRef.current = (fb: Uint16Array) => {
        lastFbRef.current = fb;
        renderThemeScreenFrame(fb, lumMap, accentMap, outImg, themeLight);
        lctx.putImageData(outImg, 0, 0);
        blitTo(screenEl);
        blitTo(zoomScreenRef.current);
      };

      if (lastFbRef.current) {
        drawFbRef.current(lastFbRef.current);
      }

      return () => ro.disconnect();
    }, [screenZoomed, themeLight]);

    const switchOn = async () => {
      if (isOn || starting) return;
      setStarting(true);
      setAlertText('');
      bootFallbackUsedRef.current = false;
      externalTunedRef.current = false;
      setStatusText('BOOTING FM-1 TERMINAL FIRMWARE...');
      try {
        const ac = await ensureAudioContext();
        const [wasm, catalog, demo] = await Promise.all([
          fetch('/emu/app.wasm').then((r) => {
            if (!r.ok) throw new Error(`app.wasm HTTP ${r.status}`);
            return r.arrayBuffer();
          }),
          fetch('/emu/stations.bin').then((r) => {
            if (!r.ok) throw new Error(`stations.bin HTTP ${r.status}`);
            return r.arrayBuffer();
          }),
          fetch('/emu/demo-scene.bin')
            .then((r) => (r.ok ? r.arrayBuffer() : null))
            .catch(() => null),
          ac.audioWorklet
            .addModule('/emu/app_worklet.js')
            .then(() => ac.audioWorklet.addModule('/emu/worklet.js'))
            .then(() => ac.audioWorklet.addModule('/emu/punch_fx_worklet.js'))
            .then(() => ac.audioWorklet.addModule('/emu/sl2_slicer_worklet.js')),
        ]);

        const node = new AudioWorkletNode(ac, 'fm1', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        // WASM firmware outputs quiet PCM (~0.005–0.035 peaks), so apply +21.6dB makeup before Punch-In FX & SL-2
        const preamp = ac.createGain();
        preamp.gain.value = 12.0;

        const punchFxNode = new AudioWorkletNode(ac, 'fm1-punch-fx', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });

        const sl2Node = new AudioWorkletNode(ac, 'sl2-slicer', {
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

        // Aftertouch Dub Delay Send Network (fed after Punch-In FX + SL-2 Slicer so echoes carry sliced stereo pan)
        const delay = ac.createDelay(1.5);
        delay.delayTime.value = effectiveDelayTimeMs / 1000;
        const send = ac.createGain();
        send.gain.value = 0;
        const feedback = ac.createGain();
        feedback.gain.value = baseDelayFeedback;
        const softClip = ac.createWaveShaper();
        softClip.curve = makeSoftClipCurve();
        const wet = ac.createGain();
        wet.gain.value = delayWetMix;

        const limiter = ac.createDynamicsCompressor();
        limiter.threshold.value = -6;
        limiter.knee.value = 6;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.12;

        const gain = ac.createGain();
        gain.gain.value = muted ? 0 : 1;

        const analyser = ac.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;

        node.connect(preamp);
        preamp.connect(punchFxNode);
        punchFxNode.connect(sl2Node);
        sl2Node.connect(limiter);

        // Delay send parallel loop fed after SL-2 Slicer
        sl2Node.connect(send);
        send.connect(delay);
        delay.connect(feedback);
        feedback.connect(softClip);
        softClip.connect(delay);
        delay.connect(wet);
        wet.connect(limiter);

        limiter.connect(gain);
        gain.connect(analyser);
        analyser.connect(ac.destination);

        nodeRef.current = node;
        preampRef.current = preamp;
        punchFxNodeRef.current = punchFxNode;
        sl2NodeRef.current = sl2Node;
        gainRef.current = gain;
        analyserRef.current = analyser;
        delayNodesRef.current = { delay, send, feedback, wet };

        const ready = new Promise<void>((resolve, reject) => {
          let bootSettled = false;
          node.addEventListener('processorerror', () => reject(new Error('AudioWorklet failed to start')), {
            once: true,
          });
          node.port.onmessage = (e) => {
            const m = e.data;
            if (m.type === 'ready') {
              bootSettled = true;
              resolve();
            } else if (m.type === 'rebooted') {
              setAlertText('');
            } else if (m.type === 'error') {
              setAlertText(m.message || 'Emulator error');
              if (!bootSettled) reject(new Error(m.message || 'Emulator error'));
            } else if (m.type === 'frame') {
              if (m.fb && drawFbRef.current) drawFbRef.current(m.fb);
              panelApiRef.current?.syncLights(m.buttons || 0, m.keys || 0);
              if (m.load !== undefined) setCpuLoad(m.load);
              if (m.store) saveStore(m.store);
              if (m.said) {
                const decoded = new TextDecoder().decode(new Uint8Array(m.said));
                if (decoded.trim()) setSaidText(decoded.replace(/[^\x20-\x7e]+/g, ' ').trim());
              }
            } else if (m.type === 'app') {
              if (m.op === 'tune') {
                currentGenerationRef.current = m.generation;
                currentWasmUrlRef.current = m.url;
                const override = overrideStreamRef.current;
                if (override && m.url) {
                  overrideStreamRef.current = null;
                  setStreamLabel(override.label);
                  void startStreamForGeneration(m.generation, override.url, true);
                } else if (m.url) {
                  setStreamLabel(m.url.replace(/^https?:\/\//, '').slice(0, 46));
                  void startStreamForGeneration(m.generation, m.url, false);
                } else {
                  cancelActiveStream();
                }
              } else if (m.op === 'next' && m.generation === activeStreamRef.current?.generation) {
                activeStreamRef.current?.next?.();
              }
            }
          };
        });

        const transfers: Transferable[] = demo ? [wasm, catalog, demo] : [wasm, catalog];
        node.port.postMessage(
          { type: 'load', wasm, catalog, demo, store: loadStore(), master: 3600 },
          transfers
        );
        await ready;
        await ac.resume();

        if (controlsRef.current) {
          controlsRef.current.inert = false;
        }
        setIsOn(true);
        setStatusText(
          ac.sampleRate === 44100
            ? 'ONLINE · 44.1 kHz'
            : `ONLINE · ${ac.sampleRate} Hz`
        );
        onStatusChange?.(true);

        // Safety watchdog: if default boot stream fails to produce audible output within 4.5s, fall back to built-in demo loop
        window.setTimeout(() => {
          if (
            nodeRef.current === node &&
            !externalTunedRef.current &&
            !bootFallbackUsedRef.current &&
            outLevelPeakRef.current < 0.012
          ) {
            loadDemoAudio('Built-in Demo Loop (Auto-switched for audio)');
          }
        }, 4500);
      } catch (err) {
        setAlertText(err instanceof Error ? err.message : 'Could not start FM-1 emulator.');
        setStatusText('OFFLINE');
        onStatusChange?.(false);
      } finally {
        setStarting(false);
      }
    };

    const tuneExternalStream = (streamUrl: string, label: string) => {
      if (!isOn || !nodeRef.current) return;
      void ensureAudioContext().catch(() => {});
      externalTunedRef.current = true;
      if (currentGenerationRef.current >= 0 && currentWasmUrlRef.current) {
        setStreamLabel(label);
        void startStreamForGeneration(currentGenerationRef.current, streamUrl, true);
      } else {
        cancelActiveStream();
        overrideStreamRef.current = { url: streamUrl, label };
        setStreamLabel(label);
        chunksInRef.current = 0;
        setChunksIn(0);
        nodeRef.current.port.postMessage({ type: 'reboot_radio' });
      }
    };

    useImperativeHandle(ref, () => ({
      switchOn,
      tuneExternalStream,
      isOn,
    }));

    const toggleMute = () => {
      const next = !muted;
      setMuted(next);
      if (gainRef.current) gainRef.current.gain.value = next ? 0 : 1;
    };

    const handleFactoryReset = () => {
      if (!resetArmed) {
        setResetArmed(true);
        setTimeout(() => setResetArmed(false), 4000);
        return;
      }
      localStorage.removeItem(STORE_KEY);
      window.location.reload();
    };

    const activeFxNames = PUNCH_FX_LIST.filter((f) => (activeFxMask & (1 << f.idx)) !== 0).map(
      (f) => f.label
    );
    const fxModeLive = fxKeysMode || fxButtonHeld;

    return (
      <section
        id="emulator"
        className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-4 sm:p-5 flex flex-col gap-4"
      >
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-[var(--text)]">
              FM-1 Hardware &amp; Punch-In FX Unit
            </h2>
            <p className="text-xs font-mono-num text-[var(--dim)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                {statusText}
                {isOn && streamLabel ? ` · INPUT: ${streamLabel}` : ''}
              </span>
              {isOn && (
                <span className="text-[var(--accent)] font-bold">
                  {chunksIn > 0 ? `IN ${chunksIn} pkts · ` : ''}OUT {outLevelPct}%
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFxKeysMode((v) => !v)}
              aria-pressed={fxModeLive}
              title="Latch FX Keys mode: hold any white key (1–16) to trigger Punch-In FX"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                fxModeLive
                  ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                  : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              {fxModeLive ? 'FX Keys: Armed' : 'FX Keys (1–16)'}
            </button>

            <button
              type="button"
              onClick={() => setAftertouchEnabled((v) => !v)}
              aria-pressed={aftertouchEnabled}
              title="Pressing keys sends signal to Delay; press harder/drag down for higher Feedback"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                aftertouchEnabled
                  ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--accent)]'
                  : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              Aftertouch → Delay
            </button>

            <button
              type="button"
              onClick={() => setScreenZoomed((v) => !v)}
              aria-pressed={screenZoomed}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                screenZoomed
                  ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                  : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
              }`}
            >
              {screenZoomed ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {screenZoomed ? 'Hide Large Display' : 'Zoom Display'}
            </button>

            {isOn && (
              <button
                type="button"
                onClick={() => loadDemoAudio()}
                className="px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
              >
                Demo Radio
              </button>
            )}
            <button
              type="button"
              onClick={toggleMute}
              aria-pressed={muted}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                muted
                  ? 'bg-[var(--bad)] border-[var(--bad)] text-white'
                  : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)]'
              }`}
            >
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              {muted ? 'Muted' : 'Mute'}
            </button>
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold text-[var(--text)] bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={shortcutsEnabled}
                onChange={(e) => setShortcutsEnabled(e.target.checked)}
              />
              Keys
            </label>
            <button
              type="button"
              onClick={handleFactoryReset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {resetArmed ? 'Confirm Reset' : 'Reset'}
            </button>
            <button
              type="button"
              onClick={() => setManualOverlayOn((v) => !v)}
              aria-pressed={manualOverlayOn}
              title="Toggle on-device Key Manual & Aftertouch Reference Overlay"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                manualOverlayOn
                  ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                  : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              {manualOverlayOn ? 'Manual Overlay: ON' : 'Manual Overlay: OFF'}
            </button>
          </div>
        </div>

        {/* Optional Enlarged Screen Mirror */}
        {screenZoomed && (
          <div className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-4 grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
            <div className="md:col-span-5 flex justify-center">
              <canvas
                ref={zoomScreenRef}
                width={480}
                height={480}
                className="w-full max-w-[320px] aspect-square rounded-[4px] border-2 border-[var(--outline)] bg-[var(--bg)]"
              />
            </div>
            <div className="md:col-span-7 flex flex-col gap-3">
              <div className="text-xs font-mono-num font-bold text-[var(--accent)]">
                FM-1 DISPLAY MIRROR · 2× ROUNDED BOLD UPSCALING
              </div>
              <div className="font-display text-2xl font-bold text-[var(--text)] tracking-tight leading-snug">
                {saidText || (isOn ? `TUNED: ${streamLabel}` : 'SYSTEM OFF — SWITCH ON TO DISPLAY')}
              </div>
              <p className="text-sm text-[var(--dim)] leading-relaxed">
                Hold <strong className="text-[var(--text)]">FX</strong> (or toggle <strong className="text-[var(--text)]">FX Keys</strong>) and press white keys <strong className="text-[var(--text)]">1–16</strong> for live Stutter, Tape Stop, Reverse, Half Speed, Bitcrush, and Filters. Press any white key with <strong className="text-[var(--text)]">Aftertouch → Delay</strong> active and drag down/up to sweep delay feedback.
              </p>
            </div>
          </div>
        )}

        {/* Interactive FM-1 SVG & Canvas Panel with Optional Manual & Aftertouch Overlay */}
        <div className="overflow-x-auto pb-1">
          <div ref={deviceRef} className="fm1-device mx-auto max-w-[1040px]">
            <svg ref={svgRef} viewBox="0 0 1000 640" aria-hidden="true" focusable="false" />
            <canvas
              ref={screenRef}
              width={480}
              height={480}
              className="fm1-screen-canvas"
              aria-label="FM-1 display"
            />
            <div ref={controlsRef} role="group" aria-label="FM-1 panel" inert={!isOn || undefined} />

            {/* Hardware Manual & Aftertouch Visual Overlay (toggleable ON/OFF, non-blocking pointer-events-none) */}
            {manualOverlayOn && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-[12px]"
              >
                {/* Knobs */}
                {KNOB_MANUAL.map((km) => (
                  <div
                    key={km.id}
                    style={{ left: `${km.leftPct}%`, top: `${km.topPct + 3.6}%` }}
                    className=" -translate-x-1/2 -translate-y-1/2 absolute px-1.5 py-0.5 rounded-[2px] bg-black/85 border border-[var(--accent)] text-[9px] font-mono-num font-bold text-white whitespace-nowrap shadow"
                  >
                    {km.role}
                  </div>
                ))}

                {/* Octave Buttons */}
                <div
                  style={{ left: '6.4%', top: '41.8%', width: '8.2%', height: '5.9%' }}
                  className="absolute flex items-end justify-center pb-0.5"
                >
                  <span className="px-1 py-[1px] rounded-[2px] bg-black/85 text-[8px] font-mono-num font-bold text-neutral-300 border border-white/25 whitespace-nowrap">
                    OCT- · NO AT
                  </span>
                </div>
                <div
                  style={{ left: '16.0%', top: '41.8%', width: '8.2%', height: '5.9%' }}
                  className="absolute flex items-end justify-center pb-0.5"
                >
                  <span className="px-1 py-[1px] rounded-[2px] bg-black/85 text-[8px] font-mono-num font-bold text-neutral-300 border border-white/25 whitespace-nowrap">
                    OCT+ · NO AT
                  </span>
                </div>

                {/* ROW1 Panel Buttons (x=584 + i*63, y=174, w=54, h=48 -> %) */}
                {ROW1.map((lbl, idx) => (
                  <div
                    key={lbl}
                    style={{
                      left: `${(584 + idx * 63) / 10}%`,
                      top: `${174 / 6.4}%`,
                      width: '5.4%',
                      height: `${48 / 6.4}%`,
                    }}
                    className="absolute flex flex-col items-center justify-end p-0.5"
                  >
                    <span className="px-1 rounded-[2px] bg-black/90 text-[7px] font-mono-num font-bold text-[var(--accent)] leading-tight whitespace-nowrap">
                      {BUTTON_MANUAL[lbl].role}
                    </span>
                    <span className="text-[6.5px] font-mono-num font-bold text-neutral-300 bg-black/75 px-0.5 rounded-[1px]">
                      NO AT
                    </span>
                  </div>
                ))}

                {/* ROW2 Panel Buttons (y=236 -> %) */}
                {ROW2.map((lbl, idx) => (
                  <div
                    key={lbl}
                    style={{
                      left: `${(584 + idx * 63) / 10}%`,
                      top: `${236 / 6.4}%`,
                      width: '5.4%',
                      height: `${48 / 6.4}%`,
                    }}
                    className="absolute flex flex-col items-center justify-end p-0.5"
                  >
                    <span className="px-1 rounded-[2px] bg-black/90 text-[7px] font-mono-num font-bold text-[var(--accent)] leading-tight whitespace-nowrap">
                      {BUTTON_MANUAL[lbl].role}
                    </span>
                    <span className="text-[6.5px] font-mono-num font-bold text-neutral-300 bg-black/75 px-0.5 rounded-[1px]">
                      NO AT
                    </span>
                  </div>
                ))}

                {/* 11 Black Keys — Trigger Only (NO AT) */}
                {BLACK_AFTER.map((a, k) => {
                  const pitch = (928 - 24) / 16;
                  const kw = pitch * 0.78;
                  const bx = 36 + 12 + (a + 1) * pitch - kw / 2;
                  const by = 340 + 270 * 0.06;
                  const bh = 270 * 0.33;
                  return (
                    <div
                      key={`blk-${k}`}
                      style={{
                        left: `${bx / 10}%`,
                        top: `${by / 6.4}%`,
                        width: `${kw / 10}%`,
                        height: `${bh / 6.4}%`,
                      }}
                      className="absolute flex flex-col items-center justify-center p-0.5"
                    >
                      <span className="px-1 py-0.5 rounded-[2px] bg-black/90 border border-white/30 text-[7px] font-mono-num font-bold text-neutral-200 leading-none">
                        NO AT
                      </span>
                    </div>
                  );
                })}

                {/* 16 White Keys — Aftertouch Pressure Enabled (AT) + Punch FX label */}
                {PUNCH_FX_LIST.map((fx, i) => {
                  const pitch = (928 - 24) / 16;
                  const kw = pitch * 0.78;
                  const wx = 36 + 12 + i * pitch + (pitch - kw) / 2;
                  const wy = 340 + 270 * 0.43;
                  const wh = 270 * 0.52;
                  return (
                    <div
                      key={`wht-${fx.idx}`}
                      style={{
                        left: `${wx / 10}%`,
                        top: `${wy / 6.4}%`,
                        width: `${kw / 10}%`,
                        height: `${wh / 6.4}%`,
                      }}
                      className="absolute flex flex-col items-center justify-start pt-1.5 gap-1 px-0.5"
                    >
                      <span className="px-1 py-0.5 rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] text-[7.5px] font-mono-num font-bold leading-none shadow">
                        AT
                      </span>
                      <span className="text-[7px] font-mono-num font-bold text-white bg-black/85 px-1 py-0.5 rounded-[2px] text-center leading-tight max-w-full truncate">
                        {fx.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {!isOn && (
              <div className="absolute inset-0 z-20 grid place-items-center bg-black/45 rounded-[12px] backdrop-blur-[1px]">
                <button
                  type="button"
                  disabled={starting}
                  onClick={() => void switchOn()}
                  className="inline-flex items-center gap-2.5 px-6 py-3 rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] font-display text-lg font-bold tracking-wide hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  <Power className="w-5 h-5" />
                  {starting ? 'BOOTING FM-1...' : 'SWITCH ON FM-1'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* FM-1 Ableton Link & BPM-Synced Vocal Gate Engine (w0ts/jank Mode Jank) */}
        <div className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-3.5 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {onToggleLink && (
                <button
                  type="button"
                  onClick={onToggleLink}
                  aria-pressed={linkEnabled}
                  title="Sync FM-1 Gate & Delay tempo with Web Editor"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap ${
                    linkEnabled
                      ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                      : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)]'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  ABLETON LINK {linkEnabled ? 'ON' : 'OFF'}
                </button>
              )}
              <div className="flex items-center gap-1" title="4/4 Ableton Link Quantum Phase">
                {[0, 1, 2, 3].map((b) => (
                  <span
                    key={b}
                    className={`w-2.5 h-2.5 rounded-full transition-colors ${
                      linkBeatIdx === b
                        ? b === 0
                          ? 'bg-[var(--accent)]'
                          : 'bg-[var(--text)]'
                        : 'bg-[var(--track)]'
                    }`}
                  />
                ))}
              </div>
              <span className="text-[11px] font-mono-num text-[var(--dim)]">
                {linkPeerCount} PEER{linkPeerCount === 1 ? '' : 'S'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold font-mono-num text-[var(--accent)]">
                {effectiveBpm} BPM
              </span>
              <input
                type="range"
                min={50}
                max={220}
                value={effectiveBpm}
                onChange={(e) => setEffectiveBpm(Number(e.target.value))}
                className="w-24 sm:w-28 accent-[var(--accent)] cursor-pointer"
              />
              {onLinkTap && (
                <button
                  type="button"
                  onClick={onLinkTap}
                  className="px-2.5 py-1 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
                >
                  TAP
                </button>
              )}
              {onLinkResync && (
                <button
                  type="button"
                  onClick={onLinkResync}
                  title="Reset phase to Beat 1 (CLOCK/RESET)"
                  className="px-2.5 py-1 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  RST
                </button>
              )}
            </div>
          </div>

          <Sl2SlicerPanel
            title="FM-1 SL-2 SLICER"
            params={sl2Params}
            bpm={effectiveBpm}
            activeStep={sl2ActiveStep}
            onChange={setSl2Params}
          />
        </div>

        {/* Interactive Punch-In FX Bar (16 White Keys) + Aftertouch Delay Control Strip */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-3.5">
          {/* Aftertouch -> Delay Performance & Telemetry */}
          <div className="lg:col-span-5 flex flex-col gap-2.5 border-b lg:border-b-0 lg:border-r border-[var(--outline)] pb-3 lg:pb-0 lg:pr-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--text)]">
                Key Aftertouch → Delay Send &amp; Feedback
              </span>
              <button
                type="button"
                disabled={!isOn}
                onPointerDown={() => setDelaySendButtonHeld(true)}
                onPointerUp={() => setDelaySendButtonHeld(false)}
                onPointerLeave={() => setDelaySendButtonHeld(false)}
                onPointerCancel={() => setDelaySendButtonHeld(false)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-[2px] border cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                  delaySendButtonHeld || liveDelaySend > 0.05
                    ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                    : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                }`}
              >
                <Radio className="w-3 h-3" />
                {delaySendButtonHeld ? 'SENDING TO DELAY' : 'Hold: Send to Delay'}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 text-[11px] font-mono-num">
                <span className="text-[var(--dim)] mr-1">SYNC:</span>
                {(['free', '1/4', '1/8D', '1/8'] as DelaySyncMode[]).map((sm) => (
                  <button
                    key={sm}
                    type="button"
                    onClick={() => setDelaySyncMode(sm)}
                    className={`px-2 py-0.5 font-bold rounded-[2px] border cursor-pointer ${
                      delaySyncMode === sm
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--text)]'
                    }`}
                  >
                    {sm.toUpperCase()}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-mono-num text-[var(--accent)] font-bold">
                {effectiveDelayTimeMs} ms
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-[11px] font-mono-num">
              <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] px-2 py-1.5">
                <div className="text-[var(--dim)]">PRESSURE</div>
                <div className="text-sm font-bold text-[var(--text)]">{Math.round(livePressure * 100)}%</div>
              </div>
              <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] px-2 py-1.5">
                <div className="text-[var(--dim)]">DELAY SEND</div>
                <div className="text-sm font-bold text-[var(--accent)]">{Math.round(liveDelaySend * 100)}%</div>
              </div>
              <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] px-2 py-1.5">
                <div className="text-[var(--dim)]">FEEDBACK</div>
                <div className="text-sm font-bold text-[var(--text)]">{Math.round(liveDelayFeedback * 100)}%</div>
              </div>
            </div>

            {/* 3 columns: Mix stays strictly on the right side */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="flex flex-col gap-1 text-[var(--dim)]">
                <span className="flex justify-between font-mono-num">
                  <span>Delay Time</span>
                  <span className="text-[var(--text)] font-bold">{effectiveDelayTimeMs}ms</span>
                </span>
                <input
                  type="range"
                  min={80}
                  max={720}
                  step={10}
                  disabled={delaySyncMode !== 'free'}
                  value={Math.min(720, effectiveDelayTimeMs)}
                  onChange={(e) => setDelayTimeMs(Number(e.target.value))}
                  className="disabled:opacity-45"
                />
              </label>
              <label className="flex flex-col gap-1 text-[var(--dim)]">
                <span className="flex justify-between font-mono-num">
                  <span>Idle FB</span>
                  <span className="text-[var(--text)] font-bold">{Math.round(baseDelayFeedback * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0.05}
                  max={0.85}
                  step={0.01}
                  value={baseDelayFeedback}
                  onChange={(e) => setBaseDelayFeedback(Number(e.target.value))}
                />
              </label>
              <label className="flex flex-col gap-1 text-[var(--dim)]">
                <span className="flex justify-between font-mono-num">
                  <span>Delay Mix</span>
                  <span className="text-[var(--text)] font-bold">{Math.round(delayWetMix * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={delayWetMix}
                  onChange={(e) => setDelayWetMix(Number(e.target.value))}
                />
              </label>
            </div>
            <p className="text-[11px] text-[var(--dim)]">
              Press any white key (1–16) to feed the delay; press harder or drag down/up while holding to sweep feedback (14%–92%).
            </p>
          </div>

          {/* 16 Punch-In FX Keys Reference & Direct Trigger Pads */}
          <div className="lg:col-span-7 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--text)]">
                FX Keys Bank (Hold FX / B or Arm FX Keys + Press White Keys 1–16)
              </span>
              <span className="text-xs font-mono-num font-bold text-[var(--accent)]">
                {activeFxNames.length > 0 ? `ACTIVE: ${activeFxNames.join(' + ')}` : fxModeLive ? 'READY — KEYS 1–16' : 'STANDBY'}
              </span>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
              {PUNCH_FX_LIST.map((fx) => {
                const isLit = (activeFxMask & (1 << fx.idx)) !== 0;
                return (
                  <button
                    key={fx.idx}
                    type="button"
                    disabled={!isOn}
                    title={fx.desc}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      const cur = activeFxMaskRef.current;
                      if (e.shiftKey) {
                        panelApiRef.current?.setExternalFxMask(cur ^ (1 << fx.idx));
                        return;
                      }
                      panelApiRef.current?.setExternalFxMask(cur | (1 << fx.idx));
                    }}
                    onPointerUp={() => {
                      panelApiRef.current?.setExternalFxMask(activeFxMaskRef.current & ~(1 << fx.idx));
                    }}
                    onPointerLeave={() => {
                      if (activeFxMaskRef.current & (1 << fx.idx)) {
                        panelApiRef.current?.setExternalFxMask(activeFxMaskRef.current & ~(1 << fx.idx));
                      }
                    }}
                    className={`px-1.5 py-1.5 rounded-[2px] border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                      isLit
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <div className={`text-[10px] font-mono-num font-bold ${isLit ? 'opacity-90' : 'text-[var(--accent)]'}`}>
                      K{fx.keyNum}
                    </div>
                    <div className="text-[11px] font-bold truncate leading-tight">{fx.label}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Toggleable FM-1 Key-by-Key Manual & Aftertouch Reference Sheet (charlesvestal/fm1-velocity) */}
        {manualOverlayOn && (
          <div className="bg-[var(--surface)] border border-[var(--accent)] rounded-[2px] p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--outline)] pb-2.5">
              <div>
                <h3 className="font-display text-base font-bold text-[var(--accent)]">
                  FM-1 Key-by-Key Manual &amp; Aftertouch Map (fm1-velocity)
                </h3>
                <p className="text-xs text-[var(--dim)]">
                  White keys 1–16 carry continuous pressure aftertouch; black keys, panel buttons, and encoders do not have aftertouch.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualOverlayOn(false)}
                className="px-3 py-1 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
              >
                Hide Overlay
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
              {/* Aftertouch vs Non-Aftertouch Matrix */}
              <div className="lg:col-span-5 flex flex-col gap-2 bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-3">
                <div className="font-bold text-[var(--text)]">Aftertouch Hardware Sensor Map</div>
                <div className="flex flex-col gap-1.5">
                  <div className="p-2 rounded-[2px] bg-[var(--surface)] border border-[var(--accent)]">
                    <span className="inline-block px-1.5 py-0.5 mr-1.5 text-[10px] font-mono-num font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)]">
                      HAS AFTERTOUCH
                    </span>
                    <strong className="text-[var(--text)]">White Keys 1–16:</strong> Continuous key pressure modulates Delay Send, Delay Feedback (14%–92%), and expression.
                  </div>
                  <div className="p-2 rounded-[2px] bg-[var(--surface)] border border-[var(--outline)]">
                    <span className="inline-block px-1.5 py-0.5 mr-1.5 text-[10px] font-mono-num font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--dim)]">
                      NO AFTERTOUCH
                    </span>
                    <strong className="text-[var(--text)]">11 Black Keys:</strong> Play accidental notes &amp; scale steps without pressure sensing.
                  </div>
                  <div className="p-2 rounded-[2px] bg-[var(--surface)] border border-[var(--outline)]">
                    <span className="inline-block px-1.5 py-0.5 mr-1.5 text-[10px] font-mono-num font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--dim)]">
                      NO AFTERTOUCH
                    </span>
                    <strong className="text-[var(--text)]">14 Panel Buttons &amp; 8 Knobs:</strong> Momentary/latched switches &amp; stepped encoders.
                  </div>
                </div>
              </div>

              {/* Panel Buttons & White Key Punch-In FX Table */}
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-3 flex flex-col gap-1">
                  <div className="font-bold text-[var(--text)] mb-1">16 White Keys (AT + FX Mode)</div>
                  {PUNCH_FX_LIST.map((fx) => (
                    <div key={fx.idx} className="flex justify-between gap-2 text-[11px]">
                      <span className="font-mono-num font-bold text-[var(--accent)]">K{fx.keyNum} · {fx.label}</span>
                      <span className="text-[var(--dim)] text-right">{fx.desc}</span>
                    </div>
                  ))}
                </div>
                <div className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-3 flex flex-col gap-1">
                  <div className="font-bold text-[var(--text)] mb-1">Panel Buttons &amp; Encoders (NO AT)</div>
                  {(Object.keys(BUTTON_MANUAL) as ButtonLabel[]).map((btn) => (
                    <div key={btn} className="flex justify-between gap-2 text-[11px]">
                      <span className="font-mono-num font-bold text-[var(--text)]">{btn}</span>
                      <span className="text-[var(--dim)] text-right">{BUTTON_MANUAL[btn].desc}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {alertText && (
          <div className="text-xs text-[var(--bad)] bg-[var(--surface)] border border-[var(--bad)] rounded-[2px] px-3 py-2 font-mono-num">
            {alertText}
          </div>
        )}

        {/* Helpful controls strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--dim)] border-t border-[var(--outline)] pt-3">
          <span>
            Keys: <kbd className="px-1.5 py-0.5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)]">P</kbd> Play ·{' '}
            <kbd className="px-1.5 py-0.5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)]">O</kbd> Rec ·{' '}
            <kbd className="px-1.5 py-0.5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)]">B</kbd> Hold FX ·{' '}
            <kbd className="px-1.5 py-0.5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)]">Q–K</kbd> 16 Keys ·{' '}
            <kbd className="px-1.5 py-0.5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)]">Esc</kbd> Home
          </span>
          <div className="flex items-center gap-3 font-mono-num">
            {saidText && <span className="text-[var(--text)] font-bold truncate max-w-[320px]">{saidText}</span>}
            {cpuLoad !== null && <span className="text-[var(--accent)] font-bold">DSP {cpuLoad}%</span>}
          </div>
        </div>
      </section>
    );
  }
);

Fm1Emulator.displayName = 'Fm1Emulator';
