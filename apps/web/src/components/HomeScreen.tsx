'use client';
import type { MatchDto } from '@krikbuzz/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, MessageCircle, RadioTower, Sparkles, Target, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { api, errorText, isUnreachable } from '@/lib/api';
import { useLiveMatch } from '@/lib/live';
import { ConnectionNotice, MatchChange, MatchLoading } from './match/notices';
import { BallRow } from './match/parts';
import { Scoreboard } from './match/Scoreboard';
import { Button, buttonClass, Card, Notice } from './ui';

const JOIN = [
  { href: 'predictions', icon: Target, title: 'Predict the next over', text: 'Pick a run range before the over begins and earn up to 10 points.' },
  { href: 'chat', icon: MessageCircle, title: 'Join the fan chat', text: 'Talk through every ball with other supporters.' },
  { href: 'ask', icon: Sparkles, title: 'Ask the Match', text: 'Get answers about the score, players and chase from live data.' },
];

export function HomeScreen() {
  const q = useQuery({ queryKey: ['matches'], queryFn: () => api<{ matches: MatchDto[] }>('/matches').then((r) => r.matches),
    retry: (n, e) => isUnreachable(e) || n < 2, retryDelay: (n) => Math.min(8000, 1000 * 2 ** n), // a sleeping server needs patience
  });
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-3 text-2xl font-bold tracking-tight sm:mb-4 sm:text-3xl">Live cricket, ball by ball</h1>
      {q.isPending ? <MatchLoading />
        : q.isError && !q.data ? <Card><Notice icon={WifiOff} title="Matches didn’t load" action={<Button onClick={() => q.refetch()} busy={q.isFetching}>Try again</Button>}>{errorText(q.error)}</Notice></Card>
          : !q.data?.length ? <Card><Notice icon={RadioTower} title="No matches right now">Check back soon for the next live match.</Notice></Card>
            : q.data.map((m, i) => (i === 0 ? <LiveCard key={m.id} initial={m} /> : (
              <div key={m.id} className="mt-3"><Scoreboard match={m} balls={[]} status="live" headingLevel={2} /><Link href={`/match/${m.id}`} className={buttonClass('secondary', 'mt-3 w-full')}>Open match</Link></div>
            )))}
    </div>
  );
}

function LiveCard({ initial }: { initial: MatchDto }) {
  const live = useLiveMatch(initial.id);
  const match = live.match ?? initial;
  const last = live.balls.at(-1);
  return (
    <>
      <MatchChange match={match} />
      <Scoreboard match={match} balls={live.balls} status={live.status} headingLevel={2} />
      <ConnectionNotice status={live.status} />
      <Link href={`/match/${match.id}`} className={buttonClass('primary', 'mt-3 min-h-12 w-full text-base')}>Follow this match<ArrowRight className="size-5" aria-hidden /></Link>
      {last && <Card title="Last ball" className="mt-3 sm:mt-4"><ol className="-my-2"><BallRow key={last.seq} ball={last} latest /></ol></Card>}
      <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-surface sm:mt-4 md:grid md:grid-cols-3 md:divide-x md:divide-y-0">
        {JOIN.map(({ href, icon: Icon, title, text }) => (
          <li key={href}>
            <Link href={`/match/${match.id}?tab=${href}`} className="flex h-full items-start gap-3 rounded-2xl p-4 hover:bg-raised sm:p-5">
              <Icon className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
              <span><span className="block font-semibold">{title}</span><span className="mt-0.5 block text-sm text-muted">{text}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
