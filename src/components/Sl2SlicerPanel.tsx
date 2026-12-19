import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Grid3x3, Power, RotateCcw, Shuffle, Trash2 } from 'lucide-react';
import {
  SL2_FILTER_MODES,
  SL2_OUTPUT_MODES,
  SL2_STEP_SIZES,
  SL2_STEP_TYPES,
  SL2_TYPES,
  cloneSteps,
  getSl2PatternById,
  getSl2PatternsByType,
  resizeSteps,
  type Sl2FilterMode,
  type Sl2FxMode,
  type Sl2OutputMode,
  type Sl2Params,
  type Sl2Step,
  type Sl2StepFilterType,
  type Sl2StepSize,
  type Sl2StepType,
  type Sl2Type,
} from '../utils/sl2Slicer';

interface Sl2SlicerPanelProps {
  title: string;
  params: Sl2Params;
  bpm: number;
  activeStep: number;
  onChange: (next: Sl2Params) => void;
  compact?: boolean;
}

const PITCH_CHOICES = [-12, -7, -5, 0, 5, 7, 12];
const FILTER_CHOICES = [280, 520, 900, 1500, 2400, 3600, 5200];
const STEP_FILTER_TYPES: Sl2StepFilterType[] = ['lp', 'bp', 'hp'];

const FX_MODE_OPTIONS: { id: Sl2FxMode; label: string }[] = [
  { id: 'none', label: 'CLEAN' },
  { id: 'pitch', label: 'PITCH' },
  { id: 'lp', label: 'LP SEQ' },
  { id: 'bp', label: 'BP SEQ' },
  { id: 'hp', label: 'HP SEQ' },
  { id: 'ring', label: 'RING' },
  { id: 'reverse', label: 'REV ENV' },
];

