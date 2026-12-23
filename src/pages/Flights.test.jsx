import { useState } from 'react';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

vi.mock('../lib/supabase', () => ({
  sb: { insert: vi.fn(), update: vi.fn(), remove: vi.fn(), rpc: vi.fn() },
}));
vi.mock('../print/print', async importOriginal => ({ ...(await importOriginal()), printInNewWindow: vi.fn() }));
import { sb } from '../lib/supabase';
import { printInNewWindow } from '../print/print';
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

let latest = {};
function Harness({ flights = [], cargo = [], tickets = [], bookings = [], can = editor, missing = false, toast = () => {} }) {
  const [f, setF] = useState(flights), [c, setC] = useState(cargo), [t, setT] = useState(tickets), [b, setB] = useState(bookings);
  latest = { c, t, b, f };
  return <Flights flights={f} cargo={c} tickets={t} bookings={b} setFlights={setF} setCargo={setC} setTickets={setT} setBookings={setB} toast={toast} can={can} missing={missing} userName="Amira" />;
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
  expect(sb.insert).toHaveBeenCalledWith('flights', expect.objectContaining({ route: 'Juba → Pochalla', flight_date: '2026-12-22' }), '');
  const id = sb.insert.mock.calls[0][1].id;
  const args = sb.rpc.mock.calls[0];
  expect(args[0]).toBe('set_flight_load');
  expect({ ...args[1], p_cargo: [...args[1].p_cargo].sort() }).toEqual({ p_flight: id, p_cargo: ['c1', 'c2'], p_tickets: [], p_bookings: [] });
  await waitFor(() => expect(screen.getByText(/Waiting to fly: 1 cargo/)).toBeInTheDocument());
  expect(toast).toHaveBeenCalledWith('Flight saved', 'success');
  expect(latest.c.filter(x => x.flightId === id).map(x => x.id).sort()).toEqual(['c1', 'c2']);
  expect(latest.c.find(x => x.id === 'c3').flightId).toBeNull();
});

const tk = (id, flightId = null, date = '2026-12-20') => ({ id, ticketNo: 7, date, passengerName: 'Pax ' + id, from: 'Juba', to: 'Pochalla', fees: 50, amountPaid: '', flightId });
const bk = (id, flightId = null) => ({ id, bookingId: 'BK1', bookingDate: '2026-12-20', passengerName: 'Book ' + id, total: 80, amountPaid: '', flightId });

test('ticket and booking ticked go in their own lists', async () => {
  const user = userEvent.setup();
  render(<Harness tickets={[tk('t1')]} bookings={[bk('b1')]} />);
  await user.click(screen.getByRole('button', { name: /Record flight/ }));
  await user.click(screen.getByRole('checkbox', { name: /Pax t1/ }));
  await user.click(screen.getByRole('checkbox', { name: /Book b1/ }));
  await user.click(screen.getByRole('button', { name: /Save flight/ }));
  await waitFor(() => expect(sb.rpc).toHaveBeenCalled());
  expect(sb.rpc.mock.calls[0][1]).toMatchObject({ p_cargo: [], p_tickets: ['t1'], p_bookings: ['b1'] });
});

test('editing keeps own items dated after the flight, and unticking one unlinks only it', async () => {
  const user = userEvent.setup();
  const late = { ...cg('c1', 1000, 'F1'), receivingDate: '2026-12-30' };
  render(<Harness flights={[flight(), flight({ id: 'F2' })]} cargo={[late, cg('c2', 1000, 'F1'), cg('c3', 1000, 'F2')]} />);
  await user.click(screen.getAllByRole('button', { name: /Edit/ })[1]);
  const first = screen.getByRole('checkbox', { name: /Sender c1/ });
  expect(first).toBeChecked();
  expect(screen.getByRole('checkbox', { name: /Sender c2/ })).toBeChecked();
  await user.click(screen.getByRole('checkbox', { name: /Sender c2/ }));
  await user.click(screen.getByRole('button', { name: /Save flight/ }));
  await waitFor(() => expect(sb.rpc).toHaveBeenCalled());
  expect(sb.rpc).toHaveBeenCalledWith('set_flight_load', { p_flight: 'F1', p_cargo: ['c1'], p_tickets: [], p_bookings: [] });
  await waitFor(() => expect(latest.c.find(x => x.id === 'c2').flightId).toBeNull());
  expect(latest.c.find(x => x.id === 'c1').flightId).toBe('F1');
  expect(latest.c.find(x => x.id === 'c3').flightId).toBe('F2');
});

test('a failed delete keeps the items linked', async () => {
  const user = userEvent.setup();
  const toast = vi.fn();
  sb.remove.mockRejectedValueOnce(new Error('boom'));
  render(<Harness flights={[flight()]} cargo={[cg('c1', 1000, 'F1')]} toast={toast} />);
  await user.click(screen.getByRole('button', { name: /Delete/ }));
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Delete/ }));
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Couldn't delete: boom", 'error'));
  expect(latest.c[0].flightId).toBe('F1');
  expect(latest.f).toHaveLength(1);
});

test('singular wording and load error', () => {
  const { unmount } = render(<Harness tickets={[tk('t1')]} bookings={[bk('b1'), bk('b2')]} />);
  expect(screen.getByText(/1 ticket · 2 bookings/)).toBeInTheDocument();
  unmount();
  render(<Flights flights={[]} cargo={[]} tickets={[]} bookings={[]} can={editor} toast={() => {}} loadError="network down" />);
  expect(screen.getByText('network down')).toBeInTheDocument();
  expect(screen.queryByText('No flights yet')).toBeNull();
});

test('table shows nice dates and singular passenger', () => {
  render(<Harness flights={[flight()]} tickets={[tk('t1', 'F1')]} />);
  expect(screen.getByText('21 Dec 2026')).toBeInTheDocument();
  expect(screen.getAllByText(/0 cargo · 1 passenger/).length).toBeGreaterThan(0);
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

test('everyone, even a viewer, can print the flight sheet', async () => {
  printInNewWindow.mockReset();
  render(<Harness flights={[flight()]} can={viewer} cargo={[cg('c1', 1000, 'F1')]} />);
  await userEvent.click(screen.getByRole('button', { name: 'Print flight sheet' }));
  expect(printInNewWindow).toHaveBeenCalledTimes(1);
  expect(printInNewWindow.mock.calls[0][0]).toContain('Flight sheet');
  expect(printInNewWindow.mock.calls[0][0]).toContain('Printed by Amira');
});

test('negative costs show an inline error and block the save', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByRole('button', { name: /Record flight/ }));
  await user.type(screen.getByLabelText(/Plane hire/), '-5');
  await user.click(screen.getByRole('button', { name: /Save flight/ }));
  expect(await screen.findByText('Cannot be negative')).toBeInTheDocument();
  expect(sb.insert).not.toHaveBeenCalled();
});

test('ticked items dated after the flight are flagged as not saved', async () => {
  const user = userEvent.setup();
  render(<Harness cargo={[cg('c1', 1000)]} />);
  await user.click(screen.getByRole('button', { name: /Record flight/ }));
  await user.click(screen.getByLabelText('Select all cargo'));
  const date = screen.getByLabelText(/^Date/);
  fireEvent.change(date, { target: { value: '2026-12-01' } });
  expect(screen.getByText(/1 ticked item is dated after this flight and won't be saved/)).toBeInTheDocument();
});
