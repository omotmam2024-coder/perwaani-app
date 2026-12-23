import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { Dashboard } from './Dashboard';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-22T12:00:00')); });
afterEach(() => vi.useRealTimers());

const base = { cargo: [], tickets: [], bookings: [], transfers: [], onNavigate: () => {} };

test('empty data shows settled states and no broken numbers', () => {
  const { container } = render(<Dashboard {...base} />);
    expect(screen.getByText('All settled')).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/NaN|Infinity/);
});

const owing = {
  ...base,
  cargo: [{ id: 'c1', senderName: 'Akol', receiverName: 'Deng', description: 'Boxes', paymentMethod: 'Cash', amount: 1000, amountPaid: 400, receivingDate: '2026-08-01' }],
  bookings: [{ id: 'b1', passengerName: 'Mary', from: 'Juba', to: 'Nairobi', total: 100, amountPaid: 80, bookingDate: '2026-08-02' }],
};

test('amounts stay in their own currencies', () => {
  const { container } = render(<Dashboard {...owing} />);
  const lines = [...container.querySelectorAll('.ov-line.owed')].map(n => n.textContent);
  expect(lines).toEqual(['SSP600', '$20']);
  expect(container.textContent).not.toMatch(/620/);
});

test('the largest debt opens its register', async () => {
  const onNavigate = vi.fn();
  render(<Dashboard {...owing} onNavigate={onNavigate} />);
  await userEvent.click(screen.getByText(/owed by Akol/).closest('.ov-att').querySelector('button'));
  expect(onNavigate).toHaveBeenCalledWith('cargo');
});

test('an owed ETB transfer gets its own line', () => {
  const t = { id: 't1', ref: 'T-1', date: '2026-08-03', senderName: 'Lual', senderOffice: 'Juba', receiverOffice: 'Gambella', amountSent: 500, sentCurrency: 'ETB', fee: 20, payoutAmount: 500, payoutCurrency: 'ETB', amountPaid: 0, status: 'Waiting' };
  render(<Dashboard {...base} transfers={[t]} />);
  expect(screen.getAllByText('ETB').length).toBeGreaterThan(0);
  expect(screen.getAllByText('520').length).toBeGreaterThan(0);
});

const tr = o => ({ id: 't1', ref: 'T-1', date: '2026-12-20', senderName: 'Lual', senderOffice: 'Juba', receiverOffice: 'Gambella', amountSent: 500, sentCurrency: 'SSP', fee: 20, payoutAmount: 500, payoutCurrency: 'SSP', amountPaid: 520, status: 'Waiting', ...o });

test('a refunded transfer row shows its status, not Paid', () => {
  render(<Dashboard {...base} transfers={[tr({ status: 'Refunded' })]} />);
  expect(screen.getByText('Refunded')).toBeInTheDocument();
  expect(screen.queryByText('Paid')).not.toBeInTheDocument();
});

test('a waiting transfer row shows the waiting label', () => {
  render(<Dashboard {...base} transfers={[tr({ status: 'Waiting' })]} />);
  expect(document.querySelector('.pill.partial')).toHaveTextContent('Waiting for pickup');
});

test('the inline type icon is labelled for small screens', () => {
  render(<Dashboard {...base} transfers={[tr()]} />);
  expect(screen.getAllByRole('img', { name: 'Transfer' }).length).toBeGreaterThan(0);
});

const fl = o => ({ id: 'f1', flightDate: '2026-12-16', hireUsd: 500, otherCostsUsd: 0, rateSspPerUsd: 1000, ...o });
const loaded = {
  cargo: [{ id: 'c1', senderName: 'Akol', description: 'Boxes', amount: 600000, amountPaid: 600000, receivingDate: '2026-12-15', flightId: 'f1' }],
  tickets: [{ id: 't1', passengerName: 'P', from: 'Juba', to: 'Nairobi', fees: 200, amountPaid: 200, date: '2026-12-15', flightId: 'f1' }],
  bookings: [{ id: 'b1', passengerName: 'Q', from: 'Juba', to: 'Nairobi', total: 311.67, amountPaid: 311.67, bookingDate: '2026-12-15', flightId: 'f1' }],
};

test('shows profit after plane hire for a rated flight', () => {
  render(<Dashboard {...base} {...loaded} flights={[fl()]} />);
  expect(screen.getByRole('heading', { name: 'Profit after plane hire' })).toBeInTheDocument();
  expect(screen.getAllByText('$611.67').length).toBeGreaterThan(0);
});

test('an unrated flight says Rate needed, not $0', () => {
  render(<Dashboard {...base} {...loaded} flights={[fl({ rateSspPerUsd: null })]} />);
  expect(document.querySelector('.ov-fig')).toHaveTextContent('Rate needed');
  expect(document.querySelector('.ov-fig').textContent).not.toMatch(/\$0/);
});

test('no flights says No flights yet', () => {
  const { container } = render(<Dashboard {...base} flights={[]} />);
  expect(screen.getByText('No flights yet')).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/NaN|Infinity/);
});

test('a negative profit is red with a minus sign', () => {
  render(<Dashboard {...base} flights={[fl()]} />);
  const fig = document.querySelector('.ov-fig');
  expect(fig).toHaveClass('neg');
  expect(fig.textContent).toMatch(/^-/);
});

