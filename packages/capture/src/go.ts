/**
 * Navigation commands the router recognises ("go to money", "open vault", or just "settings"). One list for every
 * surface, so the web bar, the phone sheet, the extension and Windows agree. `feature` = the entitlement it needs
 * (null = everyone).
 */
export interface GoCommand {
  id: string;
  label: string;
  /** the web path; the phone maps the id to its own screen */
  path: string;
  feature: string | null;
  /** lower-case words that name it */
  words: string[];
}

export const GO_COMMANDS: readonly GoCommand[] = [
  { id: 'home', label: 'Home', path: '/', feature: null, words: ['home', 'dashboard'] },
  { id: 'today', label: 'Today', path: '/today', feature: 'today', words: ['today', 'tasks', 'my day'] },
  {
    id: 'inbox',
    label: 'Inbox',
    path: '/today?view=inbox',
    feature: 'today',
    words: ['inbox', 'task inbox'],
  },
  { id: 'calendar', label: 'Calendar', path: '/day', feature: 'today', words: ['calendar', 'schedule'] },
  {
    id: 'money',
    label: 'Money',
    path: '/money',
    feature: 'money',
    words: ['money', 'payments', 'spends', 'expenses'],
  },
  {
    id: 'library',
    label: 'Library',
    path: '/library',
    feature: 'library',
    words: ['library', 'documents', 'docs', 'notes'],
  },
  { id: 'vault', label: 'Vault', path: '/vault', feature: 'vault', words: ['vault', 'passwords'] },
  { id: 'drop', label: 'Drop', path: '/drop', feature: 'drop', words: ['drop'] },
  {
    id: 'assistant',
    label: 'Assistant',
    path: '/assistant',
    feature: 'assistant',
    words: ['assistant', 'ai', 'chat with ai'],
  },
  { id: 'brief', label: 'Brief', path: '/brief', feature: 'brief', words: ['brief', 'briefing'] },
  { id: 'mail', label: 'Mail', path: '/mail', feature: null, words: ['mail', 'email'] },
  { id: 'chat', label: 'Chat', path: '/chat', feature: 'chat', words: ['chat', 'messages'] },
  { id: 'split', label: 'Split', path: '/split', feature: 'split', words: ['split', 'splits'] },
  { id: 'settings', label: 'Settings', path: '/settings', feature: null, words: ['settings', 'preferences'] },
];

const GO_PREFIX = /^(?:go\s+to|goto|open|show|switch\s+to|take\s+me\s+to)\s+(?:my\s+|the\s+)?(.+?)[.!]?$/i;

/**
 * The command the words name, or null. A bare word counts only when it is exactly a command word ("money"), so
 * "money for rent" is never navigation. With a prefix ("open …") the rest must name one.
 */
export function matchGo(text: string, has: (feature: string | null) => boolean): GoCommand | null {
  const t = text.trim().toLowerCase();
  const prefixed = GO_PREFIX.exec(t)?.[1]?.trim();
  const target = prefixed ?? t;
  const hit = GO_COMMANDS.find((c) => c.words.includes(target) && has(c.feature));
  return hit ?? null;
}
