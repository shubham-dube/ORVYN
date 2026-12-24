import type { BookImportPreview, BookOutcome, BookQuery } from '@orvyn/contracts';
import { API_URL, ApiError, getAccessToken, refreshSession } from '@/lib/api';

/** The Book (spec 0035 §10, ADR-0029): words, filters, and the file round trips. */

export const OUTCOME_WORD: Record<BookOutcome, string> = {
  waiting: 'Waiting',
  allotted: 'Allotted',
  not_allotted: 'Not allotted',
  sold: 'Sold',
  settled: 'Settled',
};

/** The filters as a query string, leaving out what isn't set. */
export function bookQuery(q: BookQuery): string {
  const p = new URLSearchParams();
  if (q.year) p.set('year', String(q.year));
  if (q.person) p.set('person', q.person);
  if (q.outcome) p.set('outcome', q.outcome);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** One line on what Confirm will do. */
export function importLine(p: Pick<BookImportPreview, 'counts'>): string {
  const c = p.counts;
  const parts = [
    `${c.add} to add`,
    c.same ? `${c.same} already in the Book` : '',
    c.skip ? `${c.skip} skipped` : '',
  ].filter(Boolean);
  const extra = [
    c.newPeople ? `${c.newPeople} new ${c.newPeople === 1 ? 'person' : 'people'} (added as Quiet)` : '',
    c.newIpos ? `${c.newIpos} IPO${c.newIpos === 1 ? '' : 's'} only you will see` : '',
  ].filter(Boolean);
  return `${parts.join(' · ')}${extra.length ? `. New: ${extra.join(', ')}.` : '.'}`;
}

async function withAuth(send: () => Promise<Response>) {
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  return res;
}
const auth = (): Record<string, string> => {
  const t = getAccessToken();
  return t ? { authorization: `Bearer ${t}` } : {};
};

/** A sheet's bytes, as they are: the answer is a preview, nothing saved yet. */
export async function sendSheet(file: File): Promise<BookImportPreview> {
  const res = await withAuth(() =>
    fetch(`${API_URL}/ipo/book/imports`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
        ...auth(),
      },
      body: file,
    }),
  );
  const data = (await res.json().catch(() => null)) as
    (BookImportPreview & { error?: { code?: string; message?: string } }) | null;
  if (!res.ok)
    throw new ApiError(
      res.status,
      data?.error?.code ?? 'error',
      data?.error?.message ?? 'The sheet couldn’t be read.',
    );
  return data!;
}

/** The Book as an Excel file, saved by the browser. */
export async function downloadBook(q: BookQuery): Promise<void> {
  const res = await withAuth(() =>
    fetch(`${API_URL}/ipo/book/export${bookQuery(q)}`, { credentials: 'include', headers: auth() }),
  );
  if (!res.ok) throw new ApiError(res.status, 'error', 'The export didn’t work. Try again.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `orvyn-ipo-book${q.year ? `-${q.year}` : ''}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
