'use client';
import { ServerCrash } from 'lucide-react';
import { Button, Card, Notice } from '@/components/ui';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <Card><Notice icon={ServerCrash} title="This page stopped working" action={<Button onClick={reset}>Reload it</Button>}>The match is still running on the server.</Notice></Card>;
}
