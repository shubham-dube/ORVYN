import { MODULE_KEYS } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import { routedMutations } from '../src/core';
import { addLabel, ALL_FEATURES, featuresFor, route, toSave, webPath } from '../src/route';

const now = new Date('2026-12-18T09:30:00+05:30');
const timeZone = 'Asia/Kolkata';
const features = [...ALL_FEATURES];
const categories = [{ id: 'cat-food', name: 'Food', slug: 'food' }];
let n = 0;
const ids = { stamp: () => `s${++n}`, id: () => `id-${++n}`, today: '2026-12-18', now, timeZone };
const one = (text: string) => {
  const r = route(text, { features, categories, now, timeZone });
  const item = r.items[0]!;
  return { item, pick: item.candidates[0]!, all: r.items };
};

describe('extension capture routing (spec 0028 §F)', () => {
  it('keeps the feature list in step with the module keys', () => {
    expect([...ALL_FEATURES].sort()).toEqual([...MODULE_KEYS].sort());
    expect(featuresFor({ role: 'member', entitlements: ['today'] })).toEqual(['today']);
    expect(featuresFor({ role: 'owner' })).toHaveLength(MODULE_KEYS.length);
  });

  it('adds a payment as a money transaction with its category', () => {
    const { item, pick } = one('paid 240 for lunch');
    expect(pick.kind).toBe('expense');
    expect(addLabel([pick])).toBe('Add ₹240');
    const [m] = routedMutations(toSave(item, pick)!, ids);
    expect(m!.entity).toBe('money.transaction');
    expect(m!.fields).toMatchObject({ amountMinor: 24000, direction: 'debit', categoryId: 'cat-food' });
  });

  it('puts an undated task in the Inbox', () => {
    const { item, pick } = one('buy milk');
    expect(pick.kind).toBe('task');
    const task = routedMutations(toSave(item, pick)!, ids).find((m) => m.entity === 'today.task')!;
    expect(task.fields).toMatchObject({ title: 'Buy milk', dueDate: null, dueAt: null, source: 'extension' });
  });

  it('adds an event and a note as their own entities', () => {
    const ev = one('standup 10am for 30m tomorrow');
    expect(ev.pick.kind).toBe('event');
    expect(routedMutations(toSave(ev.item, ev.pick)!, ids)[0]!.entity).toBe('today.event');
    const note = one('note: ideas for the trip');
    expect(note.pick.kind).toBe('note');
    expect(routedMutations(toSave(note.item, note.pick)!, ids)[0]).toMatchObject({
      entity: 'library.doc',
      fields: { kind: 'note', source: 'extension' },
    });
  });

  it('splits many things and opens the Assistant for a question', () => {
    expect(one('milk, eggs; call mom at 5').all).toHaveLength(3);
    const q = one('how much did I spend this week?');
    expect(q.pick.kind).toBe('ask');
    expect(toSave(q.item, q.pick)).toBeNull();
    expect(webPath(q.pick)).toBe('/assistant?q=how%20much%20did%20I%20spend%20this%20week%3F');
  });

  it('keeps a link as a Library note with its address', () => {
    const { item, pick } = one('https://example.com/article');
    expect(pick.kind).toBe('link');
    expect(toSave(item, pick)).toMatchObject({ kind: 'note', text: 'https://example.com/article' });
  });
});
