'use client';
import { currentCard, economy, formatOvers, strikeRate, type BallDto, type MatchDto, type SummaryDto } from '@krikbuzz/shared';
import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Card } from '../ui';
import { BallRow } from './parts';

export function Overview({ match, balls, summaries }: { match: MatchDto; balls: BallDto[]; summaries: SummaryDto[] }) {
  const card = currentCard(match.state);
  const bowler = card.bowling[card.bowler]!;
  const recent = balls.slice(-6).reverse();
  const overs = card.overs.slice(-5).reverse();
  return (
    <div className="grid gap-3 md:grid-cols-2 md:gap-4">
      <Card title="Latest balls" className="md:row-span-3" action={<Link href="?tab=commentary" scroll={false} className="flex min-h-11 items-center text-sm font-semibold text-accent-ink">All commentary</Link>}>
        {recent.length ? <ol className="-my-1 divide-y divide-line">{recent.map((b, i) => <BallRow key={b.seq} ball={b} latest={i === 0} />)}</ol>
          : <p className="py-4 text-sm text-muted">A new match is starting. The first ball is seconds away.</p>}
      </Card>
      {!match.state.completed && (
        <Card title="In the middle">
          <ul className="space-y-2.5">
            {[card.striker, card.nonStriker].map((idx, k) => {
              const b = card.batting[idx]!;
              return (
                <li key={b.name} className="flex items-baseline justify-between gap-3">
                  <span className={k === 0 ? 'font-semibold' : ''}>{b.name}{k === 0 && <span className="ml-1.5 text-[13px] font-medium text-accent-ink">on strike</span>}</span>
                  <span className="shrink-0 tabular-nums"><strong className="font-semibold">{b.runs}</strong> <span className="text-sm text-muted">({b.balls}) SR {strikeRate(b).toFixed(0)}</span></span>
                </li>
              );
            })}
            <li className="flex items-baseline justify-between gap-3 border-t border-line pt-2.5">
              <span>{bowler.name}<span className="ml-1.5 text-[13px] text-muted">bowling</span></span>
              <span className="shrink-0 tabular-nums"><strong className="font-semibold">{bowler.wickets}/{bowler.runs}</strong> <span className="text-sm text-muted">({formatOvers(bowler.legalBalls)}) Econ {economy(bowler).toFixed(1)}</span></span>
            </li>
          </ul>
        </Card>
      )}
      <Card title="Recent overs">
        {overs.length ? (
          <ul className="space-y-2">
            {overs.map((o) => (
              <li key={o.over} className="flex items-baseline gap-3 text-[15px]">
                <span className="w-14 shrink-0 text-muted">Over {o.over}</span>
                <span className="min-w-0 flex-1 truncate">{o.bowler}</span>
                <span className="tabular-nums"><strong className="font-semibold">{o.runs}</strong> {o.runs === 1 ? 'run' : 'runs'}{o.wickets > 0 && <span className="text-live-ink">, {o.wickets} wkt</span>}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">The first over of this innings is under way.</p>}
      </Card>
      {summaries[0] && <Summary match={match} summary={summaries[0]} />}
    </div>
  );
}

function Summary({ match, summary: s }: { match: MatchDto; summary: SummaryDto }) {
  const which = `${s.innings === 1 ? '1st' : '2nd'} innings${s.cycle === match.cycle ? '' : ', previous match'}`;
  return (
    <Card title="Innings summary" action={<span className="text-[13px] text-muted">{which}</span>}>
      <p className="text-[15px]">{s.overview}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px] text-muted">{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
      <p className="mt-3 flex items-center gap-1.5 text-[13px] text-muted">{s.source === 'ai' ? <><Sparkles className="size-3.5" aria-hidden />Written by AI from match data</> : 'Compiled from match data'}</p>
    </Card>
  );
}
