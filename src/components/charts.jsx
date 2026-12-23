import { useId, useRef, useState } from 'react';
import { useGlide } from '../lib/motion';

export function compact(n) {
  const units = [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const trim = (x) => String(Math.round(x * 10) / 10);
  for (let i = 0; i < units.length; i += 1) {
    const [size, suffix] = units[i];
    if (abs >= size) {
      // Rounding can reach 1000 of this unit; promote to the next one up.
      if (Math.round((abs / size) * 10) / 10 >= 1000 && i > 0) {
        return `${sign}${trim(abs / units[i - 1][0])}${units[i - 1][1]}`;
      }
      return `${sign}${trim(abs / size)}${suffix}`;
    }
  }
  if (Math.round(abs) >= 1000) return `${sign}1K`;
  return `${sign}${Math.round(abs)}`;
}

const SPARK_W = 96;
const SPARK_H = 28;
const SPARK_PAD = 2;

export function Sparkline({ values = [], label }) {
  const base = SPARK_H - SPARK_PAD;
  const flat = values.length < 2 || values.every((v) => !v);
  let points = `0,${base} ${SPARK_W},${base}`;
  if (!flat) {
    const max = Math.max(...values);
    const min = Math.min(...values, 0);
    const span = max - min || 1;
    const step = SPARK_W / (values.length - 1);
    points = values
      .map((v, i) => {
        const y = base - ((v - min) / span) * (SPARK_H - SPARK_PAD * 2);
        return `${+(i * step).toFixed(2)},${+y.toFixed(2)}`;
      })
      .join(' ');
  }
  return (
    <svg
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      width={SPARK_W}
      height={SPARK_H}
      role="img"
      aria-label={label}
      style={{ color: 'inherit', overflow: 'visible' }}
    >
      {!flat && (
        <polygon points={`0,${base} ${points} ${SPARK_W},${base}`} fill="currentColor" opacity="0.15" />
      )}
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MonthBars({ data = [], format = String, label }) {
  const W = 800;
  const H = 240;
  const left = 52;
  const right = 8;
  const top = 12;
  const bottom = 28;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const values = data.map((d) => Math.max(0, d.value));
  const max = Math.max(0, ...values);
  const text = { fill: 'var(--muted)', fontSize: 13 };

  if (!data.length || max === 0) {
    return (
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ width: '100%', height: 'auto' }}>
        <text x={W / 2} y={H / 2} textAnchor="middle" style={text}>
          No revenue in these months
        </text>
      </svg>
    );
  }

  const slot = plotW / data.length;
  const barW = Math.min(48, slot * 0.6);
  const grid = [1, 2 / 3, 1 / 3].map((f) => ({ value: max * f, y: top + plotH * (1 - f) }));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ width: '100%', height: 'auto' }}>
      {grid.map((g) => (
        <g key={g.y}>
          <line x1={left} x2={W - right} y1={g.y} y2={g.y} stroke="var(--rule)" strokeWidth="1" />
          <text x={left - 6} y={g.y + 4} textAnchor="end" style={text}>
            {compact(g.value)}
          </text>
        </g>
      ))}
      <line x1={left} x2={W - right} y1={top + plotH} y2={top + plotH} stroke="var(--rule)" strokeWidth="1" />
      {data.map((d, i) => {
        const h = (values[i] / max) * plotH;
        const x = left + slot * i + (slot - barW) / 2;
        const latest = i === data.length - 1;
        return (
          <g key={d.key}>
            <rect
              className={latest ? 'bar latest' : 'bar'}
              x={x}
              y={top + plotH - h}
              width={barW}
              height={h}
              rx="3"
              fill={latest ? 'var(--cyan)' : 'var(--navy)'}
            >
              <title>{format(d.value)}</title>
            </rect>
            <text x={x + barW / 2} y={H - 8} textAnchor="middle" style={text}>
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

const pickLabels = (n, max = 6) => {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  // Even steps counted back from the latest point, so no month or day is skipped unevenly.
  const step = Math.ceil((n - 1) / (max - 1));
  const out = [];
  for (let i = n - 1; i >= 0; i -= step) out.unshift(i);
  return out;
};

// Round axis values (0, 500, 1000…) that always cover the data.
export function niceTicks(min, max) {
  if (min === 0 && max === 0) return [0];
  const rough = (max - min) / 3;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].find((m) => m * size >= rough) * size);
  const out = [];
  for (let i = Math.ceil(max / step); i >= Math.floor(min / step); i -= 1) out.push(i * step);
  return out;
}

export function LineChart({ points = [], format = String, tick = compact, label }) {
  const [hover, setHover] = useState(null);
  const gid = `ov-area-${useId().replace(/:/g, '')}`;
  const W = 800;
  const H = 260;
  const left = 8;
  const right = 16;
  const top = 14;
  const bottom = 10;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const values = points.map((p) => Number(p.value) || 0);
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const max = ticks[0];
  const min = ticks[ticks.length - 1];
  const span = max - min || 1;
  const y = (v) => top + plotH - ((v - min) / span) * plotH;
  const x = (i) => (points.length < 2 ? left + plotW / 2 : left + (i * plotW) / (points.length - 1));
  const coords = values.map((v, i) => `${+x(i).toFixed(1)},${+y(v).toFixed(1)}`);
  const flat = values.length < 2;
  const linePts = flat ? `${left},${y(values[0] || 0)} ${W - right},${y(values[0] || 0)}` : coords.join(' ');
  const baseY = y(0);
  const area = flat ? null : `${left},${baseY} ${linePts} ${W - right},${baseY}`;
  const hasNeg = min < 0;
  // When the range changes the line glides to its new shape; the last number is the zero line.
  const lineRef = useRef(null);
  const areaRef = useRef(null);
  const dotRef = useRef(null);
  useGlide(flat ? [] : [...values.map((v) => +y(v).toFixed(1)), baseY], (nums) => {
    const base = nums[nums.length - 1];
    const pts = nums.slice(0, -1).map((v, i) => `${+x(i).toFixed(1)},${+v.toFixed(1)}`).join(' ');
    lineRef.current?.setAttribute('points', pts);
    areaRef.current?.setAttribute('points', `${left},${base} ${pts} ${W - right},${base}`);
    dotRef.current?.setAttribute('cy', nums[nums.length - 2]);
  });
  const labelIdx = pickLabels(points.length);
  const shown = hover != null && hover < points.length ? hover : null;
  const track = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (points.length < 2 || !box.width) return;
    const at = (((e.clientX - box.left) / box.width) * W - left) / plotW;
    setHover(Math.min(points.length - 1, Math.max(0, Math.round(at * (points.length - 1)))));
  };

  return (
    <div className="lc">
      <div className="lc-plot" onPointerMove={track} onPointerDown={track} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--cyan)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--cyan)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {ticks.map((t, i) => (
            <line key={i} x1={left} x2={W - right} y1={y(t)} y2={y(t)} stroke="var(--rule-soft)" strokeWidth="1" />
          ))}
          {hasNeg && <line data-zero x1={left} x2={W - right} y1={baseY} y2={baseY} stroke="var(--owed)" strokeWidth="1.25" strokeDasharray="5 5" />}
          {area && <polygon ref={areaRef} points={area} fill={`url(#${gid})`} />}
          <polyline ref={lineRef} points={linePts} fill="none" stroke="var(--cyan)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          {!flat && (
            <circle ref={dotRef} cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="4.5" fill="var(--surface)" stroke="var(--cyan)" strokeWidth="2.5">
              <title>{format(values[values.length - 1])}</title>
            </circle>
          )}
          {shown !== null && (
            <g>
              <line x1={x(shown)} x2={x(shown)} y1={top} y2={top + plotH} stroke="var(--muted)" strokeWidth="1" />
              <circle cx={x(shown)} cy={y(values[shown])} r="5" fill="var(--cyan)" stroke="var(--surface)" strokeWidth="2" />
            </g>
          )}
        </svg>
        {shown !== null && (
          <div className={`lc-tip${x(shown) > W / 2 ? ' left' : ''}`} aria-hidden="true" style={{ left: `${(x(shown) / W) * 100}%`, top: `${(y(values[shown]) / H) * 100}%` }}>
            <span>{points[shown].label}</span><b>{format(values[shown])}</b>
          </div>
        )}
        {ticks.map((t, i) => (
          <span key={`y${i}`} className="lc-y" aria-hidden="true" style={{ top: `${(y(t) / H) * 100}%` }}>{tick(t)}</span>
        ))}
        {labelIdx.map((i, k) => {
          const edge = points.length > 1 && i === 0 ? ' first' : points.length > 1 && i === points.length - 1 ? ' last' : '';
          const opt = labelIdx.length > 3 && (labelIdx.length - 1 - k) % 2 === 1 ? ' lc-opt' : '';
          return <span key={`x${i}`} className={`lc-x${edge}${opt}`} aria-hidden="true" style={{ left: `${(x(i) / W) * 100}%` }}>{points[i].label}</span>;
        })}
      </div>
    </div>
  );
}

