'use client';

import { MODULE_KEYS, type ModuleKey } from '@orvyn/contracts';
import {
  Activity,
  ArrowDownToLine,
  BookOpen,
  Briefcase,
  CalendarCheck2,
  KeyRound,
  type LucideIcon,
  MessagesSquare,
  PenLine,
  Receipt,
  Sparkles,
  SquareTerminal,
  Sunrise,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTheme } from '@/components/theme-provider';
import { Avatar, Badge, Empty, Glass, Label, Segmented, Switch } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { CodeInput, Field, Input } from '@/components/ui/field';
import { CaptureButton, LoadingMark } from '@/components/ui/capture';
import { cn } from '@/lib/cn';
import { THEME_OPTIONS, type ThemePreference } from '@/lib/theme';

const MODULE_ICON: Record<ModuleKey, LucideIcon> = {
  today: CalendarCheck2,
  drop: ArrowDownToLine,
  money: Wallet,
  library: BookOpen,
  vault: KeyRound,
  assistant: Sparkles,
  brief: Sunrise,
  chat: MessagesSquare,
  split: Receipt,
  ipo: TrendingUp,
  jobs: Briefcase,
  activity: Activity,
  fill: PenLine,
  pc: SquareTerminal,
};

const TYPE = [
  ['display', 'text-display'],
  ['title', 'text-title'],
  ['title2', 'text-title2'],
  ['heading', 'text-heading'],
  ['body', 'text-body'],
  ['callout', 'text-callout'],
  ['caption', 'text-caption'],
] as const;

/** A labelled block of the gallery. */
function Section({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <Label>{title}</Label>
      <Glass className={className}>{children}</Glass>
    </section>
  );
}

/** Every primitive in every light, for design review and visual tests. Not linked from the app. */
export default function Gallery() {
  const { preference, setPreference } = useTheme();
  const [on, setOn] = useState(true);
  const [code, setCode] = useState('');
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title">Ink &amp; Paper</h1>
        <Segmented<ThemePreference>
          label="Appearance"
          value={preference}
          onChange={setPreference}
          options={THEME_OPTIONS}
        />
      </div>
      <section className="flex flex-col gap-2.5">
        <Label>Surfaces</Label>
        <div className="grid gap-4 md:grid-cols-3">
          {(['pane', 'float', 'halo'] as const).map((l) => (
            <Glass key={l} level={l} className="p-5">
              <p className="text-heading capitalize">{l}</p>
              <p className="mt-1 text-small text-orv-text2">
                Text on every surface stays readable in light and dark.
              </p>
            </Glass>
          ))}
        </div>
      </section>
      <Section title="Type · Geist" className="flex flex-col gap-3 p-5">
        {TYPE.map(([name, cls]) => (
          <div key={name} className="flex items-baseline gap-4">
            <span className="w-16 shrink-0 text-caption text-orv-text3">{name}</span>
            <span className={cn(cls, 'truncate')}>Plan the day, ₹1,840 due</span>
          </div>
        ))}
      </Section>
      <Section title="Buttons" className="flex flex-wrap items-center gap-3 p-5">
        <Button variant="primary">Primary</Button>
        <Button variant="ink">Ink</Button>
        <Button>Outline</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger">Danger</Button>
        <Button variant="primary" loading>
          Loading
        </Button>
        <Button disabled>Disabled</Button>
      </Section>
      <Section title="Fields" className="grid gap-4 p-5 md:grid-cols-2">
        <Field label="Input" hint="With a hint">
          {(id) => <Input id={id} placeholder="Type here" />}
        </Field>
        <Field label="Error" error="Something isn’t right">
          {(id) => <Input id={id} defaultValue="oops" />}
        </Field>
        <CodeInput value={code} onChange={setCode} />
        <Switch label="A switch" checked={on} onChange={setOn} />
      </Section>
      <Section title="Badges and avatars" className="flex flex-wrap items-center gap-3 p-5">
        <Badge>neutral</Badge>
        <Badge tone="accent">accent</Badge>
        <Badge tone="success">success</Badge>
        <Badge tone="warning">warning</Badge>
        <Badge tone="danger">danger</Badge>
        <Avatar name="Asha Rao" />
        <Avatar name="Dev" size={32} />
      </Section>
      <Section title="Place colours" className="grid gap-3 p-5 sm:grid-cols-3 lg:grid-cols-5">
        {MODULE_KEYS.map((k) => {
          const Icon = MODULE_ICON[k];
          return (
            <div
              key={k}
              data-module={k}
              className="flex items-center gap-2.5 rounded-orv-md bg-orv-fill p-2.5"
            >
              <span aria-hidden className="tile grid size-8 place-items-center text-orv-accent">
                <Icon size={16} />
              </span>
              <span className="text-callout font-medium capitalize">
                {k === 'ipo' || k === 'pc' ? k.toUpperCase() : k}
              </span>
            </div>
          );
        })}
      </Section>
      <div className="grid gap-6 md:grid-cols-2">
        <Section title="Capture and loading" className="flex items-center justify-around gap-6 p-8">
          <CaptureButton label="Capture" />
          <LoadingMark />
        </Section>
        <Section title="Loading rows" className="flex flex-col justify-center gap-2 p-8">
          <div className="skeleton h-4 w-2/3 rounded-orv-xs" />
          <div className="skeleton h-4 w-1/2 rounded-orv-xs" />
        </Section>
      </div>
      <Section title="Empty state">
        <Empty title="All quiet">Nothing needs you right now.</Empty>
      </Section>
    </main>
  );
}
