import React, { useRef } from 'react';

interface RingKnobProps {
  label: string;
  valueLabel: string;
  norm: number; // 0..1
  onChange: (nextNorm: number) => void;
  disabled?: boolean;
  step?: number;
  size?: 'md' | 'sm';
}

const CX = 48;
const CY = 44;
const R = 34;

function polarPt(rad: number, u: number): [number, number] {
  const angleRad = ((-135 + u * 270) * Math.PI) / 180;
  return [CX + Math.sin(angleRad) * rad, CY - Math.cos(angleRad) * rad];
}

function buildArcPath(uStart: number, uEnd: number): string {
  const clampedEnd = Math.max(uStart + 0.004, Math.min(1, uEnd));
  const [x0, y0] = polarPt(R, uStart);
  const [x1, y1] = polarPt(R, clampedEnd);
  const sweepDeg = (clampedEnd - uStart) * 270;
  const largeArc = sweepDeg > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R} ${R} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export const RingKnob: React.FC<RingKnobProps> = ({
  label,
  valueLabel,
  norm,
  onChange,
  disabled = false,
  step = 0.03,
  size = 'md',
}) => {
  const dragRef = useRef<{ startY: number; startNorm: number } | null>(null);
  const clamped = Math.max(0, Math.min(1, norm));
  const [px, py] = polarPt(R - 9, clamped);
  const isSm = size === 'sm';

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      aria-valuetext={valueLabel}
      onPointerDown={(e) => {
        if (disabled) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { startY: e.clientY, startNorm: clamped };
      }}
      onPointerMove={(e) => {
        if (!dragRef.current || disabled) return;
        const delta = (dragRef.current.startY - e.clientY) / 110;
        onChange(Math.max(0, Math.min(1, dragRef.current.startNorm + delta)));
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      onWheel={(e) => {
        if (disabled) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        onChange(Math.max(0, Math.min(1, clamped + dir * step)));
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          e.preventDefault();
          onChange(Math.max(0, Math.min(1, clamped + step)));
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          e.preventDefault();
          onChange(Math.max(0, Math.min(1, clamped - step)));
        }
      }}
      className={`flex flex-col items-center select-none touch-none cursor-ns-resize rounded-[2px] ${
        isSm ? 'py-0.5 px-0.5' : 'py-1 px-1'
      } focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
        disabled ? 'opacity-45 cursor-not-allowed' : ''
      }`}
    >
      <svg
        width={isSm ? 64 : 96}
        height={isSm ? 58 : 88}
        viewBox="0 0 96 88"
        className="overflow-visible"
      >
        {/* Track base arc */}
        <path
          d={buildArcPath(0, 1)}
          fill="none"
          stroke="var(--track)"
          strokeWidth={isSm ? 5 : 4}
          strokeLinecap="round"
        />
        {/* Active orange value arc */}
        {clamped > 0.004 && (
          <path
            d={buildArcPath(0, clamped)}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={isSm ? 6.5 : 5.5}
            strokeLinecap="round"
          />
        )}
        {/* Ink needle */}
        <line
          x1={CX}
          y1={CY}
          x2={px}
          y2={py}
          stroke="var(--text)"
          strokeWidth={isSm ? 4.5 : 4}
          strokeLinecap="round"
        />
        <circle cx={CX} cy={CY} r={isSm ? 3 : 2.5} fill="var(--text)" />
      </svg>

      <div
        className={`font-bold font-mono-num text-[var(--text)] leading-tight text-center truncate max-w-full ${
          isSm ? 'text-[11px] -mt-0.5' : 'text-base mt-0.5'
        }`}
      >
        {valueLabel}
      </div>
      <div
        className={`font-bold uppercase tracking-wider text-[var(--dim)] leading-tight mt-0.5 text-center truncate max-w-full ${
          isSm ? 'text-[8px]' : 'text-[11px]'
        }`}
      >
        {label}
      </div>
    </div>
  );
};
