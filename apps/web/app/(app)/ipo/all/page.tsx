'use client';

import type { IpoIssueView } from '@orvyn/contracts';
import { useState } from 'react';
import { StarButton } from '@/components/ipo';
import {
  Card,
  Chip,
  CompanyTile,
  IpoFailed,
  IpoLoading,
  IpoPage,
  Line,
  Nothing,
  Pick,
  SubHead,
} from '@/components/ipo/kit';
import { useIpo } from '@/lib/ipo-data';
import { crore, moment, pct } from '@/lib/ipo-look';

type When = 'current' | 'closed' | 'listed';
type Show = 'mainboard' | 'sme' | 'all';

/** Every IPO: open and upcoming, awaiting listing, listed; SME too. */
export default function AllIposPage() {
  const [when, setWhen] = useState<When>('current');
  const [show, setShow] = useState<Show>('all');
  const { data, failed, load } = useIpo<{ issues: IpoIssueView[] }>(`/ipo/issues?when=${when}&type=${show}`);
  return (
    <IpoPage>
      <SubHead title="All IPOs" sub="Mainboard and SME">
        <Pick
          label="Mainboard or SME"
          value={show}
          onChange={setShow}
          options={[
            ['all', 'All'],
            ['mainboard', 'Mainboard'],
            ['sme', 'SME'],
          ]}
        />
      </SubHead>
      <div className="mb-4">
        <Pick
          label="Which IPOs"
          value={when}
          onChange={setWhen}
          options={[
            ['current', 'Open and upcoming'],
            ['closed', 'Awaiting listing'],
            ['listed', 'Listed'],
          ]}
        />
      </div>
      {failed ? <IpoFailed onRetry={() => void load()} /> : null}
      {!data && !failed ? <IpoLoading stats={false} of="minmax(0,1fr)" /> : null}
      {data ? (
        <Card label="IPOs">
          {data.issues.map((i) => {
            const m = moment(i);
            const g = i.status === 'listed' ? i.listingGainPct : (i.estimate?.gainPct ?? i.gmpPct);
            return (
              <Line
                key={i.id}
                href={`/ipo/${i.id}`}
                lead={<CompanyTile name={i.name} logo={i.logo} />}
                title={i.name}
                sub={[
                  i.type === 'sme' ? 'SME' : 'Mainboard',
                  i.issueSizeCr ? crore(i.issueSizeCr) : null,
                  i.priceMax ? `₹${i.priceMax}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                value={g === null ? '—' : pct(g)}
                tone={g === null ? 'dim' : g >= 0 ? 'good' : 'warn'}
                note={i.status === 'listed' ? 'listed' : 'estimate'}
              >
                <span className="hidden sm:block">
                  <Chip tone={m.tone}>{m.text}</Chip>
                </span>
                <StarButton issue={i} onChange={() => void load()} />
              </Line>
            );
          })}
          {!data.issues.length ? <Nothing>Nothing here right now.</Nothing> : null}
        </Card>
      ) : null}
    </IpoPage>
  );
}
