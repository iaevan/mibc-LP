'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ApiError, formatDateTime, formatTime, type Requester, type SupportSummary } from './api';
import styles from './ticketing.module.css';

type Status = 'open' | 'answered' | 'closed';
type Thread = {
  id: number;
  code: string;
  name: string;
  studentId: string | null;
  topic: string;
  status: Status;
  assignedTo: string | null;
  createdAt: number;
  updatedAt: number;
  lastVisitorAt: number | null;
  lastStaffAt: number | null;
  closedAt: number | null;
  closedBy: string | null;
  unread: boolean;
  preview: string | null;
};
type Message = { id: number; sender: 'visitor' | 'staff' | 'system'; author: string | null; body: string; createdAt: number };
type Match = {
  name: string;
  studentId: string;
  email: string | null;
  mailStatus: string | null;
  mailSentAt: number | null;
  checkedInAt: number | null;
  checkedInBy: string | null;
} | null;

const LIST_POLL_MS = 5000;
const THREAD_POLL_MS = 3000;

const STATUS_TEXT: Record<Status, string> = { open: 'Needs reply', answered: 'Replied', closed: 'Solved' };

function ago(value: number, now: number) {
  const minutes = Math.max(0, Math.round((now - value) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : formatDateTime(value);
}

type Props = { active: boolean; username: string; request: Requester; onUnauthorized: () => void; onSummary: (summary: SupportSummary) => void };

export function SupportPanel({ active, username, request, onUnauthorized, onSummary }: Props) {
  const [filter, setFilter] = useState<'active' | 'closed'>('active');
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState('');

  const failed = useCallback((problem: unknown) => {
    if (problem instanceof ApiError && problem.status === 401) onUnauthorized();
    else setError(problem instanceof Error ? problem.message : 'Could not load support chats');
  }, [onUnauthorized]);

  const loadList = useCallback(async () => {
    try {
      const data = await request<{ threads: Thread[]; summary: SupportSummary; serverTime: number }>(`support${filter === 'closed' ? '?status=closed' : ''}`);
      setThreads(data.threads);
      setNow(data.serverTime);
      onSummary(data.summary);
      setError('');
    } catch (problem) { failed(problem); }
  }, [filter, failed, onSummary, request]);

  useEffect(() => {
    if (!active || selected !== null) return;
    void loadList();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void loadList(); }, LIST_POLL_MS);
    return () => clearInterval(timer);
  }, [active, selected, loadList]);

  if (selected !== null) {
    return <Conversation id={selected} username={username} request={request} active={active} onBack={() => { setSelected(null); setThreads(null); }} onFailed={failed} />;
  }

  return (
    <div className={styles.supportScroll}><div className={styles.dashboard}>
      <div>
        <span className={styles.kicker}>Support</span>
        <h1 className={styles.supportTitle}>Help desk chats</h1>
        <p className={styles.hint}>Issues opened from the help bubble on the website. Replies appear live in the visitor&apos;s chat.</p>
      </div>

      <div className={`${styles.segmented} ${styles.segmentedTwo}`} role="group" aria-label="Show">
        <button type="button" aria-pressed={filter === 'active'} onClick={() => { setFilter('active'); setThreads(null); }}>Active</button>
        <button type="button" aria-pressed={filter === 'closed'} onClick={() => { setFilter('closed'); setThreads(null); }}>Solved</button>
      </div>

      {error && <p className={styles.errorText} role="alert">{error}</p>}

      {threads === null ? <p className={styles.empty}>Loading…</p> : threads.length === 0 ? (
        <p className={styles.empty}>{filter === 'active' ? 'No open issues. All caught up.' : 'No solved issues yet.'}</p>
      ) : (
        <ul className={styles.people}>
          {threads.map(thread => (
            <li key={thread.id}>
              <button type="button" onClick={() => setSelected(thread.id)}>
                {thread.unread && <span className={styles.unreadDot} aria-label="New message" />}
                <span className={styles.personText}>
                  <b>{thread.name} · {thread.topic}</b>
                  <small>{thread.preview ?? 'No messages'}</small>
                  <small>{thread.code} · {ago(thread.status === 'closed' && thread.closedAt ? thread.closedAt : thread.updatedAt, now)}{thread.assignedTo ? ` · ${thread.assignedTo}` : ''}</small>
                </span>
                <span className={styles.pill} data-support={thread.status}>{STATUS_TEXT[thread.status]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div></div>
  );
}

function Conversation({ id, username, request, active, onBack, onFailed }: {
  id: number; username: string; request: Requester; active: boolean; onBack: () => void; onFailed: (problem: unknown) => void;
}) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [match, setMatch] = useState<Match>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lastId = useRef(0);
  const loading = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const data = await request<{ thread: Thread; messages: Message[]; attendee?: Match }>(`support/${id}?after=${lastId.current}`);
      setThread(data.thread);
      if (data.attendee !== undefined) setMatch(data.attendee);
      if (data.messages.length) {
        lastId.current = data.messages[data.messages.length - 1].id;
        setMessages(list => {
          const known = new Set(list.map(item => item.id));
          return [...list, ...data.messages.filter(item => !known.has(item.id))];
        });
      }
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 404) onBack();
      else onFailed(problem);
    } finally {
      loading.current = false;
    }
  }, [id, onBack, onFailed, request]);

  useEffect(() => {
    if (!active) return;
    void load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, THREAD_POLL_MS);
    return () => clearInterval(timer);
  }, [active, load]);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [messages]);

  async function reply() {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    setError('');
    try {
      await request(`support/${id}/messages`, { method: 'POST', body: { message: text } });
      setDraft('');
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not send');
    } finally { setBusy(false); }
  }

  async function update(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const data = await request<{ thread: Thread }>(`support/${id}`, { method: 'PATCH', body });
      setThread(data.thread);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not update');
    } finally { setBusy(false); }
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void reply();
    }
  }

  return (
    <div className={styles.supportThread}>
      <div className={styles.supportHead}>
        <button type="button" className={styles.linkButton} onClick={onBack}>← All chats</button>
        {thread && (
          <>
            <div className={styles.supportWho}>
              <h1>{thread.name}</h1>
              <span className={styles.pill} data-support={thread.status}>{STATUS_TEXT[thread.status]}</span>
            </div>
            <p className={styles.hint}>
              {thread.topic} · {thread.code}{thread.studentId ? ` · ID ${thread.studentId}` : ''} · opened {formatDateTime(thread.createdAt)}
              {thread.assignedTo ? ` · handled by ${thread.assignedTo}` : ''}
            </p>
            {thread.studentId && (
              <p className={styles.supportMatch}>
                {match
                  ? <>Registered as <b>{match.name}</b>{match.email ? ` (${match.email})` : ''}. Ticket email: {match.mailStatus === 'sent' && match.mailSentAt ? `sent ${formatDateTime(match.mailSentAt)}` : match.mailStatus ?? 'unknown'}. {match.checkedInAt ? `Checked in at ${formatTime(match.checkedInAt)}${match.checkedInBy ? ` by ${match.checkedInBy}` : ''}.` : 'Not checked in.'}</>
                  : 'No registration found for this Student ID.'}
              </p>
            )}
            <div className={styles.row}>
              {thread.status === 'closed'
                ? <button type="button" className={styles.secondary} disabled={busy} onClick={() => void update({ status: 'open' })}>Reopen</button>
                : <button type="button" className={styles.secondary} disabled={busy} onClick={() => void update({ status: 'closed' })}>Mark solved</button>}
              {thread.assignedTo !== username && (
                <button type="button" className={styles.secondary} disabled={busy} onClick={() => void update({ assignedTo: username })}>Assign to me</button>
              )}
            </div>
          </>
        )}
      </div>

      <div ref={listRef} className={styles.supportMessages} aria-live="polite">
        {messages.map(item => (
          item.sender === 'system'
            ? <p key={item.id} className={styles.supportSystem}>{item.body}</p>
            : (
              <div key={item.id} className={item.sender === 'staff' ? styles.bubbleStaff : styles.bubbleVisitor}>
                <b>{item.sender === 'staff' ? (item.author === username ? 'You' : item.author ?? 'Team') : thread?.name ?? 'Visitor'}</b>
                <p>{item.body}</p>
                <time>{formatDateTime(item.createdAt)}</time>
              </div>
            )
        ))}
        {!messages.length && <p className={styles.empty}>Loading…</p>}
      </div>

      <div className={styles.supportComposer}>
        {error && <p className={styles.errorText} role="alert">{error}</p>}
        <textarea
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={onKey}
          rows={3}
          maxLength={2000}
          placeholder={thread?.status === 'closed' ? 'Replying reopens this issue' : 'Write a reply (Ctrl + Enter to send)'}
          aria-label="Reply"
        />
        <button type="button" className={styles.primary} disabled={busy || !draft.trim()} onClick={() => void reply()}>{busy ? 'Sending…' : 'Send reply'}</button>
      </div>
    </div>
  );
}
