'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, eventHeaders, formatDateTime, formatTime, type Attendee, type EventInfo, type EventSummary, type ImportPreview, type ImportResult, type RowFields } from './api';
import { downloadBanner, forgetTemplate, generateTickets, uploadBanner } from './banner';
import { downloadCanvas, drawQr, fileSafe, ticketCard } from './qr';
import styles from './ticketing.module.css';

type Filter = 'all' | 'present' | 'absent';
const PAGE = 150;

type Props = {
  event: EventInfo;
  attendees: Attendee[];
  username: string;
  onEvent: (event: EventInfo) => void;
  onUpsert: (attendee: Attendee) => void;
  onRemove: (id: number) => void;
  onReload: () => Promise<void>;
  onLogout: () => void;
  onSwitchEvent: (id: number) => void;
  onOpenMail: () => void;
};

function csvCell(value: string | number | null) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function Dashboard({ event, attendees, username, onEvent, onUpsert, onRemove, onReload, onLogout, onSwitchEvent, onOpenMail }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Attendee | null>(null);
  const [panel, setPanel] = useState<'none' | 'add' | 'import' | 'events' | 'settings'>('none');
  const [ticketRun, setTicketRun] = useState(0);

  // Throwaway test tickets are not part of the headcount.
  const counted = useMemo(() => attendees.filter(attendee => attendee.source !== 'test'), [attendees]);
  const present = counted.filter(attendee => attendee.checkedInAt).length;
  const total = counted.length;
  const rate = total ? Math.round((present / total) * 100) : 0;

  const lastHour = useMemo(() => {
    const since = Date.now() - 3600_000;
    return counted.filter(attendee => (attendee.checkedInAt ?? 0) > since).length;
  }, [counted]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let list = attendees.filter(attendee => {
      if (filter === 'present' && !attendee.checkedInAt) return false;
      if (filter === 'absent' && attendee.checkedInAt) return false;
      if (!needle) return true;
      return [attendee.name, attendee.studentId, attendee.email, attendee.team, attendee.phone].some(value => value?.toLowerCase().includes(needle));
    });
    if (filter === 'present') list = list.slice().sort((a, b) => (b.checkedInAt ?? 0) - (a.checkedInAt ?? 0));
    else list = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [attendees, filter, query]);

  useEffect(() => setLimit(PAGE), [query, filter]);

  // Keep the open detail sheet in step with scans from other phones.
  const current = selected ? attendees.find(attendee => attendee.id === selected.id) ?? null : null;

  function exportCsv() {
    const header = ['Name', 'Team', 'Phone', 'ID', 'Email', 'Status', 'Checked in at', 'Checked in by', 'Added by'];
    const rows = attendees.slice().sort((a, b) => a.name.localeCompare(b.name)).map(attendee => [
      attendee.name, attendee.team, attendee.phone, attendee.studentId, attendee.email, attendee.checkedInAt ? 'Present' : 'Absent',
      attendee.checkedInAt ? new Date(attendee.checkedInAt).toISOString() : '', attendee.checkedInBy, attendee.source,
    ]);
    const csv = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fileSafe(event.name)}-attendance.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return (
    <div className={styles.dashboard}>
      <EventName event={event} onEvent={onEvent} />
      <Checklist
        event={event}
        attendees={attendees}
        onSettings={() => setPanel('settings')}
        onImport={() => setPanel('import')}
        onTickets={() => setTicketRun(run => run + 1)}
        onUpsert={onUpsert}
        onOpenMail={onOpenMail}
      />
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} aria-expanded={panel === 'events'} onClick={() => setPanel(panel === 'events' ? 'none' : 'events')}>Switch or new event</button>
        <button type="button" className={styles.secondary} aria-expanded={panel === 'settings'} onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}>Event settings</button>
      </div>
      {panel === 'events' && <EventSwitcher current={event} onSwitch={id => { setPanel('none'); onSwitchEvent(id); }} onClose={() => setPanel('none')} />}
      {panel === 'settings' && <EventSettings event={event} onEvent={onEvent} onTemplate={() => { void onReload().then(() => setTicketRun(run => run + 1)); }} />}

      <div className={styles.stats}>
        <div className={styles.statWide}>
          <div className={styles.statHead}><span>Attendance</span><b>{rate}%</b></div>
          <div className={styles.meter} role="progressbar" aria-valuenow={rate} aria-valuemin={0} aria-valuemax={100} aria-label="Attendance">
            <span style={{ width: `${rate}%` }} />
          </div>
        </div>
        <div className={styles.stat}><b>{total}</b><span>Registered</span></div>
        <div className={styles.stat}><b>{present}</b><span>Attended</span></div>
        <div className={styles.stat}><b>{total - present}</b><span>Not yet</span></div>
        <div className={styles.stat}><b>{lastHour}</b><span>Last hour</span></div>
      </div>

      <div className={styles.actions}>
        <button type="button" className={styles.secondary} aria-expanded={panel === 'add'} onClick={() => setPanel(panel === 'add' ? 'none' : 'add')}>Add person</button>
        <button type="button" className={styles.secondary} aria-expanded={panel === 'import'} onClick={() => setPanel(panel === 'import' ? 'none' : 'import')}>Import CSV</button>
        <button type="button" className={styles.secondary} onClick={exportCsv} disabled={!total}>Export CSV</button>
      </div>

      {panel === 'add' && <AddPerson onAdded={attendee => { onUpsert(attendee); setSelected(attendee); setPanel('none'); setTicketRun(run => run + 1); }} />}
      {panel === 'import' && <ImportCsv onImported={async () => { await onReload(); setTicketRun(run => run + 1); }} />}
      <TicketMaker event={event} attendees={attendees} trigger={ticketRun} onUpsert={onUpsert} />

      <div className={styles.listTools}>
        <input
          type="search"
          className={styles.search}
          placeholder="Search name, team, ID or email"
          value={query}
          onChange={change => setQuery(change.target.value)}
          aria-label="Search people"
        />
        <div className={styles.segmented} role="group" aria-label="Filter people">
          {(['all', 'present', 'absent'] as Filter[]).map(value => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {value === 'all' ? 'All' : value === 'present' ? 'Attended' : 'Not yet'}
            </button>
          ))}
        </div>
      </div>

      <ul className={styles.people}>
        {visible.slice(0, limit).map(attendee => (
          <li key={attendee.id}>
            <button type="button" onClick={() => setSelected(attendee)}>
              <span className={styles.personText}>
                <b>{attendee.name}</b>
                <small>{[attendee.team, attendee.studentId, attendee.email].filter(Boolean).join(' · ')}</small>
              </span>
              <span className={styles.pill} data-present={attendee.checkedInAt ? 'yes' : 'no'}>
                {attendee.checkedInAt ? formatTime(attendee.checkedInAt) : 'Not yet'}
              </span>
            </button>
          </li>
        ))}
        {!visible.length && <li className={styles.empty}>{total ? 'No one matches this search.' : 'No one is registered yet. Import a CSV or add people.'}</li>}
      </ul>
      {visible.length > limit && (
        <button type="button" className={styles.secondary} onClick={() => setLimit(limit + PAGE)}>Show more ({visible.length - limit} left)</button>
      )}

      <footer className={styles.account}>
        <span>Signed in as <b>{username}</b></span>
        <button type="button" className={styles.linkButton} onClick={onLogout}>Sign out</button>
      </footer>

      {current && (
        <PersonSheet
          attendee={current}
          eventName={event.name}
          onClose={() => setSelected(null)}
          onUpsert={onUpsert}
          onRemove={id => { onRemove(id); setSelected(null); }}
        />
      )}
    </div>
  );
}

