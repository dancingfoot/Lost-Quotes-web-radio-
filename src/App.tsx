import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Fm1Emulator, type Fm1EmulatorHandle } from './components/Fm1Emulator';
import { SourceStudioTabs, type SourceTab } from './components/SourceStudioTabs';
import {
  WebSampleEditor,
  type LiveMediaSourceKind,
  type LiveRecStatus,
  type WebSampleEditorHandle,
} from './components/WebSampleEditor';
import { ManualSection } from './components/ManualSection';
import { Link2 } from 'lucide-react';
import { getLinkBeatState, type LinkSharedProps } from './utils/abletonLink';

const THEME_STORAGE_KEY = 'rtd-fm1-sampler-theme';

export default function App() {
  const fm1Ref = useRef<Fm1EmulatorHandle | null>(null);
  const editorRef = useRef<WebSampleEditorHandle | null>(null);

  const [fm1Active, setFm1Active] = useState(false);
  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  const [outputDeviceId, setOutputDeviceId] = useState('');
  const [outputDeviceError, setOutputDeviceError] = useState('');
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState('');
  const [sourceTab, setSourceTab] = useState<SourceTab>('quotes');
  const [liveRecStatus, setLiveRecStatus] = useState<LiveRecStatus>({
    mode: null,
    elapsedSec: 0,
    error: '',
    getAnalyser: () => null,
  });
  const handleLiveRecStatusChange = useCallback((status: LiveRecStatus) => {
    setLiveRecStatus(status);
  }, []);

  // Shared Ableton Link Session (synced between Web Editor & FM-1 Firmware + BroadcastChannel peers)
  const [linkEnabled, setLinkEnabled] = useState(true);
  const [linkBpm, setLinkBpm] = useState(120);
  const [linkBeatEpoch, setLinkBeatEpoch] = useState(() => performance.now());
  const [remoteTabPeers, setRemoteTabPeers] = useState(0);
  const tapTimesRef = useRef<number[]>([]);
  const linkChannelRef = useRef<BroadcastChannel | null>(null);
  const linkBpmRef = useRef(linkBpm);
  linkBpmRef.current = linkBpm;
  const tabIdRef = useRef<string>(Math.random().toString(36).slice(2, 8));
  const [linkBeatIdx, setLinkBeatIdx] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      const { beatIndex } = getLinkBeatState(linkBpmRef.current, linkBeatEpoch);
      setLinkBeatIdx((prev) => (prev === beatIndex ? prev : beatIndex));
    }, 32);
    return () => clearInterval(id);
  }, [linkBeatEpoch]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('rtd-ableton-link-v1');
    linkChannelRef.current = ch;
    const tabId = tabIdRef.current;
    const seenPeers = new Set<string>();

    ch.onmessage = (e) => {
      const m = e.data;
      if (!m || m.sender === tabId) return;
      if (m.type === 'hello') {
        seenPeers.add(m.sender);
        setRemoteTabPeers(seenPeers.size);
        ch.postMessage({ type: 'ack', sender: tabId, bpm: linkBpmRef.current });
      } else if (m.type === 'ack') {
        seenPeers.add(m.sender);
        setRemoteTabPeers(seenPeers.size);
        if (typeof m.bpm === 'number') {
          setLinkBpm(Math.max(50, Math.min(220, Math.round(m.bpm))));
        }
      } else if (m.type === 'bye') {
        seenPeers.delete(m.sender);
        setRemoteTabPeers(seenPeers.size);
      } else if (m.type === 'bpm' && typeof m.bpm === 'number') {
        setLinkBpm(Math.max(50, Math.min(220, Math.round(m.bpm))));
      } else if (m.type === 'resync') {
        setLinkBeatEpoch(performance.now());
      }
    };
    ch.postMessage({ type: 'hello', sender: tabId });
    return () => {
      ch.postMessage({ type: 'bye', sender: tabId });
      ch.close();
      linkChannelRef.current = null;
    };
  }, []);

  const handleLinkBpmChange = (next: number) => {
    const clamped = Math.max(50, Math.min(220, Math.round(next)));
    setLinkBpm(clamped);
    linkChannelRef.current?.postMessage({ type: 'bpm', bpm: clamped, sender: tabIdRef.current });
  };

  const handleLinkTap = () => {
    const now = performance.now();
    const prev = tapTimesRef.current.filter((t) => now - t < 2400);
    prev.push(now);
    tapTimesRef.current = prev.slice(-5);
    if (prev.length >= 2) {
      let sum = 0;
      for (let i = 1; i < prev.length; i++) sum += prev[i] - prev[i - 1];
      const avgMs = sum / (prev.length - 1);
      if (avgMs > 250 && avgMs < 1500) {
        handleLinkBpmChange(60000 / avgMs);
      }
    }
    setLinkBeatEpoch(now);
    linkChannelRef.current?.postMessage({ type: 'resync', sender: tabIdRef.current });
  };

  const handleLinkResync = () => {
    const now = performance.now();
    setLinkBeatEpoch(now);
    linkChannelRef.current?.postMessage({ type: 'resync', sender: tabIdRef.current });
  };

  const linkShared: LinkSharedProps = {
    linkEnabled,
    linkBpm,
    linkBeatEpoch,
    linkPeerCount: (fm1Active ? 2 : 1) + remoteTabPeers,
    onToggleLink: () => setLinkEnabled((v) => !v),
    onLinkBpmChange: handleLinkBpmChange,
    onLinkTap: handleLinkTap,
    onLinkResync: handleLinkResync,
  };

  // Theme matching ferluht/fm1-sampler Theme.h: Light Paper default (#F1EFE9) + Dark Pitch Black (#000000)
  const [themeLight, setThemeLight] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) !== 'dark';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', !themeLight);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeLight ? 'light' : 'dark');
    } catch {
      // Ignore storage errors
    }
  }, [themeLight]);

  const audioCtxRef = useRef<AudioContext | null>(null);

  const outputDeviceIdRef = useRef(outputDeviceId);
  outputDeviceIdRef.current = outputDeviceId;
  const selectedInputIdRef = useRef(selectedInputId);
  selectedInputIdRef.current = selectedInputId;
  const supportsOutputRouting =
    typeof AudioContext !== 'undefined' &&
    typeof (AudioContext.prototype as { setSinkId?: unknown }).setSinkId === 'function';

  const ensureAudioContext = async (): Promise<AudioContext> => {
    if (!audioCtxRef.current) {
      const ac = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
      const sinkAc = ac as AudioContext & { setSinkId?: (id: string) => Promise<void> };
      if (outputDeviceIdRef.current && typeof sinkAc.setSinkId === 'function') {
        try {
          await sinkAc.setSinkId(outputDeviceIdRef.current);
        } catch {
          setOutputDeviceId('');
          setOutputDeviceError('Previous output unavailable — switched back to Default.');
        }
      }
      audioCtxRef.current = ac;
      setAudioContext(ac);
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  };

  const handleOutputDeviceChange = async (deviceId: string) => {
    setOutputDeviceError('');
    const ac = audioCtxRef.current as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (ac && typeof ac.setSinkId === 'function') {
      try {
        await ac.setSinkId(deviceId);
        setOutputDeviceId(deviceId);
      } catch {
        setOutputDeviceError('Could not switch to that output device — try another or Refresh.');
      }
    } else {
      setOutputDeviceId(deviceId);
    }
  };

  const refreshAudioDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const ins = list.filter((d) => d.kind === 'audioinput');
      const outs = list.filter((d) => d.kind === 'audiooutput');
      setInputDevices(ins);
      setOutputDevices(outs);

      if (
        outputDeviceIdRef.current &&
        outs.length > 0 &&
        !outs.some((d) => d.deviceId === outputDeviceIdRef.current)
      ) {
        setOutputDeviceId('');
        setOutputDeviceError('Selected USB/audio output disconnected — switched back to Default.');
        const ac = audioCtxRef.current as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
        if (ac && typeof ac.setSinkId === 'function') {
          try {
            await ac.setSinkId('');
          } catch {
            // Ignore fallback error
          }
        }
      }

      if (
        selectedInputIdRef.current &&
        ins.length > 0 &&
        !ins.some((d) => d.deviceId === selectedInputIdRef.current)
      ) {
        setSelectedInputId('');
      }
    } catch {
      // Browser may block enumerateDevices until permission is granted
    }
  }, []);

  const unlockAndRefreshDevices = useCallback(async () => {
    setOutputDeviceError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      await refreshAudioDevices();
      return;
    }
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
      tmp.getTracks().forEach((t) => t.stop());
    } catch {
      // Still enumerate whatever labels are available
    }
    await refreshAudioDevices();
  }, [refreshAudioDevices]);

  useEffect(() => {
    void refreshAudioDevices();
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md?.addEventListener) return;
    const onDeviceChange = () => {
      void refreshAudioDevices();
    };
    md.addEventListener('devicechange', onDeviceChange);
    return () => {
      md.removeEventListener('devicechange', onDeviceChange);
    };
  }, [refreshAudioDevices]);

  const liveMediaRefs = useRef<{
    video: { el: HTMLMediaElement | null; label: string };
    radio: { el: HTMLMediaElement | null; label: string };
  }>({
    video: { el: null, label: '' },
    radio: { el: null, label: '' },
  });

  const handleLiveMediaElementChange = (
    kind: LiveMediaSourceKind,
    el: HTMLMediaElement | null,
    label: string,
    autoAttach = true
  ) => {
    liveMediaRefs.current[kind] = { el, label };
    if (autoAttach && el) {
      void editorRef.current?.attachLiveMediaElement(el, kind, label);
    }
  };

  const jumpToSourceTab = (tab: SourceTab) => {
    setSourceTab(tab);
    document.getElementById('sources')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex flex-col">
      {/* Top Bar with Compact Ableton Link + 3 Orange Jump Tabs */}
      <header className="border-b border-[var(--outline)] bg-[var(--surface)] sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            {/* Compact Ableton Link Sync Bar */}
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[3px] bg-[var(--bg)] border border-[var(--outline)] shrink-0"
              aria-label="Ableton Link sync controls"
            >
              <button
                type="button"
                onClick={linkShared.onToggleLink}
                aria-pressed={linkEnabled}
                title="Toggle Ableton Link tempo & phase sync"
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold rounded-[2px] border cursor-pointer whitespace-nowrap leading-none ${
                  linkEnabled
                    ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                    : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)]'
                }`}
              >
                <Link2 className="w-2.5 h-2.5" />
                <span>{linkEnabled ? 'LINK' : 'OFF'}</span>
              </button>

              <div className="flex items-center gap-1 px-0.5" title="4/4 Ableton Link Quantum Phase">
                {[0, 1, 2, 3].map((b) => (
                  <span
                    key={b}
                    className={`w-1.5 h-1.5 rounded-full transition-colors ${
                      linkBeatIdx === b
                        ? b === 0
                          ? 'bg-[var(--accent)]'
                          : 'bg-[var(--text)]'
                        : 'bg-[var(--track)]'
                    }`}
                  />
                ))}
              </div>

              <div className="inline-flex items-center gap-0.5 border-l border-[var(--outline)] pl-1.5">
                <button
                  type="button"
                  onClick={() => handleLinkBpmChange(linkBpm - 1)}
                  aria-label="Decrease BPM"
                  className="w-4 h-4 inline-flex items-center justify-center text-[11px] font-bold text-[var(--dim)] hover:text-[var(--text)] cursor-pointer rounded-[2px] hover:bg-[var(--surface)]"
                >
                  −
                </button>
                <span className="text-[11px] font-bold font-mono-num text-[var(--accent)] min-w-[44px] text-center whitespace-nowrap">
                  {linkBpm} BPM
                </span>
                <button
                  type="button"
                  onClick={() => handleLinkBpmChange(linkBpm + 1)}
                  aria-label="Increase BPM"
                  className="w-4 h-4 inline-flex items-center justify-center text-[11px] font-bold text-[var(--dim)] hover:text-[var(--text)] cursor-pointer rounded-[2px] hover:bg-[var(--surface)]"
                >
                  +
                </button>
              </div>

              <button
                type="button"
                onClick={handleLinkTap}
                title="Tap tempo"
                className="px-1.5 py-0.5 text-[10px] font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer leading-none"
              >
                TAP
              </button>
              <button
                type="button"
                onClick={handleLinkResync}
                title="Reset beat 1 phase (CLOCK/RESET)"
                className="px-1.5 py-0.5 text-[10px] font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer leading-none"
              >
                RST
              </button>
              <span
                className="hidden sm:inline text-[10px] font-mono-num text-[var(--dim)] pl-0.5 whitespace-nowrap"
                title={`${linkShared.linkPeerCount} synced Link peer${linkShared.linkPeerCount === 1 ? '' : 's'}`}
              >
                {linkShared.linkPeerCount}P
              </span>
            </div>
          </div>

          <nav
            aria-label="Jump to section"
            className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto"
          >
            <a
              href="#web-editor"
              className="flex-1 sm:flex-none text-center px-3 sm:px-4 py-1.5 text-xs font-bold rounded-[3px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              Tape Deck
            </a>
            <a
              href="#deck-fx"
              className="flex-1 sm:flex-none text-center px-3 sm:px-4 py-1.5 text-xs font-bold rounded-[3px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              FX
            </a>
            <a
              href="#sources"
              className="flex-1 sm:flex-none text-center px-3 sm:px-4 py-1.5 text-xs font-bold rounded-[3px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              Sources
            </a>
          </nav>
        </div>
      </header>

      <main id="top" className="max-w-[1280px] w-full mx-auto px-3 sm:px-6 py-2 flex flex-col gap-5 flex-1">
        {/* Primary Visual Anchor: Cassette Deck & 8-Cue Quote Sampler */}
        <section className="flex flex-col gap-1.5">
          <h1 className="sr-only">
            Tape Deck &amp; 8-Cue Quote Sampler
          </h1>

          <WebSampleEditor
            ref={editorRef}
            audioContext={audioContext}
            ensureAudioContext={ensureAudioContext}
            themeLight={themeLight}
            onToggleTheme={() => setThemeLight((v) => !v)}
            onJumpToMic={() => jumpToSourceTab('input')}
            onJumpToArchive={() => jumpToSourceTab('quotes')}
            onLiveRecStatusChange={handleLiveRecStatusChange}
            inputDevices={inputDevices}
            outputDevices={outputDevices}
            selectedInputId={selectedInputId}
            onSelectedInputChange={setSelectedInputId}
            outputDeviceId={outputDeviceId}
            onOutputDeviceChange={(id) => void handleOutputDeviceChange(id)}
            outputDeviceError={outputDeviceError}
            supportsOutputRouting={supportsOutputRouting}
            onRefreshDevices={() => void refreshAudioDevices()}
            onUnlockDevices={() => void unlockAndRefreshDevices()}
            {...linkShared}
          />
        </section>

        {/* Source Browser: Archive Quotes, Talk Radio Globe, USB Audio In, Browser / Tab Rec */}
        <SourceStudioTabs
          activeTab={sourceTab}
          onTabChange={setSourceTab}
          themeLight={themeLight}
          fm1Active={fm1Active}
          onTuneFm1Stream={(url, label) => fm1Ref.current?.tuneExternalStream(url, label)}
          onCaptureStreamToEditor={(url, label, secs) => {
            document.getElementById('web-editor')?.scrollIntoView({ behavior: 'smooth' });
            void editorRef.current?.captureStreamUrl(url, label, secs);
          }}
          onSendVideoCuesToDeck={(mediaUrl, title, cues) => {
            document.getElementById('web-editor')?.scrollIntoView({ behavior: 'smooth' });
            const valid = cues
              .map((ts) => (typeof ts === 'number' && Number.isFinite(ts) && ts >= 0 ? ts : null))
              .filter((ts): ts is number => ts !== null);
            if (valid.length === 0) return;

            const sorted = [...valid].sort((a, b) => a - b);
            const minTs = sorted[0];
            const maxTs = sorted[sorted.length - 1];
            const span = maxTs - minTs;

            if (span <= 39) {
              const dur = Math.max(8, Math.min(45, Math.ceil(span + 6)));
              const mp3 = `/api/media-mp3?url=${encodeURIComponent(mediaUrl)}&start=${Math.floor(minTs)}&dur=${dur}`;
              const placements = valid.map((ts) => ({ startSec: Math.max(0, ts - Math.floor(minTs)) }));
              void editorRef.current?.captureStreamUrl(mp3, `${title} (${valid.length} cues)`, dur, placements);
            } else {
              const clips = valid.slice(0, 8).map((ts) => ({
                url: `/api/media-mp3?url=${encodeURIComponent(mediaUrl)}&start=${Math.floor(ts)}&dur=5`,
              }));
              void editorRef.current?.captureMultipleClipsToDeck(
                clips,
                `${title} (${clips.length} cues)`
              );
            }
          }}
          onSendYoutubeCuesToDeck={(videoId, title, cues) => {
            document.getElementById('web-editor')?.scrollIntoView({ behavior: 'smooth' });
            const valid = cues
              .map((ts) => (typeof ts === 'number' && Number.isFinite(ts) && ts >= 0 ? ts : null))
              .filter((ts): ts is number => ts !== null);
            if (valid.length === 0) return;
            editorRef.current?.loadYoutubeCues(videoId, title, valid);
          }}
          onCaptureAudioBufferToEditor={(buf, label) => {
            document.getElementById('web-editor')?.scrollIntoView({ behavior: 'smooth' });
            editorRef.current?.loadBuffer(buf, label);
          }}
          audioContext={audioContext}
          ensureAudioContext={ensureAudioContext}
          inputDevices={inputDevices}
          outputDevices={outputDevices}
          selectedInputId={selectedInputId}
          onSelectedInputChange={setSelectedInputId}
          outputDeviceId={outputDeviceId}
          onOutputDeviceChange={(id) => void handleOutputDeviceChange(id)}
          outputDeviceError={outputDeviceError}
          supportsOutputRouting={supportsOutputRouting}
          onRefreshDevices={() => void refreshAudioDevices()}
          onUnlockDevices={() => void unlockAndRefreshDevices()}
          onLiveMediaElementChange={handleLiveMediaElementChange}
          liveRecStatus={liveRecStatus}
          onStartMixRecord={() => {
            void editorRef.current?.startMixRecord();
          }}
          onStartTabRecord={() => {
            void editorRef.current?.startTabRecord();
          }}
          onStopLiveRecord={() => {
            editorRef.current?.stopLiveRecord();
          }}
          onToggleMicPassthrough={(deviceId) => {
            document.getElementById('web-editor')?.scrollIntoView({ behavior: 'smooth' });
            void editorRef.current?.togglePassMic(deviceId);
          }}
        />

        {/* Separate Instrument & Accompaniment Unit */}
        <div className="border-t border-[var(--outline)] pt-8 flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-mono-num font-bold text-[var(--accent)] uppercase tracking-wider mb-1">
                Separate Instrument &amp; Accompaniment
              </p>
              <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text)]">
                FM-1 Drone &amp; Punch-In FX Unit
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[var(--dim)] max-w-xl">
              Hold FX + press keys 1–16 for live Punch-In FX, and press any key with Aftertouch → Delay armed to modulate delay feedback by pressure.
            </p>
          </div>

          <Fm1Emulator
            ref={fm1Ref}
            onStatusChange={setFm1Active}
            audioContext={audioContext}
            ensureAudioContext={ensureAudioContext}
            themeLight={themeLight}
            {...linkShared}
          />
        </div>

        <ManualSection />
      </main>

      <footer className="border-t border-[var(--outline)] py-6 px-4 sm:px-6 text-xs text-[var(--dim)]">
        <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <span>
            Radio Web Quotes · Tape Deck Sampler &amp; FM-1 Companion
          </span>
          <span>Sources: Internet Archive · NASA Media · Wikimedia · LibriVox · 33 Live Talk Stations</span>
        </div>
      </footer>
    </div>
  );
}
