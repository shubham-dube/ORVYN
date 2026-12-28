import {
  ArrowDownToLine,
  BookOpen,
  CalendarCheck2,
  Check,
  Clock,
  Cloud,
  CloudLightning,
  CloudRain,
  GitPullRequest,
  KeyRound,
  type LucideIcon,
  Mail,
  MessagesSquare,
  Moon,
  ReceiptText,
  Shield,
  Sparkles,
  SquareTerminal,
  Sun,
  TrendingUp,
  UserRound,
  Wallet,
} from 'lucide-react';

/** The dashboard's icons are the app's: a place looks the same here as in the sidebar (spec 0038). */
const ICONS = {
  today: CalendarCheck2,
  mail: Mail,
  chat: MessagesSquare,
  spark: Sparkles,
  money: Wallet,
  ipo: TrendingUp,
  library: BookOpen,
  vault: KeyRound,
  pc: SquareTerminal,
  bill: ReceiptText,
  people: UserRound,
  shield: Shield,
  drop: ArrowDownToLine,
  code: GitPullRequest,
  clock: Clock,
  check: Check,
  moon: Moon,
  sun: Sun,
  cloud: Cloud,
  rain: CloudRain,
  storm: CloudLightning,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;

export function Ic({ name, size = 16, width = 2 }: { name: IconName; size?: number; width?: number }) {
  const Icon = ICONS[name];
  return <Icon size={size} strokeWidth={width} aria-hidden className="flex-none" />;
}

/** A weather code as one of four skies; at night a clear one is the moon. */
export const skyIcon = (code: number | null, night: boolean): IconName =>
  code === null || (code >= 2 && code <= 48)
    ? 'cloud'
    : code < 2
      ? night
        ? 'moon'
        : 'sun'
      : code >= 95
        ? 'storm'
        : 'rain';
