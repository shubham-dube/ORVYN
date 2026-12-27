import type { BookImportPreview, BookView, SessionResponse } from '@orvyn/contracts';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { AiService } from '../src/modules/ai/ai.service';
import type { FakeModel } from '../src/modules/ai/fake.model';
import { mapByHeaders, readCsv, shapeOf } from '../src/modules/ipo/book.service';
import { ipoIssues, ipoPartners } from '../src/modules/ipo/ipo.schema';
import { PoolService } from '../src/modules/ipo/pool.service';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/** The Book and the partner's link (spec 0035 §10, §11, AC8, AC9, ADR-0029). Every name here is invented. */

const ist = new Date(Date.now() + 330 * 60_000);
const TODAY = ist.toISOString().slice(0, 10);
const day = (n: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let h: Harness;
let db: Db;
let fake: FakeModel;
let me: SessionResponse;
let friend: SessionResponse;
const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });

const upload = async (who: SessionResponse, bytes: Buffer, name: string) => {
  const res = await h.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'POST',
      url: '/ipo/book/imports',
      headers: {
        authorization: `Bearer ${who.accessToken}`,
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(name),
      },
      payload: bytes,
    });
  return { status: res.statusCode, body: res.json() as BookImportPreview };
};
const download = async (who: SessionResponse, query = '') => {
  const res = await h.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'GET',
      url: `/ipo/book/export${query}`,
      headers: { authorization: `Bearer ${who.accessToken}` },
    });
  return { status: res.statusCode, type: res.headers['content-type'], bytes: res.rawPayload };
};
const sheet = async (rows: (string | number | null)[][]) => {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('My IPOs');
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
};
const balances = async () =>
  (await h.app.get(PoolService).balances(me.user.id)).partners
    .map((p) => [p.name, p.cash, p.blocked, p.inShares] as const)
    .sort((x, y) => x[0].localeCompare(y[0]));

