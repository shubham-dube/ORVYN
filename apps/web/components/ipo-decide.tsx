'use client';

import type {
  IpoCited,
  IpoEstimate,
  IpoGmpSources,
  IpoIssueView,
  IpoResearch,
  IpoWorth,
} from '@orvyn/contracts';
import { ExternalLink, FileText, Scale, Sparkles, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Badge, Glass, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';

/** Decide (spec 0035 §8): is it worth it, the estimate, where the GMP comes from, and the research card. */

const rs = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
const signedPct = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`;

export const WORTH_WORD: Record<IpoWorth['verdict'], string> = {
  all: 'Apply with all',
  ready: 'Apply with Ready only',
  skip: 'Skip',
};

export function WorthCard({ w }: { w: IpoWorth }) {
  const row = (k: string, a: string, b: string) => (
    <tr className="border-t border-orv-line">
      <td className="py-1.5 text-orv-text2">{k}</td>
      <td className="py-1.5 text-right tabular-nums">{a}</td>
      <td className="py-1.5 text-right tabular-nums">{b}</td>
    </tr>
  );
  return (
    <Glass level="pane" as="section" aria-label="Worth it" className="flex flex-col gap-2 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Scale size={17} className="text-orv-accent" />
        <h2 className="flex-1 text-[14px] font-semibold">Worth it?</h2>
        <Badge tone={w.verdict === 'skip' ? 'warning' : 'success'}>{WORTH_WORD[w.verdict]}</Badge>
      </div>
      <p className="text-[13.5px]">{w.why}</p>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-[12px] text-orv-text2">
            <th className="text-left font-normal" />
            <th className="text-right font-normal">All ({w.all.accounts})</th>
            <th className="text-right font-normal">Ready only ({w.ready.accounts})</th>
          </tr>
        </thead>
        <tbody>
          {row(
            'Expected allotments',
            w.all.expectedAllotments.toFixed(1),
            w.ready.expectedAllotments.toFixed(1),
          )}
          {row('Expected gain', rs(w.all.gain), rs(w.ready.gain))}
          {row('Card cash, shares, sale costs', rs(w.all.costs), rs(w.ready.costs))}
          {row('Expected profit', rs(w.all.profit), rs(w.ready.profit))}
        </tbody>
      </table>
      <p className="text-[12px] text-orv-text2">At the estimated listing; an estimate, not advice.</p>
    </Glass>
  );
}

export function EstimateCard({ e, price }: { e: IpoEstimate; price: number | null }) {
  return (
    <Glass level="pane" as="section" aria-label="Estimate" className="flex flex-col gap-2 p-5">
      <h2 className="text-[14px] font-semibold">Estimated listing</h2>
      <div className="flex items-baseline gap-3">
        <p
          className={cn(
            'text-[28px] font-semibold tabular-nums',
            e.gainPct >= 0 ? 'text-orv-success' : 'text-orv-danger',
          )}
        >
          {signedPct(e.gainPct)}
        </p>
        <p className="text-[14px] text-orv-text2">
          {signedPct(e.low)} to {signedPct(e.high)}
          {e.listingPrice && price ? ` · about ₹${e.listingPrice.toLocaleString('en-IN')}` : ''}
        </p>
      </div>
      <p className="text-[12.5px] text-orv-text2">
        {e.basis === 'fitted'
          ? `From GMP, QIB and retail demand and the Nifty’s last 5 days, fitted on ${e.n} past IPOs.`
          : `90% of the GMP for now: ORVYN fits its own model once it has 12 listed IPOs (${e.n} so far).`}
        {e.accuracy ? ` Last ${e.accuracy.n}: within ±${e.accuracy.within}% on average.` : ''}
      </p>
      <p className="text-[12px] text-orv-text2">
        GMP {e.inputs.gmpPct === null ? '—' : `${e.inputs.gmpPct}%`} · QIB {e.inputs.qib ?? '—'}× · retail{' '}
        {e.inputs.retail ?? '—'}× · Nifty 5 days{' '}
        {e.inputs.market5d === null ? '—' : signedPct(e.inputs.market5d)}
      </p>
    </Glass>
  );
}

export function GmpSourcesLine({ g }: { g: IpoGmpSources }) {
  return (
    <div className="flex flex-col gap-1 text-[12.5px]" aria-label="GMP sources">
      {g.sources.map((s) => (
        <span key={s.name} className="flex items-center gap-2 text-orv-text2">
          <span className="flex-1">
            {s.url ? (
              <a href={s.url} target="_blank" rel="noreferrer" className="hover:underline">
                {s.name}
              </a>
            ) : (
              s.name
            )}
          </span>
          <span className="tabular-nums text-orv-text">₹{s.gmp}</span>
          {s.at ? (
            <span>
              {new Date(s.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric' })}
            </span>
          ) : null}
        </span>
      ))}
      {g.sources.length > 1 ? (
        <span className={cn('flex items-center gap-1', g.disagree ? 'text-orv-warning' : 'text-orv-text2')}>
          {g.disagree ? <TriangleAlert size={12} /> : null}
          Median ₹{g.median}
          {g.disagree ? ': the sources disagree by more than 5% of the price' : ''}
        </span>
      ) : null}
    </div>
  );
}

function Cite({ c, r }: { c: IpoCited; r: IpoResearch }) {
  const s = r.sources.find((x) => x.n === c.src);
  return (
    <>
      {c.text}{' '}
      {s ? (
        <a
          href={s.url}
          target="_blank"
          rel="noreferrer"
          title={s.label}
          className="align-super text-[10.5px] text-orv-accent hover:underline"
        >
          [{s.n}]
        </a>
      ) : null}
    </>
  );
}

export function ResearchCard({ d, onDone }: { d: IpoIssueView; onDone(): void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const r = d.research ?? null;
  const run = async () => {
    setBusy(true);
    try {
      await api(`/ipo/issues/${d.id}/research`, { method: 'POST' });
      onDone();
    } catch (e) {
      toast({
        title:
          e instanceof ApiError && e.status !== 404 ? e.message : 'Couldn’t write it now. Try again later.',
        tone: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Glass level="pane" as="section" aria-label="Research" className="flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={17} className="text-orv-accent" />
        <h2 className="flex-1 text-[14px] font-semibold">Research</h2>
        {d.abridgedUrl ? (
          <a
            href={d.abridgedUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[13px] text-orv-accent hover:underline"
          >
            <FileText size={13} /> Abridged prospectus
          </a>
        ) : null}
        {d.rhpUrl ? (
          <a
            href={d.rhpUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[13px] text-orv-accent hover:underline"
          >
            RHP <ExternalLink size={12} />
          </a>
        ) : null}
      </div>
      {!r ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-[13px] text-orv-text2">
            {d.abridgedUrl
              ? 'ORVYN reads the prospectus and the news and writes a card, every line with its source.'
              : 'Comes once the offer document is filed with SEBI.'}
          </p>
          {d.abridgedUrl ? (
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void run()}>
              {busy ? 'Reading…' : 'Research it'}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 text-[13.5px]">
          {r.about ? (
            <p>
              <Cite c={r.about} r={r} />
            </p>
          ) : null}
          {r.financials.length ? (
            <table className="w-full text-[13px]" aria-label="Financials">
              <thead>
                <tr className="text-[12px] text-orv-text2">
                  <th className="text-left font-normal">Year</th>
                  <th className="text-right font-normal">Revenue</th>
                  <th className="text-right font-normal">Profit</th>
                </tr>
              </thead>
              <tbody>
                {r.financials.map((f) => (
                  <tr key={f.year} className="border-t border-orv-line">
                    <td className="py-1">{f.year}</td>
                    <td className="py-1 text-right tabular-nums">
                      {f.revenueCr === null ? '—' : `₹${f.revenueCr} cr`}
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {f.profitCr === null ? '—' : `₹${f.profitCr} cr`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {(
            [
              ['Valuation', r.valuation],
              ['The offer', r.offer],
              ['Anchors', r.anchors],
            ] as const
          ).map(([k, c]) =>
            c ? (
              <p key={k}>
                <span className="text-orv-text2">{k}: </span>
                <Cite c={c} r={r} />
              </p>
            ) : null,
          )}
          {r.risks.length ? (
            <div>
              <p className="text-orv-text2">Top risks</p>
              <ul className="ml-4 list-disc">
                {r.risks.map((c) => (
                  <li key={c.text}>
                    <Cite c={c} r={r} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <ol
            className="flex flex-col gap-0.5 border-t border-orv-line pt-2 text-[12px] text-orv-text2"
            aria-label="Sources"
          >
            {r.sources.map((s) => (
              <li key={s.n}>
                [{s.n}]{' '}
                <a href={s.url} target="_blank" rel="noreferrer" className="hover:underline">
                  {s.label}
                </a>
              </li>
            ))}
          </ol>
          <p className="text-[12px] text-orv-text2">
            Written by AI from these sources on {new Date(r.at).toLocaleDateString()}. To read, not advice.
          </p>
        </div>
      )}
    </Glass>
  );
}
