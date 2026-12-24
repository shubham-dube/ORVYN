import { describe, expect, it } from 'vitest';
import { parseVcf } from '../components/pool';

describe('contacts from a .vcf (spec 0035 §9)', () => {
  it('reads names and phones from one or many cards, folded lines included', () => {
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Ravi Kumar',
      'TEL;TYPE=CELL:+91 98765 43210',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:2.1',
      'N:Sharma;Neha;;;',
      'TEL;CELL:98765-0',
      ' 1111',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'TEL:12345',
      'END:VCARD',
    ].join('\r\n');
    expect(parseVcf(vcf)).toEqual([
      { name: 'Ravi Kumar', phone: '+919876543210' },
      { name: 'Neha Sharma', phone: '9876501111' },
    ]);
  });
});
