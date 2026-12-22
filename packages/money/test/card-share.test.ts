import { describe, expect, it } from 'vitest';
import { cardMessage, groupNumber, SHARE_DEFAULT } from '../src/card-share';

describe('sharing card details (spec 0034 §4)', () => {
  const cards = [
    {
      title: 'Yarra card',
      network: 'visa',
      holder: 'A KUMAR',
      number: '4111111111111111',
      expiry: '08/29',
      cvv: '123',
    },
    {
      title: 'Kestrel Amex',
      network: 'amex',
      holder: 'A KUMAR',
      number: '378282246310005',
      expiry: '01/28',
      cvv: '4321',
    },
  ];

  it('at first: name, number and valid till; never the CVV', () => {
    expect(cardMessage(cards, SHARE_DEFAULT)).toBe(
      [
        'Yarra card · Visa',
        'Name: A KUMAR',
        'Number: 4111 1111 1111 1111',
        'Valid till: 08/29',
        '',
        'Kestrel Amex · Amex',
        'Name: A KUMAR',
        'Number: 3782 822463 10005',
        'Valid till: 01/28',
      ].join('\n'),
    );
  });

  it('the CVV only when turned on; a part left out is not in it', () => {
    const m = cardMessage([cards[0]!], { ...SHARE_DEFAULT, cvv: true, name: false });
    expect(m).toBe('Yarra card · Visa\nNumber: 4111 1111 1111 1111\nValid till: 08/29\nCVV: 123');
    expect(groupNumber('4111-1111 1111 1111')).toBe('4111 1111 1111 1111');
  });
});
