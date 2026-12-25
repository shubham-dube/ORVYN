# ADR-0032: Mail about my job applications is read on the server, never acted on

- Status: Accepted
- Date: 2026-12-25
- Related: ADR-0021 (bank mails), ADR-0031 (Apply), D-0017-7 (mail is personal data), spec 0036

## Context

Employers answer by mail: confirmations, codes, tests, interviews, rejections. The smart inbox sees only unread mail and a
short preview, which is not enough to tell when an interview is.

## Decision

- The mailboxes already connected are searched every 15 minutes, read-only, for mail from hiring systems and from employers I
  applied to, and for subjects that name an interview, assessment, application or offer.
- The body is held in memory while it is read. Rules place it; AI sees only what they can't, inside `<data>`. **Only the
  result is kept**: kind, company, one line, time, link host and link, sender, subject.
- A time or link from AI is kept only if the mail itself contains it (checked by code).
- Nothing is sent, accepted, opened or marked as read. Adding an interview to Today is a tap.
- A sign-in code is looked for only while an application waits for one, from that site's sender, at most 10 minutes old; it
  goes to the extension that holds that application and is not stored or logged.

## Consequences

More mail is read in full than under ADR-0021, but only for people with Apply on, and one switch stops it. A mail that
matches no rule and no employer is missed until its application is known.
