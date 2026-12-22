import {
  toEntries, PERIODS, periodRange, defaultPeriod, periodTotals, pctChange,
  monthlySeries, topDebtors,
} from './dashboard';

const now = new Date('2026-12-22T12:00:00');
const entry = o => ({
  kind: 'Cargo', id: 'x', date: '2026-12-10', name: 'N', sub: '', group: 'cargo', cur: 'SSP',
  revenue: 0, paid: 0, owed: 0, page: 'cargo', ...o,
});

test('PERIODS lists the four switches', () => {
  expect(PERIODS.map(p => p.id)).toEqual(['today', 'month', '3m', 'all']);
});

describe('periodRange', () => {
  test('month and all', () => {
    expect(periodRange('month', now)).toEqual({
      start: '2026-12-01', end: '2026-12-23', prevStart: '2026-11-01', prevEnd: '2026-11-23',
    });
    expect(periodRange('all', now)).toBeNull();
  });
  test('3m covers this month and the two before, compared with the 3 before them', () => {
    const r = periodRange('3m', now);
    expect(r.start).toBe('2026-10-01');
    expect(r.prevStart).toBe('2026-07-01');
    expect(r.end).toBe('2026-12-23');
    expect(r.prevEnd).toBe('2026-09-23');
  });
  test('the previous window is clamped to the shorter month', () => {
    const r = periodRange('month', new Date('2026-03-31T12:00:00'));
    expect(r).toMatchObject({ prevStart: '2026-02-01', prevEnd: '2026-03-01' });
  });
  test('today', () => {
    expect(periodRange('today', now)).toEqual({
      start: '2026-12-22', end: '2026-12-23', prevStart: '2026-12-21', prevEnd: '2026-12-22',
    });
  });
});

describe('defaultPeriod', () => {
  test('falls back to all, or picks today', () => {
    expect(defaultPeriod([entry({ date: '2026-08-10' })], now)).toBe('all');
    expect(defaultPeriod([entry({ date: '2026-12-22' })], now)).toBe('today');
    expect(defaultPeriod([entry({ date: '2026-12-10' })], now)).toBe('month');
    expect(defaultPeriod([entry({ date: '2026-10-10' })], now)).toBe('3m');
    expect(defaultPeriod([entry({ date: null })], now)).toBe('all');
  });
});

describe('toEntries', () => {
  test('maps every kind', () => {
    const e = toEntries({
      cargo: [{ id: 'c1', receivingDate: '2026-12-01', senderName: 'A', receiverName: 'B', amount: 1000, amountPaid: 400 }],
      tickets: [{ id: 't1', date: '2026-12-02', passengerName: 'P', from: 'Juba', to: 'Nairobi', fees: 50, amountPaid: '' }],
      bookings: [{ id: 'b1', bookingDate: '', passengerName: 'Q', from: 'X', to: 'Y', total: 80, amountPaid: 20 }],
      transfers: [{ id: 'r1', date: '2026-12-03', senderName: 'S', receiverName: 'R', sentCurrency: 'ETB', amountSent: 100, fee: 10, amountPaid: 50, status: 'Waiting' }],
    });
    const by = k => e.find(x => x.kind === k);
    expect(by('Cargo')).toMatchObject({ group: 'cargo', cur: 'SSP', revenue: 1000, paid: 400, owed: 600, page: 'cargo', name: 'A' });
    expect(by('Ticket')).toMatchObject({ group: 'travel', cur: '$', revenue: 50, owed: 0, page: 'ticketing' });
    expect(by('Booking')).toMatchObject({ group: 'travel', revenue: 80, owed: 60, page: 'bookings', date: null });
    expect(by('Transfer')).toMatchObject({ group: 'transfer', cur: 'ETB', revenue: 10, owed: 60, page: 'transfers', status: 'Waiting' });
  });
  test('USD transfers fold into the $ line', () => {
    const [e] = toEntries({ transfers: [{ id: 'u', date: '2026-12-03', sentCurrency: 'USD', amountSent: 100, fee: 5, amountPaid: 0, status: 'Waiting' }] });
    expect(e.cur).toBe('$');
  });
});

