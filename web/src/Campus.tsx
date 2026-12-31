const SEGMENTS = [
  { d: "M 190 326 V 168", ax: 190, ay: 247, rot: -90 },
  { d: "M 190 168 H 416", ax: 312, ay: 168, rot: 0 },
  { d: "M 416 168 C 482 168 518 138 588 138", ax: 500.5, ay: 153, rot: -16.1 },
] as const;

const NODES = [
  { x: 190, y: 326, lx: 190, ly: 358, anchor: "middle", label: "南门" },
  { x: 190, y: 168, lx: 207, ly: 140, anchor: "start", label: "图书馆" },
  { x: 416, y: 168, lx: 374, ly: 140, anchor: "end", label: "桥" },
  { x: 588, y: 138, lx: 588, ly: 188, anchor: "middle", label: "天文台" },
] as const;

const BUILDINGS: readonly [number, number, number, number, number][] = [
  [108, 48, 80, 28, 3], [288, 48, 82, 28, 3], [108, 108, 62, 48, 4], [112, 196, 52, 34, 3],
  [112, 244, 52, 44, 3], [212, 202, 44, 78, 4], [136, 316, 34, 18, 3], [210, 316, 34, 18, 3],
];

const GROVES: readonly [number, number, number, number, number][] = [
  [58, 114, 2, 11, 16], [212, 54, 4, 2, 16], [296, 208, 3, 5, 16],
  [504, 58, 4, 3, 16], [496, 286, 8, 3, 18],
];

const CANOPIES = GROVES.flatMap(([x0, y0, cols, rows, gap]) =>
  Array.from({ length: cols * rows }, (_, k) => {
    const c = k % cols;
    const r = Math.floor(k / cols);
    return { x: x0 + c * gap, y: y0 + r * gap, r: 3.1 + ((c + r) % 3) * 0.65, o: (c + r) % 2 ? 0.42 : 0.62 };
  }),
);

const RIVER = "M 476 -12 C 452 72 434 114 416 168 C 398 222 368 296 342 418";

export function Campus({step}:{step:number}) {
  const current = Math.max(0, Math.min(2, Math.floor(step)));
  const target = NODES[current + 1];

  return (
    <svg viewBox="0 0 720 405" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="校园路线图" style={{ display: "block", width: "100%", height: "100%" }}>
      <rect width="720" height="405" fill="var(--land)" />
      <g fill="none" stroke="var(--muted)" strokeWidth={1} opacity={0.22}>
        <path d="M -10 72 C 48 68 82 40 106 -10 M -10 356 C 62 350 98 378 122 414" />
        <ellipse cx="602" cy="152" rx="116" ry="92" />
        <ellipse cx="596" cy="144" rx="80" ry="62" />
        <ellipse cx="590" cy="138" rx="46" ry="34" />
      </g>
      <g fill="none" strokeLinecap="round">
        <path d={RIVER} stroke="var(--water)" strokeWidth={60} opacity={0.22} />
        <path d={RIVER} stroke="var(--water)" strokeWidth={42} opacity={0.92} />
        <path d={RIVER} stroke="var(--land)" strokeWidth={1.2} strokeDasharray="18 14" opacity={0.35} />
      </g>
      <g fill="none" stroke="var(--road)" strokeWidth={5.5} strokeLinecap="round" strokeLinejoin="round">
        <path d="M 56 326 H 328 M 94 92 V 326 M 94 92 H 392 M 272 92 V 326" />
        <path d="M 476 164 C 504 226 558 258 648 258" strokeWidth={4} opacity={0.85} />
      </g>
      <g fill="var(--leaf)">
        {CANOPIES.map((t, i) => (
          <circle key={i} cx={t.x} cy={t.y} r={t.r} opacity={t.o} />
        ))}
      </g>
      <g>
        {BUILDINGS.map(([x, y, w, h, r], i) => (
          <g key={i}>
            <rect x={x + 3} y={y + 4} width={w} height={h} rx={r} fill="var(--muted)" opacity={0.16} />
            <rect x={x} y={y} width={w} height={h} rx={r} fill="var(--block)" />
          </g>
        ))}
        <rect x={122} y={120} width={34} height={24} rx={2} fill="var(--land)" opacity={0.78} />
        <rect x={382} y={160} width={68} height={22} rx={3} fill="var(--muted)" opacity={0.22} />
        <rect x={382} y={156} width={68} height={24} rx={3} fill="var(--block)" />
        <path d="M 384 158 H 448 M 384 178 H 448" stroke="var(--muted)" strokeWidth={1.2} opacity={0.55} />
        <circle cx={588} cy={138} r={28} fill="var(--block)" opacity={0.28} />
        <circle cx={591} cy={142} r={19} fill="var(--muted)" opacity={0.2} />
        <circle cx={588} cy={138} r={19} fill="var(--block)" />
        <circle cx={588} cy={138} r={12} fill="none" stroke="var(--muted)" strokeWidth={1.1} opacity={0.5} />
        <path d="M 588 138 L 601 127" stroke="var(--muted)" strokeWidth={1.4} strokeLinecap="round" opacity={0.55} />
      </g>
      <g>
        {SEGMENTS.map((seg, i) => {
          const isCurrent = i === current;
          const isLit = i < current;
          const color = isCurrent || isLit ? "var(--accent)" : "var(--path)";
          return (
            <g key={i}>
              {isCurrent && <path d={seg.d} fill="none" stroke="var(--accent)" strokeWidth={11} strokeLinecap="round" opacity={0.16} />}
              <path d={seg.d} fill="none" stroke={color} className={isCurrent ? "lesson-route" : undefined} pathLength="1" strokeWidth={isCurrent ? 4.2 : isLit ? 3 : 2.4} strokeLinecap="round" strokeDasharray={isCurrent || isLit ? undefined : ".027 .031"} opacity={isCurrent ? 1 : isLit ? 0.52 : 0.65} />
              <path d="M -5 -4.5 L 5.5 0 L -5 4.5 L -2.2 0 Z" transform={`translate(${seg.ax} ${seg.ay}) rotate(${seg.rot})`} fill={color} stroke="var(--land)" strokeWidth={1.6} paintOrder="stroke" opacity={isCurrent ? 1 : isLit ? 0.7 : 0.72} />
            </g>
          );
        })}
      </g>
      <g>
        {NODES.map((n, i) => (
          <circle key={n.label} cx={n.x} cy={n.y} r={i <= current ? 4.5 : 3.8} fill="var(--land)" stroke={i <= current ? "var(--accent)" : "var(--path)"} strokeWidth={i <= current ? 2.2 : 1.8} />
        ))}
        <circle cx={target.x} cy={target.y} r={14} fill="var(--accent)" opacity={0.16} />
        <circle cx={target.x} cy={target.y} r={7.5} fill="var(--land)" />
        <circle cx={target.x} cy={target.y} r={5} fill="var(--accent)" />
      </g>
      <g fontFamily="ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif" fontSize={16} letterSpacing="0.01em">
        {NODES.map((n, i) => {
          const isTarget = i === current + 1;
          const isReached = i <= current;
          return (
            <text key={n.label} x={n.lx} y={n.ly} textAnchor={n.anchor} fill={isTarget || isReached ? "var(--text)" : "var(--muted)"} fontWeight={isTarget ? 600 : 500} opacity={isTarget ? 1 : isReached ? 0.82 : 0.9} stroke="var(--land)" strokeWidth={3.5} strokeLinejoin="round" paintOrder="stroke">
              {n.label}
            </text>
          );
        })}
      </g>
    </svg>
  );
}
