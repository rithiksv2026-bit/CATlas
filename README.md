<img src="pwa/icons/catlas-eye-192.png" width="72" height="72" alt="CATlas logo">

# CATlas

Exam, assignment and quiz tracker for VIT Chennai. A React PWA, an Express/Vercel API and a small browser extension, **CATlas Connect**.

## How portals connect

| Route | Works for | What reaches the CATlas server |
| --- | --- | --- |
| **CATlas Connect** (Chrome, Edge, Brave) | VTOP, LMS, VITOL | Dates, venues, seats, course and faculty names. No password, cookie, session key or page HTML |
| **Direct LMS / VITOL** in Sources | LMS, VITOL, without VTOP | Password in transit only; the portal session is stored encrypted |
| **Direct VTOP** | VTOP, when it offers a picture CAPTCHA | Password in transit only; the portal session is stored encrypted |

VTOP serves either a picture CAPTCHA or Google reCAPTCHA. reCAPTCHA can only be completed on VTOP's own page, so CATlas never tries to answer or avoid it. With the extension, the student signs in there and the extension reads the pages that the student can already see.

### CATlas Connect

- Source in `extension/`. It is built from the same parsers as the server; only the network layer differs (`extension/src/shims/`).
- `npm run build:extension` writes `extension/dist` (load it unpacked) and `pwa/catlas-connect.zip` (the download in Sources). `CATLAS_API` and `CATLAS_ORIGINS` point a build at another deployment.
- It reads a portal when the student visits it signed in and the last read is over 30 minutes old, on **Sync now**, and about every 45 minutes while the browser is running (LMS and VITOL without a tab, VTOP through an open signed-in tab). It cannot read while the browser is not running or the portal is signed out. The academic calendar is read once a day.
- Linking uses a one-time code (50 random bits, ten minutes). The browser then holds a revocable device token. The server stores only hashes of both.
- `tests/e2e/saved-logins.mjs` tests saved sign-ins and staying signed in the same way, with Node Playwright.
- `npm run test:extension` drives real Chromium against fictional portals (needs Python Playwright, Chromium and openssl).

### Saved sign-ins

The website and the extension can each remember the VTOP sign-in, and a separate LMS or VITOL one, on the device (`src/vault/credentialVault.ts`). Sign-ins are encrypted with AES-GCM under a key that the browser will not export, and an optional 6 to 12 digit PIN adds a second lock with growing waits after wrong guesses. They are never stored on the server. The student always types the CAPTCHA, and a password that a portal refused is not sent again until it changes.

The extension takes LMS and VITOL sign-ins from the student's own VTOP credentials page and fills them in on those portals' sign-in pages. If a portal refuses one, the page says so. The password that the student then signs in with is saved instead, and VTOP's never replaces it. "Delete all" in the extension stops this until the student adds a sign-in again.

VTOP signs out idle students. The extension, and an open CATlas tab for the website's own VTOP session, open VTOP's start page every five minutes for up to eight hours after the student's last visit. They never sign in to VTOP by themselves, so a session that VTOP has ended needs the student and the CAPTCHA again. The vault does not protect against malware or another person using the same unlocked browser profile.

### Phone bookmark

For students without a laptop. A bookmarklet loads `catlas-reader.js` (`extension/src/reader.ts`) into the portal page that the student is signed in to, reads it once and uploads the same fields as the extension. Its key can only upload to that workspace and read back its timetable, and can be removed in Sources. It stops working if a portal adds a content security policy that blocks outside scripts.

### Private workspaces

A student can start without VTOP. That workspace has a random ID and proves nothing about identity; whoever holds its cookie, code or device token can open it. Uploads can never name an owner. Workspaces that nothing can open any more are deleted by the daily job.

## Features

- **VTOP Exams & Seating**: Syncs CAT/FAT exam schedules, slots, venues, seat locations, and seat numbers, with timetable verification enforced before official imports.
- **VTOP Academic Calendar**: Supports eight upstream semester tracks (`ALL`, `ALL02`, `ALL03`, `ALL05`, `ALL06`, `ALL08`, `ALL11`, `WEI`). The current interface defaults to General Semester and exposes General tracks, with Month, Week, and Agenda views.
- **LMS & VITOL work, confirmed by VTOP**: Reads the signed-in student's Moodle calendar and shows an item only when its course and teacher match a registration on the VTOP timetable. VITOL often names no teacher, so there the course in the current term is enough. Everything else waits in **Deadlines** with one question: is this yours? The answer is a rule for that course and teacher (`src/domain/courseLearning.ts`), applies to later items by itself, and can be undone in **Courses**. Rules never store marks, messages or page content.
- **Courses**: The weekly timetable, with class times worked out from VTOP slot codes (`src/domain/vitSlots.ts`), and for each course its exams, deadlines, classes and linked portal courses. The slot times come from public FFCS planners, not from VIT, so check them against your own VTOP timetable.
- **Revision lists**: Each exam starts with its usual modules (CAT 1: 1 to 3, CAT 2: 4 and 5, FAT: 1 to 7) and past papers. Items can be added, renamed and removed, and follow the student to other devices.
- **Collaborative Classrooms & Personal Planner**: Moderated class rooms for shared deadlines alongside personal reminders and events.
- **PWA Offline Shell & Push Notifications**: Vite-generated service worker (`sw.js`) caches app shell for offline schedule access and supports opt-in Web Push exam reminders approximately 24 hours before the exam. Schedule and seating changes are tracked in the in-app inbox.

