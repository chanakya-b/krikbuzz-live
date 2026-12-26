'use client';
import type { BallDto, CommentaryDto, MatchDto, TeamDto } from '@krikbuzz/shared';
import { formatOvers } from '@krikbuzz/shared';
import { Sparkles } from 'lucide-react';
import { describe, plural, surname, teamOf } from '@/lib/format';
import type { ConnectionStatus } from '@/lib/live';
import { cx } from '../ui';

export const Crest = ({ team, side, className }: { team: TeamDto; side: 'A' | 'B'; className?: string }) => (
  <span aria-hidden className={cx('grid size-10 shrink-0 place-items-center rounded-xl text-xs font-bold tracking-wide text-white', side === 'A' ? 'bg-side-a' : 'bg-side-b', className)}>{team.short}</span>
);

/** `finished` is for matches in the history, which have no connection. */
export type BadgeStatus = ConnectionStatus | 'finished';
const statusText: Record<BadgeStatus, string> = {
  live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting', recovering: 'Catching up', finished: 'Finished',
};
export function LiveBadge({ status, paused }: { status: BadgeStatus; paused?: boolean }) {
  const live = status === 'live' && !paused;
  return (
    <span role="status" className={cx('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-semibold', live ? 'border-live/50 text-live-ink' : 'border-line text-muted')}>
      <span aria-hidden className={cx('size-2 rounded-full', live ? 'animate-beat bg-live' : status === 'finished' ? 'bg-muted' : 'animate-beat bg-muted')} />
      {status === 'live' && paused ? 'Paused' : statusText[status]}
    </span>
  );
}

function chip(b: BallDto): { text: string; tone: string } {
  if (b.isWicket) return { text: 'W', tone: 'bg-wicket text-white' };
  if (b.extraType === 'wide') return { text: b.extras > 1 ? `${b.extras}wd` : 'wd', tone: 'bg-extra text-extra-ink' };
  if (b.extraType === 'no_ball') return { text: b.batterRuns ? `${b.totalRuns}nb` : 'nb', tone: 'bg-extra text-extra-ink' };
  if (b.extraType === 'bye') return { text: `${b.extras}b`, tone: 'bg-extra text-extra-ink' };
  if (b.extraType === 'leg_bye') return { text: `${b.extras}lb`, tone: 'bg-extra text-extra-ink' };
  if (b.batterRuns === 6) return { text: '6', tone: 'bg-six text-white' };
  if (b.batterRuns === 4) return { text: '4', tone: 'bg-four text-white' };
  if (b.batterRuns === 0) return { text: '•', tone: 'border border-line-strong text-muted' };
  return { text: String(b.batterRuns), tone: 'bg-raised border border-line text-ink' };
}
export function BallChip({ ball, large, fresh }: { ball: BallDto; large?: boolean; fresh?: boolean }) {
  const { text, tone } = chip(ball);
  return (
    <span role="img" aria-label={describe(ball)} title={describe(ball)} className={cx('grid shrink-0 place-items-center rounded-full font-bold tabular-nums', large ? 'size-10' : 'size-8', text.length > 2 ? 'text-[11px]' : 'text-sm', tone, fresh && 'animate-pop')}>{text}</span>
  );
}

export function CommentaryLine({ commentary }: { commentary: CommentaryDto | null }) {
  if (!commentary) return <p className="mt-1 text-sm text-muted">Commentary on its way</p>;
  const ai = commentary.source === 'ai';
  return (
    <p className="mt-1 animate-arrive text-[15px] leading-snug text-muted">
      <span title={ai ? 'Written by AI from this ball’s data' : 'Written from a template because an AI line was not ready'}
        className={cx('mr-1.5 inline-flex items-center gap-1 rounded-md px-1.5 align-[1px] text-xs font-semibold', ai ? 'bg-accent text-on-accent' : 'bg-raised text-muted')}>
        {ai && <Sparkles className="size-3" aria-hidden />}{ai ? 'AI' : 'Auto'}
      </span>
      {commentary.text}
    </p>
  );
}

export function BallRow({ ball, latest }: { ball: BallDto; latest?: boolean }) {
  return (
    <li className={cx('flex gap-3 py-3', latest && 'animate-arrive')}>
      <BallChip ball={ball} large fresh={latest} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold">{describe(ball)}</span>
          {latest && <span className="text-[13px] font-semibold text-accent-ink">Latest</span>}
          <span className="ml-auto text-sm tabular-nums text-muted">{ball.inningsRuns}/{ball.inningsWickets} ({formatOvers(ball.inningsLegalBalls)})</span>
        </p>
        <p className="text-[13px] text-muted">Over {ball.overNumber}, ball {ball.ballNumber}. {surname(ball.bowler)} to {surname(ball.batter)}</p>
        <CommentaryLine commentary={ball.commentary} />
      </div>
    </li>
  );
}

export function chaseText(match: MatchDto): string | null {
  const { state } = match;
  if (match.id === match.instanceId) return state.result ?? 'Match abandoned';
  if (state.completed) return `${state.result}. The next match starts in a moment.`;
  const card = state.cards[1];
  if (!card || card.target === null) return null;
  return `${teamOf(match, card).name} need ${plural(card.target - card.runs, 'run')} from ${plural(120 - card.legalBalls, 'ball')}`;
}
