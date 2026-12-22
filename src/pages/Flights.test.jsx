import { useState } from 'react';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

vi.mock('../lib/supabase', () => ({
  sb: { insert: vi.fn(), update: vi.fn(), remove: vi.fn(), rpc: vi.fn() },
}));
import { sb } from '../lib/supabase';
import { Flights } from './Flights';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00'));
  sb.insert.mockReset().mockResolvedValue([]);
  sb.update.mockReset().mockResolvedValue([]);
  sb.remove.mockReset().mockResolvedValue([{ id: 'x' }]);
  sb.rpc.mockReset().mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

const cg = (id, amount, flightId = null) => ({ id, receivingDate: '2026-12-20', senderName: 'Sender ' + id, receiverName: 'Recv ' + id, description: 'Box', amount, amountPaid: '', flightId });
const editor = a => a === 'view' || a === 'create' || a === 'edit';
const viewer = a => a === 'view';

function Harness({ flights = [], cargo = [], tickets = [], bookings = [], can = editor, missing = false, toast = () => {} }) {
  const [f, setF] = useState(flights), [c, setC] = useState(cargo), [t, setT] = useState(tickets), [b, setB] = useState(bookings);
  return <Flights flights={f} cargo={c} tickets={t} bookings={b} setFlights={setF} setCargo={setC} setTickets={setT} setBookings={setB} toast={toast} can={can} missing={missing} userName="Ann" />;
}

const flight = (o = {}) => ({ id: 'F1', flightDate: '2026-12-21', route: 'Juba → Pochalla', operator: 'Air One', hireUsd: 100, otherCostsUsd: 0, otherCostsNote: '', rateSspPerUsd: 1000, ...o });

test('waiting line counts only unflown items', () => {
  render(<Harness cargo={[cg('c1', 1000), cg('c2', 1000), cg('c3', 1000, 'F1')]} flights={[flight()]} />);
  expect(screen.getByText(/Waiting to fly: 2 cargo · 0 tickets · 0 bookings/)).toBeInTheDocument();
});

test('profit cell shows profit, or Rate needed without a rate', () => {
  render(<Harness flights={[flight(), flight({ id: 'F2', rateSspPerUsd: null, operator: 'Air Two' })]}
    cargo={[cg('c1', 300000, 'F1'), cg('c2', 300000, 'F2')]} />);
  expect(screen.getByText('$200')).toBeInTheDocument();
  expect(screen.getByText('Rate needed')).toBeInTheDocument();
});

test('viewer cannot record, edit or delete', () => {
  render(<Harness flights={[flight()]} can={viewer} />);
  expect(screen.queryByRole('button', { name: /Record flight/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  expect(screen.getByText('Air One')).toBeInTheDocument();
});

test('missing table shows the set-up message', () => {
  render(<Harness missing />);
  expect(screen.getByText(/Flights aren't set up yet/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Record flight/ })).toBeNull();
});

test('saving inserts the flight then links the ticked cargo', async () => {
  const user = userEvent.setup();
  const toast = vi.fn();
  render(<Harness cargo={[cg('c1', 1000), cg('c2', 2000), cg('c3', 3000)]} toast={toast} />);
  await user.click(screen.getByRole('button', { name: /Record flight/ }));
  expect(screen.getByLabelText(/^Date/)).toHaveValue('2026-12-22');
  expect(screen.getByLabelText(/^Route/)).toHaveValue('Juba → Pochalla');
  await user.click(screen.getByRole('checkbox', { name: /Sender c1/ }));
  await user.click(screen.getByRole('checkbox', { name: /Sender c2/ }));
  await user.click(screen.getByRole('button', { name: /Save flight/ }));
  await waitFor(() => expect(sb.rpc).toHaveBeenCalled());
  expect(sb.insert).toHaveBeenCalledWith('flights', expect.objectContaining({ route: 'Juba → Pochalla', flight_date: '2026-12-22' }));
  const id = sb.insert.mock.calls[0][1].id;
  const args = sb.rpc.mock.calls[0];
  expect(args[0]).toBe('set_flight_load');
  expect({ ...args[1], p_cargo: [...args[1].p_cargo].sort() }).toEqual({ p_flight: id, p_cargo: ['c1', 'c2'], p_tickets: [], p_bookings: [] });
  await waitFor(() => expect(screen.getByText(/Waiting to fly: 1 cargo/)).toBeInTheDocument());
  expect(toast).toHaveBeenCalledWith('Flight saved', 'success');
});

test('a failed load save keeps the form open and does not insert twice', async () => {
  const user = userEvent.setup();
  const toast = vi.fn();
  sb.rpc.mockRejectedValueOnce(new Error('Some items are already on another flight'));
  render(<Harness cargo={[cg('c1', 1000)]} toast={toast} />);
  await user.click(screen.getByRole('button', { name: /Record flight/ }));
  await user.click(screen.getByRole('checkbox', { name: /Sender c1/ }));
  await user.click(screen.getByRole('button', { name: /Save flight/ }));
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Couldn't save the load: Some items are already on another flight", 'error'));
  expect(screen.getByLabelText(/^Route/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Save flight/ }));
  await waitFor(() => expect(sb.rpc).toHaveBeenCalledTimes(2));
  expect(sb.insert).toHaveBeenCalledTimes(1);
  expect(sb.update).toHaveBeenCalledTimes(1);
});

test('live summary converts cargo with the typed rate', async () => {
  const user = userEvent.setup();
  render(<Harness cargo={[cg('c1', 300000)]} />);
  await user.click(screen.getByRole('button', { name: /Record flight/ }));
  await user.click(screen.getByRole('checkbox', { name: /Sender c1/ }));
  const summary = screen.getByLabelText('Flight summary');
  expect(within(summary).getByText('Rate needed')).toBeInTheDocument();
  await user.type(screen.getByLabelText(/Rate \(SSP per \$1\)/), '1000');
  expect(summary.textContent).toMatch(/\$300/);
  expect(within(summary).queryByText('Rate needed')).toBeNull();
});

test('deleting a flight returns its items to waiting', async () => {
  const user = userEvent.setup();
  render(<Harness flights={[flight()]} cargo={[cg('c1', 1000, 'F1'), cg('c2', 1000, 'F1')]} />);
  expect(screen.getByText(/Waiting to fly: 0 cargo/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Delete/ }));
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Delete/ }));
  await waitFor(() => expect(sb.remove).toHaveBeenCalledWith('flights', 'F1'));
  await waitFor(() => expect(screen.getByText(/Waiting to fly: 2 cargo/)).toBeInTheDocument());
});
