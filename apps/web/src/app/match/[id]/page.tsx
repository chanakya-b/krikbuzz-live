import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MatchCentre } from '@/components/match/MatchCentre';

export const metadata: Metadata = { title: 'Live match' };
export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Suspense><MatchCentre matchId={id} /></Suspense>;
}
