# CampusVerse

One place for a campus's day: the timetable and its changes, notices, live class chat,
coursework and marks, attendance, course material, the calendar and a campus feed. Students,
teachers, class representatives and admins each see what's theirs, on the web and in the
Android/iOS app.

Many campuses share one CampusVerse. Each campus has its own people, data, colours and settings,
and nothing crosses between campuses.

| Part | What it is |
|---|---|
| [`backend/`](backend) | Django 5.2 API (Django Ninja), sign-in with django-allauth (headless, two-step codes), Celery for background work |
| [`web/`](web) | Next.js 15 web app (React 19, Tailwind CSS v4) |
| [`mobile/`](mobile) | Expo (React Native) app for Android and iOS; see [mobile/README.md](mobile/README.md) |
| [`infra/`](infra) | Docker Compose for local services: PostgreSQL 17, Redis, Centrifugo v6 (live chat), Mailpit |
| [`docs/`](docs) | [Architecture](docs/architecture.md), [putting it online](docs/deploy.md), [mobile parity](docs/mobile-parity.md), brand and presentation |

Design rules for the interface are in [`SKILL.md`](SKILL.md): Apple-style motion and materials,
themed controls instead of the browser's own, no gradient backgrounds.

## Who uses it

| Role | What they do |
|---|---|
| **Platform owner** | Runs CampusVerse itself, in the **Platform** console: adds campuses, gives each its first admin, keeps their details and a student limit, sees each campus's usage, pauses a campus, and approves or declines campuses that ask to join (the public `/join` page). The platform area is separate from the campuses' app: its own address (`/platform`), its own sign-in (`/platform/sign-in`), its own navigation and look. Platform owners are Django superusers and the emails in `PLATFORM_OWNERS`; an owner needn't belong to a campus (`python manage.py add_platform_owner you@example.com --first-name You` makes one who signs in to the platform area only and is kept out of every campus). |
| **Campus admin** | Runs one campus from **Manage**: people and invites, roles, sections and subjects, terms, the timetable, imports and sync, reports, record fixes, the audit log and the campus's look. |
| **Department coordinator** | Manages the sections and subjects of their own departments, sees their people and a department report, and corrects attendance. |
| **Teacher** | Teaches subjects: changes classes (cancel, move, new room, running late), posts notices and material, sets and marks coursework, takes attendance, and decides whether CR/GR changes need their approval. |
| **CR / GR** (class representatives) | Students named for one section and term. They can cancel or shift their section's lectures and take its attendance; each subject's teacher can ask to approve those changes first. |
| **Student** | Sees their timetable, notices, chats, coursework and marks, attendance (if the campus allows it), material and events. |

Roles are given by staff, never chosen. Public sign-up is closed (`OPEN_SIGNUP=false`): people
join when their campus adds them (one by one with an invite, or by import), and belong to the
campus that added them. Personal email addresses are fine.

## What it does

- **Today**: the next class, today's classes, work due soon, new notices, chats and the feed. Admins
  get the campus at a glance and anything that needs them (room clashes, imports to review).
- **Timetable**: the week with every change marked. Teachers and CR/GRs change a class for one day;
  admins edit the regular week in Manage.
- **Notices**: for the whole campus, a department, a program or one section; important ones stand
  out; they can be scheduled.
- **Chat**: every subject has its own live chat with its teacher, plus one-to-one messages. People
  you don't share a class with land in Requests first. Read receipts, typing, files and moderation.
- **Coursework**: assignments with files, late rules and attempts; marking; marks released when the
  teacher is ready. **Progress** shows released marks and attendance (not an official transcript).
- **Attendance**: off until an admin switches it on. Teachers and CR/GRs take it; teachers can change it
  for 48 hours, after that only coordinators and admins, and every correction is logged. Registers
  download as Excel.
- **Material, calendar, feed, search**: course files and links with versions; exams, holidays and
  events with sign-ups and a waitlist; a campus feed with comments, reactions and reports; one search
  across all of it.
- **Notifications**: in the app (grouped by day, with filters), by email if people choose, and as
  phone push notifications. Each person picks which kinds they get in Profile.
- **Verse**: a small guide character that answers simple questions (next class, work due, unread
  messages) in the app and walks visitors around the landing page. Admins can rename or turn it off.
- **Look and theme**: each campus picks a built-in theme or its own colours, card borders and shadows
  and corner style; everyone still chooses light or dark.