describe('periodTotals', () => {
  const entries = toEntries({
    cargo: [{ id: 'c', receivingDate: '2026-12-05', amount: 1000, amountPaid: 400 }],
    tickets: [{ id: 't', date: '2026-12-06', fees: 50, amountPaid: '' }],
    bookings: [],
    transfers: [
      { id: 'a', date: '2026-12-07', fee: 10, sentCurrency: 'SSP', status: 'Waiting', amountSent: 100, amountPaid: 50 },
      { id: 'b', date: '2026-12-07', fee: 5, sentCurrency: 'ETB', status: 'Cancelled', amountSent: 100, amountPaid: 0 },
    ],
  });
  test('all-time totals, one figure per currency', () => {
    const t = periodTotals(entries, null);
    expect(t.cargo).toEqual({ revenue: 1000, count: 1 });
    expect(t.travel).toEqual({ revenue: 50, count: 1 });
    expect(t.owed).toEqual({ SSP: 660 });
    expect(t.fees).toEqual({ SSP: 10 });
  });
  test('a waiting ETB transfer keeps its own owed and fee keys', () => {
    const more = [...entries, ...toEntries({ transfers: [
      { id: 'w', date: '2026-12-08', fee: 4, sentCurrency: 'ETB', status: 'Waiting', amountSent: 200, amountPaid: 100 },
    ] })];
    const t = periodTotals(more, null);
    expect(t.owed).toEqual({ SSP: 660, ETB: 104 });
    expect(t.fees).toEqual({ SSP: 10, ETB: 4 });
  });
  test('period boundaries: start counts, day before and end do not', () => {
    const r = periodRange('month', now);
    const at = date => periodTotals([entry({ date, revenue: 1 })], r).cargo.revenue;
    expect(at('2026-12-01')).toBe(1);
    expect(at('2026-11-30')).toBe(0);
    expect(at('2026-12-23')).toBe(0);
  });
  test('an undated entry is left out of a period but kept in all time', () => {
    const undated = [entry({ date: '', revenue: 70 })];
    expect(periodTotals(undated, periodRange('month', now)).cargo.revenue).toBe(0);
    expect(periodTotals(undated, null).cargo.revenue).toBe(70);
  });
  test('owed ignores the period', () => {
    const old = [entry({ date: '2020-01-01', owed: 30 })];
    expect(periodTotals(old, periodRange('today', now)).owed).toEqual({ SSP: 30 });
  });
});

test('pctChange never gives Infinity or NaN', () => {
  expect(pctChange(150, 100)).toBe(50);
  expect(pctChange(5, 0)).toBeNull();
  expect(pctChange(0, 0)).toBeNull();
});

test('monthlySeries', () => {
  const s = monthlySeries([entry({ date: '2026-08-10', revenue: 1000 }), entry({ date: null, revenue: 9 })], 'cargo', now);
  expect(s).toHaveLength(6);
  expect(s[0].key).toBe('2026-07');
  expect(s[5]).toMatchObject({ key: '2026-12', label: 'Dec' });
  expect(s.find(m => m.key === '2026-08')).toMatchObject({ label: 'Aug', value: 1000 });
  expect(monthlySeries([entry({ revenue: 5 })], 'travel', now).every(m => m.value === 0)).toBe(true);
});

test('monthlySeries by currency skips closed transfers', () => {
  const e = toEntries({ transfers: [
    { id: '1', date: '2026-12-02', fee: 10, sentCurrency: 'SSP', status: 'Waiting' },
    { id: '2', date: '2026-12-03', fee: 5, sentCurrency: 'ETB', status: 'Waiting' },
    { id: '3', date: '2026-12-04', fee: 7, sentCurrency: 'ETB', status: 'Cancelled' },
  ] });
  expect(monthlySeries(e, 'transfer', now, 6, 'ETB')[5].value).toBe(5);
  expect(monthlySeries(e, 'transfer', now, 6, 'SSP')[5].value).toBe(10);
});

test('a transfer without a currency is SSP', () => {
  expect(toEntries({ transfers: [{ id: 'x', fee: 1 }] })[0].cur).toBe('SSP');
});

describe('topDebtors', () => {
  test('separate currencies, SSP first, largest first', () => {
    const d = topDebtors([
      entry({ id: '1', cur: '$', owed: 500, group: 'travel', page: 'ticketing', kind: 'Ticket' }),
      entry({ id: '2', owed: 100 }),
      entry({ id: '3', owed: 300, date: null }),
      entry({ id: '4', cur: 'ETB', owed: 9 }),
      entry({ id: '5', owed: 0 }),
    ], 4, now);
    expect(d.map(g => g.cur)).toEqual(['SSP', '$', 'ETB']);
    expect(d[0].rows.map(r => r.id)).toEqual(['3', '2']);
    expect(d[0].rows[0].days).toBeNull();
    expect(d[0].rows[1]).toMatchObject({ days: 12, owed: 100, page: 'cargo' });
  });
  test('limits rows per currency', () => {
    const many = [1, 2, 3].map(n => entry({ id: String(n), owed: n }));
    expect(topDebtors(many, 2, now)[0].rows).toHaveLength(2);
  });
});
