import { CircleAlert, LoaderCircle } from 'lucide-react';
import type { ButtonHTMLAttributes, ComponentType, ReactNode } from 'react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

const base = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition-colors disabled:opacity-55';
const tones = {
  primary: 'bg-accent text-on-accent hover:brightness-110',
  secondary: 'border border-line bg-raised text-ink hover:border-line-strong',
  ghost: 'text-ink hover:bg-raised',
};
export const buttonClass = (tone: keyof typeof tones = 'primary', extra?: string) => cx(base, tones[tone], extra);

export function Button({ tone = 'primary', busy, className, children, disabled, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof tones; busy?: boolean }) {
  return (
    <button type="button" {...props} disabled={disabled || busy} aria-busy={busy || undefined} className={buttonClass(tone, className)}>
      {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('min-w-0 rounded-2xl border border-line bg-surface p-4 sm:p-5', className)}>
      {title && (
        <div className="mb-3 flex min-h-7 items-center justify-between gap-3">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          {action && <div className="-my-2 shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cx('animate-beat rounded-xl bg-raised', className)} />;

export function Notice({ icon: Icon, title, children, action }: { icon: ComponentType<{ className?: string }>; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Icon className="size-7 text-muted" aria-hidden />
      <p className="font-semibold">{title}</p>
      {children && <p className="max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
export const InlineError = ({ children, id }: { children: ReactNode; id?: string }) => (
  <p id={id} role="alert" className="flex items-start gap-2 text-sm text-live-ink">
    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{children}
  </p>
);
