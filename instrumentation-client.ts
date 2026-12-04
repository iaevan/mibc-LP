import posthog from 'posthog-js';
import { FORM_URL } from './lib/content';

// These are public ingestion settings, not a personal or management API key.
// Defaults keep GitHub/Cloudflare static builds connected to the same project.
const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN || 'phc_DbtF2v2rM5f4jj4quFvWzDebRTytBxvbhKNsLvgc2Zim';
const host = `${window.location.origin}/mibc-pulse`;

// The organizer ticket desk shows attendee details, so it never loads analytics.
const ticketDesk = ['/ticketmanagement', '/admin'].some(path => window.location.pathname.startsWith(path));

// Cloudflare Web Analytics: cookie-free visit counts for the public pages only.
// The organizer pages (emails, ticket desk, case uploads) hold student details.
const organizerPage = ['/ticketmanagement', '/admin', '/casemanagement'].some(path => window.location.pathname.startsWith(path));
if (['nsumibc.online', 'www.nsumibc.online'].includes(window.location.hostname) && !organizerPage) {
  const beacon = document.createElement('script');
  beacon.defer = true;
  beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  beacon.dataset.cfBeacon = JSON.stringify({ token: '5cef9a1e156246e69564c1a1a74697e7' });
  document.head.appendChild(beacon);
}

if (['nsumibc.online', 'www.nsumibc.online'].includes(window.location.hostname) && !ticketDesk) {
  posthog.init(token, {
    api_host: host,
    ui_host: 'https://us.posthog.com',
    defaults: '2026-08-30',
    person_profiles: 'identified_only',
    autocapture: { dom_event_allowlist: ['click'], capture_copied_text: false },
    capture_heatmaps: { flush_interval_milliseconds: 3000 },
    capture_pageleave: true,
    disable_session_recording: true,
    disable_surveys: true,
    respect_dnt: true,
    persistence: 'localStorage',
  });

  document.addEventListener('click', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest('a');
    if (!link || link.href !== FORM_URL) return;
    const placement = link.closest('header') ? 'header'
      : link.closest('.signal-hero') ? 'hero' : 'closing';
    // Send immediately without delaying or preventing the Google Form navigation.
    posthog.capture('registration_clicked', { placement, destination: FORM_URL }, {
      transport: 'sendBeacon',
      send_instantly: true,
    });
  }, { capture: true });
}
