# Beyond the Ordinary: MIBC Recruitment

## Current live version

Only the Signal layout at `/` is published. The other four layouts are retained in `archive/layouts/` and are not exported or available on the live site. The layout switcher has been removed. The supplied official club logo is used in the header and footer, with phone navigation, readable content, and a compact single-column recruitment flow.

The sections below describe the original five-layout concept collection.

Five complete, responsive recruitment landing pages for the **Marketing and International Business Club of North South University**. Built in Next.js with a static export, original campaign copy, local fonts, and one generated artwork.

Live website: https://nsumibc.online/

## Social link previews

The current Recruitment 10.0 page uses `public/og/mibc-recruitment-10-v2.jpg` for Open Graph previews and X's large-image card. The image is a public 1200×630 JPEG with a prominent “Join the recruitment” call to action. `app/layout.tsx` defines the production URL, canonical link, preview title, description, image dimensions, and image alt text. These tags are included in static HTML, so preview crawlers do not need JavaScript.

The generated artwork's exact prompt is in `docs/og-image-v2-prompt.txt`. Keep future image filenames versioned and update both Open Graph and X metadata when replacing the artwork. Social apps cache previews independently; an already-shared URL may need a fresh scrape or platform cache refresh. Search indexing is enabled for the production homepage. `robots.txt` permits public assets and points crawlers to the root-only `sitemap.xml`. `lib/site.ts` defines the canonical domain and factual Organization, WebSite, and WebPage structured data. The registration destination in `lib/content.ts` still needs the actual recruitment form URL.

## Production checks

Run `npm run build` before publishing. It automatically runs the site checks; `npm run check:site` reruns them against an existing export. The checks verify indexing, canonical and social URLs, structured data, a single-page sitemap, responsive hero assets, and the noindex error page. The site is statically exported, so content and navigation remain available without JavaScript and no database or application server is involved. Cloudflare serves the files with the caching and security headers in `public/_headers`.

## Preview the five layouts

| Layout | Route | Direction |
| --- | --- | --- |
| Signal | `/` | Cinematic burgundy, a crimson glass sculpture, and angular linework |
| Edition | `/edition/` | Warm paper, magazine typography, and an interactive campaign poster |
| Orbit | `/orbit/` | Dark atlas, an interactive dotted globe, and topic controls |
| Studio | `/studio/` | Bold coral, oversized typography, paper artifacts, and discipline accordions |
| Invitation | `/invitation/` | Burgundy and ivory, a sticky invitation panel, and a personal letter |

A floating navigator switches between the five concepts. Every final application button links to **https://forms.google.com**.

## Run locally

The team works inside Docker, so you need Docker Desktop but not Node. Setup, commands and troubleshooting are in [docs/docker.md](docs/docker.md).

```sh
docker compose up site                       # live preview at http://localhost:3000
docker compose run --rm site npm run build   # production build and site checks
```

Every `npm` command in this README runs inside the container: put `docker compose run --rm site` in front of it. For example, `docker compose run --rm site npm run typecheck` checks TypeScript. The build produces the complete static website in `out/`.

## Deploy to Cloudflare Workers

The project is configured as the **mibc-recruitment** Worker in `wrangler.jsonc`. With Wrangler logged in to the configured account, deploy all five pages with:

```sh
npm run deploy
```

This builds the Next.js static export and uploads `out/` using the project’s local Wrangler installation. Direct page links use trailing slashes, and unknown routes return the exported 404 page. For a local Cloudflare preview, run `npm run build` followed by `npm run cloudflare:dev`.

The Worker serves static assets directly and does not require secrets, environment variables, or a server adapter. Generate configuration types after changing Wrangler settings with `npx wrangler types --include-runtime false`.

Official reference: https://developers.cloudflare.com/workers/static-assets/get-started/

### Alternative: Cloudflare Pages

For **Cloudflare Pages**, choose the Next.js Static HTML Export preset, use `npm run build` as the build command, and set `out` as the output directory. No environment variables, database, API keys, or server runtime are required.

