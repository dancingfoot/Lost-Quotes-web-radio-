import React, { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';

export interface MixerChannelBase {
  level: number; // 0..1.2 fader
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
}

export interface MixerDryChannelState extends MixerChannelBase {
  sendToFx: boolean; // sends channel straight into CH 1 PaulStretch/Freeze + SL-2 FX chain
}

export interface WebMixerState {
  ch1: MixerChannelBase; // TAPE DECK + FX (PaulStretch / Freeze + SL-2)
  ch2: MixerDryChannelState & { deckTap: boolean }; // QUOTES (DRY) + optional Tape Deck dry tap
  ch3: MixerDryChannelState; // RADIO (DRY)
}

export const DEFAULT_WEB_MIXER_STATE: WebMixerState = {
  ch1: { level: 0.95, pan: 0, mute: false, solo: false },
  ch2: { level: 0.9, pan: 0, mute: false, solo: false, sendToFx: false, deckTap: false },
  ch3: { level: 0.9, pan: 0, mute: false, solo: false, sendToFx: false },
};

export interface MixerMeters {
  ch1: AnalyserNode | null;
  ch2: AnalyserNode | null;
  ch3: AnalyserNode | null;
  master: AnalyserNode | null;
}

interface WebMixerPanelProps {
  state: WebMixerState;
  onChange: (next: WebMixerState) => void;
  masterGain: number;
  onMasterGainChange: (next: number) => void;
  getAnalysers: () => MixerMeters;
  ch1Badges?: string[];
  ch2Label?: string;
  ch3Label?: string;
}

function readPeak(analyser: AnalyserNode | null, scratch: Uint8Array<ArrayBuffer>): number {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(scratch);
  let max = 0;
  for (let i = 0; i < scratch.length; i++) {
    const v = Math.abs(scratch[i] - 128) / 128;
    if (v > max) max = v;
  }
  return Math.min(1, max * 1.45);
}

const MeterBar: React.FC<{ value: number; accent?: boolean }> = ({ value, accent }) => {
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  const hot = value > 0.88;
  return (
    <div
      className="w-2.5 h-20 bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] flex flex-col justify-end overflow-hidden shrink-0"
      aria-hidden="true"
    >
      <div
        className={`w-full transition-[height] duration-75 ${
          hot ? 'bg-[var(--accent)]' : accent ? 'bg-[var(--accent)]/85' : 'bg-[var(--text)]/80'
        }`}
        style={{ height: `${pct}%` }}
      />
    </div>
  );
};

export const WebMixerPanel: React.FC<WebMixerPanelProps> = ({
  state,
  onChange,
  masterGain,
  onMasterGainChange,
  getAnalysers,
  ch1Badges = [],
  ch2Label = 'Quotes / Video',
  ch3Label = 'Talk Radio',
}) => {
  const [levels, setLevels] = useState({ ch1: 0, ch2: 0, ch3: 0, master: 0 });
  const anySolo = state.ch1.solo || state.ch2.solo || state.ch3.solo;

  useEffect(() => {
    const scratch = new Uint8Array(new ArrayBuffer(128));
    const id = window.setInterval(() => {
      const a = getAnalysers();
      const ch1 = readPeak(a.ch1, scratch);
      const ch2 = readPeak(a.ch2, scratch);
      const ch3 = readPeak(a.ch3, scratch);
      const master = readPeak(a.master, scratch);
      setLevels((prev) => {
        if (
          Math.abs(prev.ch1 - ch1) < 0.015 &&
          Math.abs(prev.ch2 - ch2) < 0.015 &&
          Math.abs(prev.ch3 - ch3) < 0.015 &&
          Math.abs(prev.master - master) < 0.015
        ) {
          return prev;
        }
        return { ch1, ch2, ch3, master };
      });
    }, 60);
    return () => clearInterval(id);
  }, [getAnalysers]);

  const updateCh1 = (patch: Partial<WebMixerState['ch1']>) =>
    onChange({ ...state, ch1: { ...state.ch1, ...patch } });
  const updateCh2 = (patch: Partial<WebMixerState['ch2']>) =>
    onChange({ ...state, ch2: { ...state.ch2, ...patch } });
  const updateCh3 = (patch: Partial<WebMixerState['ch3']>) =>
    onChange({ ...state, ch3: { ...state.ch3, ...patch } });

  const formatPan = (pan: number) => {
    if (Math.abs(pan) < 0.05) return 'C';
    return pan < 0 ? `L${Math.round(Math.abs(pan) * 100)}` : `R${Math.round(pan * 100)}`;
  };

  const renderStripHeader = (
    chNum: string,
    title: string,
    subtitle: string,
    badges?: string[]
  ) => (
    <div className="flex items-start justify-between gap-1 border-b border-[var(--outline)] pb-1.5">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-mono-num font-bold text-[var(--accent)]">{chNum}</span>
          <span className="text-xs font-display font-bold tracking-wide text-[var(--text)] truncate">
            {title}
          </span>
        </div>
        <div className="text-[10px] font-mono-num text-[var(--dim)] truncate">{subtitle}</div>
      </div>
      {badges && badges.length > 0 && (
        <div className="flex items-center gap-0.5 shrink-0 flex-wrap justify-end">
          {badges.map((b) => (
            <span
              key={b}
              className="text-[8px] font-mono-num font-bold px-1 py-0.5 rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] leading-none"
            >
              {b}
            </span>
          ))}
        </div>
      )}
    </div>
  );

  const renderMuteSolo = (
    mute: boolean,
    solo: boolean,
    onMute: () => void,
    onSolo: () => void,
    dimmed: boolean
  ) => (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={onMute}
        aria-pressed={mute}
        title="Mute channel"
        className={`flex-1 py-1 text-[10px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
          mute
            ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
            : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
        }`}
      >
        M
      </button>
      <button
        type="button"
        onClick={onSolo}
        aria-pressed={solo}
        title="Solo channel"
        className={`flex-1 py-1 text-[10px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
          solo
            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
            : dimmed
              ? 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)]/60 hover:text-[var(--text)]'
              : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
        }`}
      >
        S
      </button>
    </div>
  );

  const ch1Dim = anySolo && !state.ch1.solo;
  const ch2Dim = anySolo && !state.ch2.solo;
  const ch3Dim = anySolo && !state.ch3.solo;

  return (
    <div
      className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-3 flex flex-col gap-2.5"
      aria-label="4-Channel Web Mixer"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-display text-xs font-bold tracking-wider uppercase text-[var(--accent)]">
            4-CH MIXER
          </span>
          <span className="text-[10px] font-mono-num text-[var(--dim)]">
            CH 1 Deck+FX · CH 2 Quotes Dry · CH 3 Radio Dry · CH 4 Synth Later
          </span>
        </div>
        {anySolo && (
          <button
            type="button"
            onClick={() =>
              onChange({
                ch1: { ...state.ch1, solo: false },
                ch2: { ...state.ch2, solo: false },
                ch3: { ...state.ch3, solo: false },
              })
            }
            className="px-2 py-0.5 text-[10px] font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] cursor-pointer"
          >
            CLEAR SOLO
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {/* CH 1 — Tape Deck + FX (PaulStretch / Freeze + SL-2) */}
        <div
          className={`bg-[var(--surface)] border rounded-[2px] p-2.5 flex flex-col gap-2 transition-opacity ${
            ch1Badges.length > 0 ? 'border-[var(--accent)]/60' : 'border-[var(--outline)]'
          } ${ch1Dim ? 'opacity-60' : ''}`}
        >
          {renderStripHeader('CH 1', 'DECK + FX', 'PaulStretch · SL-2', ch1Badges)}

          <div className="flex items-center gap-2">
            <div className="flex-1 flex flex-col gap-2">
              <label className="flex flex-col gap-0.5 text-[10px] font-mono-num text-[var(--dim)]">
                <span className="flex justify-between">
                  <span>LEVEL</span>
                  <span className="text-[var(--text)] font-bold">
                    {Math.round(state.ch1.level * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.01}
                  value={state.ch1.level}
                  onChange={(e) => updateCh1({ level: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10px] font-mono-num text-[var(--dim)]">
                <span className="flex justify-between">
                  <span>PAN</span>
                  <span className="text-[var(--text)] font-bold">{formatPan(state.ch1.pan)}</span>
                </span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={state.ch1.pan}
                  onChange={(e) => updateCh1({ pan: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <div className="text-[9px] font-mono-num text-[var(--dim)] leading-tight">
                Filter · Drive · Delay · Rev · Stretch · SL-2
              </div>
            </div>
            <MeterBar value={levels.ch1} accent />
          </div>

          {renderMuteSolo(
            state.ch1.mute,
            state.ch1.solo,
            () => updateCh1({ mute: !state.ch1.mute }),
            () => updateCh1({ solo: !state.ch1.solo }),
            ch1Dim
          )}
        </div>

        {/* CH 2 — Quotes (Dry) + Optional Deck Dry Tap + Send to CH 1 FX */}
        <div
          className={`bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-2.5 flex flex-col gap-2 transition-opacity ${
            ch2Dim ? 'opacity-60' : ''
          }`}
        >
          {renderStripHeader(
            'CH 2',
            'QUOTES',
            ch2Label,
            state.ch2.sendToFx ? ['→FX'] : undefined
          )}

          <div className="flex items-center gap-2">
            <div className="flex-1 flex flex-col gap-1.5">
              <label className="flex flex-col gap-0.5 text-[10px] font-mono-num text-[var(--dim)]">
                <span className="flex justify-between">
                  <span>LEVEL</span>
                  <span className="text-[var(--text)] font-bold">
                    {Math.round(state.ch2.level * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.01}
                  value={state.ch2.level}
                  onChange={(e) => updateCh2({ level: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10px] font-mono-num text-[var(--dim)]">
                <span className="flex justify-between">
                  <span>PAN</span>
                  <span className="text-[var(--text)] font-bold">{formatPan(state.ch2.pan)}</span>
                </span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={state.ch2.pan}
                  onChange={(e) => updateCh2({ pan: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <div className="flex items-center gap-1 pt-0.5">
                <button
                  type="button"
                  onClick={() => updateCh2({ deckTap: !state.ch2.deckTap })}
                  aria-pressed={state.ch2.deckTap}
                  title="Also tap the dry Tape Deck sample onto CH 2"
                  className={`flex-1 py-0.5 text-[9px] font-bold rounded-[2px] border cursor-pointer ${
                    state.ch2.deckTap
                      ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                      : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)]'
                  }`}
                >
                  DECK
                </button>
                <button
                  type="button"
                  onClick={() => updateCh2({ sendToFx: !state.ch2.sendToFx })}
                  aria-pressed={state.ch2.sendToFx}
                  title="Send CH 2 Quotes into CH 1 PaulStretch/Freeze + SL-2 FX"
                  className={`flex-1 py-0.5 text-[9px] font-bold rounded-[2px] border cursor-pointer ${
                    state.ch2.sendToFx
                      ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                      : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)]'
                  }`}
                >
                  → FX
                </button>
              </div>
            </div>
            <MeterBar value={levels.ch2} />
          </div>

          {renderMuteSolo(
            state.ch2.mute,
            state.ch2.solo,
            () => updateCh2({ mute: !state.ch2.mute }),
            () => updateCh2({ solo: !state.ch2.solo }),
            ch2Dim
          )}
        </div>

        {/* CH 3 — Radio (Dry) + Send to CH 1 FX */}
        <div
          className={`bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-2.5 flex flex-col gap-2 transition-opacity ${
            ch3Dim ? 'opacity-60' : ''
          }`}
        >
          {renderStripHeader(
            'CH 3',
            'RADIO',
            ch3Label,
            state.ch3.sendToFx ? ['→FX'] : undefined
          )}

          <div className="flex items-center gap-2">
            <div className="flex-1 flex flex-col gap-1.5">
              <label className="flex flex-col gap-0.5 text-[10px] font-mono-num text-[var(--dim)]">
                <span className="flex justify-between">
                  <span>LEVEL</span>
                  <span className="text-[var(--text)] font-bold">
                    {Math.round(state.ch3.level * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.01}
                  value={state.ch3.level}
                  onChange={(e) => updateCh3({ level: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10px] font-mono-num text-[var(--dim)]">
                <span className="flex justify-between">
                  <span>PAN</span>
                  <span className="text-[var(--text)] font-bold">{formatPan(state.ch3.pan)}</span>
                </span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={state.ch3.pan}
                  onChange={(e) => updateCh3({ pan: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <button
                type="button"
                onClick={() => updateCh3({ sendToFx: !state.ch3.sendToFx })}
                aria-pressed={state.ch3.sendToFx}
                title="Send live CH 3 Radio into CH 1 PaulStretch/Freeze + SL-2 FX"
                className={`mt-0.5 py-0.5 text-[9px] font-bold rounded-[2px] border cursor-pointer ${
                  state.ch3.sendToFx
                    ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                    : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)]'
                }`}
              >
                → FX (CH 1)
              </button>
            </div>
            <MeterBar value={levels.ch3} />
          </div>

          {renderMuteSolo(
            state.ch3.mute,
            state.ch3.solo,
            () => updateCh3({ mute: !state.ch3.mute }),
            () => updateCh3({ solo: !state.ch3.solo }),
            ch3Dim
          )}
        </div>

        {/* CH 4 — Reserved for FM-1 Synth Engine (later) */}
        <div className="bg-[var(--surface)]/50 border border-dashed border-[var(--outline)] rounded-[2px] p-2.5 flex flex-col justify-between gap-2 opacity-65">
          {renderStripHeader('CH 4', 'FM-1 SYNTH', 'Reserved slot')}
          <div className="flex-1 flex flex-col items-center justify-center py-4 text-center gap-1">
            <span className="text-[10px] font-mono-num font-bold text-[var(--dim)] uppercase tracking-wider">
              Coming Later
            </span>
            <span className="text-[10px] text-[var(--dim)] leading-snug">
              Free bay for lightweight FM synth engine
            </span>
          </div>
          <div className="text-[9px] font-mono-num text-[var(--dim)] text-center border-t border-[var(--outline)] pt-1.5">
            OFFLINE
          </div>
        </div>

        {/* MASTER Output & Limiter */}
        <div className="col-span-2 sm:col-span-1 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-2.5 flex flex-col justify-between gap-2">
          {renderStripHeader('OUT', 'MASTER', 'Limiter active')}

          <div className="flex items-center gap-2">
            <div className="flex-1 flex flex-col gap-2">
              <label className="flex flex-col gap-0.5 text-[10px] font-mono-num text-[var(--dim)]">
                <span className="flex justify-between">
                  <span>MAIN</span>
                  <span className="text-[var(--accent)] font-bold">
                    {Math.round(masterGain * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.01}
                  value={masterGain}
                  onChange={(e) => onMasterGainChange(Number(e.target.value))}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <button
                type="button"
                onClick={() => onMasterGainChange(masterGain > 0.01 ? 0 : 0.9)}
                className="inline-flex items-center justify-center gap-1 py-1 text-[10px] font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
              >
                {masterGain <= 0.01 ? (
                  <>
                    <VolumeX className="w-3 h-3" /> MUTED
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3 h-3" /> LIVE
                  </>
                )}
              </button>
            </div>
            <MeterBar value={levels.master} accent />
          </div>

          <button
            type="button"
            onClick={() => {
              onChange(DEFAULT_WEB_MIXER_STATE);
              onMasterGainChange(0.9);
            }}
            className="py-1 text-[10px] font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
          >
            RESET
          </button>
        </div>
      </div>
    </div>
  );
};