export const Sl2SlicerPanel: React.FC<Sl2SlicerPanelProps> = ({
  title,
  params,
  bpm,
  activeStep,
  onChange,
  compact = false,
}) => {
  const [gridOpen, setGridOpen] = useState(false);
  const [editingLane, setEditingLane] = useState<'A' | 'B'>('A');
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);

  const patternsForType = getSl2PatternsByType(params.type);
  const currentPattern = getSl2PatternById(params.patternId);

  const applyPattern = (patId: string) => {
    const pat = getSl2PatternById(patId);
    onChange({
      ...params,
      enabled: true,
      type: pat.type,
      patternId: pat.id,
      attack: pat.defaultAttack,
      duty: pat.defaultDuty,
      stepsCount: pat.stepsCount,
      stepsA: cloneSteps(pat.stepsA),
      stepsB: cloneSteps(pat.stepsB),
      dualMix: pat.dualMix,
      fxMode: pat.fxMode,
      filterMode:
        pat.fxMode === 'lp' || pat.fxMode === 'bp' || pat.fxMode === 'hp'
          ? pat.fxMode
          : params.filterMode,
    });
  };

  const selectType = (nextType: Sl2Type) => {
    const first = getSl2PatternsByType(nextType)[0];
    if (!first) return;
    applyPattern(first.id);
  };

  const updateStepAt = (lane: 'A' | 'B', idx: number, patch: Partial<Sl2Step>) => {
    const source = lane === 'A' ? params.stepsA : params.stepsB;
    const next = source.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    onChange({
      ...params,
      enabled: true,
      stepsA: lane === 'A' ? next : params.stepsA,
      stepsB: lane === 'B' ? next : params.stepsB,
    });
  };

  const setLevelFromPointer = (
    lane: 'A' | 'B',
    idx: number,
    clientY: number,
    rect: DOMRect
  ) => {
    const rel = 1 - (clientY - rect.top) / Math.max(1, rect.height);
    const snapped = rel < 0.08 ? 0 : Math.min(1, Math.max(0.15, Math.round(rel * 20) / 20));
    updateStepAt(lane, idx, { level: snapped });
  };

  const handleStepsCountChange = (count: 16 | 24) => {
    if (count === params.stepsCount) return;
    onChange({
      ...params,
      stepsCount: count,
      stepsA: resizeSteps(params.stepsA, count),
      stepsB: resizeSteps(params.stepsB, count),
    });
  };

  const handleRandomize = () => {
    const count = params.stepsCount;
    const makeLane = (density: number): Sl2Step[] =>
      Array.from({ length: count }, () => {
        const hit = Math.random() < density;
        return {
          level: hit ? Math.round((0.45 + Math.random() * 0.55) * 20) / 20 : 0,
          tie: hit && Math.random() < 0.16,
          pitchSemi: PITCH_CHOICES[Math.floor(Math.random() * PITCH_CHOICES.length)],
          filterHz: FILTER_CHOICES[Math.floor(Math.random() * FILTER_CHOICES.length)],
          filterType: STEP_FILTER_TYPES[Math.floor(Math.random() * STEP_FILTER_TYPES.length)],
        };
      });
    onChange({
      ...params,
      enabled: true,
      stepsA: editingLane === 'A' ? makeLane(0.68) : params.stepsA,
      stepsB: editingLane === 'B' ? makeLane(0.55) : params.stepsB,
    });
  };

  const handleClearLane = () => {
    const cleared = Array.from({ length: params.stepsCount }, () => ({
      level: 0,
      tie: false,
      pitchSemi: 0,
      filterHz: 1500,
      filterType: 'lp' as Sl2StepFilterType,
    }));
    onChange({
      ...params,
      stepsA: editingLane === 'A' ? cleared : params.stepsA,
      stepsB: editingLane === 'B' ? cleared : params.stepsB,
    });
  };

  const stepsForActiveLane = editingLane === 'A' ? params.stepsA : params.stepsB;
  const showPitchLane = params.fxMode === 'pitch';
  const showFilterLane =
    params.filterMode !== 'off' ||
    params.fxMode === 'lp' ||
    params.fxMode === 'bp' ||
    params.fxMode === 'hp';
  const showFilterTypeLane = params.filterMode === 'step';

  return (
    <div
      className="flex flex-col gap-2.5"
      onPointerUp={() => setDraggingIdx(null)}
      onPointerLeave={() => setDraggingIdx(null)}
    >
      {/* Row 1: Power, SL-2 Type Tabs, Grid Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...params, enabled: !params.enabled })}
            aria-pressed={params.enabled}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-[2px] border cursor-pointer whitespace-nowrap min-h-[34px] ${
              params.enabled
                ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {title} {params.enabled ? 'ON' : 'OFF'}
          </button>

          <div className="flex flex-wrap items-center gap-1">
            {SL2_TYPES.map((t) => {
              const active = params.type === t.id && params.enabled;
              return (
                <button
                  key={t.id}
                  type="button"
                  title={t.desc}
                  onClick={() => selectType(t.id)}
                  className={`px-2 py-1 text-[11px] font-bold rounded-[2px] border cursor-pointer whitespace-nowrap min-h-[32px] ${
                    active
                      ? 'bg-[var(--text)] border-[var(--text)] text-[var(--bg)]'
                      : params.type === t.id
                        ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--text)]'
                        : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] hover:border-[var(--accent)]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setGridOpen((v) => !v)}
          aria-expanded={gridOpen}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold rounded-[2px] border cursor-pointer whitespace-nowrap min-h-[32px] ${
            gridOpen
              ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
          }`}
        >
          <Grid3x3 className="w-3.5 h-3.5" />
          Step Grid ({params.stepsCount})
          {gridOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Row 2: Variation, Step Size, Step Type, Filter Mode, Stereo Out, +12dB */}
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-1 text-[11px] font-mono-num text-[var(--dim)]">
          <span className="font-bold">VAR</span>
          <select
            value={params.patternId}
            onChange={(e) => applyPattern(e.target.value)}
            className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] px-1.5 py-1 text-[11px] font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)] min-h-[32px]"
          >
            {patternsForType.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.stepsCount})
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[11px] font-mono-num text-[var(--dim)]">
          <span className="font-bold">SIZE</span>
          <select
            value={params.stepSize}
            onChange={(e) =>
              onChange({ ...params, enabled: true, stepSize: e.target.value as Sl2StepSize })
            }
            className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] px-1.5 py-1 text-[11px] font-bold text-[var(--accent)] focus:outline-none focus:border-[var(--accent)] min-h-[32px]"
          >
            {SL2_STEP_SIZES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[11px] font-mono-num text-[var(--dim)]">
          <span className="font-bold">TYPE</span>
          <select
            value={params.stepType}
            onChange={(e) =>
              onChange({ ...params, enabled: true, stepType: e.target.value as Sl2StepType })
            }
            className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] px-1.5 py-1 text-[11px] font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)] min-h-[32px]"
          >
            {SL2_STEP_TYPES.map((t) => (
              <option key={t.id} value={t.id} title={t.desc}>
                {t.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[11px] font-mono-num text-[var(--dim)]">
          <span className="font-bold">FLT</span>
          <select
            value={params.filterMode}
            onChange={(e) =>
              onChange({ ...params, enabled: true, filterMode: e.target.value as Sl2FilterMode })
            }
            className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] px-1.5 py-1 text-[11px] font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)] min-h-[32px]"
          >
            {SL2_FILTER_MODES.map((fm) => (
              <option key={fm.id} value={fm.id} title={fm.desc}>
                {fm.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[11px] font-mono-num text-[var(--dim)]">
          <span className="font-bold">OUT</span>
          <select
            value={params.outputMode}
            onChange={(e) =>
              onChange({ ...params, outputMode: e.target.value as Sl2OutputMode })
            }
            className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] px-1.5 py-1 text-[11px] font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)] min-h-[32px]"
          >
            {SL2_OUTPUT_MODES.map((m) => (
              <option key={m.id} value={m.id} title={m.desc}>
                {m.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => onChange({ ...params, makeupBoost: !params.makeupBoost })}
          aria-pressed={params.makeupBoost}
          title="Authentic BOSS SL-2 automatic +12 dB wet output makeup boost"
          className={`px-2 py-1 text-[11px] font-mono-num font-bold rounded-[2px] border cursor-pointer whitespace-nowrap min-h-[32px] ${
            params.makeupBoost
              ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)]'
          }`}
        >
          +12dB
        </button>

        {!compact && (
          <span className="text-[11px] font-mono-num text-[var(--dim)] ml-auto hidden xl:inline">
            {currentPattern.desc} · {bpm} BPM
          </span>
        )}
      </div>

      {/* Row 3: Deep 4-Pole Filter & Crossover Strip (CUTOFF, RES, ENV, SPREAD, XOVER) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs bg-[var(--surface)] border border-[var(--track)] rounded-[2px] px-2.5 py-2">
        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[10px]">
            <span className="font-bold">CUTOFF</span>
            <span className="text-[var(--text)] font-bold">
              {params.cutoffHz >= 1000
                ? `${(params.cutoffHz / 1000).toFixed(1)}k`
                : `${params.cutoffHz}`}
            </span>
          </span>
          <input
            type="range"
            min={180}
            max={6000}
            step={20}
            value={params.cutoffHz}
            onChange={(e) => onChange({ ...params, cutoffHz: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>

        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[10px]">
            <span className="font-bold">RESO</span>
            <span className="text-[var(--text)] font-bold">
              {Math.round(params.resonance * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={0.95}
            step={0.01}
            value={params.resonance}
            onChange={(e) => onChange({ ...params, resonance: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>

        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[10px]">
            <span className="font-bold">FLT ENV</span>
            <span className="text-[var(--text)] font-bold">
              {Math.round(params.filterEnv * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={params.filterEnv}
            onChange={(e) => onChange({ ...params, filterEnv: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>

        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[10px]">
            <span className="font-bold">L/R SPREAD</span>
            <span className="text-[var(--text)] font-bold">
              {Math.round(params.filterSpread * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={params.filterSpread}
            onChange={(e) => onChange({ ...params, filterSpread: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>

        <label className="flex flex-col gap-1 text-[var(--dim)] col-span-2 sm:col-span-1">
          <span className="flex justify-between font-mono-num text-[10px]">
            <span className="font-bold">LO XOVER</span>
            <span className="text-[var(--text)] font-bold">
              {params.crossoverHz === 0 ? 'OFF' : `${params.crossoverHz}Hz`}
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={800}
            step={20}
            value={params.crossoverHz}
            onChange={(e) => onChange({ ...params, crossoverHz: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>
      </div>

      {/* Row 4: Envelope & Mix Controls (Balance Mix strictly on the right side) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs items-end">
        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[11px]">
            <span className="font-bold">ATTACK</span>
            <span className="text-[var(--text)] font-bold">
              {Math.round(params.attack * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={params.attack}
            onChange={(e) => onChange({ ...params, attack: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>

        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[11px]">
            <span className="font-bold">DUTY</span>
            <span className="text-[var(--text)] font-bold">
              {Math.round(params.duty * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0.12}
            max={1}
            step={0.01}
            value={params.duty}
            onChange={(e) => onChange({ ...params, duty: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>

        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[11px]">
            <span className="font-bold">DUAL A/B</span>
            <span className="text-[var(--text)] font-bold">
              {Math.round(params.dualMix * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={params.dualMix}
            onChange={(e) => onChange({ ...params, dualMix: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>

        {/* Balance / Mix strictly on the right side */}
        <label className="flex flex-col gap-1 text-[var(--dim)]">
          <span className="flex justify-between font-mono-num text-[11px]">
            <span className="font-bold text-[var(--accent)]">BALANCE MIX</span>
            <span className="text-[var(--text)] font-bold">
              {Math.round(params.balance * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={params.balance}
            onChange={(e) => onChange({ ...params, balance: Number(e.target.value) })}
            className="accent-[var(--accent)] cursor-pointer"
          />
        </label>
      </div>

      {/* Expandable 16 / 24-Step Visual Sequencer Grid */}
      {gridOpen && (
        <div className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-3 flex flex-col gap-2.5">
          {/* Grid Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex border border-[var(--outline)] rounded-[2px] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setEditingLane('A')}
                  className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                    editingLane === 'A'
                      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                      : 'bg-[var(--bg)] text-[var(--dim)]'
                  }`}
                >
                  Lane A
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingLane('B');
                    if (params.dualMix < 0.05) {
                      onChange({ ...params, dualMix: 0.45 });
                    }
                  }}
                  className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                    editingLane === 'B'
                      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                      : 'bg-[var(--bg)] text-[var(--dim)]'
                  }`}
                >
                  Lane B
                </button>
              </div>

              <div className="inline-flex border border-[var(--outline)] rounded-[2px] overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleStepsCountChange(16)}
                  className={`px-2 py-1 text-[11px] font-mono-num font-bold cursor-pointer ${
                    params.stepsCount === 16
                      ? 'bg-[var(--text)] text-[var(--bg)]'
                      : 'bg-[var(--bg)] text-[var(--dim)]'
                  }`}
                >
                  16
                </button>
                <button
                  type="button"
                  onClick={() => handleStepsCountChange(24)}
                  className={`px-2 py-1 text-[11px] font-mono-num font-bold cursor-pointer ${
                    params.stepsCount === 24
                      ? 'bg-[var(--text)] text-[var(--bg)]'
                      : 'bg-[var(--bg)] text-[var(--dim)]'
                  }`}
                >
                  24
                </button>
              </div>

              <select
                value={params.fxMode}
                onChange={(e) => onChange({ ...params, fxMode: e.target.value as Sl2FxMode })}
                aria-label="Internal SL-2 FX block"
                className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] px-2 py-1 text-[11px] font-mono-num font-bold text-[var(--text)]"
              >
                {FX_MODE_OPTIONS.map((fx) => (
                  <option key={fx.id} value={fx.id}>
                    FX: {fx.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyPattern(currentPattern.id)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
              <button
                type="button"
                onClick={handleRandomize}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
              >
                <Shuffle className="w-3 h-3 text-[var(--accent)]" /> Rand
              </button>
              <button
                type="button"
                onClick={handleClearLane}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--dim)] hover:text-[var(--bad)] cursor-pointer"
              >
                <Trash2 className="w-3 h-3" /> Clear
              </button>
            </div>
          </div>

          {/* Horizontal Scrollable Step Columns for Mobile & Desktop */}
          <div className="overflow-x-auto pb-1">
            <div
              className="grid gap-1 min-w-[560px]"
              style={{ gridTemplateColumns: `repeat(${params.stepsCount}, minmax(0, 1fr))` }}
            >
              {stepsForActiveLane.slice(0, params.stepsCount).map((step, idx) => {
                const isPlayhead = params.enabled && activeStep === idx;
                const isBeatStart =
                  params.stepsCount === 24 ? idx % 6 === 0 : idx % 4 === 0;
                const pct = Math.round(step.level * 100);
                return (
                  <div key={idx} className="flex flex-col items-center gap-1">
                    {/* Level Bar (click or drag vertically) */}
                    <div
                      role="slider"
                      tabIndex={0}
                      aria-label={`Lane ${editingLane} Step ${idx + 1} level`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        setDraggingIdx(idx);
                        setLevelFromPointer(
                          editingLane,
                          idx,
                          e.clientY,
                          e.currentTarget.getBoundingClientRect()
                        );
                      }}
                      onPointerMove={(e) => {
                        if (draggingIdx === idx) {
                          setLevelFromPointer(
                            editingLane,
                            idx,
                            e.clientY,
                            e.currentTarget.getBoundingClientRect()
                          );
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          updateStepAt(editingLane, idx, {
                            level: Math.min(1, step.level + 0.1),
                          });
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          updateStepAt(editingLane, idx, {
                            level: Math.max(0, step.level - 0.1),
                          });
                        }
                      }}
                      className={`relative w-full h-16 rounded-[2px] border overflow-hidden cursor-ns-resize select-none touch-none ${
                        isPlayhead
                          ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]'
                          : isBeatStart
                            ? 'border-[var(--text)]/50'
                            : 'border-[var(--outline)]'
                      } bg-[var(--bg)]`}
                    >
                      <div
                        className={`absolute inset-x-0 bottom-0 transition-[height] duration-75 ${
                          step.level > 0
                            ? isPlayhead
                              ? 'bg-[var(--accent)]'
                              : editingLane === 'A'
                                ? 'bg-[var(--accent)]/80'
                                : 'bg-[var(--text)]/75'
                            : 'bg-transparent'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                      <span className="absolute top-0.5 inset-x-0 text-center text-[8px] font-mono-num font-bold text-[var(--dim)] pointer-events-none">
                        {idx + 1}
                      </span>
                    </div>

                    {/* Tie toggle */}
                    <button
                      type="button"
                      title="Tie step smoothly into next step"
                      onClick={() => updateStepAt(editingLane, idx, { tie: !step.tie })}
                      className={`w-full py-0.5 text-[8px] font-mono-num font-bold rounded-[2px] border cursor-pointer ${
                        step.tie
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                          : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--dim)]'
                      }`}
                    >
                      {step.tie ? 'TIE' : '—'}
                    </button>

                    {/* Per-step Filter Type (when FLT = STEP) */}
                    {showFilterTypeLane && (
                      <button
                        type="button"
                        title="Cycle step filter type (LP / BP / HP)"
                        onClick={() => {
                          const cur = step.filterType || 'lp';
                          const cIdx = STEP_FILTER_TYPES.indexOf(cur);
                          const next = STEP_FILTER_TYPES[(cIdx + 1) % STEP_FILTER_TYPES.length];
                          updateStepAt(editingLane, idx, { filterType: next });
                        }}
                        className="w-full py-0.5 text-[8px] font-mono-num font-bold rounded-[2px] bg-[var(--raised)] border border-[var(--accent)] text-[var(--accent)] uppercase cursor-pointer"
                      >
                        {step.filterType || 'lp'}
                      </button>
                    )}

                    {/* Harmonic Mode: Pitch semitone stepper */}
                    {showPitchLane && (
                      <button
                        type="button"
                        title="Cycle step pitch offset (semitones)"
                        onClick={() => {
                          const cur = step.pitchSemi ?? 0;
                          const cIdx = PITCH_CHOICES.indexOf(cur);
                          const next = PITCH_CHOICES[(cIdx + 1) % PITCH_CHOICES.length];
                          updateStepAt(editingLane, idx, { pitchSemi: next });
                        }}
                        className="w-full py-0.5 text-[8px] font-mono-num font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--accent)] cursor-pointer"
                      >
                        {(step.pitchSemi ?? 0) > 0 ? `+${step.pitchSemi}` : step.pitchSemi ?? 0}
                      </button>
                    )}

                    {/* Step Filter Cutoff Hz stepper */}
                    {showFilterLane && (
                      <button
                        type="button"
                        title="Cycle step filter cutoff frequency"
                        onClick={() => {
                          const cur = step.filterHz ?? params.cutoffHz;
                          const cIdx = FILTER_CHOICES.findIndex((f) => f >= cur);
                          const next =
                            FILTER_CHOICES[(cIdx + 1 + FILTER_CHOICES.length) % FILTER_CHOICES.length];
                          updateStepAt(editingLane, idx, { filterHz: next });
                        }}
                        className="w-full py-0.5 text-[8px] font-mono-num font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] cursor-pointer"
                      >
                        {(step.filterHz ?? params.cutoffHz) >= 1000
                          ? `${((step.filterHz ?? params.cutoffHz) / 1000).toFixed(1)}k`
                          : step.filterHz ?? params.cutoffHz}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <p className="text-[11px] text-[var(--dim)]">
            Drag bars vertically for accent level · Toggle <strong className="text-[var(--text)]">TIE</strong> for connected legato hits · Set <strong className="text-[var(--text)]">FLT: STEP</strong> to switch <strong className="text-[var(--text)]">LP / BP / HP</strong> per step · Raise <strong className="text-[var(--text)]">LO XOVER</strong> to keep low frequencies steady while chopping mids &amp; highs.
          </p>
        </div>
      )}
    </div>
  );
};
