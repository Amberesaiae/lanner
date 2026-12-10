import { HugeiconsIcon } from '@hugeicons/react';
import {
  Add01Icon,
  AiMagicIcon,
  Alert02Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  Calendar03Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Copy01Icon,
  Home01Icon,
  Invoice03Icon,
  Key01Icon,
  Link04Icon,
  Mail01Icon,
  Notification03Icon,
  PauseIcon,
  Robot01Icon,
  Search01Icon,
  SecurityCheckIcon,
  Tick02Icon,
  Unlink04Icon,
  UserMultiple02Icon,
  Wallet01Icon,
} from '@hugeicons/core-free-icons';

const ICONS = {
  add: Add01Icon,
  spark: AiMagicIcon,
  warn: Alert02Icon,
  back: ArrowLeft01Icon,
  chev: ArrowRight01Icon,
  send: ArrowUpRight01Icon,
  calendar: Calendar03Icon,
  x: Cancel01Icon,
  receipts: CheckmarkCircle02Icon,
  clock: Clock01Icon,
  copy: Copy01Icon,
  home: Home01Icon,
  invoices: Invoice03Icon,
  key: Key01Icon,
  link: Link04Icon,
  mail: Mail01Icon,
  bell: Notification03Icon,
  pause: PauseIcon,
  agent: Robot01Icon,
  search: Search01Icon,
  shield: SecurityCheckIcon,
  tick: Tick02Icon,
  unlink: Unlink04Icon,
  people: UserMultiple02Icon,
  wallet: Wallet01Icon,
} as const;

export type IconName = keyof typeof ICONS;

/** Hugeicons stroke 1.5. Sizes: 24 default, 20 `s`, 16 `xs`, 13 `xxs`. */
export function Icon({ name, size = 24, className }: { name: IconName; size?: 24 | 20 | 16 | 13 | 12; className?: string }) {
  return <HugeiconsIcon icon={ICONS[name]} size={size} strokeWidth={1.5} className={`i ${className ?? ''}`} aria-hidden />;
}
