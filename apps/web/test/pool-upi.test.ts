import { describe, expect, it } from 'vitest';
import { upiPayUrl } from '../lib/pool-roster';

describe('Send ₹ opens the UPI app (spec 0035 §2)', () => {
  it('fills the UPI ID, name, amount and note', () => {
    expect(upiPayUrl('ravi.k@okaxis', 'Ravi Kumar', 1_500_000, 'IPO Nexa')).toBe(
      'upi://pay?pa=ravi.k%40okaxis&pn=Ravi%20Kumar&am=15000.00&cu=INR&tn=IPO%20Nexa',
    );
  });
  it('nothing without a real UPI ID or an amount', () => {
    expect(upiPayUrl('', 'Ravi', 1_500_000, '')).toBeNull();
    expect(upiPayUrl('not a vpa', 'Ravi', 1_500_000, '')).toBeNull();
    expect(upiPayUrl('ravi@upi', 'Ravi', 0, '')).toBeNull();
  });
});
