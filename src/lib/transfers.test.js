import {
  OFFICES, CURRENCIES, calcPayout, nextTransferRef, makePickupCode,
  transferFromDB, transferToDB, totalDue, summarizeTransfers,
} from './transfers';

test('offices and currencies', () => {
  expect(OFFICES.slice(0, 6)).toEqual(['Juba', 'Pochalla', 'Gambella', 'Pinyudo', 'Abobo', 'Dimma']);
  expect(CURRENCIES).toEqual(['SSP', 'ETB', 'USD']);
});

describe('calcPayout', () => {
  test('divides by the rate ("SSP per 1 Birr")', () => {
    expect(calcPayout(35000, 35, 'SSP', 'ETB')).toBe(1000);
  });
  test('rounds to 2 decimals', () => {
    expect(calcPayout(10000, 3, 'SSP', 'ETB')).toBe(3333.33);
  });
  test('blank, zero or bad rate gives blank, never Infinity or NaN', () => {
    expect(calcPayout(500, '', 'SSP', 'ETB')).toBe('');
    expect(calcPayout(500, 0, 'SSP', 'ETB')).toBe('');
    expect(calcPayout(500, 'abc', 'SSP', 'ETB')).toBe('');
    expect(calcPayout('', 35, 'SSP', 'ETB')).toBe('');
  });
  test('same currency ignores the rate', () => {
    expect(calcPayout(500, 99, 'SSP', 'SSP')).toBe(500);
  });
});

test('nextTransferRef', () => {
  expect(nextTransferRef([])).toBe('TRF-0001');
  expect(nextTransferRef([{ ref: 'TRF-0009' }, { ref: 'junk' }, { ref: null }])).toBe('TRF-0010');
});

test('makePickupCode', () => {
  expect(makePickupCode(() => 0)).toBe('000000');
  expect(makePickupCode(() => 0.999999999)).toBe('999999');
  for (let i = 0; i < 50; i++) expect(makePickupCode()).toMatch(/^\d{6}$/);
});

test('database rows round-trip', () => {
  const row = {
    id: 'TRF-x', ref: 'TRF-0003', transfer_date: '2026-12-21',
    sender_name: 'Deng', sender_phone: '+211 920', sender_office: 'Juba',
    receiver_name: 'Nyakuoth', receiver_phone: '+251 91', receiver_office: 'Gambella',
    amount_sent: 350000, sent_currency: 'SSP', fee: 10000, rate: 35,
    payout_amount: 10000, payout_currency: 'ETB', amount_paid: 300000,
    pickup_code: '042117', status: 'Waiting', paid_out_at: null, paid_out_by: null,
    collector_name: null, collector_id: null, remarks: '',
  };
  expect(transferToDB(transferFromDB(row))).toEqual(row);
});

test('received_by is read but never sent', () => {
  const t = transferFromDB({ received_by: 'Thape Omot' });
  expect(t.receivedBy).toBe('Thape Omot');
  expect(transferToDB({ ...t, receivedBy: 'Someone else' })).not.toHaveProperty('received_by');
});

test('blank amount paid means paid in full', () => {
  const t = transferFromDB({ amount_sent: 1000, fee: 50, amount_paid: null });
  expect(totalDue(t)).toBe(1050);
  expect(transferToDB({ ...t, amountPaid: '' }).amount_paid).toBe(1050);
});

test('summarizeTransfers keeps currencies apart and skips closed transfers', () => {
  const base = { sentCurrency: 'SSP', payoutCurrency: 'ETB', fee: 100, amountSent: 10000, amountPaid: '' };
  const s = summarizeTransfers([
    { ...base, status: 'Waiting', payoutAmount: 1000, amountPaid: 7100 }, // owes 3000
    { ...base, status: 'Waiting', payoutAmount: 500 },
    { ...base, status: 'Paid out', payoutAmount: 200 },
    { ...base, status: 'Cancelled', payoutAmount: 50, amountPaid: 0 },
    { ...base, status: 'Waiting', payoutAmount: 20, sentCurrency: 'USD', payoutCurrency: 'USD', fee: 2 },
  ]);
  expect(s.waiting).toEqual({ ETB: { amount: 1500, count: 2 }, USD: { amount: 20, count: 1 } });
  expect(s.fees).toEqual({ SSP: 300, USD: 2 });
  expect(s.owed).toEqual({ SSP: 3000 });
});
