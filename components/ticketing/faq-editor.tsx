'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, formatDateTime, type Requester } from './api';
import styles from './ticketing.module.css';

type Question = {
  id: number;
  position: number;
  topic: string;
  question: string;
  answer: string;
  active: boolean;
  updatedAt: number;
  updatedBy: string | null;
};
type FaqData = {
  questions: Question[];
  greeting: string;
  greetingUpdatedAt: number | null;
  greetingUpdatedBy: string | null;
  defaultGreeting: string;
};

// Edits the preset questions and greeting the website help bubble shows.
export function FaqEditor({ request, onUnauthorized }: { request: Requester; onUnauthorized: () => void }) {
  const [data, setData] = useState<FaqData | null>(null);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const run = useCallback(async (task: () => Promise<FaqData>, done?: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setData(await task());
      if (done) setNotice(done);
      return true;
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) onUnauthorized();
      else setError(problem instanceof Error ? problem.message : 'Could not save');
      return false;
    } finally {
      setBusy(false);
    }
  }, [onUnauthorized]);

  useEffect(() => { void run(() => request<FaqData>('support/faq')); }, [run, request]);

  async function move(index: number, step: -1 | 1) {
    if (!data) return;
    const ids = data.questions.map(item => item.id);
    const target = index + step;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await run(() => request<FaqData>('support/faq/order', { method: 'POST', body: { ids } }));
  }

  async function remove(item: Question) {
    if (!window.confirm(`Delete "${item.question}"? Visitors will stop seeing it. This cannot be undone.`)) return;
    await run(() => request<FaqData>(`support/faq/${item.id}`, { method: 'DELETE' }), 'Question deleted.');
  }

  if (!data) {
    return <div className={styles.dashboard}>{error ? <p className={styles.errorText} role="alert">{error}</p> : <p className={styles.empty}>Loading…</p>}</div>;
  }

  const shown = data.questions.filter(item => item.active).length;

  return (
    <div className={styles.dashboard}>
      <div>
        <span className={styles.kicker}>Help bubble</span>
        <h1 className={styles.supportTitle}>Preset questions</h1>
        <p className={styles.hint}>
          Visitors see these in the help bubble on the website before they can chat with the team. {shown} of {data.questions.length} shown.
          Changes reach the website within a minute.
        </p>
      </div>

      {notice && <p className={styles.success} role="status">{notice}</p>}
      {error && <p className={styles.errorText} role="alert">{error}</p>}

      <Greeting data={data} busy={busy} onSave={greeting => run(() => request<FaqData>('support/greeting', { method: 'PUT', body: { greeting } }), 'Greeting saved.')} />

      {editing === 'new' ? (
        <QuestionForm
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={async fields => { if (await run(() => request<FaqData>('support/faq', { method: 'POST', body: fields }), 'Question added.')) setEditing(null); }}
        />
      ) : (
        <button type="button" className={styles.primary} onClick={() => { setEditing('new'); setNotice(''); }} disabled={busy}>Add a question</button>
      )}

      {data.questions.length === 0 ? (
        <p className={styles.empty}>No questions yet. Visitors will go straight to the chat form.</p>
      ) : (
        <ol className={styles.faqList}>
          {data.questions.map((item, index) => (
            <li key={item.id} className={styles.faqItem} data-hidden={item.active ? undefined : ''}>
              {editing === item.id ? (
                <QuestionForm
                  item={item}
                  busy={busy}
                  onCancel={() => setEditing(null)}
                  onSave={async fields => { if (await run(() => request<FaqData>(`support/faq/${item.id}`, { method: 'PATCH', body: fields }), 'Question saved.')) setEditing(null); }}
                />
              ) : (
                <>
                  <div className={styles.faqHead}>
                    <b>{item.question}</b>
                    <span className={styles.pill} data-support={item.active ? 'answered' : undefined}>{item.active ? 'Shown' : 'Hidden'}</span>
                  </div>
                  <div className={styles.faqAnswer}>{item.answer.split(/\n\s*\n/).map(part => <p key={part}>{part}</p>)}</div>
                  <small className={styles.faqMeta}>
                    Topic: {item.topic}{item.updatedBy ? ` · edited by ${item.updatedBy}, ${formatDateTime(item.updatedAt)}` : ''}
                  </small>
                  <div className={styles.faqActions}>
                    <button type="button" className={styles.secondary} disabled={busy || index === 0} onClick={() => void move(index, -1)} aria-label={`Move "${item.question}" up`}>↑</button>
                    <button type="button" className={styles.secondary} disabled={busy || index === data.questions.length - 1} onClick={() => void move(index, 1)} aria-label={`Move "${item.question}" down`}>↓</button>
                    <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setEditing(item.id); setNotice(''); }}>Edit</button>
                    <button type="button" className={styles.secondary} disabled={busy} onClick={() => void run(() => request<FaqData>(`support/faq/${item.id}`, { method: 'PATCH', body: { active: !item.active } }), item.active ? 'Question hidden.' : 'Question shown.')}>
                      {item.active ? 'Hide' : 'Show'}
                    </button>
                    <button type="button" className={styles.danger} disabled={busy} onClick={() => void remove(item)}>Delete</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Greeting({ data, busy, onSave }: { data: FaqData; busy: boolean; onSave: (greeting: string) => Promise<boolean> }) {
  const [text, setText] = useState(data.greeting);
  useEffect(() => { setText(data.greeting); }, [data.greeting]);
  const changed = text.trim() !== data.greeting;
  return (
    <form className={styles.card} onSubmit={(event: FormEvent) => { event.preventDefault(); void onSave(text); }}>
      <h2>Greeting</h2>
      <label className={styles.faqField}>
        <span>First message in the bubble</span>
        <textarea value={text} onChange={event => setText(event.target.value)} rows={3} maxLength={400} />
      </label>
      {data.greetingUpdatedBy && <small className={styles.faqMeta}>Edited by {data.greetingUpdatedBy}, {formatDateTime(data.greetingUpdatedAt)}</small>}
      <div className={styles.row}>
        <button type="submit" className={styles.primary} disabled={busy || !changed || !text.trim()}>Save greeting</button>
        {data.greeting !== data.defaultGreeting && (
          <button type="button" className={styles.linkButton} disabled={busy} onClick={() => void onSave('')}>Use the original greeting</button>
        )}
      </div>
    </form>
  );
}

type Fields = { question: string; topic: string; answer: string; active?: boolean };

function QuestionForm({ item, busy, onSave, onCancel }: { item?: Question; busy: boolean; onSave: (fields: Fields) => Promise<void>; onCancel: () => void }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await onSave({
      question: String(form.get('question') || ''),
      topic: String(form.get('topic') || ''),
      answer: String(form.get('answer') || ''),
      ...(item ? {} : { active: true }),
    });
  }
  return (
    <form className={`${styles.card} ${styles.faqForm}`} onSubmit={submit}>
      <h2>{item ? 'Edit question' : 'New question'}</h2>
      <label className={styles.faqField}>
        <span>Question visitors tap</span>
        <input name="question" defaultValue={item?.question} required maxLength={140} placeholder="How do I get my ticket?" autoFocus />
      </label>
      <label className={styles.faqField}>
        <span>Answer</span>
        <textarea name="answer" defaultValue={item?.answer} required rows={5} maxLength={2000} placeholder="Leave an empty line between paragraphs." />
      </label>
      <label className={styles.faqField}>
        <span>Topic <small>(short label your team sees when someone opens an issue from this answer)</small></span>
        <input name="topic" defaultValue={item?.topic} maxLength={80} placeholder="Ticket not received" />
      </label>
      <div className={styles.row}>
        <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : item ? 'Save changes' : 'Add question'}</button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
