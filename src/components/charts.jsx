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
