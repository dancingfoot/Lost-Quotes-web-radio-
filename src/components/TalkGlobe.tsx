import React, { useEffect, useRef, useState } from 'react';
import { GLOBE_PATHS, GLOBE_VERTICES } from '../data/globeData';
import type { TalkStation } from '../data/talkStations';

interface TalkGlobeProps {
  stations: TalkStation[];
  activeStation: TalkStation | null;
  selectionSeq: number;
  onSelectStation: (station: TalkStation) => void;
  autoOrbit: boolean;
  themeLight: boolean;
}

const DEG_TO_RAD = Math.PI / 180;

function projectPoint(
  x: number,
  y: number,
  z: number,
  sinLat: number,
  cosLat: number,
  sinLon: number,
  cosLon: number,
  cx: number,
  cy: number,
  scale: number
) {
  const rx = x * cosLon - z * sinLon;
  const rz1 = x * sinLon + z * cosLon;
  const ry = y * cosLat - rz1 * sinLat;
  const depth = y * sinLat + rz1 * cosLat;
  return {
    x: cx + rx * scale,
    y: cy - ry * scale,
    depth,
  };
}

function latLonToVec(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = latDeg * DEG_TO_RAD;
  const lon = lonDeg * DEG_TO_RAD;
  const c = Math.cos(lat);
  return [124 * c * Math.sin(lon), 124 * Math.sin(lat), 124 * c * Math.cos(lon)];
}

