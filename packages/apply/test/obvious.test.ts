import { ApplyField } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import {
  aboutMe,
  aboutRight,
  allYears,
  dateFor,
  type Life,
  obvious,
  onlyMe,
  splitMd,
  workedYears,
  yearsIn,
} from '../src';

const life: Life = {
  home: 'IN',
  lands: [],
  job: { country: 'IN', company: 'Harbor AI' },
  born: '',
  grown: true,
  years: 1.6,
  applied: ['Kestrel'],
  employers: ['Northwind'],
  name: 'Asha Rao',
  notice: 30,
  today: '2026-12-28',
};
const f = (label: string, options: string[] = ['Yes', 'No'], type = options.length ? 'select' : 'text') =>
  ApplyField.parse({ id: 'x', label, type, options, required: true });
const say = (label: string, k: Partial<Life> = {}, options?: string[], type?: string) =>
  obvious(f(label, options, type), { ...life, ...k })?.value ?? null;

describe('obvious answers (spec 0036)', () => {
  it('is willing: that is what applying means', () => {
    for (const q of [
      'Are you willing to work from our office 5 days a week?',
      'Are you comfortable working in a hybrid setup in Bengaluru?',
      'Are you open to relocating to Pune?',
      'Are you able to work night shifts?',
      'Would you be available to travel up to 20%?',
      'The salary range for this role is 10-12 LPA. Are you comfortable with this?',
      'Are you willing to undergo a background check?',
      'Can you overlap at least 4 hours with the EU time zone?',
    ])
      expect(say(q), q).toBe('Yes');
  });
  it('does not turn a question round', () => {
    for (const q of [
      'Is there anything that would prevent you from relocating?',
      'Are you unwilling to work weekends?',
      'Are you comfortable with 5 years of experience in Go on call?',
      'Are you fluent in Dutch?',
      'Do you have experience with Kubernetes?',
    ])
      expect(say(q), q).toBeNull();
    // a heading that ends up as a box's label is no question
    expect(say('We need these details to be able to contact you. APPLY WITH', {}, [])).toBeNull();
  });
  it('never claims a right to work or a licence that is not mine', () => {
    const three = ['EU citizenship', 'Valid work permit', 'I need sponsorship'];
    const q =
      'Do you have EU citizenship or a valid work permit for the Netherlands? Or do you need sponsorship?';
    expect(say(q, { job: { ...life.job, country: 'NL' } }, three)).toBe('I need sponsorship');
    expect(say(q, { job: { ...life.job, country: 'NL' } }, three.slice(0, 2))).toBeNull();
    expect(say('If you selected valid work permit, please specify which type', {}, [])).toBe('N/A');
    for (const x of [f(q, three), f("Do you have a valid driver's license?"), f('Are you a US citizen?')])
      expect(aboutRight(x), x.label).toBe(true);
    for (const x of [f('Are you willing to relocate?'), f('Do you have a laptop?')])
      expect(aboutRight(x), x.label).toBe(false);
  });
  it('is of age by birth date or by a finished school, else asks', () => {
    expect(say('Are you at least 18 years of age?')).toBe('Yes');
    expect(say('Are you 18 years or older?', { born: '14 March 2001', grown: false })).toBe('Yes');
    expect(say('Are you under 18 years of age?')).toBe('No');
    expect(say('Are you over 18?', { born: '2010-01-01' })).toBeNull();
    expect(say('Are you over 18?', { grown: false })).toBeNull();
  });
  it('may work where I live, and never claims a right elsewhere', () => {
    expect(say('Are you legally authorized to work in India?')).toBe('Yes');
    expect(say('Will you now or in the future require visa sponsorship?')).toBe('No');
    expect(say('Are you legally authorized to work in the United States?')).toBe('No');
    expect(say('Do you require sponsorship to work in the US?')).toBe('Yes');
    expect(
      say('Will you now or in the future require our support with your work authorization in Germany?'),
    ).toBe('Yes');
    expect(say('Can you work in Germany without sponsorship?')).toBe('No');
    expect(say('Are you able to work in Germany?')).toBeNull();
    expect(say('Are you authorized to work in the US?', { lands: ['IN', 'US'] })).toBe('Yes');
    expect(say('Are you authorized to work here?', { job: { country: '', company: 'X' } })).toBeNull();
    expect(say('Are you a US citizen authorized to work?')).toBeNull();
  });
  it('has no rare ties, unless its own records say so', () => {
    for (const q of [
      'Do you have any relatives working at Harbor AI?',
      'Do you have a conflict of interest to declare?',
      'Are you subject to a non-compete or non-solicitation agreement?',
      'Have you previously worked at Harbor AI?',
      'Have you applied to us before?',
      'Were you referred by an employee?',
    ])
      expect(say(q), q).toBe('No');
    expect(say('Have you applied to us before?', { job: { country: 'IN', company: 'Kestrel' } })).toBe('Yes');
    expect(
      say('Have you ever been employed by Northwind?', { job: { country: 'IN', company: 'Northwind' } }),
    ).toBe('Yes');
    expect(say('Have you previously worked with React?')).toBeNull();
  });
  it('leaves to me what only I may say', () => {
    for (const q of [
      'Have you ever been convicted of a felony?',
      'Do you have a criminal record?',
      'Passport number',
      'I confirm that I did not use AI to write these answers',
      'What is your PAN number?',
    ]) {
      expect(onlyMe(q), q).toBe(true);
      expect(say(q), q).toBeNull();
    }
  });
  it('gives the consent an application needs, not a claim dressed as one', () => {
    const tick = (q: string) => say(q, {}, [], 'checkbox');
    expect(tick('I understand that my application will be reviewed')).toBe('yes');
    expect(tick('I confirm I have 5 years of experience')).toBeNull();
    expect(tick('I agree to binding arbitration')).toBeNull();
  });
  it('counts my years at work and never rounds up into a higher range', () => {
    const md = `# A
## 4. WORK EXPERIENCE
### 4.1 NORTHWIND | Engineer
*June 2025 – Present*
- x
### 4.2 HARBOR | Intern
*Jan 2025 - Jul 2025*
- y
## 5. PROJECTS
### 5.1 Tool
*2019 – 2024*
- z`;
    expect(workedYears(splitMd(md), '2026-12-28')).toBe(2);
    expect(
      workedYears(splitMd('# A\n## Work experience\n### X | Y\nno dates here'), '2026-12-28'),
    ).toBeNull();
    expect(
      say('How many years of experience do you have?', {}, ['0-1 years', '1-3 years', '3-5 years']),
    ).toBe('1-3 years');
    expect(yearsIn(3, ['1-3 years', '3-5 years'])).toBe('1-3 years');
    expect(yearsIn(1.6, ['Less than 1 year', '1+ years'])).toBe('1+ years');
    expect(say('Total years of professional experience', {}, [], 'number')).toBe('2');
    expect(allYears('Years of experience with Python')).toBe(false);
    expect(allYears('How many years of Java experience do you have?')).toBe(false);
  });
  it('signs, dates, and says when I can start', () => {
    expect(say('Signature', {}, [])).toBe('Asha Rao');
    expect(say("Today's date (MM/DD/YYYY)", {}, [])).toBe('12/28/2026');
    expect(dateFor({ type: 'text', label: 'Date (DD/MM/YYYY)' }, '2026-12-28')).toBe('28/12/2026');
    expect(say('Earliest start date', {}, [], 'date')).toBe('2027-01-27');
    expect(say('If yes, please explain', {}, [])).toBe('N/A');
  });
  it('tells a question about me from an agreement', () => {
    expect(aboutMe('Are you subject to a non-compete?')).toBe(true);
    expect(aboutMe('Have you ever failed a drug test?')).toBe(true);
    expect(aboutMe('Do you agree to the non-disclosure terms?')).toBe(false);
    expect(aboutMe('Are you willing to undergo a background check?')).toBe(false);
  });
});
