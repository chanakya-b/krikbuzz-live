'use client';
import type { LeaderboardRow } from '@krikbuzz/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { useEffect } from 'react';
import { api, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLive } from '@/lib/live';
import { Button, Card, cx, Notice, Skeleton } from '../ui';

/** `matchId` names one match, such as demo-13, so tables never mix. */
export function Leaderboard({ matchId, finished }: { matchId: string; finished?: boolean }) {
  const me = useAuth((s) => s.user?.id);
  const settled = useLive((s) => s.settled);
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: () => api<{ leaderboard: LeaderboardRow[] }>(`/matches/${matchId}/leaderboard`).then((r) => r.leaderboard),
  });
  useEffect(() => { void client.invalidateQueries({ queryKey: ['leaderboard', matchId] }); }, [settled, client, matchId]);
  return (
    <Card title="Leaderboard" action={<span className="text-[13px] text-muted">{finished ? 'Final' : 'This match only'}</span>}>
      {q.isPending ? <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        : q.isError && !q.data ? <Notice icon={Trophy} title="The leaderboard didn’t load" action={<Button tone="secondary" onClick={() => q.refetch()}>Try again</Button>}>{errorText(q.error)}</Notice>
          : !q.data?.length ? <Notice icon={Trophy} title="No predictions yet">{finished ? 'Nobody predicted an over in this match.' : 'Every match starts a fresh table. Predict the next over to be the first name here.'}</Notice> : (
            <table className="w-full text-[15px]">
              <thead><tr className="text-[13px] text-muted">
                <th scope="col" className="w-12 pb-2 text-left font-medium">Rank</th><th scope="col" className="pb-2 text-left font-medium">Fan</th>
                <th scope="col" className="hidden pb-2 text-left font-medium sm:table-cell">Recent</th>
                <th scope="col" className="pb-2 text-right font-medium">Correct</th><th scope="col" className="w-16 pb-2 text-right font-medium">Points</th>
              </tr></thead>
              <tbody className="divide-y divide-line border-t border-line">
                {q.data.map((r) => (
                  <tr key={r.userId} className={cx(r.userId === me && 'bg-raised')}>
                    <td className="py-3"><span className={cx('grid size-8 place-items-center rounded-full font-bold tabular-nums', r.rank === 1 && r.points > 0 ? 'bg-accent text-on-accent' : r.rank <= 3 ? 'border-2 border-accent-ink' : 'text-muted')}>{r.rank}</span></td>
                    <th scope="row" className="max-w-0 truncate py-3 pr-2 text-left font-medium">{r.name}{r.userId === me && <span className="ml-1.5 text-[13px] font-semibold text-accent-ink">You</span>}</th>
                    <td className="hidden py-3 text-sm tabular-nums text-muted sm:table-cell">{r.recent.length ? r.recent.map((p) => `+${p}`).join('  ') : 'Pending'}</td>
                    <td className="py-3 text-right tabular-nums text-muted">{r.correct}/{r.settled}</td>
                    <td className="py-3 pr-1 text-right text-lg font-bold tabular-nums">{r.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
    </Card>
  );
}
