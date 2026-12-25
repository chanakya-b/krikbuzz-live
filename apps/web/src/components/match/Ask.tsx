'use client';
import type { AskResponse } from '@krikbuzz/shared';
import { Send, Sparkles } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { api, errorText } from '@/lib/api';
import { Button, Card, InlineError } from '../ui';

const SUGGESTIONS = ['Who is the top scorer?', 'What is the run rate?', 'What happened in the previous over?', 'How many runs are needed to win?', 'How many boundaries so far?', 'Who has the most wickets?'];
interface Turn { id: number; question: string; answer?: AskResponse; error?: string }

export function Ask({ matchId }: { matchId: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const busy = turns.some((t) => !t.answer && !t.error);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  useEffect(() => { if (turns.length) form.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [turns]);

  async function ask(question: string) {
    const q = question.trim();
    if (q.length < 2 || busy) return;
    const turn = Date.now();
    setTurns((t) => [...t, { id: turn, question: q }]);
    setText('');
    const patch = (p: Partial<Turn>) => setTurns((t) => t.map((x) => (x.id === turn ? { ...x, ...p } : x)));
    try {
      patch({ answer: await api<AskResponse>(`/matches/${matchId}/ask`, { method: 'POST', body: { question: q } }) });
    } catch (e) {
      patch({ error: errorText(e) });
    }
  }

  return (
    <Card title="Ask the Match">
      <p className="text-[15px] text-muted">Ask about the score, players, overs or the chase. Answers come only from this match’s recorded data.</p>
      <div role="log" aria-label="Questions and answers" className="mt-4 space-y-4">
        {turns.map((t) => (
          <div key={t.id} className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-tr-md bg-accent px-3.5 py-2 text-[15px] text-on-accent">{t.question}</p>
            {t.error ? <InlineError>{t.error}</InlineError> : t.answer ? (
              <div className="w-fit max-w-[92%] animate-arrive rounded-2xl rounded-tl-md bg-raised px-3.5 py-2.5">
                <p className="text-[15px]">{t.answer.answer}</p>
                <p className="mt-1.5 flex items-center gap-1 text-[13px] text-muted">{t.answer.source === 'ai' ? <><Sparkles className="size-3.5" aria-hidden />AI answer, checked against match data</> : 'Looked up from match data'}</p>
              </div>
            ) : <p role="status" className="animate-beat text-[15px] text-muted">Checking the match data</p>}
          </div>
        ))}
      </div>
      <form ref={form} onSubmit={(e) => { e.preventDefault(); void ask(text); }} className="mt-4 flex scroll-mb-[calc(var(--nav)+0.75rem)] gap-2">
        <label htmlFor={id} className="sr-only">Your question</label>
        <input id={id} value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off" enterKeyHint="send" placeholder="Ask a question" className="h-12 min-w-0 flex-1 rounded-xl border border-line-strong bg-bg px-3.5 text-base placeholder:text-muted" />
        <Button type="submit" aria-label="Ask" onMouseDown={(e) => e.preventDefault() /* keep the keyboard open and the layout still */} busy={busy} disabled={text.trim().length < 2} className="size-12 min-h-12 px-0">{!busy && <Send className="size-5" aria-hidden />}</Button>
      </form>
      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Suggested questions">
        {SUGGESTIONS.map((s) => <li key={s}><button type="button" disabled={busy} onClick={() => ask(s)} className="min-h-11 rounded-full border border-line px-4 text-left text-sm font-medium hover:border-line-strong hover:bg-raised disabled:opacity-55">{s}</button></li>)}
      </ul>
    </Card>
  );
}