beforeAll(async () => {
  h = await startApp([], { AI_PROVIDER: 'fake' });
  db = h.app.get(DB);
  fake = h.app.get(AiService).model as FakeModel;
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend@example.test',
    entitlements: ['ipo'],
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(() => h.close());

describe('reading a sheet (ADR-0029)', () => {
  it('maps columns by their names; the export’s own headers map back exactly', () => {
    expect(
      mapByHeaders(['Company', 'Applicant', 'Amount (₹)', 'Allotted', 'Profit', 'Paid', 'Notes']),
    ).toEqual({
      Company: 'ipo',
      Applicant: 'person',
      'Amount (₹)': 'applied',
      Allotted: 'allotted',
      Profit: 'gain',
      Paid: 'settled',
      Notes: 'note',
    });
    const own = ['IPO', 'Person', 'Date', 'Lots', 'Applied (₹)', 'Allotted lots', 'Sold at (₹)', 'Price (₹)'];
    expect(Object.values(mapByHeaders(own))).toEqual([
      'ipo',
      'person',
      'date',
      'lots',
      'applied',
      'allotted',
      'soldAt',
      'price',
    ]);
  });

  it('describes a column without its contents, and reads CSV with quotes', () => {
    expect(shapeOf(['Yes', 'No', 'yes'])).toBe('yes/no');
    expect(shapeOf(['14,948', '15000'])).toBe('large amounts');
    expect(shapeOf(['Ravi', 'Priya', 'Ravi'])).toBe('text (2 different values)');
    expect(readCsv('IPO,Person\r\n"Tata, Tech",Ravi\n"He said ""hi""",Priya\n')).toEqual([
      ['IPO', 'Person'],
      ['Tata, Tech', 'Ravi'],
      ['He said "hi"', 'Priya'],
    ]);
  });
});

describe('the Book (spec 0035 §10, AC8)', () => {
  let issue: any;
  const id: Record<string, string> = {};
  let before: unknown;

  it('one row per application, the same sums as the round, with totals and filters', async () => {
    issue = (
      await api(me, 'POST', '/ipo/issues', {
        name: 'Nexa Industries Ltd',
        openDate: day(-10),
        closeDate: day(-8),
        listingDate: day(-5),
        priceMax: 100,
        lotSize: 150,
        issueSizeCr: 500,
      })
    ).body;
    for (const [name, share] of [
      ['Ravi', { kind: 'percent', value: 25 }],
      ['Priya', { kind: 'none', value: 0 }],
    ] as const)
      id[name] = (await api(me, 'POST', '/ipo/pool/partners', { name, share, way: 'ask' })).body.id;
    const made = await api(me, 'POST', '/ipo/pool/rounds', {
      issueId: issue.id,
      partnerIds: [id.Ravi, id.Priya],
      status: 'planned',
    });
    expect(made.body).toMatchObject({ id: expect.any(String) });
    const round = made.body;
    await api(me, 'PUT', `/ipo/pool/rounds/${round.id}/partners`, {
      partnerIds: [id.Ravi, id.Priya],
      status: 'applied',
    });
    const app = (n: string) => round.applications.find((a: any) => a.partner.name === n).id;
    await api(me, 'PUT', `/ipo/pool/applications/${app('Ravi')}`, { status: 'allotted', allottedLots: 1 });
    await api(me, 'PUT', `/ipo/pool/applications/${app('Ravi')}`, { soldPrice: 130 });
    await api(me, 'PUT', `/ipo/pool/applications/${app('Priya')}`, { status: 'not_allotted' });

    const b = (await api<BookView>(me, 'GET', '/ipo/book')).body;
    expect(b.rows.map((r) => [r.person, r.outcome, r.gainMinor, r.shareMinor])).toEqual([
      ['Priya', 'not_allotted', null, null],
      ['Ravi', 'sold', 450_000, 112_500],
    ]);
    expect(b.totals).toMatchObject({
      rows: 2,
      allotted: 1,
      allottedPct: 50,
      gainMinor: 450_000,
      sharesMinor: 112_500,
    });
    expect(b.totals.netMinor).toBe(450_000 - 112_500 - b.totals.costsMinor);
    expect(b.years).toEqual([Number(day(-10).slice(0, 4))]);
    expect((await api<BookView>(me, 'GET', `/ipo/book?person=${id.Ravi}`)).body.rows).toHaveLength(1);
    expect((await api<BookView>(me, 'GET', '/ipo/book?outcome=not_allotted')).body.rows[0]!.person).toBe(
      'Priya',
    );
    expect((await api<BookView>(me, 'GET', '/ipo/book?year=2001')).body.rows).toEqual([]);
    // what each person brought; whoever is Quiet now is marked
    const quiet = async (way: string) => {
      await api(me, 'PUT', `/ipo/pool/partners/${id.Priya}`, { name: 'Priya', way });
      return (await api<BookView>(me, 'GET', '/ipo/book')).body.byPerson.map((p) => [
        p.name,
        p.rows,
        p.allotted,
        p.quiet,
      ]);
    };
    expect(await quiet('quiet')).toEqual([
      ['Ravi', 1, 1, false],
      ['Priya', 1, 0, true],
    ]);
    expect((await quiet('ask'))[1]).toEqual(['Priya', 1, 0, false]);
  });

  it('export round-trips: importing my own export finds every row already in the Book', async () => {
    const x = await download(me);
    expect(x.status).toBe(200);
    expect(x.type).toContain('spreadsheetml');
    const p = await upload(me, x.bytes, 'orvyn-ipo-book.xlsx');
    expect(p.status).toBe(200);
    expect(p.body.mappedBy).toBe('headers');
    expect(p.body.counts).toMatchObject({ add: 0, same: 2, skip: 0, ask: 0, newPeople: 0, newIpos: 0 });
    expect((await api(me, 'POST', `/ipo/book/imports/${p.body.id}/confirm`)).body).toEqual({
      added: 0,
      waiting: 0,
      same: 2,
      skipped: 0,
    });
    expect((await api<BookView>(me, 'GET', '/ipo/book')).body.rows).toHaveLength(2);
  });

  let imp: BookImportPreview;
  it('a sheet of my own: a preview first, and nothing changes until I confirm', async () => {
    before = await balances();
    const bytes = await sheet([
      ['My IPO record 2025'],
      ['Company', 'Applicant', 'Lots', 'Amount', 'Allotted', 'Profit', 'Paid'],
      ['Old Corp Ltd', 'Ravi', 1, '14,250', 'Yes', 2000, 'Yes'],
      ['Old Corp Limited', 'neha  sharma', 1, '14,250', 'No', null, 'No'],
      ['', 'Ravi', 1, 15000, 'No', null, 'No'],
      ['Old Corp', 'Ravi', 1, 15000, 'No', null, 'No'],
      ['Nexa Industries', 'Ravi', 1, 15000, 'Yes', 4500, 'Yes'],
    ]);
    imp = (await upload(me, bytes, 'mine.xlsx')).body;
    expect(imp.mapping).toMatchObject({
      Company: 'ipo',
      Applicant: 'person',
      Profit: 'gain',
      Paid: 'settled',
    });
    expect(imp.rows.map((r) => [r.ipo, r.person, r.issue, r.partner, r.action, r.why])).toEqual([
      ['Old Corp Ltd', 'Ravi', 'new', 'found', 'add', null],
      ['Old Corp Limited', 'neha  sharma', 'new', 'new', 'ask', 'New person?'],
      ['', 'Ravi', 'new', 'found', 'skip', 'No IPO name'],
      ['Old Corp', 'Ravi', 'new', 'found', 'skip', 'Already earlier in this sheet'],
      ['Nexa Industries', 'Ravi', 'found', 'found', 'same', 'Already in the Book: left as it is'],
    ]);
    expect(imp.counts).toMatchObject({ add: 1, ask: 1, same: 1, skip: 2, newPeople: 0, newIpos: 1 });
    expect(imp.fits).toMatchObject({ Company: 100, Allotted: 100, Profit: 100 });
    // nothing yet
    expect((await api<BookView>(me, 'GET', '/ipo/book')).body.rows).toHaveLength(2);
    expect(await db.select().from(ipoIssues).where(eq(ipoIssues.name, 'Old Corp Ltd'))).toEqual([]);
    expect(
      await db
        .select()
        .from(ipoPartners)
        .where(and(eq(ipoPartners.ownerId, me.user.id), eq(ipoPartners.name, 'neha  sharma'))),
    ).toEqual([]);
    // a wrong mapping can be fixed: the preview is made again
    const again = (
      await api<BookImportPreview>(me, 'PUT', `/ipo/book/imports/${imp.id}/mapping`, {
        mapping: { ...imp.mapping, Profit: null },
      })
    ).body;
    expect(again.rows[0]!.gainMinor).toBeNull();
    imp = (
      await api<BookImportPreview>(me, 'PUT', `/ipo/book/imports/${imp.id}/mapping`, { mapping: imp.mapping })
    ).body;
    expect(imp.rows[0]!.gainMinor).toBe(200_000);
  });

  it('confirm brings in the ready rows; one that needs me waits, then comes in too', async () => {
    expect((await api(me, 'POST', `/ipo/book/imports/${imp.id}/confirm`)).body).toEqual({
      added: 1,
      waiting: 1,
      same: 1,
      skipped: 2,
    });
    const left = (await api<BookImportPreview>(me, 'GET', `/ipo/book/imports/${imp.id}`)).body;
    expect(left.rows.map((r) => [r.person, r.action, r.needs])).toEqual([['neha  sharma', 'ask', 'person']]);
    const person = `/ipo/book/imports/${imp.id}/person`;
    expect((await api(friend, 'PUT', person, { name: 'neha sharma', as: 'add' })).status).toBe(404);
    const said = await api<BookImportPreview>(me, 'PUT', person, { name: 'neha  sharma', as: 'add' });
    expect(said.body.rows[0]).toMatchObject({ action: 'add' });
  });

  it('it all comes in as history: who holds what doesn’t move', async () => {
    expect((await api(me, 'POST', `/ipo/book/imports/${imp.id}/confirm`)).body).toEqual({
      added: 2,
      waiting: 0,
      same: 1,
      skipped: 2,
    });
    const b = (await api<BookView>(me, 'GET', '/ipo/book')).body;
    expect(b.rows).toHaveLength(4);
    const ravi = b.rows.find((r) => r.ipo === 'Old Corp Ltd' && r.person === 'Ravi')!;
    expect(ravi).toMatchObject({
      outcome: 'settled',
      gainMinor: 200_000,
      shareMinor: 50_000,
      appliedMinor: 1_425_000,
    });
    expect(b.rows.find((r) => r.person === 'neha  sharma')).toMatchObject({
      outcome: 'not_allotted',
      allottedLots: 0,
    });
    expect(await balances()).toEqual([['neha  sharma', 0, 0, 0], ...(before as unknown[])]);
    // new people come in Quiet: never asked automatically
    const people = (await api(me, 'GET', '/ipo/pool/partners')).body as any[];
    expect(people.find((p) => p.name === 'neha  sharma')).toMatchObject({ way: 'quiet' });
    // twice is refused
    expect((await api(me, 'POST', `/ipo/book/imports/${imp.id}/confirm`)).status).toBe(400);
  });

  it('an IPO from my sheet is mine alone; my Book and imports are mine alone (AC9)', async () => {
    const [old] = await db.select().from(ipoIssues).where(eq(ipoIssues.name, 'Old Corp Ltd'));
    expect(old).toMatchObject({ privateOwnerId: me.user.id, status: 'listed', source: 'import' });
    const listed = (await api(friend, 'GET', '/ipo/issues?when=listed&type=all')).body.issues as any[];
    expect(listed.map((i) => i.name)).not.toContain('Old Corp Ltd');
    expect((await api(friend, 'GET', `/ipo/issues/${old!.id}`)).status).toBe(404);
    expect((await api(friend, 'PUT', `/ipo/issues/${old!.id}/figures`, { gmp: 5 })).status).toBe(404);
    expect((await api(friend, 'PUT', `/ipo/issues/${old!.id}/star`, { on: true })).status).toBe(404);
    expect(
      (await api(friend, 'POST', '/ipo/pool/rounds', { issueId: old!.id, status: 'planned' })).status,
    ).toBe(404);
    expect((await api(me, 'GET', `/ipo/issues/${old!.id}`)).status).toBe(200);
    expect((await api<BookView>(friend, 'GET', '/ipo/book')).body.rows).toEqual([]);
    expect((await api(friend, 'GET', `/ipo/book/imports/${imp.id}`)).status).toBe(404);
    expect((await api(friend, 'PUT', `/ipo/book/imports/${imp.id}/mapping`, { mapping: {} })).status).toBe(
      404,
    );
    expect((await api(friend, 'POST', `/ipo/book/imports/${imp.id}/confirm`)).status).toBe(404);
    expect((await api(friend, 'DELETE', `/ipo/book/imports/${imp.id}`)).status).toBe(404);
    const theirs = await download(friend);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(theirs.bytes as never);
    expect(wb.worksheets[0]!.rowCount).toBe(1); // headers only
  });

  it('a confirmed import can be taken back: its rows, and the IPOs only it made', async () => {
    await api(me, 'DELETE', `/ipo/book/imports/${imp.id}`);
    expect((await api<BookView>(me, 'GET', '/ipo/book')).body.rows).toHaveLength(2);
    expect(await db.select().from(ipoIssues).where(eq(ipoIssues.name, 'Old Corp Ltd'))).toEqual([]);
  });

  it('when names don’t say it, the AI maps the columns, seeing headers and shapes only, never a name', async () => {
    fake.handlers['ipo.book.map'] = () => ({
      columns: [
        { header: 'A', field: 'ipo' },
        { header: 'B', field: 'person' },
        { header: 'C', field: 'applied' },
        { header: 'Nope', field: 'gain' },
      ],
    });
    const p = (
      await upload(
        me,
        await sheet([
          ['A', 'B', 'C'],
          ['Zeta Foods', 'Kiran Bedi-Rao', 15000],
        ]),
        'x.xlsx',
      )
    ).body;
    expect(p.mappedBy).toBe('ai');
    expect(p.mapping).toEqual({ A: 'ipo', B: 'person', C: 'applied' });
    expect(p.rows[0]).toMatchObject({
      ipo: 'Zeta Foods',
      person: 'Kiran Bedi-Rao',
      appliedMinor: 1_500_000,
      action: 'ask',
    });
    const sent = fake.calls.filter((c) => c.task === 'ipo.book.map').at(-1)!.text;
    expect(sent).toContain('"A"');
    expect(sent).not.toMatch(/Zeta|Kiran|15000/);
    await api(me, 'DELETE', `/ipo/book/imports/${p.id}`);
    expect((await api(me, 'GET', `/ipo/book/imports/${p.id}`)).body.state).toBe('discarded');
  });

  it('a file that isn’t a sheet is refused', async () => {
    expect((await upload(me, Buffer.from('not a spreadsheet'), 'x.xlsx')).status).toBe(400);
  });

  it('my own application is a row too: Me, with my sale, no share, and round-trips', async () => {
    await api(me, 'PUT', `/ipo/issues/${issue.id}/decision`, { decision: 'applied' });
    const sale = await api(me, 'PUT', `/ipo/issues/${issue.id}/mine`, {
      allottedLots: 1,
      soldPrice: 120,
      saleCosts: 20,
    });
    expect(sale.body).toEqual({ decision: 'allotted' });
    expect((await api(me, 'GET', `/ipo/issues/${issue.id}`)).body.decision).toBe('allotted');
    const b = (await api<BookView>(me, 'GET', '/ipo/book')).body;
    expect(b.rows.map((r) => [r.person, r.mine, r.outcome])).toEqual([
      ['Me', true, 'sold'],
      ['Priya', false, 'not_allotted'],
      ['Ravi', false, 'sold'],
    ]);
    const mine = b.rows[0]!;
    // 150 shares × (₹120 − ₹100) − ₹20 = ₹2,980; no partner, so no share
    expect(mine).toMatchObject({
      applicationId: `me:${issue.id}`,
      partnerId: null,
      lots: 1,
      appliedMinor: 1_500_000,
    });
    expect(mine).toMatchObject({ gainMinor: 298_000, shareMinor: null, netMinor: 298_000 - mine.costsMinor });
    expect(b.people[0]).toEqual({ id: 'me', name: 'Me' });
    expect(b.totals.gainMinor).toBe(450_000 + 298_000);
    expect((await api<BookView>(me, 'GET', '/ipo/book?person=me')).body.rows.map((r) => r.person)).toEqual([
      'Me',
    ]);

    // exported and brought back: all three already there
    const p = await upload(me, (await download(me)).bytes, 'orvyn-ipo-book.xlsx');
    expect(p.body.counts).toMatchObject({ add: 0, same: 3 });
    expect(p.body.rows.find((r) => r.person === 'Me')).toMatchObject({ mine: true, action: 'same' });
    await api(me, 'DELETE', `/ipo/book/imports/${p.body.id}`);
  });

  it('“Me” or “Myself” in a sheet is my own application, never a new person; it can be taken back', async () => {
    const p = (
      await upload(
        me,
        await sheet([
          ['IPO', 'Person', 'Lots', 'Gain'],
          ['Gamma Ltd', 'Myself', 2, 500],
        ]),
        'mine.xlsx',
      )
    ).body;
    expect(p.rows[0]).toMatchObject({ mine: true, partner: 'found', action: 'add' });
    expect(p.counts).toMatchObject({ add: 1, newPeople: 0, newIpos: 1 });
    await api(me, 'POST', `/ipo/book/imports/${p.id}/confirm`);
    const row = (await api<BookView>(me, 'GET', '/ipo/book?person=me')).body.rows.find(
      (r) => r.ipo === 'Gamma Ltd',
    );
    expect(row).toMatchObject({ mine: true, lots: 2, allottedLots: 2, gainMinor: 50_000, outcome: 'sold' });
    const people = (await api(me, 'GET', '/ipo/pool/partners')).body as any[];
    expect(people.map((x) => x.name)).not.toContain('Myself');
    // my figures on my own private IPO are mine alone
    expect((await api(friend, 'PUT', `/ipo/issues/${row!.issueId}/mine`, { soldPrice: 1 })).status).toBe(404);
    await api(me, 'DELETE', `/ipo/book/imports/${p.id}`);
    expect((await api<BookView>(me, 'GET', '/ipo/book?person=me')).body.rows.map((r) => r.ipo)).toEqual([
      'Nexa Industries Ltd',
    ]);
    expect(await db.select().from(ipoIssues).where(eq(ipoIssues.name, 'Gamma Ltd'))).toEqual([]);
  });
});

describe('the partner’s link: Yes, Can’t, Applying myself, then Applied (spec 0035 §11, AC9)', () => {
  it('they answer while bidding, can change it until they’ve applied, and I hear each time', async () => {
    const issue = (
      await api(me, 'POST', '/ipo/issues', {
        name: 'Fresh Power Ltd',
        openDate: day(0),
        closeDate: day(2),
        priceMax: 50,
        lotSize: 300,
        issueSizeCr: 900,
      })
    ).body;
    const people = (await api(me, 'GET', '/ipo/pool/partners')).body as any[];
    const ravi = people.find((p) => p.name === 'Ravi').id;
    const priya = people.find((p) => p.name === 'Priya').id;
    const round = (
      await api(me, 'POST', '/ipo/pool/rounds', {
        issueId: issue.id,
        partnerIds: [ravi, priya],
        status: 'asked',
      })
    ).body;
    const appId = round.applications.find((a: any) => a.partner.name === 'Ravi').id;
    const token = (await api(me, 'POST', `/ipo/pool/partners/${ravi}/link`)).body.url.split('/p/')[1];
    const page = async () => (await call<any>(h, 'GET', `/pool-links/${token}`)).body;
    const act = (action: string) =>
      call<any>(h, 'POST', `/pool-links/${token}/applications/${appId}`, { body: { action } });
    const item = (p: any) => p.items.find((i: any) => i.ipo === 'Fresh Power Ltd');

    expect(item(await page())).toMatchObject({ status: 'asked', canAnswer: true });
    expect(JSON.stringify(await page())).not.toMatch(/Priya|neha/);
    expect(item((await act('cant')).body)).toMatchObject({ status: 'declined', canAnswer: true });
    expect(item((await act('own')).body)).toMatchObject({ status: 'on_own', canAnswer: true });
    const after = (await api(me, 'GET', `/ipo/pool/rounds/${round.id}`)).body;
    expect(after.applications.find((a: any) => a.id === appId)).toMatchObject({
      status: 'on_own',
      stage: 'out',
    });
    expect(after.board.onOwn).toEqual(['Ravi']);
    expect(item((await act('yes')).body)).toMatchObject({ status: 'planned', canAnswer: true });
    expect(item((await act('applied')).body)).toMatchObject({ status: 'applied', canAnswer: false });
    expect((await act('cant')).status).toBe(400);
    // Priya's application isn't reachable through Ravi's link
    const priyaApp = round.applications.find((a: any) => a.partner.name === 'Priya').id;
    expect(
      (await call(h, 'POST', `/pool-links/${token}/applications/${priyaApp}`, { body: { action: 'cant' } }))
        .status,
    ).toBe(404);
    const titles = ((await api(me, 'GET', '/notifications')).body.items as any[]).map((n) => n.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Ravi can’t apply this time',
        'Ravi is applying for themselves this time',
        'Ravi will apply',
        'Ravi applied',
      ]),
    );
  });
});