## Run it on your computer

You need [uv](https://docs.astral.sh/uv/) (it installs Python 3.13) and Node.js 22. Docker
Desktop is optional: without it the backend uses SQLite, background work runs inline, and chat
refreshes every few seconds instead of live.

**1. Services** (optional):

```bash
cd infra
docker compose up -d
```

**2. Backend** on http://localhost:8000 (API docs at `/api/docs`, Django admin at `/admin/`):

```bash
cd backend
cp .env.example .env
uv sync
uv run python manage.py migrate
uv run python manage.py seed_demo
uv run python manage.py createsuperuser
uv run python manage.py runserver
```

The superuser is also a platform owner, so it can sign in at `/platform/sign-in`. It belongs to no
campus, so it sees the platform area only.

**3. Web app** on http://localhost:3000. It forwards `/api` and `/_allauth` to Django, so sign-in
cookies stay on one address. If Django runs on another port, copy `web/.env.example` to
`web/.env.local` and change the addresses.

```bash
cd web
npm install
npm run dev
```

**4. Live chat** needs Centrifugo on port 8001. Docker Compose starts it; without Docker, put the
Windows build from the [Centrifugo releases](https://github.com/centrifugal/centrifugo/releases)
in `infra/bin/` (git ignores it) and run:

```bash
infra/bin/centrifugo.exe --config infra/centrifugo/config.json
```

**5. Mobile app**: see [mobile/README.md](mobile/README.md) (Expo, a web preview on port 8081,
push notifications, release builds).

### Sample data

- `seed_demo` (development only) creates Demo University with courses, sections, a week of classes
  (with a moved class and a room change), notices, assignments, feed posts, material and events.
  Every account's password is `campusverse-demo`:

  | Email | Who |
  |---|---|
  | `ayesha@demo.campusverse.test` | Student in CS-301 · 3B, MATH-210, ENG-105, PHY-150 |
  | `hamza@demo.campusverse.test` | Student in CS-301 · 3B, MATH-210 |
  | `sara@demo.campusverse.test` | Student in CS-301 · 3C, ENG-105 |
  | `imran@demo.campusverse.test` | Teacher of CS-301 · 3B, 3C and CS-110 · 1A |
  | `nadia@demo.campusverse.test` | Campus admin |

- `seed_college` sets up a real-shaped campus (Govt. Graduate College of Science, Lahore: the BS CS
  5th-semester section BSCS24 and its timetable). Student names come from a CSV kept out of git; with
  `DEBUG` on, `SEED_PASSWORD` gives every seeded account one password. See `backend/.env.example`.

### Background work

With Redis running, start a worker and the scheduler:

```bash
cd backend
uv run celery -A config worker -l info
```

```bash
cd backend
uv run celery -A config beat -l info
```

They publish scheduled notices, send coursework reminders (work that just opened, and 24 hours
before a deadline for anyone who hasn't handed in), run sync sources and send emails. Without
Redis, everything runs inline, and `uv run python manage.py send_reminders` does the scheduled
part (by hand, or from a scheduler). Online, a timer calls `POST /api/cron` instead.

### Files

Uploads go to `backend/media/` locally (git-ignored) and to Cloudflare R2 online. They are never
served directly: every download goes through a permission check. Only allowed file types are
accepted, checked by their content, up to `MAX_UPLOAD_MB` (default 20).

## Running a campus

**Manage** groups everything an admin needs:

| Group | Pages |
|---|---|
| People | People (accounts, invites, roles, password resets), Record fixes (people asking to correct their name, email or class) |
| Classes | Sections & subjects (terms, departments, programs, sections, subjects, teachers, CR/GR, attendance and roll-number settings, starting a new semester), Timetable (the regular week), Imports & sync |
| Insights | Reports (sign-ins, attendance, coursework, notices; download as a spreadsheet), Audit log |
| Campus | Look and theme (colours, cards, the Verse guide) |

**Sections** are groups of students who study together, like "BS Computer Science · 2024–2028 ·
Morning · A". A student in a section is enrolled in all its subjects, so the class list is set
once. **Starting a new semester** creates the new term, can copy subjects and teachers, carries
students over by section (with their CR and GR), and closes the old term, all in one step.

**Roll numbers**: each campus chooses one roll number (universities) or two (affiliated colleges:
the university roll and a class roll that sets the class list's order).

**Imports & sync** take CSV or Excel files; each kind has a template on the page:

| Kind | Columns | Matched by |
|---|---|---|
| Timetable | One row per class: subject, section, day, start, end, room, teacher (the page lists every column) | subject, section, day and start time |
| People | `email, first_name, last_name, kind` (+ ID and roll numbers) | campus ID, then email |
| Enrollment | subject, section, person (+ role: student or teacher) | section and person (email or ID) |

Every import shows a preview first: what's new, changed, unchanged, wrong, and room clashes.
Nothing changes until you confirm; the plan is checked again at that moment, and records missing
from a file are listed but never deleted. A timetable preview can also create the sections,
subjects and rooms that don't exist yet. New people get an invite email with a one-time link.

**Sync sources** fetch a file your campus publishes at an `https://` address, daily, hourly or on
demand. Each fetch becomes the same preview. It applies itself only if you allow it and the run
looks routine; otherwise it waits for review and you get a notification.

## Security

- Sign-in by email and password, with optional two-step codes (an authenticator app); admins are
  reminded to turn it on. Too many wrong passwords lock the account being tried for a while, never
  everyone behind the same network.
- When the platform owner pauses a campus, its people are signed out and can't sign in until it is
  resumed; nothing is deleted.
- Every record belongs to one campus, and every page, download, search and notification checks who
  may see it. Tests check that no campus can reach another's data.
- Changes to people, roles, sections, attendance and settings are written to an append-only audit
  log. Passwords, tokens and message text are never logged.
- Limits on messages, uploads, posts and comments stop flooding.
- Secrets live in each provider's settings and in local `.env` files, never in git. The mobile app's
  Firebase file (`google-services.json`) is kept off git too; see [mobile/README.md](mobile/README.md).

## Online

The test site runs on free plans: the web app on Vercel, the database on Neon, the API and live
chat on Render (from [`render.yaml`](render.yaml)), uploads on Cloudflare R2, and cron-job.org
calling `POST /api/cron` for scheduled work. Every push to `main` redeploys the web app and the
API. Addresses and the full setup are in [docs/deploy.md](docs/deploy.md).

## Checks

GitHub Actions runs these on every pull request (`.github/workflows/checks.yml`): backend lint,
a check that every model change has its migration, and the tests on Postgres; web lint, types and
a production build. To run them yourself:

```bash
cd backend
uv run ruff check .
uv run python manage.py makemigrations --check --dry-run
uv run pytest
```

```bash
cd web
npx eslint src
npx tsc --noEmit -p .
npm run build
```

```bash
cd mobile
npx tsc --noEmit -p .
npx eslint src
```

## Where things live

```
backend/
  config/                settings, URLs, API root, Celery
  apps/core/             campus-scoped base models, audience rules, live chat tokens, files, limits
  apps/academic/         campuses, departments, programs, terms, courses, sections, roll numbers
  apps/identity/         email sign-in, two-step codes, roles, platform owners, sign-in limits
  apps/enrollment/       teacher assignments, enrollments
  apps/scheduling/       rooms, the weekly timetable, one-day changes
  apps/classreps/        CR and GR: who they are, their class changes, teacher approvals
  apps/notices/          notices and scheduled publishing
  apps/chat/             subject chats, direct messages and requests, read state, moderation
  apps/assignments/      coursework, hand-ins, marks and their release
  apps/attendance/       attendance, registers, progress
  apps/resources/        course material, versions
  apps/events/           calendar events, sign-ups, waitlist
  apps/feed/             campus feed, comments, reactions, reports
  apps/search/           search across everything a person may see
  apps/notifications/    in-app, email and push notifications, preferences, reminders
  apps/administration/   Manage and Platform APIs: people, sections, imports, sync, reports, rollover
  apps/governance/       append-only audit log
  tests/
web/src/
  app/                   pages: landing (/), sign-in, join, and the signed-in app under (app)/
  components/            app shell, chat, forms, themed controls (select, date picker, switch)
  lib/                   API client, sign-in, data hooks, live updates, formatting
mobile/src/
  app/                   screens: tabs (Today, Timetable, Chat, Notices, Work, More) and the rest
  components/, lib/      the same ideas as the web app, for React Native
infra/                   docker-compose.yml, centrifugo/config.json
```

The rules every feature follows are in [docs/architecture.md](docs/architecture.md).
