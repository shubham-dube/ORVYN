import { registrarOf } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import { ask, companyKey, type Fetch, findCompany, Session, sharesIn } from '../src/modules/ipo/registrars';

/** Fake registrars: each answers the way its real status page's endpoint does. PANs here are invented. */
const PAN = 'ABCDE1234F';
const OTHER = 'PQRST6789Z';
type Route = (url: URL, init: RequestInit, body: string) => Response | Promise<Response>;
function fake(route: Route) {
  const seen: { url: string; body: string; headers: Record<string, string> }[] = [];
  const f: Fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const body = typeof init.body === 'string' ? init.body : '';
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    seen.push({ url: url.toString(), body, headers });
    return route(url, init, body);
  };
  return { f, seen, s: () => new Session(f, 0) };
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const html = (b: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(b, { status, headers: { 'content-type': 'text/html', ...headers } });

describe('registrars (spec 0035 §5, ADR-0027)', () => {
  it('knows the registrar from the name in an IPO’s details, old names too', () => {
    expect(registrarOf('KFin Technologies Ltd')).toBe('kfin');
    expect(registrarOf('Karvy Fintech')).toBe('kfin');
    expect(registrarOf('Link Intime India Private Ltd')).toBe('mufg');
    expect(registrarOf('MUFG Intime India Pvt.Ltd.')).toBe('mufg');
    expect(registrarOf('Bigshare Services Pvt.Ltd.')).toBe('bigshare');
    expect(registrarOf('Skyline Financial Services Private Ltd')).toBe('skyline');
    expect(registrarOf('Purva Sharegistry (India) Pvt.Ltd.')).toBe('purva');
    expect(registrarOf('Maashitla Securities Private Limited')).toBe('maashitla');
    expect(registrarOf('Cameo Corporate Services Limited')).toBe('cameo');
    expect(registrarOf('Somebody Else')).toBeNull();
    expect(registrarOf(null)).toBeNull();
  });

  it('matches company names however the registrar writes them, and only one', () => {
    expect(companyKey('Nexa Industries (India) Ltd.')).toBe('NEXA INDUSTRIES INDIA');
    const list = [
      { id: '1', name: 'NEXA INDUSTRIES (INDIA) LIMITED' },
      { id: '2', name: 'Lumen Foods Limited' },
      { id: '3', name: 'Orbit Steel Limited' },
      { id: '4', name: 'Orbit Steel Tubes Limited' },
    ];
    expect(findCompany(list, 'Nexa Industries India Ltd')?.id).toBe('1');
    expect(findCompany(list, 'Nexa Industries')?.id).toBe('1');
    expect(findCompany(list, 'LUMEN FOODS LTD')?.id).toBe('2');
    expect(findCompany(list, 'Orbit Steel Ltd')?.id).toBe('3');
    // "Orbit" alone could be either: no guess
    expect(findCompany(list, 'Orbit')).toBeNull();
    expect(findCompany(list, 'Kestrel Motors')).toBeNull();
  });

  it('reads shares applied and allotted from a result page’s text', () => {
    expect(sharesIn('Name A***  Shares Applied 300  Shares Allotted 150')).toEqual({
      applied: 300,
      allotted: 150,
    });
    expect(sharesIn('Applied: 1,200 Allotted: 0')).toEqual({ applied: 1200, allotted: 0 });
    expect(sharesIn('Status: NOT ALLOTTED Applied 150')).toEqual({ applied: 150, allotted: 0 });
    expect(sharesIn('No record found.')).toBeNull();
  });

  it('MUFG Intime: the page’s token, then search by PAN; an empty data set is no record', async () => {
    let tokens = 0;
    const r = fake((u, _i, body) => {
      if (u.pathname.endsWith('public-issues.html'))
        return html('<html></html>', 200, { 'set-cookie': 'sid=abc; Path=/' });
      if (u.pathname.endsWith('/GetDetails'))
        return json({
          d: '<NewDataSet><Table><company_id>11977</company_id><companyname>NEXA INDUSTRIES LIMITED</companyname></Table></NewDataSet>',
        });
      if (u.pathname.endsWith('/generateToken')) return json({ d: `token${++tokens}` });
      if (u.pathname.endsWith('/SearchOnPan')) {
        const b = JSON.parse(body);
        expect(b.clientid).toBe('11977');
        expect(b.CHKVAL).toBe('1');
        // the token is encrypted as the page does it, so it isn't the raw one
        expect(b.token).not.toMatch(/^token/);
        if (b.PAN === PAN)
          return json({
            d: '<NewDataSet><Table><NAME1>A***</NAME1><SHARES>300</SHARES><ALLOT>150</ALLOT></Table></NewDataSet>',
          });
        return json({ d: '<NewDataSet />' });
      }
      return html('', 404);
    });
    const s = r.s();
    expect(await ask(s, 'mufg', { pan: PAN, applicationNo: null, company: 'Nexa Industries Ltd' })).toEqual({
      source: 'mufg',
      answer: { kind: 'found', by: 'pan', applied: 300, allotted: 150 },
    });
    expect(
      (await ask(s, 'mufg', { pan: OTHER, applicationNo: null, company: 'Nexa Industries Ltd' })).answer,
    ).toEqual({ kind: 'not_found', by: 'pan' });
    // the list is fetched once per run, and the session's cookie goes back
    expect(r.seen.filter((x) => x.url.endsWith('/GetDetails'))).toHaveLength(1);
    expect(r.seen.find((x) => x.url.endsWith('/SearchOnPan'))!.headers.cookie).toBe('sid=abc');
  });

  it('KFin: the IPO list from its page’s script; 404 is no record; shares from the rows', async () => {
    const r = fake((u, init) => {
      if (u.host === 'ipostatus.kfintech.com' && u.pathname === '/')
        return html('<script defer src="/static/js/main.a1b2c3d4.js"></script>');
      if (u.pathname.endsWith('main.a1b2c3d4.js'))
        return html(
          `const rf=JSON.parse('[{"clientId":"25736996100","name":"NEXA INDUSTRIES LIMITED"},{"clientId":"1","name":"LUMEN FOODS LIMITED"}]')`,
        );
      if (u.host.endsWith('amazonaws.com')) {
        const h = new Headers(init.headers);
        expect(h.get('client_id')).toBe('25736996100');
        if (h.get('reqparam') === PAN)
          return json({ data: [{ App_Shares: '300', All_Shares: '0', Pan_No: PAN, Name: 'A***' }] });
        return json({ error: 'not found' }, 404);
      }
      return html('', 404);
    });
    const s = r.s();
    expect(
      (await ask(s, 'kfin', { pan: PAN, applicationNo: null, company: 'Nexa Industries' })).answer,
    ).toEqual({
      kind: 'found',
      by: 'pan',
      applied: 300,
      allotted: 0,
    });
    expect(
      (await ask(s, 'kfin', { pan: OTHER, applicationNo: null, company: 'Nexa Industries' })).answer.kind,
    ).toBe('not_found');
  });

  it('Bigshare: only the companies shown (not the commented-out ones); NON-ALLOTTE is 0', async () => {
    const r = fake((u, _i, body) => {
      if (u.pathname === '/IPO_Status.html')
        return html(`<select id="ddlCompany"><option>--Select Company--</option>
          <option value="9057">NEXA INDUSTRIES LIMITED</option>
          <!--<option value="1">LUMEN FOODS LIMITED</option>--></select>`);
      if (u.pathname === '/Data.aspx/FetchIpodetails') {
        const b = JSON.parse(body);
        expect(b).toMatchObject({ Company: '9057', SelectionType: 'PN' });
        if (b.PanNo === PAN)
          return json({ d: { Status: 'OK', APPLIED: '208', ALLOTED: 'NON-ALLOTTE', MatchCount: 1 } });
        return json({ d: { Status: 'NOTFOUND', MatchCount: 0 } });
      }
      return html('', 404);
    });
    const s = r.s();
    expect(
      (await ask(s, 'bigshare', { pan: PAN, applicationNo: null, company: 'Nexa Industries' })).answer,
    ).toEqual({
      kind: 'found',
      by: 'pan',
      applied: 208,
      allotted: 0,
    });
    expect(
      (await ask(s, 'bigshare', { pan: OTHER, applicationNo: null, company: 'Nexa Industries' })).answer.kind,
    ).toBe('not_found');
    // Lumen isn't offered any more: BSE is asked instead (and doesn't list it either)
    const lumen = await ask(s, 'bigshare', { pan: PAN, applicationNo: null, company: 'Lumen Foods' });
    expect(lumen.answer.kind).toBe('not_listed');
  });

  it('Maashitla: by company slug and PAN; 404 is no record', async () => {
    const r = fake((u) => {
      if (u.pathname === '/api/company-directory')
        return json({
          companies: [{ company_name: 'NEXA INDUSTRIES LIMITED', company_slug: 'nexa-industries-limited' }],
        });
      if (u.pathname === '/prod/check/nexa-industries-limited')
        return u.searchParams.get('pan') === PAN
          ? json({ name: 'A***', shares_applied: '1200', shares_allotted: '1200' })
          : json({ detail: 'not found' }, 404);
      return html('', 404);
    });
    const s = r.s();
    expect(
      (await ask(s, 'maashitla', { pan: PAN, applicationNo: null, company: 'Nexa Industries' })).answer,
    ).toEqual({
      kind: 'found',
      by: 'pan',
      applied: 1200,
      allotted: 1200,
    });
    expect(
      (await ask(s, 'maashitla', { pan: OTHER, applicationNo: null, company: 'Nexa Industries' })).answer
        .kind,
    ).toBe('not_found');
  });

  it('Skyline: pick the company, then the form with its CSRF token; the page’s words are read', async () => {
    const r = fake((u, _i, body) => {
      if (u.pathname === '/ipo.php')
        return html(
          '<select name="company"><option value="">Select Company</option><OPTION value="3418" >NEXA INDUSTRIES LIMITED</OPTION></select>',
        );
      if (u.pathname === '/display_application.php') {
        const b = new URLSearchParams(body);
        if (!b.get('action'))
          return html('<input type="hidden" name="csrf_token" id="csrf_token" value="t0k">');
        expect(b.get('csrf_token')).toBe('t0k');
        return b.get('pan') === PAN
          ? html(
              '<table><tr><td>Shares Applied</td><td>300</td></tr><tr><td>Shares Allotted</td><td>150</td></tr></table>',
            )
          : html('<p>No record found. We could not find any application matching the details entered.</p>');
      }
      return html('', 404);
    });
    const s = r.s();
    expect(
      (await ask(s, 'skyline', { pan: PAN, applicationNo: null, company: 'Nexa Industries' })).answer,
    ).toEqual({
      kind: 'found',
      by: 'pan',
      applied: 300,
      allotted: 150,
    });
    expect(
      (await ask(s, 'skyline', { pan: OTHER, applicationNo: null, company: 'Nexa Industries' })).answer.kind,
    ).toBe('not_found');
  });

  it('Purva: the answer comes back after a redirect, with the session’s cookie', async () => {
    const r = fake((u, init, body) => {
      if (u.pathname === '/investor-service/ipo-query' && init.method !== 'POST') {
        const msg = new Headers(init.headers).get('cookie')?.includes('messages=none')
          ? '<div class="notification">No record found. Please re-check your Application Number or PAN Number.</div>'
          : '';
        return html(
          `<input type="hidden" name="csrfmiddlewaretoken" value="csrf1"><select name="company_id" id="company_id" required>
          <option value="" selected disabled>Choose a company...</option><option value="95" >
            Nexa Industries Ltd
          </option></select>${msg}`,
          200,
          { 'set-cookie': 'csrftoken=c1; Path=/' },
        );
      }
      if (init.method === 'POST') {
        const b = new URLSearchParams(body);
        expect(b.get('csrfmiddlewaretoken')).toBe('csrf1');
        expect(b.get('company_id')).toBe('95');
        return new Response(null, {
          status: 302,
          headers: { location: '/investor-service/ipo-query', 'set-cookie': 'messages=none; Path=/' },
        });
      }
      return html('', 404);
    });
    const res = await ask(r.s(), 'purva', {
      pan: OTHER,
      applicationNo: null,
      company: 'NEXA INDUSTRIES LIMITED',
    });
    expect(res).toEqual({ source: 'purva', answer: { kind: 'not_found', by: 'pan' } });
  });

  it('BSE answers when the registrar can’t, for issues it lists', async () => {
    const r = fake((u) => {
      if (u.host === 'api.bseindia.com' && u.pathname.endsWith('/appli_check_ng/w'))
        return json({ table: [{ IM_ID: '5009', IPOName: 'Nexa Industries Limited' }] });
      if (u.pathname.endsWith('/GETIPOAPPLSTATUS_EQ_Live_ng/w'))
        return u.searchParams.get('panNo') === PAN
          ? json({ Table: [{ IsData: true, OE_QTY: '300', ARAD_ALLTDQTY: 150 }] })
          : json({ Table: [] });
      return html('', 503);
    });
    // Cameo has no adapter: BSE alone
    expect(await ask(r.s(), 'cameo', { pan: PAN, applicationNo: null, company: 'Nexa Industries' })).toEqual({
      source: 'bse',
      answer: { kind: 'found', by: 'pan', applied: 300, allotted: 150 },
    });
    // the registrar's page is down: BSE
    expect(
      (await ask(r.s(), 'bigshare', { pan: PAN, applicationNo: null, company: 'Nexa Industries' })).source,
    ).toBe('bse');
  });

  it('a page it can’t read (a captcha, a new layout) asks a person; errors never carry the PAN', async () => {
    const r = fake((u) => {
      if (u.pathname === '/ipo.php')
        return html('<select name="company"><option value="1">NEXA INDUSTRIES LIMITED</option></select>');
      if (u.pathname === '/display_application.php')
        return html('<img src="captcha.php"> Type the characters');
      if (u.host === 'api.bseindia.com') throw new Error(`fetch failed for ${u.toString()}`);
      return html('', 404);
    });
    const res = await ask(r.s(), 'skyline', { pan: PAN, applicationNo: null, company: 'Nexa Industries' });
    expect(res).toEqual({ source: 'skyline', answer: { kind: 'unreadable' } });
    expect(JSON.stringify(res)).not.toContain(PAN);
  });

  it('asks nothing without a PAN or an application number', async () => {
    const r = fake(() => html('', 500));
    await ask(r.s(), 'mufg', { pan: null, applicationNo: null, company: 'Nexa Industries' });
    expect(r.seen).toEqual([]);
  });
});
