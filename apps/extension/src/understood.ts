import { parseTask, type Parsed, type Span, type SpanKind } from '@orvyn/today-parse';

/**
 * What quick add understood, as chips (spec 0026 §5/§7, 0012 A5). The same rules-only parser the server and the web
 * use; shown while typing so the person sees how it will be read. Display only: saving still goes through
 * `POST /today/parse`, so nothing here changes what is saved.
 */
export interface Chip {
  kind: SpanKind;
  label: string;
  /** the words it came from */
  text: string;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ICAL_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

const ordinal = (n: number) =>
  `${n}${['th', 'st', 'nd', 'rd'][n % 100 >= 11 && n % 100 <= 13 ? 0 : Math.min(n % 10, 4) % 4] ?? 'th'}`;

export function repeatLabel(rrule: string): string {
  const get = (k: string) => new RegExp(`${k}=([^;]+)`).exec(rrule)?.[1];
  const freq = get('FREQ');
  const n = Number(get('INTERVAL') ?? 1);
  const every = (unit: string) => (n > 1 ? `every ${n} ${unit}s` : `every ${unit}`);
  const byday = get('BYDAY');
  if (byday === 'MO,TU,WE,TH,FR') return 'every weekday';
  if (byday === 'SA,SU') return 'every weekend';
  if (byday)
    return `every ${byday
      .split(',')
      .map((d) => DAY_NAMES[ICAL_DAYS.indexOf(d)] ?? d)
      .join(', ')}`;
  const md = get('BYMONTHDAY');
  if (freq === 'MONTHLY' && md)
    return md === '-1' ? 'last day of every month' : `every month on the ${ordinal(+md)}`;
  if (freq === 'YEARLY' && get('BYMONTH') && md)
    return `every year on ${new Date(2000, +get('BYMONTH')! - 1, +md).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
  return every({ DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[freq ?? 'DAILY'] ?? 'day');
}

const dayLabel = (d: Date) =>
  d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** What a chip says: the meaning, not the words typed. */
export function chipLabel(span: Span, p: Parsed): string {
  switch (span.kind) {
    case 'date': {
      const d = p.dueAt ? new Date(p.dueAt) : p.dueDate ? new Date(`${p.dueDate}T00:00`) : null;
      return d ? dayLabel(d) : span.text;
    }
    case 'time':
      return p.dueAt
        ? new Date(p.dueAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
        : span.text;
    case 'repeat':
      return p.rrule ? repeatLabel(p.rrule) : span.text;
    case 'duration': {
      const m = p.durationMin ?? 0;
      return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
    }
    case 'priority':
      return ['No priority', 'Low', 'Medium', 'High'][p.priority] ?? span.text;
    case 'tag':
    case 'project':
      return span.text;
    case 'deadline':
      return p.deadline ? `by ${dayLabel(new Date(`${p.deadline}T12:00`))}` : span.text;
    case 'notes': {
      const n = p.notes ?? '';
      return n.length > 24 ? `${n.slice(0, 24)}…` : n;
    }
  }
}

/** The chips for what is typed, in the order the words appear. */
export function understood(
  text: string,
  now = new Date(),
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Chip[] {
  if (!text.trim()) return [];
  let p: Parsed;
  try {
    p = parseTask(text, { now, timeZone });
  } catch {
    return [];
  }
  return [...p.spans]
    .sort((a, b) => a.start - b.start)
    .map((s) => ({ kind: s.kind, label: chipLabel(s, p), text: s.text }));
}
