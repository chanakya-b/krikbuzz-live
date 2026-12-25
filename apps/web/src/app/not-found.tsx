import { SearchX } from 'lucide-react';
import Link from 'next/link';
import { buttonClass, Card, Notice } from '@/components/ui';

export default function NotFound() {
  return <Card><Notice icon={SearchX} title="Page not found" action={<Link href="/" className={buttonClass()}>Go to live scores</Link>}>The link may be old or mistyped.</Notice></Card>;
}