test('range buttons mark the chosen one pressed', async () => {
  render(<Dashboard {...base} flights={[fl()]} />);
  expect(screen.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
  const btn = screen.getByRole('button', { name: '3M' });
  await userEvent.click(btn);
  expect(btn).toHaveAttribute('aria-pressed', 'true');
});

test('Record flight and New cargo navigate', async () => {
  const onNavigate = vi.fn();
  render(<Dashboard {...base} onNavigate={onNavigate} />);
  await userEvent.click(screen.getByRole('button', { name: /Record flight/ }));
  expect(onNavigate).toHaveBeenCalledWith('flights');
  await userEvent.click(screen.getAllByRole('button', { name: /New cargo/ })[0]);
  expect(onNavigate).toHaveBeenCalledWith('cargo');
});

test('an attention item opens its page', async () => {
  const onNavigate = vi.fn();
  render(<Dashboard {...base} onNavigate={onNavigate} flights={[fl({ rateSspPerUsd: null })]} />);
  expect(screen.getByText('1 flight needs a rate')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Open: 1 flight needs a rate' }));
  expect(onNavigate).toHaveBeenCalledWith('flights');
});

test('missing transfers say Not set up and the page never says Atlas', () => {
  const { container } = render(<Dashboard {...base} transfersMissing />);
  expect(screen.getByText('Not set up')).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/Atlas/);
});

test('latest activity lists the newest records', () => {
  render(<Dashboard {...base} {...loaded} flights={[fl()]} />);
  expect(screen.getByRole('heading', { name: 'Latest activity' })).toBeInTheDocument();
  expect(screen.getByText('Akol')).toBeInTheDocument();
});

test('the ring shows the income split', () => {
  render(<Dashboard {...base} {...loaded} flights={[fl()]} />);
  expect(screen.getByText('Where flight income comes from')).toBeInTheDocument();
  expect(document.querySelector('.ov-legend')).toHaveTextContent('Cargo');
});

test('flights outside the range say No flights in this period, not $0', () => {
  render(<Dashboard {...base} flights={[fl({ flightDate: '2026-05-01' })]} />);
  const fig = document.querySelector('.ov-fig');
  expect(fig).toHaveTextContent('No flights in this period');
  expect(fig).toHaveClass('plain');
});

test('the change chip shows the $ difference against the last period', () => {
  const flights = [fl(), fl({ id: 'f2', flightDate: '2026-11-10', hireUsd: 1000 })];
  render(<Dashboard {...base} {...loaded} flights={flights} />);
  expect(document.querySelector('.chg.up')).toHaveTextContent('▲ $1,611.67 vs last period');
});

test('the chip is red when profit fell, and hidden when a side is unrated', () => {
  const down = [fl(), fl({ id: 'f2', flightDate: '2026-11-10', hireUsd: 0 })];
  const { unmount } = render(<Dashboard {...base} flights={down} />);
  expect(document.querySelector('.chg.down')).toHaveTextContent(/▼ \$/);
  unmount();
  render(<Dashboard {...base} flights={[fl(), fl({ id: 'f2', flightDate: '2026-11-10', rateSspPerUsd: null })]} />);
  expect(document.querySelector('.chg')).toBeNull();
});

test('latest activity shows nice dates and $ with no space', () => {
  render(<Dashboard {...base} {...loaded} flights={[fl()]} />);
  expect(screen.getAllByText('15 Dec 2026').length).toBeGreaterThan(0);
  expect(screen.getAllByText('$200').length).toBeGreaterThan(0);
});

test('no chip with no flights, an empty current range, or a zero difference', () => {
  const { unmount } = render(<Dashboard {...base} flights={[]} />);
  expect(document.querySelector('.chg')).toBeNull();
  unmount();
  const r2 = render(<Dashboard {...base} flights={[fl({ flightDate: '2026-11-10' })]} />);
  expect(document.querySelector('.chg')).toBeNull();
  r2.unmount();
  render(<Dashboard {...base} flights={[fl(), fl({ id: 'f2', flightDate: '2026-11-10' })]} />);
  expect(document.querySelector('.chg')).toBeNull();
});

test('shows a note when flights in the range have no rate', () => {
  const { unmount } = render(<Dashboard {...base} flights={[fl({ rateSspPerUsd: null }), fl({ id: 'f2', rateSspPerUsd: null })]} />);
  expect(screen.getByText('Costs include 2 flights without a rate.')).toBeInTheDocument();
  unmount();
  render(<Dashboard {...base} flights={[fl({ rateSspPerUsd: null })]} />);
  expect(screen.getByText('Costs include 1 flight without a rate.')).toBeInTheDocument();
});

test('the rate note explains the gap between income, costs and profit', () => {
  render(<Dashboard {...base} flights={[fl({ hireUsd: 100 }), fl({ id: 'f2', hireUsd: 700, rateSspPerUsd: null })]} />);
  expect(document.querySelector('.ov-sub-note')).toHaveTextContent(/Costs include 1 flight without a rate\. Profit leaves out its \$[\d,.]+ until you add the rate\./);
});
