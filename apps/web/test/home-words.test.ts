import { describe, expect, it } from 'vitest';
import { hhmm, inr, left, minuteNow, phoneMeta, short, span } from '../components/home/words';
import { vaultHealth } from '../lib/vault-smart';

const need = (n: object) =>
  phoneMeta({ group: 'money', icon: 'money', meta: 'Zepto', ...n } as unknown as Parameters<
    typeof phoneMeta
  >[0]);

describe('the dashboard’s words (spec 0038)', () => {
  it('says time and money short', () => {
    expect([left(20), left(380), left(360), left(3000)]).toEqual(['20 m', '6h 20m', '6h', '2d 2h']);
    expect([span(320), span(60), span(5)]).toEqual(['5 h 20 m', '1 h', '5 m']);
    expect([short(64_000), short(410_000), short(12_000_000), short(-90_000)]).toEqual([
      '₹640',
      '₹4.1k',
      '₹1.2L',
      '−₹900',
    ]);
    expect(inr(123_456_700)).toBe('₹12,34,567');
    expect(hhmm(635)).toBe('10:35');
  });

  it('says when a thing is due, only where that matters', () => {
    expect(need({ when: null })).toBe('Zepto');
    expect(need({ when: '17:00' })).toBe('By 17:00');
    expect(need({ when: 'Tomorrow', icon: 'bill' })).toBe('Due tomorrow');
    expect(need({ when: '9 days', group: 'docs' })).toBe('In 9 days');
    expect(need({ when: 'Today', group: 'mail', meta: 'Reply drafted' })).toBe('Reply drafted');
  });
});

describe('vault health (spec 0038 §4)', () => {
  const login = (password: string) =>
    ({ kind: 'login', title: 'x', fields: { password } }) as unknown as Parameters<
      typeof vaultHealth
    >[0][number];
  it('is the mean strength, a password used twice counting half', () => {
    expect(vaultHealth([])).toBeNull();
    expect(vaultHealth([login('vK9#mQ2!xR7@pL4&'), login('wT5%nB8^zC3*hF6(')])).toEqual({
      score: 100,
      reused: 0,
      weak: 0,
    });
    expect(vaultHealth([login('vK9#mQ2!xR7@pL4&'), login('vK9#mQ2!xR7@pL4&')])).toMatchObject({
      score: 50,
      reused: 2,
    });
  });
});
