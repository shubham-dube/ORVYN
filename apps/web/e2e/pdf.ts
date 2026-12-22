/** A small text PDF for tests: each cell drawn where it is asked, in Helvetica. Made-up statements only. */
export function makePdf(pages: { x: number; y: number; text: string }[][]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 4 + i * 2);
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pages.forEach((cells, i) => {
    const stream = cells.map((c) => `BT /F1 9 Tf 1 0 0 1 ${c.x} ${c.y} Tm (${esc(c.text)}) Tj ET`).join('\n');
    objs[pageIds[i]!] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i]! + 1} 0 R >>`;
    objs[pageIds[i]! + 1] =
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out, 'latin1');
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A bank statement: the bank, the account's last digits, opening, rows (date, narration, out, in, balance), closing. */
export function bankStatementPdf(
  bank: string,
  last4: string,
  rows: [string, string, string, string, string][],
  opening: string,
  closing: string,
): Buffer {
  const cells = [
    { x: 40, y: 800, text: bank },
    { x: 40, y: 785, text: `Account No: XXXXXXXX${last4}` },
    { x: 40, y: 770, text: `Opening Balance : ${opening}` },
    { x: 40, y: 740, text: 'Date' },
    { x: 110, y: 740, text: 'Narration' },
    { x: 330, y: 740, text: 'Withdrawal' },
    { x: 420, y: 740, text: 'Deposit' },
    { x: 500, y: 740, text: 'Balance' },
  ];
  const xs = [40, 110, 345, 425, 500];
  rows.forEach((r, i) => r.forEach((t, k) => t && cells.push({ x: xs[k]!, y: 720 - i * 18, text: t })));
  cells.push({ x: 40, y: 700 - rows.length * 18, text: `Closing Balance : ${closing}` });
  return makePdf([cells]);
}
