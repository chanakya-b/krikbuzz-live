import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MatchCentre } from '@/components/match/MatchCentre';
import { PastMatch } from '@/components/match/PastMatch';

export const metadata: Metadata = { title: 'Live match' };
export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // `demo` is always the live match. `demo-12` is the record of one that has been played.
  if (/-\d+$/.test(id)) return <PastMatch id={id} />;
  return <Suspense><MatchCentre matchId={id} /></Suspense>;
}
