'use client';
import { SearchX, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useLiveMatch } from '@/lib/live';
import { useMedia } from '@/lib/ui';
import { buttonClass, Card, cx, Notice } from '../ui';
import { Ask } from './Ask';
import { Chat } from './Chat';
import { Commentary } from './Commentary';
import { Leaderboard } from './Leaderboard';
import { ConnectionNotice, MatchChange, MatchLoading } from './notices';
import { Overview } from './Overview';
import { Predictions } from './Predictions';
import { Scoreboard, ScoreStrip } from './Scoreboard';
import { Scorecard } from './Scorecard';

const TABS = [['', 'Overview'], ['scorecard', 'Scorecard'], ['commentary', 'Commentary'], ['predictions', 'Predictions'], ['leaderboard', 'Leaderboard'], ['chat', 'Fan chat'], ['ask', 'Ask the Match']] as const;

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
    if (live.error) return <Card><Notice icon={WifiOff} title="The match didn’t load">{live.error} Trying again automatically.</Notice></Card>;
    return <MatchLoading />;
  }
  const { match, balls, status } = live;
  const summaries = live.summaries.filter((s) => s.cycle === match.cycle);
  const strip = !wide && (tab === 'chat' || tab === 'ask');
  // On phones and tablets the chat fills exactly the space between header and bottom bar, so its message box is always in view.
  const fill = !wide && tab === 'chat';
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-5 xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className={cx('min-w-0', fill && 'flex h-[calc(100dvh-3.5rem-var(--nav)-1.5rem)] min-h-[19rem] flex-col sm:h-[calc(100dvh-3.5rem-var(--nav)-2rem)]')}>
        {!strip && <MatchChange match={match} />}
        {strip ? <ScoreStrip match={match} status={status} /> : <Scoreboard match={match} balls={balls} status={status} />}
        <ConnectionNotice status={status} />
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
          {tab === 'leaderboard' && <Leaderboard matchId={match.instanceId} />}
          {tab === 'chat' && <Chat match={match} />}
          {tab === 'ask' && <Ask key={match.instanceId} matchId={match.instanceId} />}
        </div>
      </div>
      {wide && (
        <aside aria-label="Take part" className="space-y-4">
          {tab === 'predictions' ? <Leaderboard matchId={match.instanceId} /> : <Predictions match={match} compact />}
          {tab !== 'chat' && <Chat match={match} compact />}
        </aside>
      )}
    </div>
  );
}
