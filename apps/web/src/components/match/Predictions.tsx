'use client';
import { BUCKETS, currentCard, nextPredictable, type Bucket, type MatchDto, type PredictionDto } from '@krikbuzz/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Lock, Target } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { api, ApiError, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { plural } from '@/lib/format';
import { useLive } from '@/lib/live';
import { toast } from '@/lib/ui';
import { Button, buttonClass, Card, cx, InlineError, Notice, Skeleton } from '../ui';

export function Predictions({ match, compact }: { match: MatchDto; compact?: boolean }) {
  const { user, ready } = useAuth();
  const settled = useLive((s) => s.settled);
  const client = useQueryClient();
  const key = ['predictions', match.id, user?.id];
  const query = useQuery({
    queryKey: key, enabled: !!user,
    queryFn: () => api<{ predictions: PredictionDto[] }>(`/matches/${match.id}/predictions/me`).then((r) => r.predictions),
  });
  useEffect(() => { void client.invalidateQueries({ queryKey: ['predictions', match.id] }); }, [settled, client, match.id]);

  const next = nextPredictable(match.state);
  const slot = next && `${match.cycle}-${next.innings}-${next.over}`;
  const [choice, setChoice] = useState<{ slot: string; bucket: Bucket } | null>(null);
  // A choice made for an over that has since begun does not carry over to the next one.
  const bucket = choice?.slot === slot ? choice?.bucket : undefined;
  const mine = query.data ?? [];
  const placed = next && mine.find((p) => p.cycle === match.cycle && p.innings === next.innings && p.over === next.over);
  const name = useId();

  const submit = useMutation({
    mutationFn: (v: { innings: number; over: number; bucket: Bucket }) => api<{ prediction: PredictionDto }>(`/matches/${match.id}/predictions`, { method: 'POST', body: v }),
    onSuccess: ({ prediction }) => {
      client.setQueryData<PredictionDto[]>(key, (old) => [prediction, ...(old ?? [])]);
      toast(`Prediction in: ${prediction.bucket} runs from over ${prediction.over}`, 'success');
    },
    onError: (e) => {
      toast(errorText(e), 'error');
      if (e instanceof ApiError && e.code === 'DUPLICATE_PREDICTION') void client.invalidateQueries({ queryKey: key });
    },
  });

  const card = currentCard(match.state);
  const ballsUntil = card.overDeliveries > 0 ? 6 - (card.legalBalls % 6) : 0;
  const current = Math.floor(card.legalBalls / 6) + 1;
  const running = card.overDeliveries > 0 ? mine.find((p) => p.cycle === match.cycle && p.innings === match.state.innings && p.over === current) : undefined;
  const history = mine.filter((p) => p.id !== placed?.id && p.id !== running?.id).slice(0, compact ? 3 : 20);

  return (
    <div className="space-y-3 sm:space-y-4">
      <Card title="Predict the next over" action={next && <span className="text-sm tabular-nums text-muted">{next.innings === 1 ? '1st' : '2nd'} innings</span>}>
        {!next ? <Notice icon={Lock} title="This match has finished">Predictions open again when the next match starts, in a few seconds.</Notice> : (
          <>
            <p className="text-[15px]">How many runs will come from <strong className="font-semibold">over {next.over}</strong>?</p>
            <p className="mt-1 text-sm text-muted">
              {ballsUntil > 0 ? `Closes when over ${next.over} begins, ${plural(ballsUntil, 'legal ball')} from now.` : 'Closes with the next ball.'}
            </p>
            <fieldset className="mt-4" disabled={!!placed || submit.isPending}>
              <legend className="sr-only">Runs in over {next.over}</legend>
              <div className="grid grid-cols-3 gap-2">
                {BUCKETS.map((b) => {
                  const on = (placed?.bucket ?? bucket) === b;
                  return (
                    <label key={b} className={cx('relative flex min-h-16 flex-col items-center justify-center rounded-xl border-2 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent-ink',
                      on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-raised hover:border-line-strong', placed && !on && 'opacity-50')}>
                      <input type="radio" name={name} value={b} checked={on} onChange={() => setChoice({ slot: slot!, bucket: b })} className="sr-only" />
                      <span className="text-xl font-bold tabular-nums">{b}</span><span className="text-[13px]">runs</span>
                      {on && <Check className="absolute right-1.5 top-1.5 size-4" aria-hidden />}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <div className="mt-4">
              {!ready ? <Skeleton className="h-11" /> : !user ? (
                <Link href={`/login?next=${encodeURIComponent(`/match/${match.id}?tab=predictions`)}`} className={buttonClass('primary', 'w-full')}>Log in to predict</Link>
              ) : placed ? (
                <p role="status" className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-raised px-3 text-sm font-medium"><Lock className="size-4 shrink-0" aria-hidden />You picked {placed.bucket} for over {placed.over}</p>
              ) : (
                <Button className="w-full" disabled={!bucket} busy={submit.isPending} onClick={() => bucket && submit.mutate({ ...next, bucket })}>
                  {bucket ? `Predict ${bucket} runs` : 'Pick a range'}
                </Button>
              )}
            </div>
            <p className="mt-3 text-[13px] text-muted">Right range: 10 points. One range away: 3 points. One prediction per over.</p>
          </>
        )}
      </Card>
      {user && (running || history.length > 0 || !compact) && (
        <Card title="Your predictions">
          {query.isPending ? <Skeleton className="h-24" /> : query.isError && !mine.length ? <InlineError>{errorText(query.error)}</InlineError>
            : !running && !history.length ? <Notice icon={Target} title="Nothing settled yet">Your result appears here as soon as an over you predicted is finished.</Notice> : (
              <ul className="divide-y divide-line">
                {running && <Row p={running} live={`${card.overRuns} so far`} />}
                {history.map((p) => <Row key={p.id} p={p} previous={p.cycle !== match.cycle} />)}
              </ul>
            )}
        </Card>
      )}
    </div>
  );
}

function Row({ p, live, previous }: { p: PredictionDto; live?: string; previous?: boolean }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium">Over {p.over}: {p.bucket} runs</p>
        <p className="text-[13px] text-muted">
          {previous ? 'Previous match, ' : ''}{p.innings === 1 ? '1st' : '2nd'} innings.{' '}
          {live ? `Locked, ${live}` : p.status === 'settled' ? `${plural(p.actualRuns ?? 0, 'run')} scored` : p.status === 'void' ? 'Over was not bowled' : 'Waiting for the over'}
        </p>
      </div>
      {p.status === 'settled' ? (
        <span className={cx('rounded-lg px-2.5 py-1 text-sm font-bold tabular-nums', p.points === 10 ? 'bg-accent text-on-accent' : 'bg-raised')}>+{p.points}</span>
      ) : live ? <Lock className="size-4 text-muted" aria-label="Locked" /> : <span className="text-sm text-muted">{p.status === 'void' ? 'Void' : 'Open'}</span>}
    </li>
  );
}
