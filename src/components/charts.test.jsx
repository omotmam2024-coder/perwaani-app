import { render, screen } from '@testing-library/react';
import { compact, LineChart, niceTicks, MonthBars, Ring, Sparkline } from './charts';

test('compact shortens large numbers', () => {
  expect(compact(950)).toBe('950');
  expect(compact(1200)).toBe('1.2K');
  expect(compact(3400000)).toBe('3.4M');
  expect(compact(999950)).toBe('1M');
  expect(compact(999999)).toBe('1M');
  expect(compact(999950000)).toBe('1B');
});

test('MonthBars draws one bar per month and marks the last as latest', () => {
  const data = [
    { key: '2026-10', label: 'Oct', value: 100 },
    { key: '2026-11', label: 'Nov', value: 300 },
    { key: '2026-12', label: 'Dec', value: 200 },
  ];
  const { container } = render(<MonthBars data={data} format={(n) => `$${n}`} label="Revenue" />);
  const bars = container.querySelectorAll('rect.bar');
  expect(bars).toHaveLength(3);
  expect(bars[2]).toHaveClass('latest');
  expect(bars[0]).not.toHaveClass('latest');
  expect(screen.getByRole('img', { name: 'Revenue' })).toBeInTheDocument();
  expect(screen.getByText('$300')).toBeInTheDocument();
});

test('MonthBars shows an empty state when every value is 0', () => {
  const data = [{ key: '2026-12', label: 'Dec', value: 0 }];
  const { container } = render(<MonthBars data={data} format={String} label="Revenue" />);
  expect(screen.getByText('No revenue in these months')).toBeInTheDocument();
  expect(container.querySelectorAll('rect.bar')).toHaveLength(0);
});

test('Sparkline draws a polyline for real data and a flat line for none', () => {
  const { container, rerender } = render(<Sparkline values={[1, 2, 3]} label="Trend" />);
  expect(screen.getByRole('img', { name: 'Trend' })).toBeInTheDocument();
  expect(container.querySelectorAll('polyline')).toHaveLength(1);
  rerender(<Sparkline values={[0, 0, 0]} label="Trend" />);
  expect(container.querySelectorAll('polyline')).toHaveLength(1);
  expect(container.querySelector('polyline').getAttribute('points')).toBe('0,26 96,26');
});

test('MonthBars never draws a negative bar height', () => {
  const data = [
    { key: '2026-11', label: 'Nov', value: -50 },
    { key: '2026-12', label: 'Dec', value: 100 },
  ];
  const { container } = render(<MonthBars data={data} format={String} label="Revenue" />);
  const bars = container.querySelectorAll('rect.bar');
  expect(bars).toHaveLength(2);
  bars.forEach((b) => expect(Number(b.getAttribute('height'))).toBeGreaterThanOrEqual(0));
});

test('LineChart draws a labelled svg with a dashed zero line when a value is negative', () => {
  const pts = [{ label: 'A', value: 0 }, { label: 'B', value: 50 }, { label: 'C', value: -20 }];
  const { container } = render(<LineChart points={pts} format={(n) => `$${n}`} label="Profit trend" />);
  expect(screen.getByRole('img', { name: 'Profit trend' })).toBeInTheDocument();
  expect(container.querySelector('[data-zero]')).toBeInTheDocument();
});

test('LineChart has no zero line when nothing is negative and survives empty data', () => {
  const { container, rerender } = render(<LineChart points={[{ label: 'A', value: 5 }, { label: 'B', value: 9 }]} label="x" />);
  expect(container.querySelector('[data-zero]')).toBeNull();
  rerender(<LineChart points={[]} label="x" />);
  expect(container.textContent).not.toMatch(/NaN/);
  expect(container.innerHTML).not.toMatch(/NaN/);
});

test('Ring draws one arc per positive part', () => {
  const { container, rerender } = render(<Ring parts={[{ label: 'a', value: 3 }, { label: 'b', value: 1 }, { label: 'c', value: 0 }]} center="$4" label="Split" />);
  expect(container.querySelectorAll('[data-part]')).toHaveLength(2);
  expect(screen.getByRole('img', { name: 'Split' })).toBeInTheDocument();
  rerender(<Ring parts={[{ label: 'a', value: 0 }]} label="Split" />);
  expect(container.querySelectorAll('[data-part]')).toHaveLength(0);
});

test('an all-zero LineChart prints a single zero tick', () => {
  const { container } = render(<LineChart points={[{ label: 'A', value: 0 }, { label: 'B', value: 0 }]} label="x" />);
  expect(container.querySelectorAll('.lc-y')).toHaveLength(1);
});

test('LineChart axis labels are HTML, not scaled svg text', () => {
  const { container } = render(<LineChart points={[{ label: 'Jan', value: 1 }, { label: 'Feb', value: 5 }]} label="x" />);
  expect(container.querySelector('svg text')).toBeNull();
  expect(container.querySelector('.lc-x')).toHaveTextContent('Jan');
});

test('niceTicks gives round steps that cover the data, highest first', () => {
  expect(niceTicks(0, 2387)).toEqual([3000, 2000, 1000, 0]);
  expect(niceTicks(0, 1576.45)).toEqual([2000, 1000, 0]);
  expect(niceTicks(0, 0)).toEqual([0]);
  const t = niceTicks(-420, 1300);
  expect(t).toContain(0);
  expect(t[0]).toBeGreaterThanOrEqual(1300);
  expect(t[t.length - 1]).toBeLessThanOrEqual(-420);
});

test('LineChart labels all six months and spaces longer ranges evenly to the latest', () => {
  const months = (n) => Array.from({ length: n }, (_, i) => ({ label: `m${i}`, value: i }));
  const labels = (c) => [...c.querySelectorAll('.lc-x')].map((el) => el.textContent);
  const { container, rerender } = render(<LineChart points={months(6)} label="x" />);
  expect(labels(container)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5']);
  rerender(<LineChart points={months(12)} label="x" />);
  expect(labels(container)).toEqual(['m2', 'm5', 'm8', 'm11']);
});
