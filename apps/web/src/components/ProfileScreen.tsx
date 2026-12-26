'use client';
import type { MatchDto, SimulateInput } from '@krikbuzz/shared';
import { LogOut, Moon, Play, RotateCcw, Square, Sun, User } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { api, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { setTheme, toast, useTheme } from '@/lib/ui';
import { Button, buttonClass, Card, cx, Notice, Skeleton } from './ui';

export function ProfileScreen() {
  const { user, ready, logout } = useAuth();
  const theme = useTheme();
  return (
    <div className="mx-auto max-w-xl space-y-3 sm:space-y-4">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Profile and settings</h1>
      {!ready ? <Skeleton className="h-36" /> : !user ? (
        <Card><Notice icon={User} title="You’re not logged in" action={<Link href="/login?next=/profile" className={buttonClass()}>Log in</Link>}>Log in to predict overs and join the chat.</Notice></Card>
      ) : (
        <Card>
          <div className="flex items-center gap-4">
            <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-full bg-accent text-2xl font-bold text-on-accent">{user.name[0]!.toUpperCase()}</span>
            <div className="min-w-0"><p className="truncate text-lg font-semibold">{user.name}</p><p className="truncate text-[15px] text-muted">{user.email}</p><p className="text-sm text-muted">{user.role === 'admin' ? 'Match admin' : 'Fan'}</p></div>
          </div>
          <Button tone="secondary" className="mt-4 w-full" onClick={() => { logout(); toast('You’re logged out', 'success'); }}><LogOut className="size-4" aria-hidden />Log out</Button>
        </Card>
      )}
      <Card title="Appearance">
        <div role="group" aria-label="Theme" className="grid grid-cols-2 gap-2">
          {([['light', Sun, 'Light'], ['dark', Moon, 'Dark']] as const).map(([id, Icon, label]) => (
            <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)} className={cx('flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 font-medium', theme === id ? 'border-accent bg-raised' : 'border-line text-muted')}><Icon className="size-4" aria-hidden />{label}</button>
          ))}
        </div>
      </Card>
      {user?.role === 'admin' && <SimulationControls />}
    </div>
  );
}

function SimulationControls() {
  const [busy, setBusy] = useState<string | null>(null);
  async function run(label: string, body: Partial<SimulateInput>) {
    setBusy(label);
    try {
      const r = await api<{ match: MatchDto }>('/matches/demo/simulate', { method: 'POST', body });
      const s = r.match.score;
      toast(`${label} done. ${s.battingTeam} ${s.runs}/${s.wickets} (${s.overs})`, 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  }
  const action = (label: string, body: Partial<SimulateInput>, icon?: React.ReactNode) => (
    <Button key={label} tone="secondary" busy={busy === label} disabled={busy !== null} onClick={() => run(label, body)}>{busy !== label && icon}{label}</Button>
  );
  return (
    <Card title="Match simulation">
      <p className="mb-3 text-[15px] text-muted">Controls the live demo match for everyone watching. After a stop, play resumes by itself within 2 minutes.</p>
      <div className="grid grid-cols-2 gap-2">
        {action('Start', { action: 'start' }, <Play className="size-4" aria-hidden />)}
        {action('Stop', { action: 'stop' }, <Square className="size-4" aria-hidden />)}
        {action('Bowl a four', { action: 'ball', outcome: '4' })}
        {action('Bowl a six', { action: 'ball', outcome: '6' })}
        {action('Take a wicket', { action: 'ball', outcome: 'wicket' })}
        {action('New match', { action: 'reset' }, <RotateCcw className="size-4" aria-hidden />)}
      </div>
    </Card>
  );
}
