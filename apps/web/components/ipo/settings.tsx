'use client';

import { BellRing, IdCard, ListChecks, MessageCircle, Plus, Wallet } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { AddIssueSheet, IpoSettingsSheet } from '@/components/ipo';
import { type Source, SourceSheet } from '@/components/pool';
import { Sheet } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { Act, IconTile, Line } from './kit';
import { IdsSheet, TemplatesSheet } from './round-sheets';

type Open = 'desk' | 'pan' | 'sources' | 'messages' | 'add' | null;

/** Behind the settings button: what the desk shows and pings, my PAN, where money comes from, my messages. */
export function IpoSettingsMenu({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose(): void;
  onChanged?(): void;
}) {
  const router = useRouter();
  const [at, setAt] = useState<Open>(null);
  const [pan, setPan] = useState<string | null>(null);
  useEffect(() => {
    if (open)
      void api<{ pan: string | null }>('/ipo/pool/me/pan').then(
        (x) => setPan(x.pan),
        () => undefined,
      );
  }, [open, at]);
  const go = (x: Open) => () => {
    setAt(x);
    onClose();
  };
  const row = (icon: ReactNode, title: string, sub: string, run: () => void) => (
    <Line lead={<IconTile>{icon}</IconTile>} title={title} sub={sub} onClick={run} />
  );
  const back = () => setAt(null);
  return (
    <>
      <Sheet open={open} onClose={onClose} title="IPO settings">
        <div>
          {row(
            <BellRing size={17} />,
            'Desk and notifications',
            'What shows, what pings you, and when',
            go('desk'),
          )}
          {row(<IdCard size={17} />, 'My PAN', pan ?? 'Add it to check your own allotments', go('pan'))}
          {row(
            <Wallet size={17} />,
            'Where the money comes from',
            'You, family, a card, and what it costs',
            go('sources'),
          )}
          {row(
            <MessageCircle size={17} />,
            'WhatsApp messages',
            'Ask, apply, mandate, allotment, send back',
            go('messages'),
          )}
          {row(<Plus size={17} />, 'Add an IPO by hand', 'One the calendar doesn’t have', go('add'))}
          {row(<ListChecks size={17} />, 'All IPOs', 'SME, skipped, closed and listed', () => {
            onClose();
            router.push('/ipo/all');
          })}
        </div>
      </Sheet>
      <IpoSettingsSheet open={at === 'desk'} onClose={back} onSaved={onChanged} />
      {at === 'pan' ? (
        <IdsSheet a={null} partner={null} mine={pan} onClose={back} onSaved={() => onChanged?.()} />
      ) : null}
      {at === 'sources' ? <Sources onClose={back} /> : null}
      {at === 'messages' ? <TemplatesSheet onClose={back} /> : null}
      <AddIssueSheet open={at === 'add'} onClose={back} onAdded={() => onChanged?.()} />
    </>
  );
}

const KIND = { self: 'My own', family: 'Family', card: 'Credit card', other: 'Other' } as const;

function Sources({ onClose }: { onClose(): void }) {
  const [list, setList] = useState<Source[]>([]);
  const [edit, setEdit] = useState<Source | 'new' | null>(null);
  const load = () => void api<Source[]>('/ipo/pool/sources').then(setList, () => undefined);
  useEffect(load, []);
  if (edit)
    return <SourceSheet source={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={load} />;
  return (
    <Sheet
      open
      onClose={onClose}
      title="Where the money comes from"
      footer={
        <Act look="pri" size={40} onClick={() => setEdit('new')}>
          <Plus size={15} aria-hidden /> Add a source
        </Act>
      }
    >
      <div>
        {list.map((s) => (
          <Line
            key={s.id}
            lead={
              <IconTile tone="accent">
                <Wallet size={17} />
              </IconTile>
            }
            title={s.name}
            sub={`${KIND[s.kind]}${s.feePct ? ` · costs ${s.feePct}%` : ''}${s.repay ? ' · to be paid back' : ''}`}
            onClick={() => setEdit(s)}
          />
        ))}
      </div>
    </Sheet>
  );
}