function EventName({ event, onEvent }: { event: EventInfo; onEvent: (event: EventInfo) => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const name = String(new FormData(formEvent.currentTarget).get('name') ?? '');
    setBusy(true);
    setError('');
    try {
      const result = await api<{ event: EventInfo }>('event', { method: 'PATCH', body: { name } });
      onEvent(result.event);
      setEditing(false);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <div className={styles.eventName}>
        <span className={styles.kicker}>Event</span>
        <h1>{event.name}</h1>
        <button type="button" className={styles.linkButton} onClick={() => setEditing(true)}>Edit name</button>
      </div>
    );
  }
  return (
    <form className={styles.eventForm} onSubmit={save}>
      <label>
        <span>Event name</span>
        <input name="name" defaultValue={event.name} maxLength={120} required autoFocus />
      </label>
      {error && <p className={styles.errorText} role="alert">{error}</p>}
      <div className={styles.row}>
        <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className={styles.secondary} onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>
  );
}

function AddPerson({ onAdded }: { onAdded: (attendee: Attendee) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const form = new FormData(formEvent.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await api<{ attendee: Attendee }>('attendees', {
        method: 'POST',
        body: { name: form.get('name'), studentId: form.get('studentId'), email: form.get('email'), phone: form.get('phone'), team: form.get('team') },
      });
      onAdded(result.attendee);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not add this person');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.card} onSubmit={submit}>
      <h2>Add a person</h2>
      <label><span>Full name</span><input name="name" required maxLength={120} autoComplete="off" /></label>
      <label><span>Email</span><input name="email" type="email" maxLength={160} autoComplete="off" autoCapitalize="none" /></label>
      <label><span>Phone</span><input name="phone" type="tel" maxLength={30} autoComplete="off" /></label>
      <label><span>Team name</span><input name="team" maxLength={80} autoComplete="off" /></label>
      <label><span>Student ID (optional)</span><input name="studentId" inputMode="numeric" maxLength={40} autoComplete="off" /></label>
      {error && <p className={styles.errorText} role="alert">{error}</p>}
      <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Adding…' : 'Add and show QR'}</button>
    </form>
  );
}

const SAMPLE_CSV = 'Name,Email,Phone,Team name\nAyesha Rahman,ayesha@example.com,01711000000,Team Alpha\nTanvir Hasan,tanvir@example.com,01811000000,Team Beta\n';

function downloadSampleCsv() {
  const url = URL.createObjectURL(new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'participants-sample.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// Step 1 reads the file and shows what would happen. Nothing is saved until the
// organizer presses Import, so a wrong file or column costs nothing.
function ImportCsv({ onImported }: { onImported: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  // Corrections typed in the preview, keyed by the row number in the file.
  const [fixes, setFixes] = useState<Record<number, RowFields>>({});
  const [openLine, setOpenLine] = useState<number | null>(null);
  const [draft, setDraft] = useState<RowFields | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function choose(change: ChangeEvent<HTMLInputElement>) {
    const file = change.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setMessage('');
    setError('');
    setPreview(null);
    try {
      if (file.size > 5_000_000) throw new Error('Use a CSV smaller than 5 MB');
      const text = await file.text();
      const result = await api<{ preview: ImportPreview }>('attendees/import', { method: 'POST', body: { csv: text, dryRun: true } });
      setCsv(text);
      setFixes({});
      setOpenLine(null);
      setPreview(result.preview);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not read that file');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const result = await api<ImportResult>('attendees/import', { method: 'POST', body: { csv, fixes } });
      setPreview(null);
      setCsv('');
      setFixes({});
      setOpenLine(null);
      await onImported();
      setMessage(`Added ${result.added.length} people. Their tickets are being drawn now.`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  }

  function startFix(line: number, row: RowFields) {
    setOpenLine(line);
    setDraft({ ...row });
    setError('');
  }

  // Saves the typed correction and checks the whole file again, so the counts stay true.
  async function applyFix(line: number) {
    if (!draft) return;
    const next = { ...fixes, [line]: draft };
    setBusy(true);
    setError('');
    try {
      const result = await api<{ preview: ImportPreview }>('attendees/import', { method: 'POST', body: { csv, fixes: next, dryRun: true } });
      setFixes(next);
      setPreview(result.preview);
      setOpenLine(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not check that change');
    } finally {
      setBusy(false);
    }
  }

  function problemRow(item: { line: number | null; reason: string; row: RowFields }, index: number) {
    const line = item.line;
    const open = line !== null && openLine === line && draft !== null;
    const field = (key: keyof RowFields, label: string, type = 'text') => (
      <label><span>{label}</span><input type={type} value={draft?.[key] ?? ''} maxLength={160} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={change => setDraft(current => (current ? { ...current, [key]: change.target.value } : current))} /></label>
    );
    return (
      <li key={line ?? index}>
        {line ? `Row ${line}: ` : ''}{item.row.name || 'No name'}. {item.reason}.{' '}
        {line !== null && !open && <button type="button" className={styles.linkButton} disabled={busy} onClick={() => startFix(line, item.row)}>Fix this row</button>}
        {open && line !== null && (
          <div className={styles.editForm}>
            {field('name', 'Full name')}
            {field('email', 'Email', 'email')}
            {field('phone', 'Phone', 'tel')}
            {field('team', 'Team name')}
            {field('studentId', 'Student ID')}
            <div className={styles.row}>
              <button type="button" className={styles.primary} disabled={busy} onClick={() => applyFix(line)}>{busy ? 'Checking…' : 'Save and check'}</button>
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => setOpenLine(null)}>Cancel</button>
            </div>
          </div>
        )}
      </li>
    );
  }

  const fixedCount = Object.keys(fixes).length;
  const missingColumns = preview ? [!preview.columns.email && 'Email', !preview.columns.phone && 'Phone', !preview.columns.team && 'Team'].filter(Boolean) : [];

  return (
    <div className={styles.card}>
      <h2>Add people from a CSV</h2>
      <p className={styles.hint}>
        Save your sheet as CSV with the columns <b>Name</b>, <b>Email</b>, <b>Phone</b> and <b>Team name</b>. Only Name is required, but a person without an email cannot be sent a ticket.
        You will see a preview before anything is saved.
      </p>
      <button type="button" className={styles.linkButton} onClick={downloadSampleCsv}>Download a sample CSV</button>
      {!preview && (
        <label className={styles.fileButton}>
          <input ref={input} type="file" accept=".csv,text/csv" onChange={choose} disabled={busy} />
          <span>{busy ? 'Reading…' : 'Choose CSV file'}</span>
        </label>
      )}

      {preview && (
        <div className={styles.preview}>
          <p><b>{preview.ready}</b> of {preview.total} rows are ready to import.</p>
          {preview.sample.length > 0 && (
            <ul className={styles.previewSample}>
              {preview.sample.map((person, index) => (
                <li key={index}>{[person.name, person.team, person.email, person.phone].filter(Boolean).join(' · ')}</li>
              ))}
            </ul>
          )}
          {missingColumns.length > 0 && <p className={styles.mailAlert} role="alert">No {missingColumns.join(', ')} column found in this file. Check the column names in the first row.</p>}
          {preview.noEmail > 0 && preview.columns.email && <p className={styles.mailAlert} role="alert">{preview.noEmail} {preview.noEmail === 1 ? 'person has' : 'people have'} no email, so no ticket can be emailed to them.</p>}
          {preview.skippedCount > 0 && (
            <details open>
              <summary>{preview.skippedCount} skipped as already on this event</summary>
              <ul className={styles.previewList}>{preview.skipped.map(problemRow)}</ul>
            </details>
          )}
          {preview.invalidCount > 0 && (
            <details open>
              <summary>{preview.invalidCount} {preview.invalidCount === 1 ? 'row has' : 'rows have'} a problem and will be left out unless you fix {preview.invalidCount === 1 ? 'it' : 'them'}</summary>
              <ul className={styles.previewList}>{preview.invalid.map(problemRow)}</ul>
            </details>
          )}
          {fixedCount > 0 && <p className={styles.hint}>You corrected {fixedCount} {fixedCount === 1 ? 'row' : 'rows'} here. Your CSV file itself is not changed.</p>}
          <div className={styles.row}>
            <button type="button" className={styles.primary} disabled={busy || !preview.ready} onClick={confirm}>{busy ? 'Importing…' : `Import ${preview.ready} ${preview.ready === 1 ? 'person' : 'people'}`}</button>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setPreview(null); setCsv(''); setFixes({}); setOpenLine(null); }}>Choose another file</button>
          </div>
        </div>
      )}
      {message && <p className={styles.success} role="status">{message}</p>}
      {error && <p className={styles.errorText} role="alert">{error}</p>}
    </div>
  );
}

const MAIL_TEXT: Record<string, string> = {
  pending: 'Queued',
  sending: 'Sending now',
  sent: 'Sent',
  failed: 'Failed',
};

function queuedMessage(state: string) {
  return state === 'paused'
    ? 'Queued, but sending is paused. Resume it in the Mail tab.'
    : 'Queued. The sender picks it up within about 10 minutes, or start it from GitHub Actions.';
}

function PersonSheet({ attendee, eventName, onClose, onUpsert, onRemove }: {
  attendee: Attendee; eventName: string; onClose: () => void; onUpsert: (attendee: Attendee) => void; onRemove: (id: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (context) drawQr(context, attendee.token, 0, 0, 300);
  }, [attendee.token, editing]);

  useEffect(() => {
    const onKey = (keyEvent: KeyboardEvent) => { if (keyEvent.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function run(task: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      // Notices set during the task stay visible if a later step fails.
      await task();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  async function resend(person: Attendee) {
    const result = await api<{ queued: boolean; state: string }>('mail/resend', { method: 'POST', body: { id: person.id } });
    onUpsert({ ...person, mailStatus: 'pending', mailSentAt: null });
    return queuedMessage(result.state);
  }

  async function save(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const form = new FormData(formEvent.currentTarget);
    const sendAgain = form.get('sendAgain') === 'on';
    await run(async () => {
      const result = await api<{ attendee: Attendee; ticketChanged: boolean }>(`attendees/${attendee.id}`, {
        method: 'PATCH',
        body: { name: form.get('name'), studentId: form.get('studentId'), email: form.get('email'), phone: form.get('phone'), team: form.get('team') },
      });
      let person = result.attendee;
      onUpsert(person);
      setEditing(false);
      const steps = ['Details saved.'];
      if (result.ticketChanged) {
        person = await uploadBanner(person);
        onUpsert(person);
        steps.push('Ticket rebuilt with the new details.');
      }
      setNotice(steps.join(' '));
      if (sendAgain) {
        steps.push(await resend(person));
        setNotice(steps.join(' '));
      }
    }, 'Could not save');
  }

  async function setPresent(present: boolean) {
    await run(async () => {
      const result = await api<{ attendee: Attendee }>(`attendees/${attendee.id}/attendance`, { method: 'POST', body: { present } });
      onUpsert(result.attendee);
    }, 'Could not update');
  }

  async function removePerson() {
    if (!window.confirm(`Remove ${attendee.name} from the list? Their QR code will stop working.`)) return;
    await run(async () => {
      await api(`attendees/${attendee.id}`, { method: 'DELETE' });
      onRemove(attendee.id);
    }, 'Could not remove');
  }

  const mailText = !attendee.email ? 'No email address'
    : attendee.mailStatus === 'sent' && attendee.mailSentAt ? `Sent ${formatDateTime(attendee.mailSentAt)}`
      : MAIL_TEXT[attendee.mailStatus ?? ''] ?? 'Not sent yet';

  return (
    <div className={styles.sheetBackdrop} onClick={onClose}>
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={attendee.name} onClick={click => click.stopPropagation()}>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">×</button>
        <h2>{attendee.name}</h2>
        {editing ? (
          <form className={styles.editForm} onSubmit={save}>
            <label><span>Full name</span><input name="name" defaultValue={attendee.name} required maxLength={120} autoComplete="off" /></label>
            <label><span>Team name</span><input name="team" defaultValue={attendee.team ?? ''} maxLength={80} autoComplete="off" /></label>
            <label><span>Phone</span><input name="phone" type="tel" defaultValue={attendee.phone ?? ''} maxLength={30} autoComplete="off" /></label>
            <label><span>Student ID</span><input name="studentId" defaultValue={attendee.studentId ?? ''} inputMode="numeric" maxLength={40} autoComplete="off" /></label>
            <label><span>Email</span><input name="email" type="email" defaultValue={attendee.email ?? ''} maxLength={160} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
            <label className={styles.checkRow}>
              <input type="checkbox" name="sendAgain" defaultChecked />
              <span>Email the ticket to these details</span>
            </label>
            <p className={styles.hint}>A new name, team or ID also rebuilds their banner ticket. Their QR code stays the same.</p>
            {error && <p className={styles.errorText} role="alert">{error}</p>}
            <div className={styles.row}>
              <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setEditing(false); setError(''); }}>Cancel</button>
            </div>
          </form>
        ) : (
          <>
            <dl className={styles.details}>
              <div><dt>Team</dt><dd>{attendee.team || 'None'}</dd></div>
              <div><dt>Phone</dt><dd>{attendee.phone || 'None'}</dd></div>
              <div><dt>Student ID</dt><dd>{attendee.studentId || 'None'}</dd></div>
              <div><dt>Email</dt><dd>{attendee.email || 'None'}</dd></div>
              <div><dt>Ticket email</dt><dd>{mailText}</dd></div>
              <div><dt>Status</dt><dd>{attendee.checkedInAt ? `Attended, ${formatDateTime(attendee.checkedInAt)}${attendee.checkedInBy ? ` by ${attendee.checkedInBy}` : ''}` : 'Not checked in'}</dd></div>
              <div><dt>Ticket code</dt><dd className={styles.mono}>{attendee.token}</dd></div>
            </dl>
            <canvas ref={canvas} width={300} height={300} className={styles.qr} aria-label={`QR code for ${attendee.name}`} />
            {notice && <p className={styles.success} role="status">{notice}</p>}
            {error && <p className={styles.errorText} role="alert">{error}</p>}
            <div className={styles.sheetActions}>
              {attendee.checkedInAt
                ? <button type="button" className={styles.secondary} disabled={busy} onClick={() => setPresent(false)}>Undo check-in</button>
                : <button type="button" className={styles.primary} disabled={busy} onClick={() => setPresent(true)}>Mark as attended</button>}
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setEditing(true); setNotice(''); setError(''); }}>Edit details</button>
              <button
                type="button"
                className={styles.secondary}
                disabled={busy || !attendee.email || attendee.mailStatus === 'pending' || attendee.mailStatus === 'sending'}
                onClick={() => run(async () => {
                  const person = attendee.ticketReady === false ? await uploadBanner(attendee) : attendee;
                  setNotice(await resend(person));
                }, 'Could not queue the email')}
              >
                {attendee.mailStatus === 'pending' ? 'Ticket email queued' : 'Resend ticket email'}
              </button>
              <button
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={() => run(async () => {
                  try { await downloadBanner(attendee, `${fileSafe(attendee.name)}-ticket.jpg`); }
                  catch { downloadCanvas(ticketCard(attendee, eventName), `${fileSafe(attendee.name)}-qr.png`); }
                }, 'Could not download')}
              >
                Download ticket
              </button>
              <button type="button" className={styles.danger} disabled={busy} onClick={removePerson}>Remove</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const DEFAULT_SUBJECT = 'Your ticket for {event}';
const DEFAULT_BODY = `Dear {name},

You are registered for {event}.

Team: {team}
Date: {date}
Time: {time}
Venue: {venue}

Your entry ticket is attached to this email. Please bring it, on your phone or printed, and show the QR code at the entrance.

Warm regards,
NSU MIBC`;

function EventSwitcher({ current, onSwitch, onClose }: { current: EventInfo; onSwitch: (id: number) => void; onClose: () => void }) {
  const [events, setEvents] = useState<EventSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setEvents((await api<{ events: EventSummary[] }>('events')).events); }
    catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not load events'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const form = new FormData(formEvent.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await api<{ event: EventInfo }>('events', {
        method: 'POST',
        body: {
          name: form.get('name'), eventDate: form.get('eventDate'), eventTime: form.get('eventTime'), venue: form.get('venue'),
          copyFrom: form.get('copy') === 'on' ? current.id : null,
        },
      });
      onSwitch(result.event.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not create the event');
      setBusy(false);
    }
  }

  async function remove(event: EventSummary) {
    if (!window.confirm(`Delete the empty event "${event.name}"?`)) return;
    try { await api(`events/${event.id}`, { method: 'DELETE' }); await load(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not delete'); }
  }

  return (
    <div className={styles.card}>
      <h2>Events</h2>
      <ul className={styles.eventList}>
        {(events ?? []).map(event => (
          <li key={event.id}>
            <button type="button" aria-current={event.id === current.id ? 'true' : undefined} onClick={() => (event.id === current.id ? onClose() : onSwitch(event.id))}>
              <span className={styles.personText}>
                <b>{event.name}</b>
                <small>{[event.eventDate, event.venue].filter(Boolean).join(' · ') || 'No date yet'} · {event.present}/{event.total} attended</small>
              </span>
              {event.id === current.id && <span className={styles.pill} data-present="yes">Open</span>}
            </button>
            {event.id !== 1 && event.total === 0 && event.id !== current.id && (
              <button type="button" className={styles.linkButton} onClick={() => remove(event)}>Delete</button>
            )}
          </li>
        ))}
        {!events && !error && <li className={styles.empty}>Loading…</li>}
      </ul>
      {error && <p className={styles.errorText} role="alert">{error}</p>}
      {!creating ? (
        <button type="button" className={styles.primary} onClick={() => setCreating(true)}>New event</button>
      ) : (
        <form className={styles.editForm} onSubmit={create}>
          <label><span>Event name</span><input name="name" required maxLength={120} autoFocus autoComplete="off" /></label>
          <label><span>Date</span><input name="eventDate" maxLength={60} placeholder="12th December, 2026" autoComplete="off" /></label>
          <label><span>Time</span><input name="eventTime" maxLength={40} placeholder="6PM" autoComplete="off" /></label>
          <label><span>Venue</span><input name="venue" maxLength={120} autoComplete="off" /></label>
          <label className={styles.checkRow}>
            <input type="checkbox" name="copy" defaultChecked />
            <span>Copy the email text and banner design from {current.name}</span>
          </label>
          <div className={styles.row}>
            <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Creating…' : 'Create and open'}</button>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => setCreating(false)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}

function EventSettings({ event, onEvent, onTemplate }: { event: EventInfo; onEvent: (event: EventInfo) => void; onTemplate: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function save(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const form = new FormData(formEvent.currentTarget);
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const result = await api<{ event: EventInfo }>('event', {
        method: 'PATCH',
        body: {
          name: form.get('name'), eventDate: form.get('eventDate'), eventTime: form.get('eventTime'), venue: form.get('venue'),
          emailSubject: form.get('emailSubject'), emailBody: form.get('emailBody'),
        },
      });
      onEvent(result.event);
      setMessage('Saved. Emails not yet sent will use the new text.');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function uploadTemplate(change: ChangeEvent<HTMLInputElement>) {
    const file = change.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const response = await fetch('/api/tm/ticket-template', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { ...eventHeaders(), 'content-type': file.type || 'application/octet-stream' },
        body: file,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not upload the design');
      forgetTemplate();
      onEvent(data.event as EventInfo);
      onTemplate();
      setMessage('Banner design saved. Tickets are being redrawn with it.');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not upload the design');
    } finally {
      setBusy(false);
      change.target.value = '';
    }
  }

  return (
    <form className={styles.card} onSubmit={save} key={event.updatedAt}>
      <h2>Event settings</h2>
      <label><span>Event name</span><input name="name" defaultValue={event.name} maxLength={120} required autoComplete="off" /></label>
      <label><span>Date</span><input name="eventDate" defaultValue={event.eventDate} maxLength={60} placeholder="12th December, 2026" autoComplete="off" /></label>
      <label><span>Time</span><input name="eventTime" defaultValue={event.eventTime} maxLength={40} placeholder="6PM" autoComplete="off" /></label>
      <label><span>Venue</span><input name="venue" defaultValue={event.venue} maxLength={120} autoComplete="off" /></label>

      <h2>Ticket email</h2>
      {!event.emailBody && <p className={styles.hint}>This event still sends the original orientation email. Write new text below to replace it.</p>}
      <label><span>Subject</span><input name="emailSubject" defaultValue={event.emailBody ? event.emailSubject ?? DEFAULT_SUBJECT : ''} maxLength={200} autoComplete="off" /></label>
      <label><span>Message</span><textarea name="emailBody" defaultValue={event.emailBody ?? ''} rows={12} maxLength={8000} placeholder={DEFAULT_BODY} /></label>
      <p className={styles.hint}>
        Fill in each person with <code>{'{name}'}</code> <code>{'{team}'}</code> <code>{'{event}'}</code> <code>{'{date}'}</code> <code>{'{time}'}</code> <code>{'{venue}'}</code>.
        A line whose value is empty, such as Team for someone with no team, is left out. Leave a blank line between paragraphs. The ticket image is attached automatically.
      </p>
      <div className={styles.row}>
        <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
      </div>

      <h2>Banner design</h2>
      <p className={styles.hint}>
        {event.hasTemplate ? 'A banner design is saved for this event.' : 'No banner design yet.'} Upload a PNG, JPG or WebP with one plain white square.
        The QR code goes in the square, the name above it and the team and ID below it.
      </p>
      <label className={styles.fileButton}>
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadTemplate} disabled={busy} />
        <span>{event.hasTemplate ? 'Replace banner design' : 'Upload banner design'}</span>
      </label>
      {message && <p className={styles.success} role="status">{message}</p>}
      {error && <p className={styles.errorText} role="alert">{error}</p>}
    </form>
  );
}

// Draws the banner ticket for everyone who needs one. Runs by itself after an
// import or an added person, and the button covers anything left over.
function TicketMaker({ event, attendees, trigger, onUpsert }: { event: EventInfo; attendees: Attendee[]; trigger: number; onUpsert: (attendee: Attendee) => void }) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const running = useRef(false);
  const latest = useRef(attendees);
  latest.current = attendees;
  const missing = attendees.filter(person => !person.ticketReady);

  const run = useCallback(async () => {
    if (running.current) return;
    const todo = latest.current.filter(person => !person.ticketReady);
    if (!todo.length) return;
    running.current = true;
    setProblems([]);
    setProgress({ done: 0, total: todo.length });
    try {
      const failures = await generateTickets(todo, (done, total, saved) => {
        setProgress({ done, total });
        onUpsert(saved);
      });
      setProblems(failures.slice(0, 5));
    } finally {
      running.current = false;
      setProgress(null);
    }
  }, [onUpsert]);

  useEffect(() => {
    if (trigger > 0 && event.hasTemplate) void run();
  }, [trigger, event.hasTemplate, run]);

  if (!attendees.length) return null;
  if (!missing.length && !progress && !problems.length) {
    return <p className={styles.hint}>All {attendees.length} tickets are ready. Open the Mail tab to send them.</p>;
  }
  return (
    <div className={styles.card}>
      <h2>Tickets</h2>
      {progress ? (
        <>
          <p className={styles.hint}>Drawing tickets: {progress.done} of {progress.total}. Keep this page open.</p>
          <div className={styles.meter} role="progressbar" aria-valuenow={progress.done} aria-valuemin={0} aria-valuemax={progress.total}>
            <span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
        </>
      ) : !event.hasTemplate ? (
        <p className={styles.hint}>{missing.length} {missing.length === 1 ? 'person needs' : 'people need'} a ticket. Upload the banner design in Event settings and they are drawn automatically.</p>
      ) : (
        <>
          {missing.length > 0 && <p className={styles.hint}>{missing.length} {missing.length === 1 ? 'person has' : 'people have'} no ticket yet.</p>}
          {missing.length > 0 && <button type="button" className={styles.primary} onClick={() => void run()}>Generate {missing.length} {missing.length === 1 ? 'ticket' : 'tickets'}</button>}
        </>
      )}
      {problems.map(problem => <p key={problem} className={styles.errorText} role="alert">{problem}</p>)}
    </div>
  );
}

// Sends a real sample ticket email to an address the organizer types.
function TestEmail({ event, onUpsert, onOpenMail }: { event: EventInfo; onUpsert: (attendee: Attendee) => void; onOpenMail: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [queued, setQueued] = useState(false);

  async function send(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const email = String(new FormData(formEvent.currentTarget).get('email') ?? '');
    setBusy(true);
    setError('');
    try {
      const made = await api<{ attendee: Attendee }>('test-person', { method: 'POST', body: { email } });
      const ready = await uploadBanner(made.attendee);
      onUpsert(ready);
      await api('mail/start', { method: 'POST', body: { scope: 'test' } });
      setQueued(true);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not send the test');
    } finally {
      setBusy(false);
    }
  }

  if (queued) {
    return (
      <div className={styles.stepNote}>
        <p>Test queued. One more step: open the Mail tab and follow the box that says to press <b>Run workflow</b> on GitHub. The test arrives within a minute or two after that.</p>
        <button type="button" className={styles.primary} onClick={onOpenMail}>Open the Mail tab</button>
      </div>
    );
  }
  return (
    <form className={styles.stepNote} onSubmit={send}>
      <label><span>Send a sample ticket to</span><input name="email" type="email" required maxLength={160} autoComplete="email" autoCapitalize="none" placeholder="your own email address" /></label>
      {!event.hasTemplate && <p className={styles.hint}>Upload the banner design first.</p>}
      {error && <p className={styles.errorText} role="alert">{error}</p>}
      <button type="submit" className={styles.primary} disabled={busy || !event.hasTemplate}>{busy ? 'Preparing…' : 'Send me a test email'}</button>
    </form>
  );
}

type Step = { key: string; title: string; done: boolean; detail: string; optional?: boolean };

// One ordered list, so nobody has to remember what comes next. The first step
// that is not done is highlighted and has the button for it.
function Checklist({ event, attendees, onSettings, onImport, onTickets, onUpsert, onOpenMail }: {
  event: EventInfo;
  attendees: Attendee[];
  onSettings: () => void;
  onImport: () => void;
  onTickets: () => void;
  onUpsert: (attendee: Attendee) => void;
  onOpenMail: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const real = attendees.filter(person => person.source !== 'test');
  const withEmail = real.filter(person => person.email);
  const missingTickets = real.filter(person => !person.ticketReady).length;
  const notEmailed = real.length - withEmail.length;
  const sentCount = withEmail.filter(person => person.mailStatus === 'sent').length;
  const tested = attendees.some(person => person.source === 'test' && person.mailStatus === 'sent');

  const steps: Step[] = [
    { key: 'details', title: 'Event details and email wording', done: Boolean(event.eventDate && event.venue), detail: 'Add the date, time and venue, and read the email text.' },
    { key: 'banner', title: 'Banner design', done: event.hasTemplate, detail: 'Upload the ticket image with one white square for the QR code.' },
    { key: 'people', title: 'Add the participants', done: real.length > 0, detail: notEmailed && real.length ? `${notEmailed} of ${real.length} have no email and will not be emailed.` : 'Import a CSV with name, email, phone and team.' },
    { key: 'tickets', title: 'Tickets drawn', done: real.length > 0 && missingTickets === 0, detail: missingTickets ? `${missingTickets} still need a ticket.` : 'Each person gets a ticket with their own QR code.' },
    { key: 'test', title: 'Send yourself a test', done: tested, detail: 'See the real email before everyone gets it. Recommended.', optional: true },
    { key: 'send', title: 'Send to everyone', done: withEmail.length > 0 && sentCount === withEmail.length, detail: withEmail.length ? `${sentCount} of ${withEmail.length} sent.` : 'Open the Mail tab and press Send to everyone.' },
  ];
  const required = steps.filter(step => !step.optional);
  const ready = required.slice(0, 4).every(step => step.done);
  const current = steps.find(step => !step.done && !(step.optional && !ready)) ?? null;
  const doneCount = steps.filter(step => step.done).length;

  function action(step: Step) {
    if (step.key === 'details') return <button type="button" className={styles.primary} onClick={onSettings}>Open event settings</button>;
    if (step.key === 'banner') return <button type="button" className={styles.primary} onClick={onSettings}>Upload banner design</button>;
    if (step.key === 'people') return <button type="button" className={styles.primary} onClick={onImport}>Import participants</button>;
    if (step.key === 'tickets') return event.hasTemplate
      ? <button type="button" className={styles.primary} onClick={onTickets}>Generate tickets</button>
      : <p className={styles.hint}>Upload the banner design first.</p>;
    if (step.key === 'test') return testing ? <TestEmail event={event} onUpsert={onUpsert} onOpenMail={onOpenMail} /> : (
      <div className={styles.row}>
        <button type="button" className={styles.primary} onClick={() => setTesting(true)}>Send me a test</button>
        <button type="button" className={styles.secondary} onClick={onOpenMail}>Skip to sending</button>
      </div>
    );
    return <button type="button" className={styles.primary} onClick={onOpenMail}>Open the Mail tab</button>;
  }

  return (
    <section className={styles.card} aria-label="Setup steps">
      <h2>Get this event ready <small className={styles.stepCount}>{doneCount} of {steps.length} done</small></h2>
      <ol className={styles.steps}>
        {steps.map((step, index) => (
          <li key={step.key} data-done={step.done} data-current={current?.key === step.key}>
            <span className={styles.stepMark} aria-hidden="true">{step.done ? '✓' : index + 1}</span>
            <div>
              <b>{step.title}{step.optional && !step.done ? ' (recommended)' : ''}</b>
              {(current?.key === step.key || !step.done) && <small>{step.detail}</small>}
              {current?.key === step.key && <div className={styles.stepAction}>{action(step)}</div>}
            </div>
          </li>
        ))}
      </ol>
      {!current && <p className={styles.success}>Everything is sent. On the day, open the Scan tab and scan each ticket at the door.</p>}
    </section>
  );
}
