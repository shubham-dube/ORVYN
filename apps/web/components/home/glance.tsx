'use client';

import type { HomeDash } from '@orvyn/contracts';
import Link from 'next/link';
import { useMemo } from 'react';
import { useVault } from '@/lib/vault';
import { vaultHealth } from '@/lib/vault-smart';
import { Ic, type IconName } from './icons';
import { span } from './words';

/** One line of small tiles that share the width, however many there are. */
export function Glance({ g, vault }: { g: HomeDash['glance']; vault: boolean }) {
  const { market: m, chats, doc, pc } = g;
  if (!m && !chats && !doc && !pc && !vault) return null;
  return (
    <section
      aria-label="At a glance"
      className="flex flex-wrap gap-3 max-md:grid max-md:grid-cols-2 max-md:gap-2.5"
    >
      {m ? (
        <Tile
          href="/ipo"
          icon="ipo"
          module="ipo"
          big={
            <>
              {m.name} {m.changePct >= 0 ? '▲' : '▼'} {Math.abs(m.changePct).toFixed(2)}%
            </>
          }
          small={Math.round(m.last).toLocaleString('en-IN')}
        />
      ) : null}
      {chats ? (
        <Tile
          href="/chat"
          icon="chat"
          module="chat"
          big={chats.unread ? `${chats.unread} unread` : 'Chat'}
          small={chats.unread ? chats.names.join(' · ') : 'all read'}
        />
      ) : null}
      {doc ? (
        <Tile
          href="/library"
          icon="library"
          module="library"
          big={doc.title}
          small={doc.days ? `expires in ${doc.days} ${doc.days === 1 ? 'day' : 'days'}` : 'expires today'}
        />
      ) : null}
      {vault ? <VaultTile /> : null}
      {pc ? (
        <Tile
          href="/day"
          icon="pc"
          module="devices"
          big={pc.awake ? 'PC awake' : 'PC asleep'}
          small={`${span(pc.focusMin)} focus`}
        />
      ) : null}
    </section>
  );
}

/** Worked out here, on this device, and only while the Vault is open here; it goes nowhere (spec 0038 §4). */
function VaultTile() {
  const { status, items } = useVault();
  const h = useMemo(
    () => (status === 'unlocked' ? vaultHealth(items.map((i) => i.payload)) : null),
    [status, items],
  );
  const [big, small] =
    status === 'none'
      ? ['Vault', 'not set up yet']
      : status !== 'unlocked'
        ? ['Vault', 'locked']
        : !h
          ? ['Vault', `${items.length} ${items.length === 1 ? 'item' : 'items'}`]
          : [
              `Vault ${h.score}`,
              h.reused
                ? `${h.reused} reused ${h.reused === 1 ? 'password' : 'passwords'}`
                : h.weak
                  ? `${h.weak} weak ${h.weak === 1 ? 'password' : 'passwords'}`
                  : 'all strong',
            ];
  return <Tile href="/vault" icon="vault" module="vault" big={big} small={small!} />;
}

function Tile({
  href,
  icon,
  module,
  big,
  small,
}: {
  href: string;
  icon: IconName;
  module: string;
  big: React.ReactNode;
  small: string;
}) {
  return (
    <Link
      href={href}
      className="hd-c flex flex-[1_1_170px] items-center gap-3 !rounded-[16px] px-3.5 py-3 transition-colors hover:border-orv-line-strong max-md:gap-2.5 max-md:px-3 max-md:last:odd:col-span-2"
    >
      <span className="hd-tile" data-module={module}>
        <Ic name={icon} />
      </span>
      <span className="min-w-0">
        <span className="hd-cut block font-semibold max-md:text-[13px]">{big}</span>
        <span className="hd-k hd-cut block">{small}</span>
      </span>
    </Link>
  );
}