This project uses no request-time Next.js features.

Official reference: https://developers.cloudflare.com/pages/framework-guides/nextjs/deploy-a-static-nextjs-site/

## Case files for participants

Organizers sign in at `https://nsumibc.online/casemanagement/` with their ticket desk organizer ID. Upload a case PDF (up to 25 MB) with a title and an optional note, and the dashboard gives a link like `https://nsumibc.online/case/<code>/` to share with participants. Anyone with the link can read the case in the browser (page jump, zoom, full screen) and download it when downloads are allowed. Each case can be edited, have its PDF replaced (the link stays the same), switched to view only, hidden, or deleted, and the dashboard counts views and downloads.

- `worker/cases.mjs` serves the organizer API under `/api/tm/cases` (same session as the ticket desk) and the public API under `/api/cases/<code>`.
- Case details live in the `cases` table of the `mibc-tickets` D1 database (`migrations/0004_cases.sql`; the Worker also creates the table on first use). PDF bytes are stored in the `TICKET_IMAGES` KV namespace under `case-file:<code>`.
- Links use random 12 character codes, so cases cannot be found by guessing. View only hides the download buttons and blocks the download URL, but participants can still screenshot pages.
- The viewer uses PDF.js, copied into `public/pdfjs/<version>/` from the `pdfjs-dist` package. Files there are cached for a year, so an upgrade goes in a new version folder; update `PDFJS_BASE` in `components/cases/pdf-viewer.tsx` and the preload link in `worker/cases.mjs`.

## Ticket desk (event check-in)

Organizers sign in at `https://nsumibc.online/ticketmanagement/` on their phones. The **Scan** tab opens the rear camera and keeps it running. Each ticket QR is checked against the attendee list on the phone first, so the result card appears instantly; the check-in then syncs to the server. A card stays for 5 seconds: green for checked in, amber for already checked in (with the first scan time and organizer), red for unknown codes. Scans made while offline are saved on the phone and sync later. The **Event** tab edits the event name, shows attendance numbers, lists everyone with search and filters, marks people present by hand, adds people one at a time or from a CSV, exports attendance as CSV, and shows or downloads any person's QR. Tap a person, then **Edit details** to correct a name, student ID or email: a new name or ID rebuilds their banner ticket in the browser from the stored template (the QR code stays the same), and **Resend ticket email** queues just that person for the mail sender.

How it works:

- `worker/ticketing.mjs` serves the `/api/tm/*` API from the existing Worker, backed by the Cloudflare D1 database `mibc-tickets` (binding `DB`). The schema is in `migrations/`.
- QR codes hold only a random 12 character ticket code, never personal details. It fits a version 1 QR code, the smallest and fastest to scan, and it cannot be guessed or forged.
- Organizer passwords are stored as PBKDF2 hashes. Sessions are HttpOnly cookies that last 24 hours. Repeated wrong passwords are blocked for 15 minutes.
- The page is not indexed, loads no analytics, and is the only page allowed to use the camera.
- `components/ticketing/` holds the organizer app. Scanning uses the browser's built-in QR detector where it exists and `jsQR` on iPhone.

Local tools (all output goes to the gitignored `tickets/` folder, which holds attendee data, the banner template, rendered tickets and organizer logins; never commit it):

```sh
npm run db:migrate:remote                                      # create or update the database tables
npm run tickets -- organizer <id> --remote                     # add an organizer; login saved in tickets/organizer-logins.txt
npm run tickets -- import tickets/attendees.csv --remote       # add people from a CSV (Name, ID, Email columns)
npm run tickets -- render --remote                             # make banner tickets in tickets/output/
```

Leave out `--remote` to use the local development database with `npm run build` and `npm run cloudflare:dev`. The render command finds the white square on `tickets/template.png` (or `.jpg`/`.webp`), puts the QR inside it, the person's name above it and their student ID below it. `tickets/output/tickets.csv` maps each ticket file to its person and code for sending. People added from the dashboard get a plain QR pass from their detail sheet, or run the render command again to make their banner ticket. Importing the same CSV again skips student IDs that are already registered.

