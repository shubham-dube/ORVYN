import { describe, expect, it } from 'vitest';
import { bankLogo } from '../components/money-kit';

describe('bank marks (bundled, never fetched)', () => {
  it('knows a bank by any of its names', () => {
    expect(bankLogo('HDFC Bank')).toBe('/banks/hdfc.svg');
    expect(bankLogo('State Bank of India')).toBe('/banks/sbi.svg');
    expect(bankLogo('american express')).toBe('/banks/amex.png');
    expect(bankLogo('Bank of Baroda')).toBe('/banks/bob.svg');
  });
  it('has nothing for a bank it does not ship', () => {
    expect(bankLogo('Quill Co-op')).toBeNull();
    expect(bankLogo(null)).toBeNull();
  });
});
