import React, { useEffect, useRef, useState } from 'react';
import { Fm1Emulator, type Fm1EmulatorHandle } from './components/Fm1Emulator';
import { SourceStudioTabs, type SourceTab } from './components/SourceStudioTabs';
import { WebSampleEditor, type WebSampleEditorHandle } from './components/WebSampleEditor';
import { ManualSection } from './components/ManualSection';

const THEME_STORAGE_KEY = 'rtd-fm1-sampler-theme';

export default function App() {
  const fm1Ref = useRef<Fm1EmulatorHandle | null>(null);
  const editorRef = useRef<WebSampleEditorHandle | null>(null);

  const [fm1Active, setFm1Active] = useState(false);
  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  const [outputDeviceId, setOutputDeviceId] = useState('');
  const [sourceTab, setSourceTab] = useState<SourceTab>('quotes');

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

  const ensureAudioContext = async (): Promise<AudioContext> => {
    if (!audioCtxRef.current) {
      const ac = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
      audioCtxRef.current = ac;
      setAudioContext(ac);
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  };

  const handleOutputDeviceChange = async (deviceId: string) => {
    setOutputDeviceId(deviceId);
    const ac = audioCtxRef.current as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (ac && typeof ac.setSinkId === 'function') {
      try {
        await ac.setSinkId(deviceId);
      } catch {
        // Ignore unsupported sink routing
      }
    }
  };

  const jumpToSourceTab = (tab: SourceTab) => {
    setSourceTab(tab);
    document.getElementById('sources')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="border-b border-[var(--outline)] bg-[var(--surface)] sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-[var(--text)] whitespace-nowrap shrink-0"
          >
            Radio Web Quotes
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-[var(--dim)]">
            <a href="#web-editor" className="hover:text-[var(--text)] transition-colors whitespace-nowrap shrink-0">
              Tape Deck
            </a>
            <a href="#sources" className="hover:text-[var(--text)] transition-colors whitespace-nowrap shrink-0">
              Quote Sources
            </a>
            <a href="#emulator" className="hover:text-[var(--text)] transition-colors whitespace-nowrap shrink-0">
              FM-1 Unit
            </a>
            <a href="#manual" className="hover:text-[var(--text)] transition-colors whitespace-nowrap shrink-0">
              Manual
            </a>
          </nav>

          <a
            href="#sources"
            className="px-4 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            Browse Quotes
          </a>
        </div>
      </header>

      <main id="top" className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 flex flex-col gap-8 flex-1">
        {/* Primary Visual Anchor: ferluht/fm1-sampler Cassette Deck & Edit View */}
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h1
              className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text)]"
              style={{ textWrap: 'balance' }}
            >
              Tape Deck &amp; 8-Cue Quote Sampler
            </h1>
            <p className="text-xs font-mono-num text-[var(--dim)]">
              Archive Quotes · Talk Radio Globe · USB Audio I/O · FM-1 Companion
            </p>
          </div>

          <WebSampleEditor
            ref={editorRef}
            audioContext={audioContext}
            ensureAudioContext={ensureAudioContext}
            themeLight={themeLight}
            onToggleTheme={() => setThemeLight((v) => !v)}
            onJumpToMic={() => jumpToSourceTab('input')}
            onJumpToArchive={() => jumpToSourceTab('quotes')}
          />
        </section>

        {/* Source Browser: Archive Quotes, Talk Radio Globe, USB Audio In */}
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
          onCaptureAudioBufferToEditor={(buf, label) => {
            document.getElementById('web-editor')?.scrollIntoView({ behavior: 'smooth' });
            editorRef.current?.loadBuffer(buf, label);
          }}
          audioContext={audioContext}
          ensureAudioContext={ensureAudioContext}
          outputDeviceId={outputDeviceId}
          onOutputDeviceChange={(id) => void handleOutputDeviceChange(id)}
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
