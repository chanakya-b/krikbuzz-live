'use client';
import type { BallDto, ChatDto, MatchDto, PredictionDto, SummaryDto } from '@krikbuzz/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, MessageCircle, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { api, errorText, isUnreachable } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { buttonClass, Card, Notice, Skeleton } from '../ui';
import { MessageList } from './Chat';
import { Commentary } from './Commentary';
import { Leaderboard } from './Leaderboard';
import { MatchLoading } from './notices';
import { Summary } from './Overview';
import { Row } from './Predictions';
import { Scoreboard } from './Scoreboard';
import { Scorecard } from './Scorecard';

/** The permanent record of a finished match. Nothing here can change, so there is no live connection. */
export function PastMatch({ id }: { id: string }) {
  const router = useRouter();
  const user = useAuth((s) => s.user?.id);
  const get = <T,>(path: string) => api<T>(`/matches/${id}${path}`);
  const match = useQuery({ queryKey: ['past', id], queryFn: () => get<{ match: MatchDto }>('').then((r) => r.match), retry: (n, e) => isUnreachable(e) && n < 20, retryDelay: 4000 });
  const over = match.data?.id === id;
  const balls = useQuery({ queryKey: ['past', id, 'balls'], enabled: over, queryFn: () => get<{ balls: BallDto[] }>('/balls').then((r) => r.balls) });
  const chat = useQuery({ queryKey: ['past', id, 'chat'], enabled: over, queryFn: () => get<{ messages: ChatDto[] }>('/chat').then((r) => r.messages) });
  const summaries = useQuery({ queryKey: ['past', id, 'summaries'], enabled: over, queryFn: () => get<{ summaries: SummaryDto[] }>('/summaries').then((r) => r.summaries) });
  const mine = useQuery({ queryKey: ['past', id, 'mine', user], enabled: over && !!user, queryFn: () => get<{ predictions: PredictionDto[] }>('/predictions/me').then((r) => r.predictions) });
  // Still being played: the live page is the right place.
  const live = !!match.data && !over;
  useEffect(() => { if (live) router.replace('/match/demo'); }, [live, router]);

  const back = <Link href="/match/demo" className={buttonClass()}>Open the live match</Link>;
  if (match.isError) return <Card><Notice icon={SearchX} title="Match not found" action={back}>{isUnreachable(match.error) ? errorText(match.error) : 'This match doesn’t exist or has been removed.'}</Notice></Card>;
  if (!match.data || live) return <MatchLoading />;
  const m = match.data;
  return (
    <div className="mx-auto max-w-5xl space-y-3 sm:space-y-4">
      <Link href="/match/demo" className="inline-flex min-h-11 items-center gap-2 text-[15px] font-semibold text-accent-ink"><ArrowLeft className="size-4" aria-hidden />Back to the live match</Link>
      <Scoreboard match={m} balls={balls.data ?? []} status="finished" />
      <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-2">
        <Scorecard match={m} />
        <div className="space-y-3 sm:space-y-4">
          {summaries.data?.map((s) => <Summary key={s.innings} summary={s} />)}
          <Leaderboard matchId={id} finished />
          {!!mine.data?.length && <Card title="Your predictions"><ul className="divide-y divide-line">{mine.data.map((p) => <Row key={p.id} p={p} />)}</ul></Card>}
          <Card title="Fan chat">
            {chat.isPending ? <Skeleton className="h-20" /> : chat.data?.length ? <MessageList messages={chat.data} /> : <Notice icon={MessageCircle} title="No messages">{chat.isError ? errorText(chat.error) : 'Nobody chatted during this match.'}</Notice>}
          </Card>
        </div>
      </div>
      {balls.isPending ? <Skeleton className="h-80" /> : !!balls.data?.length && <Commentary match={m} balls={balls.data} />}
    </div>
  );
}
