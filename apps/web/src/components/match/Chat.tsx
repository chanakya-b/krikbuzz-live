'use client';
import { CHAT_MAX, type ChatDto, type MatchDto } from '@krikbuzz/shared';
import { MessageCircle, Send } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { clock } from '@/lib/format';
import { useLive } from '@/lib/live';
import { Button, buttonClass, Card, cx, InlineError, Notice, Skeleton } from '../ui';

export function MessageList({ messages }: { messages: ChatDto[] }) {
  const me = useAuth((s) => s.user?.id);
  return (
    <ul className="space-y-3">
      {messages.map((m) => {
        const own = m.userId === me;
        return (
          <li key={m.id} className={cx('max-w-[85%] animate-arrive', own && 'ml-auto')}>
            <p className={cx('mb-0.5 text-[13px] text-muted', own && 'text-right')}><span className="font-semibold">{own ? 'You' : m.name}</span> <time dateTime={m.createdAt}>{clock(m.createdAt)}</time></p>
            <p className={cx('w-fit rounded-2xl px-3.5 py-2 text-[15px] [overflow-wrap:anywhere]', own ? 'ml-auto rounded-tr-md bg-accent text-on-accent' : 'rounded-tl-md bg-raised')}>{m.text}</p>
          </li>
        );
      })}
    </ul>
  );
}

export function Chat({ match, compact }: { match: MatchDto; compact?: boolean }) {
  const { user, ready } = useAuth();
  const all = useLive((s) => s.chat);
  // Each match has its own conversation.
  const messages = useMemo(() => all?.filter((m) => m.cycle === match.cycle) ?? null, [all, match.cycle]);
  const status = useLive((s) => s.status);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pinned = useRef(true);
  const id = useId();

  // Follow new messages only when the reader is already at the bottom.
  useEffect(() => { if (pinned.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const { message } = await api<{ message: ChatDto }>(`/matches/${match.instanceId}/chat`, { method: 'POST', body: { text } });
      pinned.current = true;
      // The socket normally delivers it first; this covers sending while the socket is down.
      useLive.setState((s) => (s.chat?.some((m) => m.id === message.id) ? s : { chat: [...(s.chat ?? []), message] }));
      setText('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSending(false);
      input.current?.focus();
    }
  }

  return (
    <Card title="Fan chat" className={cx('flex flex-col', compact ? 'h-[30rem]' : 'h-full lg:h-[36rem]')}
      action={status !== 'live' && <span role="status" className="text-[13px] text-muted">{status === 'connecting' ? 'Connecting' : 'Reconnecting'}</span>}>
      <div ref={list} role="log" aria-label="Messages" tabIndex={0} className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1"
        onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {messages === null ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-3/4" />)}</div>
          : messages.length === 0 ? <Notice icon={MessageCircle} title="No messages yet">Match {match.cycle} has its own chat. Start the conversation.</Notice> : <MessageList messages={messages} />}
      </div>
      <div className="mt-3 border-t border-line pt-3">
        {!ready ? <Skeleton className="h-12" /> : !user ? (
          <Link href={`/login?next=${encodeURIComponent(`/match/${match.id}?tab=chat`)}`} className={buttonClass('primary', 'w-full')}>Log in to chat</Link>
        ) : (
          <form onSubmit={send}>
            {error && <div className="mb-2"><InlineError id={`${id}-error`}>{error}</InlineError></div>}
            <div className="flex gap-2">
              <label htmlFor={id} className="sr-only">Message</label>
              <input ref={input} id={id} value={text} onChange={(e) => { setText(e.target.value); setError(null); }} maxLength={CHAT_MAX} autoComplete="off" enterKeyHint="send"
                placeholder="Say something about the match" aria-describedby={error ? `${id}-error` : undefined} aria-invalid={!!error}
                className="h-12 min-w-0 flex-1 rounded-xl border border-line-strong bg-bg px-3.5 text-base placeholder:text-muted" />
              <Button type="submit" aria-label="Send message" onMouseDown={(e) => e.preventDefault() /* keep the keyboard open and the layout still */} busy={sending} disabled={!text.trim()} className="size-12 min-h-12 px-0">{!sending && <Send className="size-5" aria-hidden />}</Button>
            </div>
            {text.length > CHAT_MAX - 40 && <p className="mt-1 text-right text-[13px] tabular-nums text-muted">{CHAT_MAX - text.length} left</p>}
          </form>
        )}
      </div>
    </Card>
  );
}
