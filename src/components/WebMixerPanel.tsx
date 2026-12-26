import React, { useEffect, useState } from 'react';
import { RingKnob } from './RingKnob';

export interface MixerFxReturnState {
  level: number; // 0..1.2 regular FX fader (Filter/Drive/Delay/Rev/PaulStretch)
  sl2Level: number; // 0..1.2 dedicated SL-2 Slicer return fader
  mute: boolean;
  solo: boolean;
}

export interface MixerChannelState {
  level: number; // 0..1.2 player channel volume fader
  fxMix: number; // 0..1 dry/wet blend (0 = 100% dry, 1 = 100% wet to CH 1 FX Return)
  sendToFx: boolean; // on/off bypass to CH 1 FX Return (OFF forces 100% dry)
  mute: boolean;
  solo: boolean;
}

export interface WebMixerState {
  ch1: MixerFxReturnState; // FX RETURN (PaulStretch / Freeze + SL-2 + Filter/Drive/Delay/Rev)
  ch2: MixerChannelState; // DECK (vol + dry/wet → FX)
  ch3: MixerChannelState; // QUOTES (vol + dry/wet → FX)
  ch4: MixerChannelState; // RADIO (vol + dry/wet → FX)
}

export const DEFAULT_WEB_MIXER_STATE: WebMixerState = {
  ch1: { level: 0.95, sl2Level: 0.9, mute: false, solo: false },
  ch2: { level: 0.9, fxMix: 1, sendToFx: true, mute: false, solo: false },
  ch3: { level: 0.9, fxMix: 0.5, sendToFx: false, mute: false, solo: false },
  ch4: { level: 0.9, fxMix: 0.5, sendToFx: false, mute: false, solo: false },
};

export interface MixerMeters {
  ch1: AnalyserNode | null;
  ch2: AnalyserNode | null;
  ch3: AnalyserNode | null;
  ch4: AnalyserNode | null;
}

interface WebMixerPanelProps {
  state: WebMixerState;
  onChange: (next: WebMixerState) => void;
  getAnalysers: () => MixerMeters;
  ch1Badges?: string[];
  sl2Enabled?: boolean;
  ch2Label?: string;
  ch3Label?: string;
  ch4Label?: string;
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
      className="w-2.5 h-24 bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] flex flex-col justify-end overflow-hidden shrink-0"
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

const VerticalFader: React.FC<{
  label: string;
  value: number;
  min?: number;
  max: number;
  step?: number;
  accent?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (val: number) => void;
}> = ({
  label,
  value,
  min = 0,
  max,
  step = 0.01,
  accent,
  disabled,
  ariaLabel,
  onChange,
}) => (
  <div className={`flex flex-col items-center gap-1 min-w-[30px] ${disabled ? 'opacity-45' : ''}`}>
    <span className="text-[9px] font-mono-num font-bold text-[var(--text)] leading-none tabular-nums">
      {Math.round(value * 100)}%
    </span>
    <div className="h-24 flex items-center justify-center">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`h-24 w-5 cursor-pointer [writing-mode:vertical-lr] [direction:rtl] ${
          accent ? 'accent-[var(--accent)]' : 'accent-[var(--text)]'
        }`}
      />
    </div>
    <span className="text-[8px] font-mono-num font-bold uppercase tracking-wider text-[var(--dim)] leading-none">
      {label}
    </span>
  </div>
);

