'use client';
import { economy, formatOvers, strikeRate, type MatchDto } from '@krikbuzz/shared';
import { useState } from 'react';
import { teamOf } from '@/lib/format';
import { Card, cx } from '../ui';

const th = 'pb-2 text-[13px] font-medium text-muted';
const td = 'py-2.5 text-right align-top tabular-nums';

export function Scorecard({ match }: { match: MatchDto }) {
  const [picked, setPicked] = useState<number | null>(null);
  const cards = match.state.cards;
  const card = cards[(picked ?? match.state.innings) - 1] ?? cards[match.state.innings - 1]!;
  const e = card.extras;
  const bowled = card.bowling.filter((b) => b.legalBalls > 0 || b.runs > 0);
  const waiting = card.batting.filter((b) => b.status === 'yet_to_bat');
  return (
    <div className="space-y-3 sm:space-y-4">
      <div role="group" aria-label="Choose innings" className="flex gap-2">
        {cards.map((c) => (
          <button key={c.innings} type="button" aria-pressed={c === card} onClick={() => setPicked(c.innings)}
            className={cx('min-h-11 flex-1 rounded-xl border px-1 text-sm font-semibold tabular-nums min-[375px]:text-[15px]', c === card ? 'border-accent-ink bg-raised' : 'border-line bg-surface text-muted')}>
            {teamOf(match, c).short} {c.runs}/{c.wickets} <span className="font-normal">({formatOvers(c.legalBalls)})</span>
          </button>
        ))}
      </div>
      <Card title={`${teamOf(match, card).name} batting`}>
        <table className="w-full table-fixed text-[15px]">
          <thead><tr>
            <th scope="col" className={cx(th, 'text-left')}>Batter</th>
            <th scope="col" className={cx(th, 'text-right w-8')}><abbr title="Runs" className="no-underline">R</abbr></th>
            <th scope="col" className={cx(th, 'text-right w-8')}><abbr title="Balls" className="no-underline">B</abbr></th>
            <th scope="col" className={cx(th, 'text-right w-6 min-[375px]:w-8')}><abbr title="Fours" className="no-underline">4s</abbr></th>
            <th scope="col" className={cx(th, 'text-right w-6 min-[375px]:w-8')}><abbr title="Sixes" className="no-underline">6s</abbr></th>
            <th scope="col" className={cx(th, 'text-right w-12 min-[375px]:w-14')}><abbr title="Strike rate" className="no-underline">SR</abbr></th>
          </tr></thead>
          <tbody className="divide-y divide-line border-t border-line">
            {card.batting.filter((b) => b.status !== 'yet_to_bat').map((b) => (
              <tr key={b.name}>
                <th scope="row" className="py-2.5 pr-2 text-left font-medium">{b.name}
                  <span className={cx('block text-[13px] font-normal', b.status === 'batting' ? 'text-accent-ink' : 'text-muted')}>{b.status === 'batting' ? 'Batting' : b.status === 'not_out' ? 'Not out' : b.dismissal}</span>
                </th>
                <td className={cx(td, 'font-semibold')}>{b.runs}</td><td className={td}>{b.balls}</td><td className={td}>{b.fours}</td><td className={td}>{b.sixes}</td>
                <td className={cx(td, 'text-muted')}>{b.balls ? strikeRate(b).toFixed(1) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-line pt-2.5 text-[15px]"><span className="font-medium">Extras {e.wides + e.noBalls + e.byes + e.legByes}</span> <span className="text-sm text-muted">(wides {e.wides}, no-balls {e.noBalls}, byes {e.byes}, leg-byes {e.legByes})</span></p>
        {waiting.length > 0 && <p className="mt-2 text-sm text-muted">{card.completed ? 'Did not bat' : 'Yet to bat'}: {waiting.map((b) => b.name).join(', ')}</p>}
      </Card>
      <Card title="Bowling">
        {bowled.length === 0 ? <p className="text-sm text-muted">No balls bowled in this innings yet.</p> : (
          <table className="w-full table-fixed text-[15px]">
            <thead><tr>
              <th scope="col" className={cx(th, 'text-left')}>Bowler</th>
              <th scope="col" className={cx(th, 'text-right w-9')}><abbr title="Overs" className="no-underline">O</abbr></th>
              <th scope="col" className={cx(th, 'text-right w-6 min-[375px]:w-8')}><abbr title="Maidens" className="no-underline">M</abbr></th>
              <th scope="col" className={cx(th, 'text-right w-8')}><abbr title="Runs" className="no-underline">R</abbr></th>
              <th scope="col" className={cx(th, 'text-right w-6 min-[375px]:w-8')}><abbr title="Wickets" className="no-underline">W</abbr></th>
              <th scope="col" className={cx(th, 'text-right w-12 min-[375px]:w-14')}><abbr title="Economy" className="no-underline">Econ</abbr></th>
            </tr></thead>
            <tbody className="divide-y divide-line border-t border-line">
              {bowled.map((b) => (
                <tr key={b.name}>
                  <th scope="row" className="py-2.5 pr-2 text-left font-medium">{b.name}</th>
                  <td className={td}>{formatOvers(b.legalBalls)}</td><td className={td}>{b.maidens}</td><td className={td}>{b.runs}</td>
                  <td className={cx(td, 'font-semibold')}>{b.wickets}</td><td className={cx(td, 'text-muted')}>{b.legalBalls ? economy(b).toFixed(1) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {card.fallOfWickets.length > 0 && (
        <Card title="Fall of wickets">
          <ol className="flex flex-wrap gap-x-5 gap-y-1.5 text-[15px]">
            {card.fallOfWickets.map((w) => <li key={w.wicket} className="tabular-nums"><strong className="font-semibold">{w.runs}/{w.wicket}</strong> <span className="text-muted">{w.batter}, {formatOvers(w.legalBalls)}</span></li>)}
          </ol>
        </Card>
      )}
    </div>
  );
}
