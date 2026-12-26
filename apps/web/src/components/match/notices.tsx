'use client';
import type { MatchDto, PastMatchDto } from '@krikbuzz/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, CloudOff, LoaderCircle, PartyPopper, Trophy } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from '@/lib/api';
import type { ConnectionStatus } from '@/lib/live';
import { Card, cx, Notice, Skeleton } from '../ui';

const useOnline = () => useSyncExternalStore(
  (l) => { addEventListener('online', l); addEventListener('offline', l); return () => { removeEventListener('online', l); removeEventListener('offline', l); }; },
  () => navigator.onLine, () => true,
);

/** First load. A sleeping server can take a minute to answer, so a long wait is explained. Loading continues by itself. */
export function MatchLoading() {
  const online = useOnline();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 3500); return () => clearTimeout(t); }, []);
  return (
    <div className="space-y-3" aria-busy="true">
      <div role="status">
        {!online ? <Card><Notice icon={CloudOff} title="You’re offline">The match will load as soon as your connection is back.</Notice></Card>
          : slow && <Card><Notice icon={Spinner} title="Waking up live match server">It rests when nobody is watching, and usually needs under a minute. The score will appear here by itself.</Notice></Card>}
      </div>
      <Skeleton className="h-64" /><Skeleton className="h-12" /><Skeleton className="h-80" />
    </div>
  );
}
const Spinner = ({ className }: { className?: string }) => <LoaderCircle className={cx(className, 'animate-spin')} aria-hidden />;

/** Shown over a match already on screen. There is nothing to press: reconnecting is automatic. */
export function ConnectionNotice({ status }: { status: ConnectionStatus }) {
  if (status !== 'reconnecting' && status !== 'recovering') return null;
  return (
    <p role="alert" className="mt-3 flex shrink-0 items-center gap-2.5 rounded-xl border border-line-strong bg-raised px-4 py-2.5 text-sm font-medium">
      <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
      {status === 'reconnecting' ? 'Connection lost — reconnecting' : 'Back online. Loading the balls you missed'}
    </p>
  );
}

const useHistory = (match: MatchDto) => useQuery({
  queryKey: ['history', match.cycle],
  queryFn: () => api<{ matches: PastMatchDto[] }>('/matches/demo/history').then((r) => r.matches),
  staleTime: Infinity,
});
const score = (m: PastMatchDto) => m.innings.map((i) => `${i.team} ${i.runs}/${i.wickets} (${i.overs})`).join(', ');

/** The result when a match ends, then the change of match, for the first two overs of the new one. */
export function MatchChange({ match }: { match: MatchDto }) {
  const last = useHistory(match).data?.[0];
  const first = match.state.cards[0]!;
  if (match.state.completed) {
    return (
      <Banner icon={Trophy} title={match.state.result ?? 'Match abandoned'}>Match {match.cycle} has finished. Match {match.cycle + 1} starts in a few seconds, with its own chat and leaderboard.</Banner>
    );
  }
  if (!last || last.number !== match.cycle - 1 || match.state.innings !== 1 || first.legalBalls >= 12) return null;
  return (
    <Banner icon={PartyPopper} title={`Match ${match.cycle} has started`} href={`/match/${last.id}`}>
      Match {last.number}: {last.result}. <span className="font-semibold text-accent-ink">See that match</span>
    </Banner>
  );
}
function Banner({ icon: Icon, title, href, children }: { icon: typeof Trophy; title: string; href?: string; children: React.ReactNode }) {
  const body = (
    <><Icon className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
      <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-sm text-muted">{children}</span></span>
      {href && <ChevronRight className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />}</>
  );
  const box = 'mb-3 flex animate-arrive items-start gap-3 rounded-2xl border border-accent-ink bg-surface px-4 py-3';
  return href ? <Link href={href} className={cx(box, 'hover:bg-raised')}>{body}</Link> : <div role="status" className={box}>{body}</div>;
}

export function PastMatches({ match }: { match: MatchDto }) {
  const list = useHistory(match).data?.slice(0, 5);
  if (!list?.length) return null;
  return (
    <Card title="Earlier matches">
      <ul className="-my-2 divide-y divide-line">
        {list.map((m) => (
          <li key={m.id}><Link href={`/match/${m.id}`} className="flex min-h-11 items-center gap-3 py-2.5 hover:text-accent-ink">
            <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium">Match {m.number}: {m.result}</span><span className="block text-[13px] tabular-nums text-muted">{score(m)}</span></span>
            <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
          </Link></li>
        ))}
      </ul>
    </Card>
  );
}
