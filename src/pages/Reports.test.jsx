import { render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import userEvent from '@testing-library/user-event';

vi.mock('../lib/supabase', () => ({ sb: { select: vi.fn() } }));
vi.mock('../print/print', async importOriginal => ({ ...(await importOriginal()), printInNewWindow: vi.fn() }));

import { sb } from '../lib/supabase';
import { printInNewWindow } from '../print/print';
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
  expect(srcdoc()).toContain('December 2026');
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
  sb.select.mockRejectedValue(new Error('relation "public.invoices" does not exist'));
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
  expect(printInNewWindow.mock.calls[0][0]).toContain('Printed by Amira');
  expect(printInNewWindow.mock.calls[0][0]).toMatch(/Printed by Amira · 22 Dec 2026, \d\d:\d\d/);
});
