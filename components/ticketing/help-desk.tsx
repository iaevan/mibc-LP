'use client';

import { useState } from 'react';
import type { Requester, SupportSummary } from './api';
import { FaqEditor } from './faq-editor';
import { SupportPanel } from './support';
import styles from './ticketing.module.css';

type Props = {
  active: boolean;
  username: string;
  request: Requester;
  onUnauthorized: () => void;
  onSummary: (summary: SupportSummary) => void;
};

// Chats with visitors, plus the preset questions the help bubble shows.
// Used by the ticket desk Support tab and the Help desk tab in /admin.
export function HelpDesk({ active, username, request, onUnauthorized, onSummary }: Props) {
  const [mode, setMode] = useState<'chats' | 'questions'>('chats');
  return (
    <div className={styles.helpDesk}>
      <div className={styles.helpDeskSwitch}>
        <div className={`${styles.segmented} ${styles.segmentedTwo}`} role="group" aria-label="Help desk section">
          <button type="button" aria-pressed={mode === 'chats'} onClick={() => setMode('chats')}>Chats</button>
          <button type="button" aria-pressed={mode === 'questions'} onClick={() => setMode('questions')}>Preset questions</button>
        </div>
      </div>
      <div className={styles.helpDeskBody}>
        {mode === 'chats'
          ? <SupportPanel active={active} username={username} request={request} onUnauthorized={onUnauthorized} onSummary={onSummary} />
          : <div className={styles.supportScroll}><FaqEditor request={request} onUnauthorized={onUnauthorized} /></div>}
      </div>
    </div>
  );
}