const TONES = { navy: 'var(--navy)', cyan: 'var(--cyan)', gold: 'var(--gold)' };

export function Ring({ parts = [], center, label }) {
  const S = 160;
  const r = 60;
  const sw = 22;
  const c = 2 * Math.PI * r;
  const live = parts.filter((p) => Number(p.value) > 0);
  const total = live.reduce((s, p) => s + Number(p.value), 0);
  const gap = live.length > 1 ? 2 : 0;
  const svgRef = useRef(null);
  // One share per part, including empty ones, so each colour glides from its own old size.
  useGlide(total > 0 ? parts.map((p) => Math.max(0, Number(p.value) || 0) / total) : [], (shares) => {
    let at = 0;
    parts.forEach((p, i) => {
      const len = shares[i] * c;
      const arc = [...(svgRef.current?.querySelectorAll('[data-part]') || [])].find((el) => el.dataset.part === p.label);
      arc?.setAttribute('stroke-dasharray', `${Math.max(0, len - gap)} ${c}`);
      arc?.setAttribute('stroke-dashoffset', -at);
      at += len;
    });
  });
  let offset = 0;
  return (
    <svg ref={svgRef} viewBox={`0 0 ${S} ${S}`} width={S} height={S} role="img" aria-label={label} style={{ maxWidth: '100%', height: 'auto' }}>
      <circle cx={S / 2} cy={S / 2} r={r} fill="none" stroke="var(--rule-soft)" strokeWidth={sw} />
      {live.map((p) => {
        const len = (Number(p.value) / total) * c;
        const el = (
          <circle
            key={p.label}
            data-part={p.label}
            cx={S / 2}
            cy={S / 2}
            r={r}
            fill="none"
            stroke={TONES[p.tone] || p.tone || 'var(--navy)'}
            strokeWidth={sw}
            strokeDasharray={`${Math.max(0, len - gap)} ${c}`}
            strokeDashoffset={-offset}
            transform={`rotate(-90 ${S / 2} ${S / 2})`}
          />
        );
        offset += len;
        return el;
      })}
      {center != null && center !== '' && (
        <text x={S / 2} y={S / 2 + 5} textAnchor="middle" style={{ fill: 'var(--ink)', fontSize: 13, fontWeight: 700 }}>{center}</text>
      )}
    </svg>
  );
}
