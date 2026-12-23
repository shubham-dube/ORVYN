import { describe, expect, it } from 'vitest';
import {
  BillFields,
  MONEY_BILL,
  MoneySettings,
  MoneySettingsView,
  TransactionFields,
  TX_SOURCES,
} from '../src/money';
import { NOTIFY_TYPE } from '../src/notify';

describe('money v2 contracts (spec 0027)', () => {
  it('a transaction can come from mail, be seen in many places and refund another', () => {
    expect(TX_SOURCES).toContain('email');
    const t = TransactionFields.parse({
      amountMinor: 100,
      occurredAt: '2026-12-18T10:00:00+05:30',
      source: 'email',
    });
    expect(t).toMatchObject({ source: 'email', seenIn: [], refundOf: null });
    expect(() =>
      TransactionFields.parse({ amountMinor: 100, occurredAt: '2026-12-18T10:00:00Z', refundOf: 'nope' }),
    ).toThrow();
  });
  it('a bill', () => {
    expect(MONEY_BILL).toBe('money.bill');
    const b = BillFields.parse({ title: 'HDFC card bill', amountMinor: 18_450_00, dueDate: '2026-12-25' });
    expect(b).toMatchObject({
      status: 'due',
      source: 'manual',
      minDueMinor: null,
      currency: 'INR',
      paidTxId: null,
    });
    expect(() => BillFields.parse({ title: 'x', amountMinor: 1, dueDate: '25-12-2026' })).toThrow();
    expect(() =>
      BillFields.parse({ title: 'x', amountMinor: 1, dueDate: '2026-12-25', status: 'late' }),
    ).toThrow();
  });
  it('mail capture is off until turned on; the view lists mailboxes', () => {
    expect(MoneySettings.parse({})).toEqual({ mailCapture: false, mailExclude: [] });
    expect(() => MoneySettings.parse({ mailCapture: true, extra: 1 })).toThrow();
    expect(
      MoneySettingsView.parse({
        mailCapture: true,
        mailboxes: [{ id: 'm1', label: 'me@example.com', provider: 'gmail' }],
      }),
    ).toMatchObject({ mailExclude: [], mailboxes: [{ id: 'm1' }] });
  });
  it('refund and card pay-by notifications are in the catalog; bills and repeating are gone (spec 0034 §10)', () => {
    expect(NOTIFY_TYPE.get('money.bill')).toBeUndefined();
    expect(NOTIFY_TYPE.get('money.recurring')).toBeUndefined();
    expect(NOTIFY_TYPE.get('money.due')).toMatchObject({ module: 'money', ways: ['push'] });
    expect(NOTIFY_TYPE.get('money.refund')).toMatchObject({ module: 'money', ways: ['push'] });
  });
});
