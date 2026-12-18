import { wallIn } from '@orvyn/today-parse';

/** One example to tap in an empty Capture sheet or Assistant (spec 0028 §B5, §G): the same list everywhere. */
export interface CaptureSuggestion {
  /** what lands in the field */
  text: string;
  /** the kind the router reads it as (for an icon) */
  kind: 'task' | 'expense' | 'event' | 'note' | 'ask';
  /** the feature it needs (hidden without it) */
  feature: string;
}

const MORNING: CaptureSuggestion[] = [
  { text: 'What’s on today?', kind: 'ask', feature: 'assistant' },
  { text: 'Call the bank at 11', kind: 'task', feature: 'today' },
  { text: 'Paid 120 for chai and breakfast', kind: 'expense', feature: 'money' },
  { text: 'Standup 10am for 15m', kind: 'event', feature: 'today' },
];
const AFTERNOON: CaptureSuggestion[] = [
  { text: 'Spent 240 on lunch', kind: 'expense', feature: 'money' },
  { text: 'Review the report by friday', kind: 'task', feature: 'today' },
  { text: 'Meeting with Priya tomorrow 3pm', kind: 'event', feature: 'today' },
  { text: 'How much did I spend this week?', kind: 'ask', feature: 'assistant' },
];
const EVENING: CaptureSuggestion[] = [
  { text: 'Dinner 650 at the cafe', kind: 'expense', feature: 'money' },
  { text: 'Pay electricity bill tomorrow', kind: 'task', feature: 'today' },
  { text: 'Note: ideas for the weekend trip', kind: 'note', feature: 'library' },
  { text: 'What’s due tomorrow?', kind: 'ask', feature: 'assistant' },
];
const NIGHT: CaptureSuggestion[] = [
  { text: 'Gym 7am tomorrow', kind: 'task', feature: 'today' },
  { text: 'Note: something to remember', kind: 'note', feature: 'library' },
  { text: 'What’s on tomorrow?', kind: 'ask', feature: 'assistant' },
  { text: 'Uber 180', kind: 'expense', feature: 'money' },
];

/**
 * Suggestions for the time of day in the person's zone: morning (5–12), afternoon (12–17), evening (17–22), night.
 * Pass `features` to keep only what the person has.
 */
export function CAPTURE_SUGGESTIONS(
  now: Date,
  timeZone = 'Asia/Kolkata',
  features?: readonly string[],
): CaptureSuggestion[] {
  const h = wallIn(now, timeZone).h;
  const list =
    h >= 5 && h < 12 ? MORNING : h < 17 && h >= 12 ? AFTERNOON : h >= 17 && h < 22 ? EVENING : NIGHT;
  return features ? list.filter((s) => features.includes(s.feature)) : [...list];
}