export const TalkGlobe: React.FC<TalkGlobeProps> = ({
  stations,
  activeStation,
  selectionSeq,
  onSelectStation,
  autoOrbit,
  themeLight,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef({
    lat: activeStation ? activeStation.lat : 25,
    lon: activeStation ? activeStation.lon : 0,
    targetLat: activeStation ? activeStation.lat : 25,
    targetLon: activeStation ? activeStation.lon : 0,
    flyBoost: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });
  const [hoveredStation, setHoveredStation] = useState<TalkStation | null>(null);

  useEffect(() => {
    if (!activeStation) return;
    const v = viewRef.current;
    v.targetLat = Math.max(-72, Math.min(72, activeStation.lat));
    v.targetLon = activeStation.lon;
    v.flyBoost = 1.0;
  }, [activeStation, selectionSeq]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let pulse = 0;

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(240, Math.round(rect.width * dpr));
      const height = Math.max(240, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      const v = viewRef.current;
      if (!v.dragging) {
        if (v.flyBoost > 0.02) {
          v.flyBoost *= 0.94;
        } else {
          v.flyBoost = 0;
          if (autoOrbit) {
            v.targetLon = ((v.targetLon + 0.12 + 180) % 360) - 180;
          }
        }
        const dLon = ((((v.targetLon - v.lon) % 360) + 540) % 360) - 180;
        const dLat = v.targetLat - v.lat;
        const ease = v.flyBoost > 0 ? 0.12 : 0.08;
        v.lon += dLon * ease;
        v.lat += dLat * ease;
      }

      pulse = (pulse + 0.05) % (Math.PI * 2);
      const cx = width / 2;
      const cy = height / 2;
      const radius = Math.min(width, height) * 0.43;
      const scale = radius / 124;

      const latRad = v.lat * DEG_TO_RAD;
      const lonRad = v.lon * DEG_TO_RAD;
      const sinLat = Math.sin(latRad);
      const cosLat = Math.cos(latRad);
      const sinLon = Math.sin(lonRad);
      const cosLon = Math.cos(lonRad);

      ctx.clearRect(0, 0, width, height);

      // Sphere shading tuned to Paper/Ink/Orange (light) or Black/White/Orange (dark)
      const grad = ctx.createRadialGradient(
        cx - radius * 0.28,
        cy - radius * 0.28,
        radius * 0.08,
        cx,
        cy,
        radius
      );
      if (themeLight) {
        grad.addColorStop(0, '#f1efe9');
        grad.addColorStop(0.75, '#e4e1d8');
        grad.addColorStop(1, '#d6d3c9');
      } else {
        grad.addColorStop(0, '#181818');
        grad.addColorStop(0.75, '#0b0b0b');
        grad.addColorStop(1, '#030303');
      }

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 1.4 * dpr;
      ctx.strokeStyle = themeLight ? '#a8a59a' : '#404040';
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius - 1, 0, Math.PI * 2);
      ctx.clip();

      // Graticule lines
      ctx.strokeStyle = themeLight ? 'rgba(17, 17, 17, 0.08)' : 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1 * dpr;
      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath();
        let started = false;
        for (let lon = -180; lon <= 180; lon += 6) {
          const [vx, vy, vz] = latLonToVec(lat, lon);
          const p = projectPoint(vx, vy, vz, sinLat, cosLat, sinLon, cosLon, cx, cy, scale);
          if (p.depth >= 0) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else {
              ctx.lineTo(p.x, p.y);
            }
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }

      for (let lon = -150; lon <= 180; lon += 30) {
        ctx.beginPath();
        let started = false;
        for (let lat = -84; lat <= 84; lat += 6) {
          const [vx, vy, vz] = latLonToVec(lat, lon);
          const p = projectPoint(vx, vy, vz, sinLat, cosLat, sinLon, cosLon, cx, cy, scale);
          if (p.depth >= 0) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else {
              ctx.lineTo(p.x, p.y);
            }
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }

      // Coastlines
      ctx.strokeStyle = themeLight ? 'rgba(17, 17, 17, 0.62)' : 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.45 * dpr;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      let idx = 0;
      for (let pIdx = 0; pIdx < GLOBE_PATHS.length; pIdx++) {
        const len = GLOBE_PATHS[pIdx];
        const firstRaw = GLOBE_VERTICES[idx];
        const first = projectPoint(
          firstRaw[0],
          firstRaw[1],
          firstRaw[2],
          sinLat,
          cosLat,
          sinLon,
          cosLon,
          cx,
          cy,
          scale
        );
        let prev = first;
        for (let i = 1; i <= len; i++) {
          const raw = i < len ? GLOBE_VERTICES[idx + i] : firstRaw;
          const next =
            i < len
              ? projectPoint(raw[0], raw[1], raw[2], sinLat, cosLat, sinLon, cosLon, cx, cy, scale)
              : first;
          if (prev.depth >= 0 || next.depth >= 0) {
            let ax = prev.x;
            let ay = prev.y;
            let bx = next.x;
            let by = next.y;
            if (prev.depth < 0) {
              const t = next.depth / (next.depth - prev.depth);
              ax = next.x + (prev.x - next.x) * t;
              ay = next.y + (prev.y - next.y) * t;
            } else if (next.depth < 0) {
              const t = prev.depth / (prev.depth - next.depth);
              bx = prev.x + (next.x - prev.x) * t;
              by = prev.y + (next.y - prev.y) * t;
            }
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
          }
          prev = next;
        }
        idx += len;
      }

      const accent = themeLight ? '255, 90, 10' : '255, 106, 31';

      // Talk station beacons
      for (const st of stations) {
        const [vx, vy, vz] = latLonToVec(st.lat, st.lon);
        const pt = projectPoint(vx, vy, vz, sinLat, cosLat, sinLon, cosLon, cx, cy, scale);
        if (pt.depth < -6) continue;

        const isActive = activeStation?.id === st.id;
        const isHovered = hoveredStation?.id === st.id;
        const alpha = pt.depth >= 0 ? 1 : 0.25;

        if (isActive) {
          const ringR = (8 + Math.sin(pulse) * 4.5 + 3) * dpr;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${accent}, ${0.8 - Math.sin(pulse) * 0.25})`;
          ctx.lineWidth = 2 * dpr;
          ctx.stroke();

          ctx.strokeStyle = themeLight ? 'rgba(17, 17, 17, 0.7)' : 'rgba(255, 255, 255, 0.75)';
          ctx.lineWidth = 1.2 * dpr;
          ctx.beginPath();
          ctx.moveTo(pt.x - 14 * dpr, pt.y);
          ctx.lineTo(pt.x - 7 * dpr, pt.y);
          ctx.moveTo(pt.x + 7 * dpr, pt.y);
          ctx.lineTo(pt.x + 14 * dpr, pt.y);
          ctx.moveTo(pt.x, pt.y - 14 * dpr);
          ctx.lineTo(pt.x, pt.y - 7 * dpr);
          ctx.moveTo(pt.x, pt.y + 7 * dpr);
          ctx.lineTo(pt.x, pt.y + 14 * dpr);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 5 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = themeLight ? '#ff5a0a' : '#ff6a1f';
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, (isHovered ? 4.4 : 2.9) * dpr, 0, Math.PI * 2);
          ctx.fillStyle = isHovered
            ? `rgba(${accent}, ${alpha})`
            : themeLight
            ? `rgba(17, 17, 17, ${0.55 * alpha})`
            : `rgba(255, 255, 255, ${0.62 * alpha})`;
          ctx.fill();
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [stations, activeStation, hoveredStation, autoOrbit, themeLight]);

  const findNearestStation = (clientX: number, clientY: number): TalkStation | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const radius = Math.min(rect.width, rect.height) * 0.43;
    const scale = radius / 124;

    const v = viewRef.current;
    const latRad = v.lat * DEG_TO_RAD;
    const lonRad = v.lon * DEG_TO_RAD;
    const sinLat = Math.sin(latRad);
    const cosLat = Math.cos(latRad);
    const sinLon = Math.sin(lonRad);
    const cosLon = Math.cos(lonRad);

    let best: TalkStation | null = null;
    let bestDist = 20;
    for (const st of stations) {
      const [vx, vy, vz] = latLonToVec(st.lat, st.lon);
      const pt = projectPoint(vx, vy, vz, sinLat, cosLat, sinLon, cosLon, cx, cy, scale);
      if (pt.depth < 0) continue;
      const dist = Math.hypot(pt.x - px, pt.y - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = st;
      }
    }
    return best;
  };

  return (
    <div className="relative flex flex-col items-center w-full">
      <canvas
        ref={canvasRef}
        className="w-full max-w-[270px] aspect-square cursor-grab active:cursor-grabbing touch-none"
        aria-label="Interactive globe showing Talk radio station locations"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          viewRef.current.dragging = true;
          viewRef.current.lastX = e.clientX;
          viewRef.current.lastY = e.clientY;
        }}
        onPointerMove={(e) => {
          if (viewRef.current.dragging) {
            const dx = e.clientX - viewRef.current.lastX;
            const dy = e.clientY - viewRef.current.lastY;
            viewRef.current.lastX = e.clientX;
            viewRef.current.lastY = e.clientY;
            viewRef.current.lon -= dx * 0.45;
            viewRef.current.lat = Math.max(-75, Math.min(75, viewRef.current.lat + dy * 0.45));
            viewRef.current.targetLon = viewRef.current.lon;
            viewRef.current.targetLat = viewRef.current.lat;
          } else {
            setHoveredStation(findNearestStation(e.clientX, e.clientY));
          }
        }}
        onPointerUp={(e) => {
          const wasDragging = viewRef.current.dragging;
          viewRef.current.dragging = false;
          if (wasDragging) {
            const hit = findNearestStation(e.clientX, e.clientY);
            if (hit) onSelectStation(hit);
          }
        }}
        onPointerLeave={() => {
          viewRef.current.dragging = false;
          setHoveredStation(null);
        }}
      />
      <div className="mt-2 min-h-[20px] text-xs text-[var(--dim)] font-mono-num text-center">
        {hoveredStation ? (
          <span className="text-[var(--text)] font-bold">
            {hoveredStation.title} · {hoveredStation.city}, {hoveredStation.country}
          </span>
        ) : activeStation ? (
          <span>
            {activeStation.city}, {activeStation.country} · {activeStation.lat.toFixed(1)}°,{' '}
            {activeStation.lon.toFixed(1)}°
          </span>
        ) : (
          <span>Drag globe or click any Talk beacon</span>
        )}
      </div>
    </div>
  );
};
