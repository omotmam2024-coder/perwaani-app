import { render, screen } from '@testing-library/react';
import { compact, MonthBars, Sparkline } from './charts';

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
