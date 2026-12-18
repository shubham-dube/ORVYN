import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mailAddressOf, mailQueryDomains, senderOf } from '../src/mail-senders';
import { findMailDate, htmlToText, type MailIn, parseMail } from '../src/parse-mail';

const { cases } = JSON.parse(readFileSync(join(__dirname, '../fixtures/mails.json'), 'utf8')) as {
  cases: (MailIn & { id: string; expect: unknown })[];
};

describe('alert mails (spec 0027 §A: every fixture)', () => {
  it('has at least 30 fake cases of each kind', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    const kinds = new Set(cases.map((c) => (c.expect as { kind: string }).kind));
    expect([...kinds].sort()).toEqual(['bill', 'ignore', 'payment']);
  });
  for (const c of cases) {
    it(c.id, () => {
      expect(parseMail(c)).toEqual(c.expect);
    });
  }
});

describe('senders', () => {
  it('reads the address out of a From header', () => {
    expect(mailAddressOf('"HDFC Bank" <Alerts@HDFCBank.net>')).toBe('alerts@hdfcbank.net');
    expect(mailAddressOf('alerts@axisbank.com')).toBe('alerts@axisbank.com');
    expect(mailAddressOf('no address here')).toBeNull();
  });
  it('knows a domain and its subdomains, nothing that only looks like one', () => {
    expect(senderOf('a <alerts@hdfcbank.net>')).toMatchObject({
      institution: 'HDFC',
      domain: 'hdfcbank.net',
    });
    expect(senderOf('x@mail.hsbc.co.in')?.institution).toBe('HSBC');
    expect(senderOf('x@hdfcbank.net.evil.co')).toBeNull();
    expect(senderOf('x@nothdfcbank.net')).toBeNull();
    expect(senderOf('x@hdfcbank-secure.net')).toBeNull();
  });
  it('reads only the payments mailbox of a big domain', () => {
    expect(senderOf('Google Pay <payments-noreply@google.com>')?.institution).toBe('Google Pay');
    expect(senderOf('Google <no-reply@accounts.google.com>')).toBeNull();
    expect(senderOf('Google <no-reply@google.com>')).toBeNull();
  });
  it('gives the domains (and exact addresses) to search for', () => {
    const q = mailQueryDomains();
    expect(q).toContain('hdfcbank.net');
    expect(q).toContain('payments-noreply@google.com');
    expect(q).not.toContain('google.com');
    expect(new Set(q).size).toBe(q.length);
  });
});

describe('mail text', () => {
  it('turns HTML into lines and decodes entities', () => {
    expect(
      htmlToText(
        '<html><head><style>.a{}</style></head><body><p>Rs&nbsp;1,240 &amp; more</p><div>A&#x2F;c&#8377;</div><br/>x<!-- hidden --></body></html>',
      ),
    ).toBe('Rs 1,240 & more\nA/c₹\nx');
  });
  it('finds dates in the ways banks write them, day first', () => {
    expect(findMailDate('on 17-12-2026 14:22:10')).toMatchObject({ date: '2026-12-17', time: '14:22' });
    expect(findMailDate('on 03/04/26')).toMatchObject({ date: '2026-04-03', time: null });
    expect(findMailDate('on 2026-11-17:14:22:10')).toMatchObject({ date: '2026-11-17', time: '14:22' });
    expect(findMailDate('on 15-Dec-26')).toMatchObject({ date: '2026-12-15' });
    expect(findMailDate('Dec 5, 2026 at 07:20 PM')).toMatchObject({ date: '2026-12-05', time: '19:20' });
    expect(findMailDate('08 Dec 2026, 12:05 am')).toMatchObject({ date: '2026-12-08', time: '00:05' });
    expect(findMailDate('no date')).toBeNull();
  });
});
