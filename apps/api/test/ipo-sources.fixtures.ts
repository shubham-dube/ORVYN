/** Fake answers from NSE, SEBI, Investorgain, Yahoo and Google News (spec 0035 §8). All invented. */
export const fakeSources = {
  nseCurrent: [{ symbol: 'NEXA', series: 'EQ', companyName: 'Nexa Industries Limited' }],
  nseCategory: {
    dataList: [
      { srNo: 'Sr.No.', category: 'Category', noOfTotalMeant: 'No. of times' },
      { srNo: '1', category: 'Qualified Institutional Buyers(QIBs)', noOfTotalMeant: '12.5' },
      { srNo: '2', category: 'Non Institutional Investors', noOfTotalMeant: '20.25' },
      {
        srNo: '2.1',
        category: 'Non Institutional Investors(Bid amount of more than Ten Lakh Rupees)',
        noOfTotalMeant: '18',
      },
      {
        srNo: '2.2',
        category:
          'Non Institutional Investors(Bid amount of more than Two Lakh Rupees up to Ten Lakh Rupees)',
        noOfTotalMeant: '24.75',
      },
      { srNo: '3', category: 'Retail Individual Investors(RIIs)', noOfTotalMeant: '8.4' },
      { srNo: null, category: 'Total', noOfTotalMeant: '13.1' },
    ],
  },
  nseDetail: {
    issueInfo: {
      dataList: [
        { title: 'Symbol', value: 'NEXA' },
        { title: 'Name of the Registrar', value: 'Bigshare Services Private Limited' },
        {
          title: 'Red Herring Prospectus',
          value: 'https://nsearchives.nseindia.com/content/ipo/RHP_NEXA.zip',
        },
      ],
    },
  },
  sebi: `<table><tr role='row' class='odd'><td>Dec 16, 2026</td><td><a href="https://www.sebi.gov.in/filings/public-issues/dec-2026/nexa-industries-limited-rhp_1.html"  target="_blank" title="x" class="points"> Nexa Industries Limited - RHP <br><a href= 'https://www.sebi.gov.in/sebi_data/commondocs/dec-2026/Nexa AP_p.pdf' style=color:#000000> Nexa Industries Limited - Abridged Prospectus</a></a></tr></table>`,
  investorgain: (rows: unknown[]) =>
    `<html><script>self.__next_f.push([1,${JSON.stringify(`x:{"reportTableData":${JSON.stringify(rows)}}`)}])</script></html>`,
  yahoo: { chart: { result: [{ indicators: { quote: [{ close: [100, 101, 99, 100, 102, 103, 105] }] } }] } },
  rss: `<rss><channel><item><title>Nexa Industries IPO opens today</title><link>https://example.test/a</link><source url="x">Example News</source><pubDate>Mon, 21 Dec 2026 06:00:00 GMT</pubDate></item><item><title><![CDATA[Nexa IPO: what &amp; why]]></title><link>https://example.test/b</link><source>Other</source></item></channel></rss>`,
};
