import React, { useMemo, useRef } from 'react';

interface CassetteTapeLoopProps {
  progress: number; // 0..1
  hasSample: boolean;
  isPlaying: boolean;
  isRecording?: boolean;
  onScrub?: (normPos: number) => void;
}

interface Seg {
  arc: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  r: number;
  a0: number;
  da: number;
  len: number;
}

const W = 292;
const H = 152;

function buildCassetteGeometry() {
  const posts = [
    { x: 0.27 * W, y: 0.45 * H, r: 0.31 * H, s: -1 },
    { x: 0.74 * W, y: 0.54 * H, r: 0.19 * H, s: -1 },
  ];

  const px: [number, number][] = [
    [0, 0],
    [0, 0],
  ];
  const qx: [number, number][] = [
    [0, 0],
    [0, 0],
  ];

  for (let i = 0; i < 2; i++) {
    const a = posts[i];
    const b = posts[(i + 1) % 2];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const D = Math.hypot(dx, dy);
    const k = b.s * b.r - a.s * a.r;
    const phi = Math.atan2(dy, dx) - Math.asin(Math.max(-1, Math.min(1, k / D)));
    const nx = -Math.sin(phi);
    const ny = Math.cos(phi);
    px[i] = [a.x - a.s * a.r * nx, a.y - a.s * a.r * ny];
    qx[(i + 1) % 2] = [b.x - b.s * b.r * nx, b.y - b.s * b.r * ny];
  }

  const segs: Seg[] = [];
  for (let i = 0; i < 2; i++) {
    const j = (i + 1) % 2;
    const b = posts[j];
    const lx0 = px[i][0];
    const ly0 = px[i][1];
    const lx1 = qx[j][0];
    const ly1 = qx[j][1];
    segs.push({
      arc: false,
      x0: lx0,
      y0: ly0,
      x1: lx1,
      y1: ly1,
      cx: 0,
      cy: 0,
      r: 0,
      a0: 0,
      da: 0,
      len: Math.hypot(lx1 - lx0, ly1 - ly0),
    });

    const a0 = Math.atan2(qx[j][1] - b.y, qx[j][0] - b.x);
    const a1 = Math.atan2(px[j][1] - b.y, px[j][0] - b.x);
    let da = a1 - a0;
    while (da > 0) da -= Math.PI * 2;
    while (da < -Math.PI * 2) da += Math.PI * 2;

    segs.push({
      arc: true,
      x0: 0,
      y0: 0,
      x1: 0,
      y1: 0,
      cx: b.x,
      cy: b.y,
      r: b.r,
      a0,
      da,
      len: b.r * Math.abs(da),
    });
  }

  const perimeter = segs.reduce((acc, s) => acc + s.len, 0);

  const ribbonPath = segs
    .map((s, idx) => {
      if (!s.arc) {
        return `${idx === 0 ? `M ${s.x0.toFixed(2)} ${s.y0.toFixed(2)}` : ''} L ${s.x1.toFixed(2)} ${s.y1.toFixed(2)}`;
      }
      const ex = s.cx + s.r * Math.cos(s.a0 + s.da);
      const ey = s.cy + s.r * Math.sin(s.a0 + s.da);
      const largeArc = Math.abs(s.da) > Math.PI ? 1 : 0;
      const sweep = s.da >= 0 ? 1 : 0;
      return `A ${s.r.toFixed(2)} ${s.r.toFixed(2)} 0 ${largeArc} ${sweep} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
    })
    .join(' ');

  return { posts, segs, perimeter, ribbonPath };
}

function pointOnLoop(segs: Seg[], perimeter: number, normPos: number): [number, number] {
  let sp = ((normPos % 1) + 1) % 1;
  sp *= perimeter;
  for (const s of segs) {
    if (sp > s.len) {
      sp -= s.len;
      continue;
    }
    const f = s.len > 0 ? sp / s.len : 0;
    if (!s.arc) {
      return [s.x0 + (s.x1 - s.x0) * f, s.y0 + (s.y1 - s.y0) * f];
    }
    const an = s.a0 + s.da * f;
    return [s.cx + s.r * Math.cos(an), s.cy + s.r * Math.sin(an)];
  }
  return [segs[0].x0, segs[0].y0];
}

export const CassetteTapeLoop: React.FC<CassetteTapeLoopProps> = ({
  progress,
  hasSample,
  isPlaying,
  isRecording = false,
  onScrub,
}) => {
  const geom = useMemo(() => buildCassetteGeometry(), []);
  const dragXRef = useRef<{ x: number; p: number } | null>(null);

  const clamped = hasSample ? Math.max(0, Math.min(1, progress)) : 0;
  const [spliceX, spliceY] = pointOnLoop(geom.segs, geom.perimeter, clamped);

  const t0 = Math.max(1, Math.round(geom.perimeter / (2 * Math.PI * geom.posts[0].r)));
  const t1 = Math.max(1, Math.round(geom.perimeter / (2 * Math.PI * geom.posts[1].r)));
  const deg0 = -(clamped * 360 * t0);
  const deg1 = -(clamped * 360 * t1);

  const renderReel = (cx: number, cy: number, r: number, rotDeg: number) => {
    const innerR = r * 0.72;
    const hubR = r * 0.25;
    return (
      <g transform={`rotate(${rotDeg.toFixed(1)} ${cx} ${cy})`}>
        <circle cx={cx} cy={cy} r={innerR} fill="none" stroke="var(--track)" strokeWidth={2.2} />
        <circle cx={cx} cy={cy} r={hubR} fill="none" stroke="var(--text)" strokeWidth={2.4} />
        {[0, 120, 240].map((a) => {
          const rad = (a * Math.PI) / 180;
          return (
            <line
              key={a}
              x1={cx + Math.cos(rad) * (hubR + 1.5)}
              y1={cy + Math.sin(rad) * (hubR + 1.5)}
              x2={cx + Math.cos(rad) * (innerR - 1)}
              y2={cy + Math.sin(rad) * (innerR - 1)}
              stroke="var(--text)"
              strokeWidth={2.4}
              strokeLinecap="round"
            />
          );
        })}
      </g>
    );
  };

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      onPointerDown={(e) => {
        if (!hasSample || !onScrub) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragXRef.current = { x: e.clientX, p: clamped };
      }}
      onPointerMove={(e) => {
        if (!dragXRef.current || !onScrub) return;
        const delta = (e.clientX - dragXRef.current.x) / 220;
        const next = (((dragXRef.current.p + delta) % 1) + 1) % 1;
        onScrub(next);
      }}
      onPointerUp={() => {
        dragXRef.current = null;
      }}
      onPointerCancel={() => {
        dragXRef.current = null;
      }}
      aria-label={isPlaying ? 'Animated tape loop cassette' : 'Tape loop cassette'}
      className={`w-full max-w-[320px] h-auto select-none touch-none ${
        hasSample && onScrub ? 'cursor-ew-resize' : ''
      }`}
    >
      {/* Closed tape loop ribbon */}
      <path
        d={`${geom.ribbonPath} Z`}
        fill="none"
        stroke={isRecording ? 'var(--accent)' : 'var(--text)'}
        strokeWidth={2.7}
        strokeLinejoin="round"
      />

      {/* Big left wheel & small right wheel */}
      {renderReel(geom.posts[0].x, geom.posts[0].y, geom.posts[0].r, deg0)}
      {renderReel(geom.posts[1].x, geom.posts[1].y, geom.posts[1].r, deg1)}

      {/* Travelling orange splice dot */}
      <circle
        cx={spliceX}
        cy={spliceY}
        r={5.8}
        fill={isRecording ? 'var(--text)' : 'var(--accent)'}
      />
    </svg>
  );
};
