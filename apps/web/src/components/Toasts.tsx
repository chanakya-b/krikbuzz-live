'use client';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useToasts } from '@/lib/ui';

const icons = { success: CircleCheck, error: CircleAlert, info: Info };
export function Toasts() {
  const { toasts, dismiss } = useToasts();
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 lg:bottom-6">
      {toasts.map((t) => {
        const Icon = icons[t.tone];
        return (
          <div key={t.id} className="pointer-events-auto flex w-full max-w-sm animate-arrive items-center gap-3 rounded-xl border border-line-strong bg-raised pl-4 text-sm shadow-lg">
            <Icon aria-hidden className={t.tone === 'error' ? 'size-5 shrink-0 text-live-ink' : 'size-5 shrink-0 text-accent-ink'} />
            <span className="flex-1 py-3">{t.text}</span>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="grid size-11 place-items-center text-muted hover:text-ink"><X className="size-4" /></button>
          </div>
        );
      })}
    </div>
  );
}