### Running more events

The Event tab opens with a **Get this event ready** checklist that walks through the steps in order and shows the button for the next one: event details, banner design, participants, tickets, a test email to yourself, then Send to everyone. Importing a CSV shows a preview first (how many rows are ready, which are duplicates or wrong) and saves nothing until you confirm; a sample CSV can be downloaded. **Send me a test email** sends a real sample ticket to an address you type. Test tickets do not count in the headcount. After Send, the Mail tab shows a box with a link to the GitHub Run workflow page, because the sender still needs that one click.

The desk is reusable. Press **Switch or new event** on the Event tab to open another event or create one. Every event has its own list, scan history, email queue, email wording and banner design, and scanning always checks the active event, so a ticket from another event shows as not registered. A new event can copy the email text and banner from the one you have open. The first event (Orientation) keeps its original email until you write new text for it.

1. **Event settings**: set the name, date, time and venue, write the email subject and message (use `{name}`, `{team}`, `{event}`, `{date}`, `{time}`, `{venue}`; a line with an empty value is left out), and upload the banner design (a PNG, JPG or WebP with one plain white square for the QR code).
2. **Import CSV** with Name, Email, Phone and Team columns (ID is optional), or add people one at a time. People whose email or student ID is already on the event are skipped.
3. Tickets are drawn in the browser straight after an import or when the design changes, and stored for sending. **Generate tickets** covers any left over.
4. **Mail tab**: Send to everyone, then press Run workflow on GitHub as described below.

The browser sends the active event in the `x-event-id` header. `worker/ticketing-schema.mjs` adds the event settings, phone and team columns and a mail queue per event (`mail_campaigns`) the first time the Worker runs, so no migration command is needed. The local `npm run tickets` commands still work on event 1 only.

### Ticket emails

The **Mail** tab sends each person the orientation invitation with their banner ticket attached, from `info@nsumibc.online` through Hostinger SMTP, at most five emails per minute (one every 12 seconds, set by `INTERVAL_SECONDS` in `.github/workflows/mail-sender.yml`) so the domain is not flagged for bulk sending. A list of 140 takes about 28 minutes. If Hostinger starts rejecting mail, raise the interval. Test users always go first. The tab shows a progress bar, the time left, and every person's status, and it can pause, resume, retry failed emails, send the test emails again, and delete all test data.

Cloudflare Workers cannot send through Hostinger: its mail servers sit on Cloudflare IPs, which Worker sockets may not connect to. So the Worker keeps the queue and the GitHub Actions workflow `.github/workflows/mail-sender.yml` does the sending. It runs every 10 minutes (or on demand from the Actions tab), exits at once unless sending was started in the Mail tab, and otherwise loops: ask the Worker for the next person, send, report the result, wait out the minute.

- `worker/mail.mjs` holds the queue and the sender API (`/api/tm/mail/runner/*`); `worker/mail-template.mjs` holds the subject and body; `scripts/mail-runner/send.mjs` is the sender. Delivery state lives in the `attendees` table (`mail_status`, `mail_error`, `mail_sent_at`) and the `mail_campaign` row (`migrations/0002_mail.sql`).
- Ticket images are stored in the KV namespace bound as `TICKET_IMAGES`, keyed by ticket code.
- If the mailbox rejects the login or the connection fails, sending pauses and the person stays in the queue. Three recipient failures in a row also pause it. A send that never reported back is marked failed rather than retried, so nobody gets the email twice; check the inbox before retrying it.
- This repository is public, and so are its Actions logs. The sender logs only queue row numbers, never names or addresses.
- Secrets, never stored in the repo: `MAIL_RUNNER_TOKEN` on both the Worker and GitHub, and `SMTP_PASSWORD` on GitHub. Set them once (and `SMTP_PASSWORD` again whenever the mailbox password changes):

