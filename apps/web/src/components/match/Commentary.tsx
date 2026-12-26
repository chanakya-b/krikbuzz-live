'use client';
import type { BallDto, MatchDto } from '@krikbuzz/shared';
import { ArrowDownUp, RadioTower } from 'lucide-react';
import { useState } from 'react';
import { teamOf } from '@/lib/format';
import { Button, Card, Notice } from '../ui';
import { BallRow } from './parts';

const PAGE = 30;
export function Commentary({ match, balls }: { match: MatchDto; balls: BallDto[] }) {
  const [oldestFirst, setOldestFirst] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const latest = match.state.completed ? undefined : balls.at(-1)?.seq;
  const visible = oldestFirst ? balls.slice(0, shown) : balls.slice(-shown).reverse();
  const groups: { key: string; title: string; balls: BallDto[] }[] = [];
  for (const b of visible) {
    const key = `${b.innings}-${b.overNumber}`;
    if (groups.at(-1)?.key !== key) groups.push({ key, title: `${teamOf(match, match.state.cards[b.innings - 1] ?? match.state.cards[0]!).short}, over ${b.overNumber}`, balls: [] });
    groups.at(-1)!.balls.push(b);
  }
  return (
    <Card title="Ball by ball" action={
      <button type="button" onClick={() => setOldestFirst(!oldestFirst)} className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent-ink">
        <ArrowDownUp className="size-4" aria-hidden />{oldestFirst ? 'Oldest first' : 'Newest first'}
      </button>
    }>
      {balls.length === 0 && <Notice icon={RadioTower} title="No balls yet">The first ball of this match will appear here.</Notice>}
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title}>
          <h3 className="border-b border-line bg-surface pb-1.5 pt-3 text-sm font-semibold text-muted">{g.title}</h3>
          <ol className="divide-y divide-line">{g.balls.map((b) => <BallRow key={b.seq} ball={b} latest={b.seq === latest} />)}</ol>
        </section>
      ))}
      {balls.length > shown && <Button tone="secondary" className="mt-3 w-full" onClick={() => setShown(shown + 60)}>Show {oldestFirst ? 'later' : 'earlier'} balls</Button>}
    </Card>
  );
}
