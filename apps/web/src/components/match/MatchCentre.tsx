'use client';
import { SearchX, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { retryConnection, useLiveMatch } from '@/lib/live';
import { useMedia } from '@/lib/ui';
import { Button, buttonClass, Card, cx, Notice, Skeleton } from '../ui';
import { Ask } from './Ask';
import { Chat } from './Chat';
import { Commentary } from './Commentary';
import { Leaderboard } from './Leaderboard';
import { Overview } from './Overview';
import { Predictions } from './Predictions';
import { Scoreboard, ScoreStrip } from './Scoreboard';
import { Scorecard } from './Scorecard';

const TABS = [['', 'Overview'], ['scorecard', 'Scorecard'], ['commentary', 'Commentary'], ['predictions', 'Predictions'], ['leaderboard', 'Leaderboard'], ['chat', 'Fan chat'], ['ask', 'Ask the Match']] as const;

/** A sleeping server can take a minute to answer, so explain a long wait. */
export function SlowHint() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 5000); return () => clearTimeout(t); }, []);
  return <p role="status" className="min-h-6 text-center text-sm text-muted">{slow && 'The server is waking up. This can take about a minute.'}</p>;
}

export function MatchCentre({ matchId }: { matchId: string }) {
  const requested = useSearchParams().get('tab') ?? '';
  const tab = TABS.some(([id]) => id === requested) ? requested : '';
  const live = useLiveMatch(matchId);
  const wide = useMedia('(min-width: 1024px)');
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = nav.current;
    const on = strip?.querySelector<HTMLElement>('[aria-current]');
    if (strip && on) strip.scrollTo({ left: on.offsetLeft - (strip.clientWidth - on.clientWidth) / 2 });
  }, [tab, !!live.match]);

  if (!live.match || live.match.id !== matchId) {
    if (live.error === 'Match not found.') {
      return <Card><Notice icon={SearchX} title="Match not found" action={<Link href="/match/demo" className={buttonClass()}>Open the live match</Link>}>This match doesn’t exist or has been removed.</Notice></Card>;
    }
    if (live.error) return <Card><Notice icon={WifiOff} title="The match didn’t load" action={<Button onClick={retryConnection}>Try again</Button>}>{live.error}</Notice></Card>;
    return <div className="space-y-3" aria-busy="true"><Skeleton className="h-64" /><Skeleton className="h-12" /><Skeleton className="h-80" /><SlowHint /></div>;
  }
  const { match, balls, summaries, status } = live;
  const strip = !wide && (tab === 'chat' || tab === 'ask');
  // On phones and tablets the chat fills exactly the space between header and bottom bar, so its message box is always in view.
  const fill = !wide && tab === 'chat';
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-5 xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className={cx('min-w-0', fill && 'flex h-[calc(100dvh-3.5rem-var(--nav)-1.5rem)] min-h-[19rem] flex-col sm:h-[calc(100dvh-3.5rem-var(--nav)-2rem)]')}>
        {strip ? <ScoreStrip match={match} status={status} /> : <Scoreboard match={match} balls={balls} status={status} />}
        {status === 'disconnected' && (
          <div role="alert" className="mt-3 flex items-center gap-3 rounded-xl border border-line-strong bg-raised py-1 pl-4 pr-1 text-sm">
            <WifiOff className="size-4 shrink-0" aria-hidden /><span className="flex-1">You’re offline. Missed balls will load when you reconnect.</span>
            <Button tone="ghost" className="text-accent-ink" onClick={retryConnection}>Retry</Button>
          </div>
        )}
        <nav ref={nav} aria-label="Match sections" className="no-scrollbar sticky top-14 z-20 -mx-3 mt-1 flex shrink-0 overflow-x-auto border-b border-line bg-bg px-3 sm:-mx-5 sm:px-5 lg:mx-0 lg:px-0">
          {TABS.map(([id, label]) => (
            <Link key={id} href={id ? `?tab=${id}` : `/match/${matchId}`} scroll={false} replace aria-current={id === tab ? 'page' : undefined}
              className={cx('flex min-h-12 shrink-0 items-center border-b-[3px] px-3 text-[15px] font-medium transition-colors', id === tab ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink')}>{label}</Link>
          ))}
        </nav>
        <div className={cx('mt-3 sm:mt-4', fill && 'min-h-0 flex-1')}>
          {tab === '' && <Overview match={match} balls={balls} summaries={summaries} />}
          {tab === 'scorecard' && <Scorecard match={match} />}
          {tab === 'commentary' && <Commentary match={match} balls={balls} />}
          {tab === 'predictions' && <Predictions match={match} />}
          {tab === 'leaderboard' && <Leaderboard matchId={matchId} />}
          {tab === 'chat' && <Chat matchId={matchId} />}
          {tab === 'ask' && <Ask matchId={matchId} />}
        </div>
      </div>
      {wide && (
        <aside aria-label="Take part" className="space-y-4">
          {tab === 'predictions' ? <Leaderboard matchId={matchId} /> : <Predictions match={match} compact />}
          {tab !== 'chat' && <Chat matchId={matchId} compact />}
        </aside>
      )}
    </div>
  );
}
