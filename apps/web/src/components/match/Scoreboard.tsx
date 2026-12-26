'use client';
import { currentCard, formatOvers, type BallDto, type MatchDto } from '@krikbuzz/shared';
import { MapPin } from 'lucide-react';
import { teamOf } from '@/lib/format';
import { BallChip, chaseText, Crest, LiveBadge, type BadgeStatus } from './parts';

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline gap-1.5 sm:block"><dt className="text-[13px] text-muted">{label}</dt><dd className="font-semibold tabular-nums sm:text-lg">{value}</dd></div>
);

/** Deliveries of the over in progress, or of the one just finished until the next begins. */
export function overInView(match: MatchDto, balls: BallDto[]) {
  const last = balls.at(-1);
  if (!last || last.cycle !== match.cycle) return null;
  return { over: last.overNumber, balls: balls.filter((b) => b.innings === last.innings && b.overNumber === last.overNumber) };
}

export function Scoreboard({ match, balls, status, headingLevel = 1 }: { match: MatchDto; balls: BallDto[]; status: BadgeStatus; headingLevel?: 1 | 2 }) {
  const { state, score } = match;
  const card = currentCard(state);
  const team = teamOf(match, card);
  const other = card.battingSide === 'A' ? match.teams.B : match.teams.A;
  const first = state.cards[0]!;
  const over = overInView(match, balls);
  const chase = chaseText(match);
  const Heading = `h${headingLevel}` as 'h1' | 'h2';

  return (
    <section aria-label="Score" className="rounded-2xl border border-line bg-surface">
      <div className="flex items-start justify-between gap-3 px-4 pt-3.5 sm:px-6 sm:pt-5">
        <div className="min-w-0">
          <Heading className="text-[15px] font-semibold leading-snug sm:text-lg">{match.teamA} v {match.teamB}</Heading>
          <p className="mt-0.5 flex items-start gap-1 text-[13px] text-muted"><MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />Match {match.cycle}, {match.format}, {match.venue}</p>
        </div>
        <LiveBadge status={status} paused={match.simulator === 'stopped'} />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-4 pb-4 pt-4 sm:px-6">
        <div className="flex items-center gap-3 sm:gap-4">
          <Crest team={team} side={card.battingSide} className="sm:size-14 sm:text-sm" />
          <div>
            <p className="text-sm text-muted">{team.short} batting, {state.innings === 1 ? '1st' : '2nd'} innings</p>
            <p className="flex items-baseline gap-2.5 tabular-nums leading-none">
              <span key={`${score.runs}/${score.wickets}`} className="animate-pop text-[52px] font-extrabold tracking-tight sm:text-7xl">{score.runs}/{score.wickets}</span>
              <span className="text-lg font-medium text-muted sm:text-2xl">{score.overs}<span className="sr-only"> overs</span><span aria-hidden> ov</span></span>
            </p>
          </div>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 sm:gap-8">
          <Stat label="Run rate" value={score.runRate.toFixed(2)} />
          {score.requiredRunRate !== null && <Stat label="Required" value={score.requiredRunRate.toFixed(2)} />}
          {score.target !== null && <Stat label="Target" value={String(score.target)} />}
        </dl>
      </div>

      <div className="border-t border-line px-4 py-3 sm:px-6">
        <p className="text-sm font-medium">
          {chase ?? `${other.name} to bat next`}
          {state.innings === 2 && <span className="font-normal text-muted">. {teamOf(match, first).short} made {first.runs}/{first.wickets} ({formatOvers(first.legalBalls)})</span>}
        </p>
        <div className="mt-2.5 flex items-center gap-3">
          <span className="shrink-0 text-[13px] text-muted">{over ? `Over ${over.over}` : status === 'finished' ? 'Last over not kept' : 'First over next'}</span>
          <ol className="no-scrollbar flex min-h-8 gap-1.5 overflow-x-auto" aria-label="Balls this over">
            {over?.balls.map((b, i) => <li key={b.seq}><BallChip ball={b} fresh={i === over.balls.length - 1} /></li>)}
          </ol>
          {state.freeHit && <span className="ml-auto shrink-0 rounded-md bg-extra px-2 py-1 text-xs font-semibold text-extra-ink">Free hit</span>}
        </div>
      </div>
    </section>
  );
}

/** One line of score, for phone screens where a conversation needs the room. */
export function ScoreStrip({ match, status }: { match: MatchDto; status: BadgeStatus }) {
  const { score, state } = match;
  const card = currentCard(state);
  const need = state.completed ? state.result : card.target === null ? `Run rate ${score.runRate.toFixed(2)}` : `Need ${card.target - card.runs} from ${120 - card.legalBalls}`;
  return (
    <section aria-label="Score" className="flex shrink-0 items-center gap-3 rounded-2xl border border-line bg-surface px-3 py-2.5">
      <h1 className="sr-only">{match.teamA} v {match.teamB}</h1>
      <Crest team={teamOf(match, card)} side={card.battingSide} />
      <div className="min-w-0 flex-1">
        <p className="text-xl font-extrabold leading-tight tabular-nums">{score.runs}/{score.wickets} <span className="text-sm font-medium text-muted">{score.overs} ov</span></p>
        <p className="truncate text-[13px] tabular-nums text-muted">{need}</p>
      </div>
      <LiveBadge status={status} paused={match.simulator === 'stopped'} />
    </section>
  );
}
