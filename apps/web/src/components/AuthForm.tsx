'use client';
import { loginSchema, signupSchema, type AuthResponse } from '@krikbuzz/shared';
import { Eye, EyeOff } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { toast } from '@/lib/ui';
import { Button, Card, cx, InlineError } from './ui';

/** Only paths on this site: a crafted link must not send people elsewhere after login. */
const safeNext = (v: string | null) => (v && /^\/(?![/\\])/.test(v) ? v : '/match/demo');

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const { user, ready, login } = useAuth();
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const signup = mode === 'signup';
  useEffect(() => { if (ready && user) router.replace(next); }, [ready, user, next, router]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const parsed = (signup ? signupSchema : loginSchema).safeParse(values);
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const i of parsed.error.issues) found[String(i.path[0])] ??= i.message;
      setFields(found);
      setError(null);
      form.querySelector<HTMLInputElement>(`[name="${Object.keys(found)[0]}"]`)?.focus();
      return;
    }
    setFields({});
    setError(null);
    setBusy(true);
    try {
      const r = await api<AuthResponse>(`/auth/${mode}`, { method: 'POST', body: parsed.data });
      login(r);
      toast(signup ? `Welcome, ${r.user.name}` : `Logged in as ${r.user.name}`, 'success');
    } catch (err) {
      if (err instanceof ApiError) setFields(err.fields);
      setError(errorText(err));
      setBusy(false);
    }
  }

  const field = (name: 'name' | 'email' | 'password', label: string, props: React.InputHTMLAttributes<HTMLInputElement>, hint?: string) => (
    <div>
      <label htmlFor={name} className="mb-1.5 block text-[15px] font-medium">{label}</label>
      <div className="relative">
        <input id={name} name={name} value={values[name]} onChange={(e) => { setValues({ ...values, [name]: e.target.value }); setFields({ ...fields, [name]: '' }); }}
          aria-invalid={!!fields[name]} aria-describedby={fields[name] ? `${name}-error` : hint ? `${name}-hint` : undefined}
          className={cx('h-12 w-full rounded-xl border bg-bg px-3.5 text-base', name === 'password' && 'pr-12', fields[name] ? 'border-live-ink' : 'border-line-strong')} {...props} />
        {name === 'password' && (
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-0.5 top-0.5 grid size-11 place-items-center rounded-lg text-muted hover:text-ink">
            {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
          </button>
        )}
      </div>
      {fields[name] ? <p id={`${name}-error`} className="mt-1.5 text-sm text-live-ink">{fields[name]}</p> : hint && <p id={`${name}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p>}
    </div>
  );

  return (
    <div className="mx-auto max-w-md pt-2 sm:pt-10">
      <Card>
        <h1 className="text-2xl font-bold tracking-tight">{signup ? 'Create your account' : 'Log in'}</h1>
        <p className="mt-1 text-[15px] text-muted">{signup ? 'Predict overs, climb the leaderboard and chat with fans.' : 'Pick up your predictions and chat where you left off.'}</p>
        <form onSubmit={submit} noValidate className="mt-5 space-y-4">
          {signup && field('name', 'Display name', { autoComplete: 'nickname', maxLength: 40 }, 'Shown in chat and on the leaderboard')}
          {field('email', 'Email', { type: 'email', autoComplete: 'email', inputMode: 'email', autoCapitalize: 'none' })}
          {field('password', 'Password', { type: show ? 'text' : 'password', autoComplete: signup ? 'new-password' : 'current-password' }, signup ? 'At least 8 characters' : undefined)}
          {error && <InlineError>{error}</InlineError>}
          <Button type="submit" busy={busy} className="min-h-12 w-full text-base">{signup ? 'Create account' : 'Log in'}</Button>
        </form>
        <p className="mt-4 text-center text-[15px] text-muted">
          {signup ? 'Already have an account?' : 'New here?'}{' '}
          <Link href={`${signup ? '/login' : '/signup'}?next=${encodeURIComponent(next)}`} className="inline-flex min-h-11 items-center font-semibold text-accent-ink">{signup ? 'Log in' : 'Create an account'}</Link>
        </p>
      </Card>
    </div>
  );
}
