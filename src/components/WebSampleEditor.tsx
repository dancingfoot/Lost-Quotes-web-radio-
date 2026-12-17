import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  Mic,
  Pause,
  Play,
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

export interface WebSampleEditorHandle {
  captureStreamUrl: (url: string, label: string, maxSeconds?: number) => Promise<void>;
  loadBuffer: (buffer: AudioBuffer, label: string) => void;
}

interface WebSampleEditorProps {
  ensureAudioContext: () => Promise<AudioContext>;
  audioContext: AudioContext | null;
  themeLight: boolean;
  onToggleTheme: () => void;
  onJumpToMic: () => void;
  onJumpToArchive: () => void;
}

type FilterMode = 'off' | 'lowpass' | 'highpass' | 'bandpass';
type DeckPage = 'SAMPLE' | 'FILTER' | 'DELAY' | 'GRAIN' | 'CUES';

const DECK_PAGES: DeckPage[] = ['SAMPLE', 'FILTER', 'DELAY', 'GRAIN', 'CUES'];
const FILTER_MODES: FilterMode[] = ['off', 'lowpass', 'highpass', 'bandpass'];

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
  ({ ensureAudioContext, themeLight, onToggleTheme, onJumpToMic, onJumpToArchive }, ref) => {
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

    const [cuePoints, setCuePoints] = useState<number[]>(() => Array(8).fill(0));
    const [activeCueIdx, setActiveCueIdx] = useState<number>(0);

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

    const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const timelineCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const rawBufferRef = useRef<AudioBuffer | null>(null);
    const revBufferRef = useRef<AudioBuffer | null>(null);
    const playheadRef = useRef<number>(0);
    const captureAbortRef = useRef<AbortController | null>(null);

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
    } | null>(null);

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

      master.connect(ac.destination);

      fxNodesRef.current = {
        input,
        filter,
        driveNode,
        delay,
        delayFb,
        delayWet,
        reverbWet,
        master,
      };
      return { ac, fx: fxNodesRef.current };
    };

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
      fx.master.gain.setTargetAtTime(outputGain, now, 0.02);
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
          const offsetWithinTrim = st.offsetSec - st.trimStartSec;
          return st.trimStartSec + ((offsetWithinTrim + elapsed) % span);
        }
        return Math.min(st.trimEndSec, st.offsetSec + elapsed);
      }
      return playheadRef.current * raw.duration;
    };

    const startPlayback = async (overrideStartSec?: number) => {
      const raw = rawBufferRef.current;
      if (!raw) return;
      stopPlayback();
      const { ac, fx } = await ensureFxGraph();
      await ac.resume();

      const now = ac.currentTime;
      fx.filter.type = filterMode === 'off' ? 'lowpass' : filterMode;
      fx.filter.frequency.setValueAtTime(filterMode === 'off' ? 20000 : filterCutoff, now);
      fx.filter.Q.setValueAtTime(filterMode === 'off' ? 0.7 : filterQ, now);
      fx.driveNode.curve = makeDriveCurve(drive);
      fx.delay.delayTime.setValueAtTime(delayTimeMs / 1000, now);
      fx.delayFb.gain.setValueAtTime(delayFeedback, now);
      fx.delayWet.gain.setValueAtTime(delayMix, now);
      fx.reverbWet.gain.setValueAtTime(reverbMix, now);
      fx.master.gain.setValueAtTime(outputGain, now);

      const buf = reversed ? revBufferRef.current || raw : raw;
      const trimStartSec = Math.max(0, Math.min(buf.duration - 0.05, trimStart * buf.duration));
      const trimEndSec = Math.max(trimStartSec + 0.05, Math.min(buf.duration, trimEnd * buf.duration));
      const initialPos =
        overrideStartSec !== undefined
          ? Math.max(0, Math.min(buf.duration - 0.04, overrideStartSec))
          : trimStartSec;

      if (grainMode) {
        setIsPlaying(true);
        const anchor = overrideStartSec !== undefined ? initialPos : trimStartSec;
        const span = Math.max(0.05, trimEndSec - anchor);
        const intervalMs = Math.max(45, Math.round(grainSizeMs * 0.55));
        grainTimerRef.current = window.setInterval(() => {
          const gDur = Math.max(0.04, grainSizeMs / 1000);
          const gGain = ac.createGain();
          const t0 = ac.currentTime;
          gGain.gain.setValueAtTime(0.0001, t0);
          gGain.gain.linearRampToValueAtTime(0.75, t0 + gDur * 0.35);
          gGain.gain.exponentialRampToValueAtTime(0.0001, t0 + gDur);

          const src = ac.createBufferSource();
          src.buffer = buf;
          src.playbackRate.value = playbackRate;
          const pos = anchor + Math.random() * Math.max(0, span - gDur * 0.5) * grainScatter;
          playheadRef.current = pos / buf.duration;
          src.connect(gGain).connect(fx.input);
          src.start(t0, Math.min(buf.duration - 0.04, pos), gDur);
        }, intervalMs);
        return;
      }

      const src = ac.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = playbackRate;
      src.loop = loop;
      src.loopStart = trimStartSec;
      src.loopEnd = Math.max(initialPos + 0.05, trimEndSec);
      src.connect(fx.input);

      src.onended = () => {
        if (!loop && sourceNodeRef.current === src) {
          setIsPlaying(false);
        }
      };

      const endForSingle = Math.max(initialPos + 0.05, trimEndSec);
      playStateRef.current = {
        startedAt: ac.currentTime,
        offsetSec: initialPos,
        trimStartSec,
        trimEndSec: endForSingle,
        rate: playbackRate,
        loop,
      };
      playheadRef.current = initialPos / buf.duration;

      src.start(0, initialPos, loop ? undefined : endForSingle - initialPos);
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
      setCuePoints(buildEvenCues(buffer.duration, 0, 1));
      setActiveCueIdx(0);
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
      setCuePoints(Array(8).fill(0));
      setActiveCueIdx(0);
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

    const handleTriggerCue = (idx: number, e?: React.MouseEvent) => {
      if (!duration) return;
      if (e?.shiftKey) {
        const curSec = Number(getCurrentPlayheadSec().toFixed(2));
        setCuePoints((prev) => {
          const next = [...prev];
          next[idx] = curSec;
          return next;
        });
        setActiveCueIdx(idx);
        return;
      }
      setActiveCueIdx(idx);
      const targetSec = Math.max(0, Math.min(duration - 0.04, cuePoints[idx] ?? 0));
      void startPlayback(targetSec);
    };

    const handleMarkActiveCue = () => {
      if (!duration) return;
      const curSec = Number(getCurrentPlayheadSec().toFixed(2));
      setCuePoints((prev) => {
        const next = [...prev];
        next[activeCueIdx] = curSec;
        return next;
      });
    };

    const handleAutoSliceTrim = () => {
      if (!duration) return;
      setCuePoints(buildEvenCues(duration, trimStart, trimEnd));
      setActiveCueIdx(0);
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

    // Draw crisp SamplerUI::sampleView bar waveform + bottom SamplerUI::timeline ruler
    useEffect(() => {
      let raf = 0;
      let tick = 0;
      const draw = () => {
        const raw = rawBufferRef.current;
        const buf = reversed ? revBufferRef.current || raw : raw;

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

          if (!buf) {
            ctx.fillStyle = colDim;
            ctx.font = '700 12px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(
              isTimeline ? 'NO LOOP: GRAB A QUOTE, RADIO CLIP, OR FILE' : 'NO SAMPLE',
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
    }, [trimStart, trimEnd, reversed, isPlaying, grainMode, cuePoints, activeCueIdx, themeLight, viewMode]);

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
              label="DLY MIX"
              valueLabel={`${Math.round(delayMix * 100)}%`}
              norm={delayMix}
              onChange={(u) => setDelayMix(Number(u.toFixed(2)))}
            />
            <RingKnob
              label="REVERB"
              valueLabel={`${Math.round(reverbMix * 100)}%`}
              norm={reverbMix}
              onChange={(u) => setReverbMix(Number(u.toFixed(2)))}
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
      return (
        <>
          <RingKnob
            label="LOOP"
            valueLabel={loop ? 'ON' : 'ONCE'}
            norm={loop ? 1 : 0}
            step={1}
            onChange={(u) => setLoop(u >= 0.5)}
          />
          <RingKnob
            label="CUE PAD"
            valueLabel={`C${activeCueIdx + 1}`}
            norm={activeCueIdx / 7}
            step={1 / 7}
            onChange={(u) => setActiveCueIdx(Math.round(u * 7))}
          />
          <RingKnob
            label="CUE POS"
            valueLabel={`${(cuePoints[activeCueIdx] ?? 0).toFixed(1)}s`}
            norm={duration > 0 ? (cuePoints[activeCueIdx] ?? 0) / duration : 0}
            onChange={(u) => {
              if (!duration) return;
              const sec = Number((u * duration).toFixed(2));
              setCuePoints((prev) => {
                const next = [...prev];
                next[activeCueIdx] = sec;
                return next;
              });
            }}
          />
          <RingKnob
            label="RATE"
            valueLabel={`${playbackRate.toFixed(2)}x`}
            norm={(playbackRate - 0.25) / 1.75}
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
                        : loadingMsg
                        ? 'text-[var(--accent)]'
                        : 'text-[var(--dim)]'
                    }`}
                  >
                    {loadingMsg ||
                      errorMsg ||
                      (hasSample ? `${formatClock(currentSec)} / ${formatClock(duration)}` : 'No sample')}
                  </div>
                </div>

                {/* Animated Closed Tape Loop over Two Wheels */}
                <div className="flex items-center justify-center py-1">
                  <CassetteTapeLoop
                    progress={playheadNorm}
                    hasSample={hasSample}
                    isPlaying={isPlaying}
                    isRecording={Boolean(loadingMsg)}
                    onScrub={(normPos) => handleWaveformSeek(normPos)}
                  />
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

                {/* Page Title + Clickable Horizontal Page Notches */}
                <div className="flex items-center justify-between gap-4">
                  <span className="font-display text-base font-bold tracking-wide text-[var(--accent)]">
                    {deckPage}
                  </span>
                  <div className="flex items-center gap-1.5" role="tablist" aria-label="Deck knob pages">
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
                            className={`block w-6 h-1 transition-colors ${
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
              </div>
            </div>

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

            {/* Compact 8-Cue Pads Strip + Quick Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--track)] pt-3">
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 flex-1 min-w-[260px]">
                {cuePoints.map((sec, idx) => {
                  const isActive = idx === activeCueIdx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!hasSample}
                      onClick={(e) => handleTriggerCue(idx, e)}
                      className={`px-2 py-1.5 rounded-[2px] border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                        isActive
                          ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--text)]'
                          : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono-num font-bold">
                        <span className="text-[var(--accent)]">{idx + 1}</span>
                        <span className="text-[var(--dim)]">CUE</span>
                      </div>
                      <div className="font-mono-num text-xs font-bold mt-0.5">
                        {hasSample ? `${sec.toFixed(2)}s` : '--.--'}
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
                {cuePoints.map((sec, i) => {
                  const sel = i === activeCueIdx;
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={!hasSample}
                      onClick={(e) => handleTriggerCue(i, e)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-[2px] border text-left cursor-pointer disabled:opacity-40 ${
                        sel
                          ? 'bg-[var(--raised)] border-[var(--accent)]'
                          : 'bg-[var(--surface)] border-[var(--outline)] hover:border-[var(--accent)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className={`font-display text-base font-bold ${sel ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>
                          {i + 1}
                        </span>
                        <span className="text-xs font-bold text-[var(--text)]">CUE PAD {i + 1}</span>
                      </div>
                      <span className="text-xs font-mono-num text-[var(--dim)]">
                        {hasSample ? `${sec.toFixed(2)}s` : '--.--'}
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
                      <span>REVERB</span>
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