*(Note: Microsoft Teams is retired and no longer active source.)*

## Directory Structure

```text
.
├── .env.example            # Environment variable template
├── api/                    # Vercel serverless entrypoint & queue workers (backend, sync-worker, exam-push-worker)
├── backend/
│   ├── src/
│   │   ├── lib/
│   │   │   ├── clients/    # VTOPClient, LMSClient, VitolClient, storage
│   │   │   ├── academicCalendar.ts
│   │   │   ├── changeDetector.ts
│   │   │   ├── examPush.ts
│   │   │   └── syncResult.ts
│   │   ├── routes/
│   │   │   ├── notifications/ # Push & notification route descriptors (config, status, subscribe, unsubscribe, test)
│   │   │   └── *.ts        # Modular route descriptors (status, auth, workspace, calendar, sync, FetchLMSdata, FetchVitoldata, sources, classrooms, examPush, notifications, index)
│   │   ├── types/
│   │   │   ├── data/       # Domain & connector type exports (calendar, classrooms, exams, lms, login, notifications, sync, vitol)
│   │   │   └── *.ts        # Aggregated domain & connector TypeScript contracts
│   │   └── server.ts       # Backend Express entrypoint & route manifest re-export
│   └── tsconfig.json       # Backend TypeScript configuration
├── extension/              # CATlas Connect browser extension
├── infra/
│   └── cloudflare-pages/   # Cloudflare Pages reverse proxy worker (_worker.js)
├── pwa/                    # Static PWA assets (manifest.webmanifest, icons/)
├── public/                 # Built frontend output (public/dist) and fallback index.html
├── scripts/
│   ├── api-regression.mjs          # HTTP API regression suite
│   ├── connector-regression.mjs    # VTOP/Moodle connector regression suite
│   ├── import-repository.ts        # Local JSON-to-PostgreSQL migration helper
│   └── offline-worker.js           # Service worker template compiled by Vite
├── src/
│   ├── adapters/           # Upstream-to-canonical event normalizers
│   ├── companion/          # Pairing, device tokens and strict intake for the extension
│   ├── connectors/         # Direct VTOP, LMS, VITOL and shared Moodle connectors
│   ├── domain/             # Shared domain types, classroom RBAC, and exam visibility rules
│   ├── engine/             # Change detector, notification generator and exam reminder worker
│   ├── persistence/        # Local JSON & PostgreSQL repositories, session store, queue lease
│   ├── ui/                 # React 19 + Tailwind CSS v4 frontend
│   ├── pageRoute.ts        # Client/server route matching
│   └── server.ts           # Express API, sync orchestration and /api/v1 handlers
└── tests/                  # Vitest unit, connector, and UI test suites
```

## Data accuracy and operational limits

- The app session and university portal sessions have separate lifetimes. An expired upstream session may require attended CAPTCHA or reconnection. During an explicitly requested sign-in, CATlas never answers or resubmits a CAPTCHA by itself.
- Source synchronization is on demand or opt-in background synchronization when enabled and supported by the deployment. It is not real-time publication monitoring. Assessments absent from the personal Moodle calendar can be missed.
- Temporary outages retain previously verified data. Explicit activity permission denials and shared-faculty conflicts suppress affected activities. An assessment missing from a time-bounded calendar is not proof of cancellation.
- Exact deadlines are taken from published timestamps. If fallback calendar HTML supplies only a date and the assessment page has no exact time, a successfully read assessment retains its published calendar day without an invented time. The sync is marked incomplete.
- Synthetic regressions do not prove live upstream behaviour. Validate with authorized student sessions, including shared LMS courses and restricted groups, before treating imports as authoritative.

## Getting Started

Requires **Node.js 22+**.

```bash
npm ci
npm run dev
```

