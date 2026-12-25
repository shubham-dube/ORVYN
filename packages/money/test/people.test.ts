import { describe, expect, it } from 'vitest';
import { matchPeople, nameFits } from '../src/people';

const people = [
  { id: 'ravi', name: 'Ravi Kumar', phone: '+91 98765 43210', upi: 'ravi.k@okaxis' },
  { id: 'priya', name: 'Priya Shah', phone: '', upi: '', aliases: ['P SHAH HUF'] },
  { id: 'rahul', name: 'Rahul Kumar' },
  { id: 'old', name: 'Neha Rao', archived: true },
];

describe('who a bank payment was with (spec 0035 §4)', () => {
  it('reads the short forms banks print', () => {
    expect(nameFits('RAVI K', 'Ravi Kumar')).toBe(true);
    expect(nameFits('R KUMAR', 'Ravi Kumar')).toBe(true);
    expect(nameFits('RAVIKUMAR', 'Ravi Kumar')).toBe(true);
    expect(nameFits('Mr. RAVI KUMAR', 'Ravi Kumar')).toBe(false); // "mr" is not part of the name
    expect(nameFits('K', 'Ravi Kumar')).toBe(false); // an initial alone is not enough
    expect(nameFits('PRIYA', 'Ravi Kumar')).toBe(false);
  });
  it('UPI ID first, then phone, then a learnt name, then the name', () => {
    expect(matchPeople({ upi: 'RAVI.K@okaxis', name: 'R SHAH' }, people)).toEqual([
      { id: 'ravi', by: 'upi' },
    ]);
    expect(matchPeople({ upi: '9876543210@ybl' }, people)).toEqual([{ id: 'ravi', by: 'phone' }]);
    expect(matchPeople({ name: 'P Shah HUF' }, people)).toEqual([{ id: 'priya', by: 'alias' }]);
    expect(matchPeople({ name: 'RAVI K' }, people)).toEqual([{ id: 'ravi', by: 'name' }]);
  });
  it('several who fit are all offered; archived people never are', () => {
    expect(matchPeople({ name: 'R KUMAR' }, people).map((m) => m.id)).toEqual(['ravi', 'rahul']);
    expect(matchPeople({ name: 'NEHA RAO' }, people)).toEqual([]);
    expect(matchPeople({ name: 'SWIGGY' }, people)).toEqual([]);
  });
});
