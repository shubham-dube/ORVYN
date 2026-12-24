import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { labelScore, readHold } from '../src/holds';
import { parseMessage } from '../src/parse';

const { cases } = JSON.parse(readFileSync(join(__dirname, '../fixtures/holds.json'), 'utf8')) as {
  cases: { id: string; text: string; expect: unknown; parsed?: Record<string, unknown> | null }[];
};

describe('money blocked for an IPO, from bank SMS (spec 0035 §6)', () => {
  for (const c of cases) {
    it(c.id, () => {
      expect(readHold(c.text)).toEqual(c.expect);
      if (c.parsed === undefined) return;
      const p = parseMessage({ source: 'sms', text: c.text });
      if (c.parsed === null) expect(p).toBeNull();
      else expect(p).toMatchObject(c.parsed);
    });
  }

  it('matches a label to an IPO name by its words', () => {
    expect(labelScore('NEXA LTD', 'Nexa Industries Ltd')).toBe(1);
    expect(labelScore('ORBIT FOODS LIMITED', 'Orbit Foods')).toBe(1);
    expect(labelScore('NEXA LTD', 'Orbit Foods')).toBe(0);
    expect(labelScore('', 'Orbit Foods')).toBe(0);
  });
});