- Frontend dev server: `http://127.0.0.1:5173` (proxies `/api` to `http://localhost:3000`)
- API status endpoint: `http://localhost:3000/api/v1/status`

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run Express API (`tsx watch`) and Vite dev server concurrently |
| `npm run dev:server` / `npm run dev:ui` | Run API or Vite frontend individually |
| `npm run typecheck` | Run TypeScript checks for `tsconfig.json` and `tsconfig.vercel.json` |
| `npm test` | Run Vitest unit and UI tests |
| `npm run test:connectors` | Build server and run `connector-regression.mjs` + `api-regression.mjs` |
| `npm run build:extension` | Build the CATlas Connect extension and its download |
| `npm run test:extension` | End-to-end extension test in Chromium against fictional portals |
| `npm run build` | Build the extension, frontend (`public/dist/`) and compile server (`dist/`) |
| `npm run api:build` / `npm run api:start` | Compile and start API server standalone (loads `.env` if present) |
| `npm run db:import` | Inspect or migrate local repository JSON into PostgreSQL |

## Environment Variables

Copy `.env.example` to `.env` when configuring PostgreSQL or Web Push. Local development defaults to file-backed/in-memory storage without external services. For shared PostgreSQL deployment and push notifications:

| Variable | Purpose |
| --- | --- |
| `PORT` | Local API server port (default `3000`) |
| `DATABASE_URL` | Pooled PostgreSQL connection string (required in Vercel/shared mode) |
| `CATALYST_SESSION_KEY` | Base64-encoded 32-byte key for encrypting persisted sessions |
| `CRON_SECRET` | Secret authenticating Vercel's `/api/internal/daily-sync` cron route |
| `CATALYST_ALLOW_DAILY_SYNC` | Set `true` to enable scheduled daily background sync |
| `CATALYST_LOCAL_WORKER` | Set `true` to run queue worker locally against PostgreSQL |
| `CATALYST_PUSH_PUBLIC_KEY` / `CATALYST_PUSH_PRIVATE_KEY` | VAPID key pair for Web Push notifications |

## Deployment

- **Vercel** (`vercel.json`): Serves static assets from `public/dist` and routes `/api/*` to `api/backend.ts`, with queue consumers on `api/sync-worker.ts` (`catalyst-sync`) and `api/exam-push-worker.ts` (`catalyst-exam-push`), plus daily cron at `0 0 * * *` (`Asia/Kolkata`).
- **Cloudflare Pages** (`infra/cloudflare-pages/_worker.js`): Reverse proxy that enforces HTTPS, blocks cross-origin `/api/*` requests, strips forwarded headers, and proxies traffic to Vercel deployment.

### Academic push notifications

Existing exam-only subscriptions retain their original scope. Opt in to all academic notifications in Settings on each device. Reminders use previously verified, persistently saved records and do not require an active university session. New and changed assessments and reconnect notices are queued after successful sync commits; a daily sweep retries recent alerts and schedules upcoming reminders. Expired or revoked assessments are suppressed using the latest saved visibility snapshot. The lock screen receives generic text rather than student or course details. Background discovery remains once daily if enabled and a valid portal session exists; there is no guarantee of real-time retrieval. Exam alerts: 24h and 1h; assignment: 24h and 2h; quiz closing: 1h and 30min, for known published times. Enable early enough for scheduled reminders. Explicit logout/disable removes the device subscription; university expiry does not.

Per-device preferences control exams, LMS, VITOL, changed work and reconnect alerts. Optional IST quiet hours defer non-reminder alerts for up to their 24-hour freshness window; deadline reminders remain time-sensitive. Late-discovered short quizzes can receive one immediate catch-up reminder rather than two overdue messages. The daily push sweep fans out by owner. No hosting plan or paid service is changed.

Automatic sync, when enabled, now includes opt-in foreground freshness checks on opening/resuming the app, with a server-enforced per-owner 30-minute cooldown across tabs and devices. Existing closed-app daily scheduling is unchanged. Previously connected Moodle sources may renew their supported published account session via an active VTOP session; explicit disconnects, cooldowns, ambiguous/different VITOL accounts and expired VTOP authentication are not silently bypassed. Automatic jobs do not trigger CAPTCHA popups.

Closed-app freshness dispatch uses Vercel Schedules on a 30-minute cadence, selecting only users with academic notifications and automatic sync enabled. It processes at most 8 accounts per run by default (oldest check first), with a shared cooldown, four existing concurrent worker leases, and upstream rate-limit handling. It skips recent VTOP full retrieval for 4 hours in frequent jobs; the daily full sync remains. Actual per-user latency can exceed 30 minutes at scale or during provider jitter/outages. Configure CATALYST_FRESHNESS_BATCH_SIZE (1–40) only after reviewing hosting usage and portal load; CATALYST_DISABLE_FREQUENT_SYNC=true disables the scheduled dispatch without disabling reminders. The schedule never bypasses university sign-in. Prior documentation about daily-only closed-app scheduling describes the older implementation.
