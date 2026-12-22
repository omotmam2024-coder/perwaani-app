import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dashboard } from './Dashboard';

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
