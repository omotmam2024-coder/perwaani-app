import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import userEvent from '@testing-library/user-event';

vi.mock('../lib/supabase', () => ({ sb: { select: vi.fn() } }));
vi.mock('../print/print', async importOriginal => ({ ...(await importOriginal()), printInNewWindow: vi.fn() }));

import { sb } from '../lib/supabase';
import { printInNewWindow } from '../print/print';
import { REPORT_STYLES } from '../print/reportHTML';
import { Reports } from './Reports';

const base = { cargo: [], tickets: [], bookings: [], transfers: [], userName: 'Amira' };
const srcdoc = () => screen.getByTitle('Report preview').getAttribute('srcdoc');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00'));
  sb.select.mockReset();
  sb.select.mockResolvedValue([]);
  printInNewWindow.mockReset();
});
afterEach(() => vi.useRealTimers());

test('default view is Cargo daily for today', () => {
  render(<Reports {...base} />);
  expect(srcdoc()).toContain('Cargo report — Daily');
  expect(srcdoc()).toContain('Tuesday 22 December 2026');
  expect(screen.getByRole('button', { name: 'Cargo' })).toHaveAttribute('aria-pressed', 'true');
});

test('weekly shows the Monday to Sunday week', async () => {
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Weekly' }));
  expect(srcdoc()).toContain('Week of 21–27 December 2026');
});

test('previous steps one day and next is disabled today', async () => {
  render(<Reports {...base} />);
  expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: /Previous/ }));
  expect(srcdoc()).toContain('Monday 21 December 2026');
  expect(screen.getByRole('button', { name: /Next/ })).toBeEnabled();
});

test('monthly uses a month input', async () => {
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Monthly' }));
  expect(screen.getByLabelText('Report date')).toHaveAttribute('type', 'month');
  expect(srcdoc()).toContain('Cargo report — Monthly');
  expect(srcdoc()).toContain('December 2026 vs November 2026 (days 1–22)');
});

test('a failed invoices load shows the error and other tabs still work', async () => {
  sb.select.mockRejectedValue(new Error('boom'));
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Invoices' }));
  expect(await screen.findByText(/Couldn't load invoices: boom/)).toBeInTheDocument();
  expect(screen.queryByTitle('Report preview')).toBeNull();
  expect(screen.getByRole('button', { name: /Print/ })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Cargo' }));
  expect(srcdoc()).toContain('Cargo report');
});

test('a missing invoices table shows the set-up message', async () => {
  sb.select.mockRejectedValue(new Error("Could not find the table 'public.invoices' in the schema cache"));
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Invoices' }));
  expect(await screen.findByText(/Invoices aren't set up yet/)).toBeInTheDocument();
});

test('invoices preview appears once loaded', async () => {
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Invoices' }));
  await waitFor(() => expect(srcdoc()).toContain('Invoices report'));
});

test('transfers not set up', async () => {
  render(<Reports {...base} transfersMissing />);
  await userEvent.click(screen.getByRole('button', { name: 'Transfers' }));
  expect(screen.getByText(/Transfers aren't set up yet/)).toBeInTheDocument();
});

test('Print calls printInNewWindow once with the report styles', async () => {
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: /Print/ }));
  expect(printInNewWindow).toHaveBeenCalledTimes(1);
  expect(printInNewWindow.mock.calls[0][1]).toBe(REPORT_STYLES);
  expect(printInNewWindow.mock.calls[0][0]).toMatch(/Printed by Amira · 22 Dec 2026, \d\d:\d\d/);
});

const at = async iso => { vi.setSystemTime(new Date(iso + 'T12:00:00')); };

test('daily Previous crosses a year end', async () => {
  await at('2026-01-01');
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: /Previous/ }));
  expect(srcdoc()).toContain('Wednesday 31 December 2025');
});

test('monthly Previous from January gives December', async () => {
  await at('2026-01-15');
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Monthly' }));
  await userEvent.click(screen.getByRole('button', { name: /Previous/ }));
  expect(srcdoc()).toContain('December 2025');
});

test('Next is disabled in the current week and month', async () => {
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Weekly' }));
  expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Monthly' }));
  expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled();
});

test('switching Daily to Weekly keeps the anchor', async () => {
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: /Previous/ }));
  await userEvent.click(screen.getByRole('button', { name: /Previous/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Weekly' }));
  expect(srcdoc()).toContain('Week of 14–20 December 2026');
  expect(screen.getByLabelText('Report date')).toHaveValue('2026-12-20');
});

test('invoices show a loading state while pending', async () => {
  sb.select.mockReturnValue(new Promise(() => {}));
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Invoices' }));
  expect(screen.getByText('Loading invoices…')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Print/ })).toBeDisabled();
});

test('a typed future date falls back to today', () => {
  render(<Reports {...base} />);
  fireEvent.change(screen.getByLabelText('Report date'), { target: { value: '2027-03-01' } });
  expect(screen.getByLabelText('Report date')).toHaveValue('2026-12-22');
});

test('preview height follows the content and can shrink back to A4', () => {
  render(<Reports {...base} />);
  const frame = screen.getByTitle('Report preview');
  const load = h => {
    Object.defineProperty(frame, 'contentDocument', { configurable: true, value: { body: { scrollHeight: h } } });
    fireEvent.load(frame);
  };
  load(3000);
  expect(frame.style.height).toBe('3000px');
  load(400);
  expect(frame.style.height).toBe('1123px');
});

test('incomplete typed dates are ignored, valid ones accepted, empty falls back to today', () => {
  render(<Reports {...base} />);
  const input = screen.getByLabelText('Report date');
  input.setAttribute('type', 'text'); // Firefox/Safari desktop render month inputs as text
  fireEvent.change(input, { target: { value: '2026-1' } });
  expect(srcdoc()).toContain('Tuesday 22 December 2026');
  fireEvent.change(input, { target: { value: '2026-12-10' } });
  expect(srcdoc()).toContain('Thursday 10 December 2026');
  fireEvent.change(input, { target: { value: '' } });
  expect(srcdoc()).toContain('Tuesday 22 December 2026');
});

test('monthly input ignores a bad month', async () => {
  render(<Reports {...base} />);
  await userEvent.click(screen.getByRole('button', { name: 'Monthly' }));
  const input = screen.getByLabelText('Report date');
  input.setAttribute('type', 'text');
  fireEvent.change(input, { target: { value: '2026-13' } });
  expect(srcdoc()).toContain('December 2026');
  fireEvent.change(input, { target: { value: '2026-08' } });
  expect(srcdoc()).toContain('August 2026');
});

test('the printed time is the click time', async () => {
  render(<Reports {...base} />);
  vi.setSystemTime(new Date('2026-12-22T15:45:00'));
  await userEvent.click(screen.getByRole('button', { name: /Print/ }));
  expect(printInNewWindow.mock.calls[0][0]).toContain('22 Dec 2026, 15:45');
});

test('Flights tab shows the flights report, or a blocked message when missing', async () => {
  const { rerender } = render(<Reports {...base} flights={[]} />);
  await userEvent.click(screen.getByRole('button', { name: 'Flights' }));
  expect(srcdoc()).toContain('Flights report — Daily');
  rerender(<Reports {...base} flights={[]} flightsMissing />);
  expect(screen.getByText("Flights aren't set up yet.")).toBeInTheDocument();
  rerender(<Reports {...base} flights={[]} flightsError="boom" />);
  expect(screen.getByText(/boom/)).toBeInTheDocument();
});
