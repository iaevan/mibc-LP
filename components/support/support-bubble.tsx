'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { usePathname } from 'next/navigation';
import { FALLBACK_SUPPORT, SUPPORT_OTHER_TOPIC, type SupportContent, type SupportFaq } from '@/lib/support-faq';
import styles from './support.module.css';

type Status = 'open' | 'answered' | 'closed';
type Message = { id: number; sender: 'visitor' | 'staff' | 'system'; body: string; createdAt: number };
type Thread = { code: string; topic: string; name: string; status: Status; createdAt: number };
type Saved = { code: string; secret: string; seen: number };
type View = 'menu' | 'form' | 'chat';
// The preset questions play out as a short chat on this browser only.
type LogEntry = { id: number; who: 'me'; text: string; faq?: string } | { id: number; who: 'bot'; lines: string[]; faq?: string };
const TYPING_MS = 650;

const STORE_KEY = 'mibc-support-chat';
const OPEN_POLL_MS = 4000;
const CLOSED_POLL_MS = 30000;
// Pages for organizers have their own tools, so the bubble stays off them.
const HIDDEN_PATHS = ['/ticketmanagement', '/casemanagement', '/admin', '/case'];

function loadSaved(): Saved | null {
  try {
    const value = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    return value && typeof value.code === 'string' && typeof value.secret === 'string' ? { seen: 0, ...value } : null;
  } catch { return null; }
}
function store(value: Saved | null) {
  try {
    if (value) localStorage.setItem(STORE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORE_KEY);
  } catch { /* The chat still works for this visit without storage. */ }
}

class SupportApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function call<T>(path: string, secret: string | null, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/support/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      cache: 'no-store',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(secret ? { 'x-support-key': secret } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new SupportApiError('No connection. Check your internet and try again.', 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new SupportApiError(data.error || 'Something went wrong. Try again.', response.status);
  return data as T;
}

function time(value: number) {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function SupportBubble() {
  const pathname = usePathname() || '/';
  const hidden = HIDDEN_PATHS.some(path => pathname === path || pathname.startsWith(`${path}/`));

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('menu');
  const [faq, setFaq] = useState<SupportFaq | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [content, setContent] = useState<SupportContent | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [typing, setTyping] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const logId = useRef(0);

  const lastId = useRef(0);
  const contentRequested = useRef(false);
  const polling = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => { setSaved(loadSaved()); }, []);

  const forget = useCallback(() => {
    store(null);
    setSaved(null);
    setThread(null);
    setMessages([]);
    lastId.current = 0;
  }, []);

  const poll = useCallback(async (current: Saved) => {
    if (polling.current) return;
    polling.current = true;
    try {
      const data = await call<{ thread: Thread; messages: Message[] }>(`threads/${current.code}?after=${lastId.current}`, current.secret);
      setThread(data.thread);
      if (data.messages.length) {
        lastId.current = data.messages[data.messages.length - 1].id;
        setMessages(list => {
          const known = new Set(list.map(item => item.id));
          return [...list, ...data.messages.filter(item => !known.has(item.id))];
        });
      }
      // "seen" only moves while the chat is on screen, so the badge survives reloads.
      if (openRef.current && lastId.current > current.seen) {
        const next = { ...current, seen: lastId.current };
        store(next);
        setSaved(next);
      }
    } catch (problem) {
      // The chat was removed or belongs to another browser, so start over.
      if (problem instanceof SupportApiError && (problem.status === 403 || problem.status === 404)) forget();
    } finally {
      polling.current = false;
    }
  }, [forget]);

  // Keep the chat fresh: quickly while it is open, slowly for the badge otherwise.
  useEffect(() => {
    if (!saved || hidden) return;
    if (thread?.status === 'closed' && !open) return;
    void poll(saved);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void poll(saved);
    }, open ? OPEN_POLL_MS : CLOSED_POLL_MS);
    return () => clearInterval(timer);
  }, [saved, open, hidden, poll, thread?.status]);

  useEffect(() => {
    const list = listRef.current;
    if (!open || view === 'form' || !list) return;
    // A new answer scrolls to its first line, so a long answer is read from the top.
    const answer = view === 'menu' && !typing ? list.querySelector<HTMLElement>('[data-latest]') : null;
    list.scrollTo({ top: answer ? answer.offsetTop - 12 : list.scrollHeight, behavior: 'smooth' });
  }, [messages, log, typing, open, view]);

  useEffect(() => () => clearTimeout(typingTimer.current), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); launcherRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open, view]);

  if (hidden) return null;

  // Questions are edited by the team in the Help desk screens. Fetch them once,
  // when the visitor first reaches for the bubble.
  function loadContent() {
    if (contentRequested.current) return;
    contentRequested.current = true;
    fetch('/api/support/faq')
      .then(response => (response.ok ? response.json() : Promise.reject(new Error('faq'))))
      .then((data: SupportContent) => {
        if (!Array.isArray(data?.questions) || typeof data.greeting !== 'string') throw new Error('faq');
        setContent(data);
      })
      .catch(() => setContent(FALLBACK_SUPPORT));
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    setError('');
    if (next) {
      loadContent();
      setView(saved ? 'chat' : view === 'chat' ? 'menu' : view);
      if (saved && lastId.current > saved.seen) {
        const seen = { ...saved, seen: lastId.current };
        store(seen);
        setSaved(seen);
      }
    }
  }

  function reply(me: string, bot: string[], faqId?: string) {
    const meEntry: LogEntry = { id: ++logId.current, who: 'me', text: me, faq: faqId };
    setLog(list => [...list, meEntry]);
    setTyping(true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      setTyping(false);
      setLog(list => [...list, { id: ++logId.current, who: 'bot', lines: bot, faq: faqId }]);
    }, TYPING_MS);
  }

  function ask(item: SupportFaq) {
    setFaq(item);
    setError('');
    reply(item.question, item.answer, item.id);
  }

  function thanks() {
    reply('That helped, thanks', ['Glad to help. Pick another question any time, or talk to the team if you need a person.']);
  }

  async function createIssue(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const form = new FormData(formEvent.currentTarget);
    setBusy(true);
    setError('');
    try {
      const data = await call<{ thread: Thread; secret: string; messages: Message[] }>('threads', null, {
        name: form.get('name'), studentId: form.get('studentId'), topic: form.get('topic'), message: form.get('message'),
      });
      const last = data.messages[data.messages.length - 1]?.id ?? 0;
      lastId.current = last;
      const next = { code: data.thread.code, secret: data.secret, seen: last };
      store(next);
      setSaved(next);
      setThread(data.thread);
      setMessages(data.messages);
      setView('chat');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const text = draft.trim();
    if (!text || !saved || busy) return;
    setBusy(true);
    setError('');
    try {
      await call(`threads/${saved.code}/messages`, saved.secret, { message: text });
      setDraft('');
      await poll(saved);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function markSolved() {
    if (!saved) return;
    setBusy(true);
    try {
      await call(`threads/${saved.code}/close`, saved.secret, {});
      await poll(saved);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not update. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    forget();
    setFaq(null);
    setLog([]);
    setView('menu');
  }

  function onComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  const unread = saved && !open ? messages.filter(item => item.sender !== 'visitor' && item.id > saved.seen).length : 0;
  const status = thread?.status;
  const statusText = status === 'closed' ? 'Solved' : status === 'answered' ? 'The team replied' : 'Waiting for the team';
  const asked = new Set(log.filter(entry => entry.faq !== undefined).map(entry => entry.faq));
  const lastWasAnswer = log.length > 0 && log[log.length - 1].who === 'bot' && log[log.length - 1].faq !== undefined;
  const subtitle = view === 'chat' && thread
    ? `${thread.code} · ${statusText}`
    : 'Real club members, real answers';

  return (
    <div className={styles.root}>
      {open && (
        <div ref={panelRef} className={styles.panel} role="dialog" aria-label="MIBC help">
          <header className={styles.header}>
            <div className={styles.cover} aria-hidden="true" />
            <button type="button" className={styles.close} aria-label="Close help" onClick={() => { setOpen(false); launcherRef.current?.focus(); }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
            <div className={styles.identity}>
              <span className={styles.mark}><img src="/images/mibc-logo.webp" alt="" width="40" height="29" /></span>
              <div className={styles.headerText}>
                <strong>MIBC help</strong>
                <span><i className={status === 'closed' ? styles.dotOff : styles.dot} aria-hidden="true" />{subtitle}</span>
              </div>
            </div>
          </header>

          {view === 'menu' && (
            <div ref={listRef} className={styles.body} aria-live="polite">
              {content === null
                ? <div className={styles.bot}><span className={styles.typing} aria-label="Loading"><i /><i /><i /></span></div>
                : <p className={styles.bot}>{content.greeting}</p>}
              {log.map(entry => (
                entry.who === 'me'
                  ? <p key={entry.id} className={styles.me}>{entry.text}</p>
                  : <div key={entry.id} className={styles.bot} data-latest={entry.id === log[log.length - 1].id ? '' : undefined}>{entry.lines.map(line => <p key={line}>{line}</p>)}</div>
              ))}
              {typing && <div className={styles.bot}><span className={styles.typing} aria-label="MIBC is typing"><i /><i /><i /></span></div>}
              {content && !typing && (
                <div className={styles.replies}>
                  {lastWasAnswer && (
                    <button type="button" onClick={thanks} data-autofocus="">That helped, thanks</button>
                  )}
                  {content.questions.filter(item => !asked.has(item.id)).map((item, index) => (
                    <button type="button" key={item.id} onClick={() => ask(item)} data-autofocus={!lastWasAnswer && index === 0 ? '' : undefined}>{item.question}</button>
                  ))}
                  <button type="button" className={styles.team} onClick={() => { setError(''); setView('form'); }}>Talk to the team</button>
                </div>
              )}
            </div>
          )}

          {view === 'form' && (
            <form className={styles.body} onSubmit={createIssue}>
              <p className={styles.bot}>Tell us what is going on and a club member will reply right here. No email needed.</p>
              <label className={styles.field}>
                <span>Your name</span>
                <input name="name" required maxLength={60} autoComplete="name" data-autofocus="" />
              </label>
              <label className={styles.field}>
                <span>Student ID <small>(optional, helps us find your ticket)</small></span>
                <input name="studentId" maxLength={20} inputMode="numeric" autoComplete="off" />
              </label>
              <label className={styles.field}>
                <span>Topic</span>
                <select name="topic" defaultValue={faq?.topic ?? SUPPORT_OTHER_TOPIC}>
                  {[...new Set((content ?? FALLBACK_SUPPORT).questions.map(item => item.topic))].filter(topic => topic !== SUPPORT_OTHER_TOPIC).map(topic => <option key={topic} value={topic}>{topic}</option>)}
                  <option value={SUPPORT_OTHER_TOPIC}>{SUPPORT_OTHER_TOPIC}</option>
                </select>
              </label>
              <label className={styles.field}>
                <span>What do you need?</span>
                <textarea name="message" required minLength={5} maxLength={1000} rows={4} placeholder="A sentence or two is enough" />
              </label>
              {error && <p className={styles.error} role="alert">{error}</p>}
              <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Sending…' : 'Send to the team'}</button>
              <button type="button" className={styles.back} onClick={() => { setView('menu'); setError(''); }}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
                Back to questions
              </button>
              <p className={styles.note}>Your chat is saved on this browser so you can come back to it.</p>
            </form>
          )}

          {view === 'chat' && (
            <>
              <div ref={listRef} className={styles.body} aria-live="polite">
                {messages.map(item => (
                  item.sender === 'system'
                    ? <p key={item.id} className={styles.system}>{item.body}</p>
                    : (
                      <div key={item.id} className={item.sender === 'visitor' ? styles.me : styles.bot}>
                        {item.sender === 'staff' && <b className={styles.author}>MIBC team</b>}
                        <p>{item.body}</p>
                        <time dateTime={new Date(item.createdAt).toISOString()}>{time(item.createdAt)}</time>
                      </div>
                    )
                ))}
                {!messages.length && <div className={styles.bot}><span className={styles.typing} aria-label="Loading your chat"><i /><i /><i /></span></div>}
              </div>
              {error && <p className={`${styles.error} ${styles.chatError}`} role="alert">{error}</p>}
              {status === 'closed' ? (
                <div className={styles.footer}>
                  <button type="button" className={styles.primary} onClick={startOver} data-autofocus="">Start a new chat</button>
                </div>
              ) : (
                <div className={styles.footer}>
                  <div className={styles.composer}>
                    <textarea
                      value={draft}
                      onChange={event => setDraft(event.target.value)}
                      onKeyDown={onComposerKey}
                      rows={1}
                      maxLength={1000}
                      placeholder="Type a message"
                      aria-label="Message"
                      data-autofocus=""
                    />
                    <button type="button" className={styles.send} onClick={() => void send()} disabled={busy || !draft.trim()} aria-label="Send">
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                    </button>
                  </div>
                  <button type="button" className={styles.solved} onClick={() => void markSolved()} disabled={busy}>My issue is solved</button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <button
        ref={launcherRef}
        type="button"
        className={styles.launcher}
        aria-expanded={open}
        aria-label={open ? 'Close help' : unread ? `Help, ${unread} new ${unread === 1 ? 'reply' : 'replies'}` : 'Need help? Chat with MIBC'}
        onClick={toggle}
        onPointerEnter={loadContent}
        onFocus={loadContent}
      >
        <span className={styles.launcherIcon} aria-hidden="true">
          <svg className={styles.iconChat} viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" /></svg>
          <svg className={styles.iconClose} viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </span>
        <span className={styles.launcherLabel}>{open ? 'Close' : 'Help'}</span>
        {!open && unread > 0 && <span className={styles.badge} aria-hidden="true">{unread}</span>}
      </button>
    </div>
  );
}