export const WebMixerPanel: React.FC<WebMixerPanelProps> = ({
  state,
  onChange,
  getAnalysers,
  ch1Badges = [],
  sl2Enabled = false,
  ch2Label = 'Tape Deck',
  ch3Label = 'Quotes / Video',
  ch4Label = 'Talk Radio',
}) => {
  const [levels, setLevels] = useState({ ch1: 0, ch2: 0, ch3: 0, ch4: 0 });
  const anySolo = state.ch1.solo || state.ch2.solo || state.ch3.solo || state.ch4.solo;

  useEffect(() => {
    const scratch = new Uint8Array(new ArrayBuffer(128));
    const id = window.setInterval(() => {
      const a = getAnalysers();
      const ch1 = readPeak(a.ch1, scratch);
      const ch2 = readPeak(a.ch2, scratch);
      const ch3 = readPeak(a.ch3, scratch);
      const ch4 = readPeak(a.ch4, scratch);
      setLevels((prev) => {
        if (
          Math.abs(prev.ch1 - ch1) < 0.015 &&
          Math.abs(prev.ch2 - ch2) < 0.015 &&
          Math.abs(prev.ch3 - ch3) < 0.015 &&
          Math.abs(prev.ch4 - ch4) < 0.015
        ) {
          return prev;
        }
        return { ch1, ch2, ch3, ch4 };
      });
    }, 60);
    return () => clearInterval(id);
  }, [getAnalysers]);

  const updateCh1 = (patch: Partial<MixerFxReturnState>) =>
    onChange({ ...state, ch1: { ...state.ch1, ...patch } });
  const updateDry = (key: 'ch2' | 'ch3' | 'ch4', patch: Partial<MixerChannelState>) =>
    onChange({ ...state, [key]: { ...state[key], ...patch } });

  const renderStripHeader = (
    chNum: string,
    title: string,
    subtitle: string,
    badges?: string[]
  ) => (
    <div className="flex items-start justify-between gap-1 border-b border-[var(--outline)] pb-1.5 min-h-[38px]">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-mono-num font-bold text-[var(--accent)] shrink-0">
            {chNum}
          </span>
          <span className="text-xs font-display font-bold tracking-wide text-[var(--text)] truncate">
            {title}
          </span>
        </div>
        <div className="text-[9px] font-mono-num text-[var(--dim)] truncate">{subtitle}</div>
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

  const renderDryChannel = (
    key: 'ch2' | 'ch3' | 'ch4',
    chNum: string,
    title: string,
    subtitle: string,
    meter: number
  ) => {
    const ch = state[key];
    const dimmed = anySolo && !ch.solo;
    return (
      <div
        key={key}
        className={`bg-[var(--surface)] border rounded-[2px] p-2 flex flex-col justify-between gap-2 transition-opacity ${
          ch.sendToFx ? 'border-[var(--accent)]/60' : 'border-[var(--outline)]'
        } ${dimmed ? 'opacity-60' : ''}`}
      >
        {renderStripHeader(chNum, title, subtitle, ch.sendToFx ? ['→FX'] : undefined)}

        <div className="flex items-end justify-center gap-1.5 py-0.5 flex-1">
          <div className="flex flex-col items-center justify-center self-center">
            <RingKnob
              size="sm"
              label="DRY / WET"
              valueLabel={
                !ch.sendToFx || ch.fxMix <= 0.005
                  ? 'DRY'
                  : ch.fxMix >= 0.995
                    ? 'WET'
                    : `${Math.round(ch.fxMix * 100)}%`
              }
              norm={ch.fxMix}
              disabled={!ch.sendToFx}
              onChange={(fxMix) => updateDry(key, { fxMix })}
            />
            <div className="flex items-center justify-between w-12 text-[7px] font-mono-num font-bold uppercase text-[var(--dim)] -mt-0.5 px-0.5">
              <span>D</span>
              <span>W</span>
            </div>
          </div>
          <div className="flex flex-col items-center gap-1">
            <span className="text-[9px] font-mono-num text-[var(--dim)] leading-none">&nbsp;</span>
            <MeterBar value={meter} />
            <span className="text-[8px] font-mono-num font-bold uppercase tracking-wider text-[var(--dim)] leading-none">
              VU
            </span>
          </div>
          <VerticalFader
            label="LVL"
            value={ch.level}
            max={1.2}
            ariaLabel={`${title} volume`}
            onChange={(level) => updateDry(key, { level })}
          />
        </div>

        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => updateDry(key, { sendToFx: !ch.sendToFx })}
            aria-pressed={ch.sendToFx}
            title={`Send ${title} into CH 1 FX Return`}
            className={`w-full py-1 text-[10px] font-bold rounded-[2px] border cursor-pointer transition-colors ${
              ch.sendToFx
                ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
            }`}
          >
            → FX {ch.sendToFx ? 'ON' : 'OFF'}
          </button>

          {renderMuteSolo(
            ch.mute,
            ch.solo,
            () => updateDry(key, { mute: !ch.mute }),
            () => updateDry(key, { solo: !ch.solo }),
            dimmed
          )}
        </div>
      </div>
    );
  };

  const ch1Dim = anySolo && !state.ch1.solo;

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
            CH 1 FX · CH 2 Deck · CH 3 Quotes · CH 4 Radio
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
                ch4: { ...state.ch4, solo: false },
              })
            }
            className="px-2 py-0.5 text-[10px] font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] cursor-pointer"
          >
            CLEAR SOLO
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {/* CH 1 — FX Return (PaulStretch / Freeze + SL-2 + Filter/Drive/Delay/Reverb) */}
        <div
          className={`bg-[var(--surface)] border rounded-[2px] p-2 flex flex-col justify-between gap-2 transition-opacity ${
            ch1Badges.length > 0 ? 'border-[var(--accent)]/60' : 'border-[var(--outline)]'
          } ${ch1Dim ? 'opacity-60' : ''}`}
        >
          {renderStripHeader('CH 1', 'FX RETURN', 'Stretch · SL-2 · FX', ch1Badges)}

          <div className="flex items-end justify-center gap-2 py-0.5">
            <div className="flex flex-col items-center gap-1">
              <span className="text-[9px] font-mono-num text-[var(--dim)] leading-none">&nbsp;</span>
              <MeterBar value={levels.ch1} accent />
              <span className="text-[8px] font-mono-num font-bold uppercase tracking-wider text-[var(--dim)] leading-none">
                VU
              </span>
            </div>
            <VerticalFader
              label="LVL"
              value={state.ch1.level}
              max={1.2}
              ariaLabel="Regular FX Return level"
              onChange={(level) => updateCh1({ level })}
            />
            <VerticalFader
              label="SL-2"
              value={state.ch1.sl2Level}
              max={1.2}
              accent
              disabled={!sl2Enabled}
              ariaLabel="SL-2 Slicer volume"
              onChange={(sl2Level) => updateCh1({ sl2Level })}
            />
          </div>

          <div className="flex flex-col gap-1">
            <div className="py-1 text-[9px] font-mono-num text-center text-[var(--dim)] border border-[var(--track)] rounded-[2px] bg-[var(--bg)]">
              FX BUS IN
            </div>
            {renderMuteSolo(
              state.ch1.mute,
              state.ch1.solo,
              () => updateCh1({ mute: !state.ch1.mute }),
              () => updateCh1({ solo: !state.ch1.solo }),
              ch1Dim
            )}
          </div>
        </div>

        {/* CH 2 — Tape Deck (Dry + Send to CH 1 FX) */}
        {renderDryChannel('ch2', 'CH 2', 'DECK', ch2Label, levels.ch2)}

        {/* CH 3 — Quotes / Archive Video (Dry + Send to CH 1 FX) */}
        {renderDryChannel('ch3', 'CH 3', 'QUOTES', ch3Label, levels.ch3)}

        {/* CH 4 — Talk Radio (Dry + Send to CH 1 FX) */}
        {renderDryChannel('ch4', 'CH 4', 'RADIO', ch4Label, levels.ch4)}
      </div>
    </div>
  );
};