```sh
T=$(openssl rand -hex 32) && printf %s "$T" | npx wrangler secret put MAIL_RUNNER_TOKEN && printf %s "$T" | gh secret set MAIL_RUNNER_TOKEN && unset T
gh secret set SMTP_PASSWORD
```

Checking progress after pressing **Send to everyone**: keep the Mail tab open. The card at the top says who is being sent to now or counts down to the next email, shows whether the sender is online, and fills the progress bar. A pop-up appears for every email sent or failed, **Recent activity** lists them, and the **Problems** filter shows failures with the reason. GitHub's 10 minute schedule is often late or skipped, so after pressing Send, open GitHub's Actions tab, choose **Mail sender** and press **Run workflow** (or run `gh workflow run mail-sender.yml`). One run lasts up to 5.5 hours, enough for the whole list.

Prepare tickets before sending:

```sh
npm run tickets -- import tickets/test-users.csv --test --remote   # test users (Name, Email columns); deleted together from the Mail tab
npm run tickets -- render --remote                                 # banner tickets for everyone, including test users
npm run tickets -- upload --remote                                 # upload the tickets so the Worker can attach them
npm run tickets -- upload-template --remote                        # store the banner template so the dashboard can rebuild edited tickets
```

Run `render` and `upload` again after adding people. Sending will not start while anyone in the queue has no uploaded ticket.

## Independent email campaign dashboard

The club email workspace is available at `/admin/`. Its accounts, database, sender queue and deployment are independent from the ticket desk. See [the organizer and developer guide](docs/email-campaigns.md) for importing teams, composing personalized messages, testing, pausing, retries and deployment credentials. Run `npm run test:campaigns` for integration checks without sending email.

## Change the recruitment details

- `lib/content.ts` holds the **FORM_URL**, FAQs, discipline copy, and layout links. Change FORM_URL once to update all application links.
- `app/page.tsx`, `app/edition/page.tsx`, `app/orbit/page.tsx`, `app/studio/page.tsx`, and `app/invitation/page.tsx` hold each page’s original content.
- `components/club-program.tsx` holds the three recruitment steps and four researched MIBC event summaries; `docs/event-sources.md` records their sources.
- `app/globals.css` holds the shared system and five scoped themes.
- `app/layout.tsx` holds shared metadata. Search indexing is disabled for these concept previews; change its robots setting when you select and publish a final page.

**Beyond the Ordinary** is the proposed recruitment event name. Dates, official eligibility requirements, and recruitment deadlines were deliberately left out because they were not supplied. The drawn wordmark is a typographic concept; the original reference’s sponsor marks were not reused as current endorsements.

## Motion, accessibility, and performance

Pages render to static HTML. Fonts and images are hosted locally. Animation uses CSS and the browser’s Web Animations API rather than a motion framework. Native scrolling, semantic landmarks, visible keyboard focus, a skip link, native FAQ details, reduced-motion and reduced-transparency preferences are supported. Content and application links remain usable with JavaScript disabled.

The globe responds to scrolling with rotation, tilt, and a travelling orbital point. Pointer capture keeps dragging continuous; release uses a critically damped spring. Its arrow buttons provide a keyboard alternative. Animation settles when input stops, and the fallback globe remains visible without JavaScript.

On phones, recruitment panels pin and stack as the next step approaches, with earlier panels scaling back. Event headings and linework respond to scrolling. The stack activates only when the cards fit the viewport; short screens and reduced-motion settings retain a normal reading flow.

The single generated crimson sculpture is in `public/images/crimson-knot.webp`, about 164 KB. It was created with the built-in ImageGen tool; its full prompt is in `docs/artwork-prompt.txt` and the image’s provenance sidecar. Geometric motifs and paper artifacts are drawn in code. DM Sans, Space Grotesk, and Instrument Serif are served as local WOFF2 files; their open font licenses are included under `public/fonts/`.

The supplied reference informed the burgundy/crimson palette and faceted linework. No club statistics, member testimonials, event dates, or sponsor endorsements were invented.
