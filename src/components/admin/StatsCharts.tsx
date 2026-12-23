"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { TrendPoint } from "@/lib/school-stats";

const GREEN = "#2B8256";
const ORANGE = "#F08A24";

// 부드러운 선 (점을 정확히 지나고, 점 사이에서 위아래로 튀지 않는다)
function smooth(p: [number, number][]) {
  return p.reduce((d, [x, y], i) => {
    if (i === 0) return `M${x},${y}`;
    const [px, py] = p[i - 1];
    const dx = (x - px) * 0.42;
    return `${d} C${px + dx},${py} ${x - dx},${y} ${x},${y}`;
  }, "");
}

// 눈금: 0부터 4~5칸, 정수만
function niceMax(v: number) {
  for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500]) if (v <= step * 5) return { step, max: step * Math.max(4, Math.ceil(v / step)) };
  return { step: v / 5, max: v };
}

const weekLabel = (iso: string) => `${Number(iso.slice(5, 7))}.${Number(iso.slice(8, 10))}`;

// 최근 N주 상담 추이 — 가리키거나 누른 주의 건수를 말풍선으로 보여 준다. 마지막 점은 아직 진행 중인 이번 주.
export function TrendChart({ points, height }: { points: TrendPoint[]; height: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const grad = useId();
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = points.length;
  const { step, max } = niceMax(Math.max(...points.map((p) => Math.max(p.consultations, p.sent)), 1));
  const top = 16;
  const bottom = height - 28;
  const X = (i: number) => 44 + (i * (w - 78)) / Math.max(1, n - 1);
  const Y = (v: number) => bottom - (v * (bottom - top)) / max;
  const conv = points.map((p, i): [number, number] => [X(i), Y(p.consultations)]);
  const sent = points.map((p, i): [number, number] => [X(i), Y(p.sent)]);
  const name = (i: number) => (i === n - 1 ? "이번 주" : weekLabel(points[i].week));
  const every = w < 460 ? 2 : 1; // 좁으면 날짜를 하나씩 건너뛴다 (이번 주는 늘 표시)

  function point(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) * w) / r.width;
    setHover(Math.min(n - 1, Math.max(0, Math.round(((x - 44) * (n - 1)) / (w - 78)))));
  }

  const h = hover === null ? null : points[hover];
  return (
    <div ref={box} className="relative w-full">
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${w} ${height}`}
        role="img"
        aria-label={`최근 ${n}주 상담 추이. ${points.map((p, i) => `${name(i)} 상담 ${p.consultations}건, 전달 ${p.sent}건`).join(" / ")}`}
        className="block touch-pan-y"
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={grad} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={GREEN} stopOpacity=".34" />
            <stop offset="1" stopColor={GREEN} stopOpacity=".02" />
          </linearGradient>
        </defs>
        {Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}>
            <line x1={30} x2={w - 8} y1={Y(v)} y2={Y(v)} stroke="#E4EDDF" />
            <text x={22} y={Y(v) + 4} fontSize={12} fill="var(--muted)" textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {hover !== null && <line x1={X(hover)} x2={X(hover)} y1={top} y2={bottom} stroke="#B9CDB4" />}
        <path d={`${smooth(conv)} L${X(n - 1)},${bottom} L${X(0)},${bottom} Z`} fill={`url(#${grad})`} />
        <path d={smooth(conv)} fill="none" stroke={GREEN} strokeWidth={3} strokeLinecap="round" />
        <path d={smooth(sent)} fill="none" stroke={ORANGE} strokeWidth={2.5} strokeLinecap="round" strokeDasharray="7 6" />
        {[conv, sent].map((line, k) =>
          line.map(([x, y], i) => (
            <circle key={`${k}-${i}`} cx={x} cy={y} r={hover === i ? 6.5 : 4.5} fill={k ? ORANGE : GREEN} stroke="#fff" strokeWidth={2} />
          )),
        )}
        {points.map((p, i) =>
          (n - 1 - i) % every === 0 ? (
            <text key={p.week} x={X(i)} y={height - 6} fontSize={12} fill="var(--muted)" textAnchor="middle">
              {name(i)}
            </text>
          ) : null,
        )}
      </svg>
      {h && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-xl bg-white px-3 py-1.5 text-center text-[13px] whitespace-nowrap shadow-[0_6px_16px_rgba(15,77,58,0.22)]"
          // 점을 가리지 않게 왼쪽 절반이면 점 오른쪽에, 오른쪽 절반이면 점 왼쪽에 둔다
          style={hover < n / 2 ? { left: X(hover) + 14 } : { right: w - X(hover) + 14 }}
        >
          <span className="block text-xs text-muted">{hover === n - 1 ? "이번 주 (진행 중)" : `${name(hover)} 주`}</span>
          <strong className="text-ink">
            상담 {h.consultations} · 전달 {h.sent}
          </strong>
        </div>
      )}
    </div>
  );
}

export function Donut({ parts, total, caption }: { parts: { key: string; label: string; value: number; color: string }[]; total: number; caption: string }) {
  const S = 154;
  const R = 55;
  const C = 2 * Math.PI * R;
  const sum = parts.reduce((a, p) => a + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  const gap = shown.length > 1 ? 3 : 0;
  const arcs = shown.map((p, i) => ({
    ...p,
    len: (C * p.value) / sum,
    start: (C * shown.slice(0, i).reduce((a, q) => a + q.value, 0)) / sum,
  }));
  return (
    <svg
      width={S}
      height={S}
      viewBox={`0 0 ${S} ${S}`}
      role="img"
      aria-label={`${caption} ${total}건. ${parts.map((p) => `${p.label} ${p.value}건`).join(", ")}`}
      className="flex-none overflow-visible"
      style={{ filter: "drop-shadow(0 6px 6px rgba(15,77,58,.24))" }}
    >
      {sum === 0 && <circle cx={S / 2} cy={S / 2} r={R} fill="none" stroke="#E3EDDD" strokeWidth={30} />}
      {arcs.map((a) => (
        <circle
          key={a.key}
          cx={S / 2}
          cy={S / 2}
          r={R}
          fill="none"
          stroke={a.color}
          strokeWidth={30}
          strokeDasharray={`${a.len - gap} ${C - a.len + gap}`}
          strokeDashoffset={-a.start}
          transform={`rotate(-90 ${S / 2} ${S / 2})`}
        >
          <title>{`${a.label} ${a.value}건 (${Math.round((a.value / sum) * 100)}%)`}</title>
        </circle>
      ))}
      <circle cx={S / 2} cy={S / 2} r={R + 11} fill="none" stroke="#fff" strokeOpacity={0.28} strokeWidth={4} pointerEvents="none" />
      <text x={S / 2} y={S / 2 + 4} textAnchor="middle" fontSize={25} fontWeight={900} fill="var(--ink)">
        {total}
      </text>
      <text x={S / 2} y={S / 2 + 21} textAnchor="middle" fontSize={12} fill="var(--muted)">
        {caption}
      </text>
    </svg>
  );
}
