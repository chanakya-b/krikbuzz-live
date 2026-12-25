'use client';
import { House, MessageCircle, Moon, RadioTower, Sparkles, Sun, Target, User } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useAuth } from '@/lib/auth';
import { setTheme } from '@/lib/ui';
import { buttonClass, cx } from './ui';

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="8" fill="var(--accent)" />
        <circle cx="16" cy="16" r="9.5" fill="var(--on-accent)" />
        <path d="M12.2 8.2c2.6 4.8 2.6 10.8 0 15.6M19.8 8.2c-2.6 4.8-2.6 10.8 0 15.6" fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="2.2 2.4" />
      </svg>
      <span className="text-[17px] font-extrabold tracking-tight">KRIKBUZZ <span className="font-medium text-accent-ink">LIVE</span></span>
    </span>
  );
}

export function ThemeToggle() {
  return (
    <button type="button" aria-label="Switch between light and dark theme" className="grid size-11 place-items-center rounded-xl text-muted hover:bg-raised hover:text-ink"
      onClick={() => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')}>
      <Sun className="hidden size-5 dark:block" aria-hidden />
      <Moon className="size-5 dark:hidden" aria-hidden />
    </button>
  );
}

export function Header() {
  const { user, ready } = useAuth();
  const path = usePathname();
  const link = (href: string, label: string, on: boolean) => (
    <Link href={href} aria-current={on ? 'page' : undefined} className={cx('flex min-h-11 items-center rounded-xl px-4 text-[15px] font-medium', on ? 'bg-raised text-ink' : 'text-muted hover:text-ink')}>{label}</Link>
  );
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:px-5">
        <Link href="/" aria-label="Krikbuzz Live home" className="flex min-h-11 items-center rounded-lg"><Logo /></Link>
        <nav aria-label="Main" className="ml-6 hidden gap-1 lg:flex">
          {link('/', 'Home', path === '/')}
          {link('/match/demo', 'Live match', path.startsWith('/match'))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          {!ready ? <span className="size-11" /> : user ? (
            <Link href="/profile" aria-label={`Profile, signed in as ${user.name}`} className="flex size-11 items-center justify-center rounded-xl hover:bg-raised">
              <span className="grid size-8 place-items-center rounded-full bg-accent text-sm font-bold text-on-accent">{user.name[0]!.toUpperCase()}</span>
            </Link>
          ) : (
            <Link href="/login" className={buttonClass('secondary', 'px-3.5')}><User className="hidden size-4 min-[375px]:block" aria-hidden />Log in</Link>
          )}
        </div>
      </div>
    </header>
  );
}

const items = [
  { href: '/', tab: null, label: 'Home', icon: House },
  { href: '/match/demo', tab: '', label: 'Match', icon: RadioTower },
  { href: '/match/demo?tab=predictions', tab: 'predictions', label: 'Predict', icon: Target },
  { href: '/match/demo?tab=chat', tab: 'chat', label: 'Chat', icon: MessageCircle },
  { href: '/match/demo?tab=ask', tab: 'ask', label: 'Ask', icon: Sparkles },
];
function BottomItems() {
  const path = usePathname();
  const tab = useSearchParams().get('tab') ?? '';
  const inMatch = path.startsWith('/match');
  const direct = items.some((i) => i.tab === tab);
  return items.map(({ href, tab: t, label, icon: Icon }) => {
    const on = t === null ? path === '/' : inMatch && (t === tab || (t === '' && !direct));
    return (
      <Link key={label} href={href} aria-current={on ? 'page' : undefined} className={cx('flex h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium', on ? 'text-accent-ink' : 'text-muted')}>
        <Icon className="size-5" aria-hidden />{label}
      </Link>
    );
  });
}
export function BottomNav() {
  return (
    <nav aria-label="Primary" className="bottom-nav fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-safe lg:hidden">
      <div className="mx-auto flex h-16 max-w-xl"><Suspense><BottomItems /></Suspense></div>
    </nav>
  );
}
