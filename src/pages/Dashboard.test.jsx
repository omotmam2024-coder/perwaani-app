import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { Dashboard } from './Dashboard';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-22T12:00:00')); });
afterEach(() => vi.useRealTimers());

const base = { cargo: [], tickets: [], bookings: [], transfers: [], onNavigate: () => {} };

test('empty data shows settled states and no broken numbers', () => {
  const { container } = render(<Dashboard {...base} />);
  expect(screen.getByText('Nobody owes anything.')).toBeInTheDocument();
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
  expect(screen.getAllByText(/SSP 600/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/\$ 20/).length).toBeGreaterThan(0);
  expect(container.textContent).not.toMatch(/620/);
});

test('clicking a debtor opens its register', async () => {
  const onNavigate = vi.fn();
  render(<Dashboard {...owing} onNavigate={onNavigate} />);
  await userEvent.click(screen.getByRole('button', { name: /Akol/ }));
  expect(onNavigate).toHaveBeenCalledWith('cargo');
});

test('choosing a period marks it pressed', async () => {
  render(<Dashboard {...owing} />);
  const btn = screen.getByRole('button', { name: 'Last 3 months' });
  await userEvent.click(btn);
  expect(btn).toHaveAttribute('aria-pressed', 'true');
});

test('old records open on All time with no change chips', () => {
  const { container } = render(<Dashboard {...owing} />);
  expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
  expect(container.textContent).not.toMatch(/[▲▼]/);
});

test('missing transfers say Not set up', () => {
  render(<Dashboard {...base} transfersMissing />);
  expect(screen.getByText('Not set up')).toBeInTheDocument();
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
