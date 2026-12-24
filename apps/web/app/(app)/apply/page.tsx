'use client';

import type { ApplyHome } from '@orvyn/contracts';
import { Pause, Play, ShieldCheck } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { ApplyAnswers } from '@/components/apply/answers';
import { ApplyApplications } from '@/components/apply/home';
import { type ApplyTabKey, MODES, TABS, useAct, useLive } from '@/components/apply/kit';
import { ApplyNumbersTab } from '@/components/apply/numbers';
import { ApplySettingsTab } from '@/components/apply/settings';
import { Empty, Segmented, SkeletonRows } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

/** Apply (spec 0036): job links in, applications filled in my own Chrome, sent by me or by my rules. */
export default function ApplyPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={5} />}>
      <Apply />
    </Suspense>
  );
}

function Apply() {
  const router = useRouter();
  const asked = useSearchParams().get('tab');
  const tab: ApplyTabKey = TABS.find((t) => t.value === asked)?.value ?? 'home';
  const live = useLive<ApplyHome>('/apply');
  const { busy, act } = useAct();
  const mode = live.data?.mode;
  const go = (t: string) => router.replace(t === 'home' ? '/apply' : `/apply?tab=${t}`, { scroll: false });
  return (
    <div data-module="jobs" className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-2 text-title">Apply</h1>
        <Segmented label="Part of Apply" value={tab} options={[...TABS]} onChange={go} />
        {mode ? (
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" onClick={() => go('settings')}>
              <ShieldCheck size={15} aria-hidden />
              Mode: {MODES[mode]}
            </Button>
            <Button
              size="sm"
              loading={busy === 'pause'}
              onClick={() =>
                void act('pause', async () => {
                  await api('/apply/settings', {
                    method: 'PUT',
                    body: { mode: mode === 'paused' ? 'review' : 'paused' },
                  });
                  await live.load();
                })
              }
            >
              {mode === 'paused' ? <Play size={15} aria-hidden /> : <Pause size={15} aria-hidden />}
              {mode === 'paused' ? 'Go on, in Review' : 'Pause'}
            </Button>
          </div>
        ) : null}
      </header>
      {tab === 'answers' ? (
        <ApplyAnswers />
      ) : tab === 'numbers' ? (
        <ApplyNumbersTab />
      ) : tab === 'settings' ? (
        <ApplySettingsTab onSaved={live.load} />
      ) : live.data ? (
        <ApplyApplications h={live.data} reload={live.load} />
      ) : live.error ? (
        <Empty
          title="Apply can’t be opened just now"
          action={<Button onClick={() => void live.load()}>Try again</Button>}
        >
          {live.error}
        </Empty>
      ) : (
        <SkeletonRows rows={5} />
      )}
    </div>
  );
}
