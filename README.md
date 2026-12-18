# ShebaSlot — Server

ShebaSlot is a doctor appointment booking platform for Bangladesh: patients search
verified doctors by department, location and fee, book time slots, pay online,
and get AI symptom triage that recommends the right department. Doctors
(operators) manage their own slots, patient queue, prescriptions and analytics,
while admins verify doctors and monitor platform revenue.

This repository is the **backend API**: a single-file Express server
(`index.js`, ESM) with MongoDB (native driver). It also runs fully in **demo
mode** with zero configuration on in-memory seeded data.

- **Live API:** https://caresync-server-mlr2.onrender.com
- **Live client:** https://caresync-client-eosin.vercel.app
- **Health check:** `GET /api/health` → `{ ok: true, service: "ShebaSlot API", mode: "demo" | "mongodb" }`

## Test credentials (seeded)

| Role     | Email                 | Password    |
|----------|-----------------------|-------------|
| Admin    | admin@shebaslot.com    | Admin@123    |
| Operator | doctor@shebaslot.com   | Doctor@123   |
| Patient  | patient@shebaslot.com  | Patient@123  |

The operator account is linked to the first seeded approved doctor
(Dr. Ariful Islam, Cardiology) and has sample appointments/payments so the
analytics dashboard is non-empty. Three seeded doctors are `pending` for the
admin verification demo.

## Newer features

- **Notifications & reminders:** `GET /api/notifications`, `PUT /api/notifications/:id/read`, `PUT /api/notifications/read-all` (401 without token, own notifications only). Booking/confirmed/status/prescription/cancel/review events notify patient and operator; confirmed appointments within 24 hours generate a deduped reminder on fetch.
- **Reviews:** `POST /api/reviews` (patient only) — own **Completed** appointment only, rating 1–5, one review per appointment (409 on duplicate / not completed, 403 for other patients and operators). Doctor rating/count update; `GET /api/doctors/:id` returns `avgRating` + `reviewCount`.
- **Prescription:** `GET /api/appointments/:id/prescription` for the owning patient, treating operator or admin (403 otherwise, 404 when none yet); the client renders it as a PDF.
- **Rename note:** the product is now **ShebaSlot**; seeded demo emails are `@shebaslot.com` and existing live databases auto-migrate the seeded accounts from `@caresync.com` on boot. Database name fallback (`caresync_db`) and localStorage keys intentionally keep the old name so data/sessions survive.

## Local setup

```bash
cd server
npm install
npm run dev        # or: npm start
```

With no `.env`, the API starts on port 5000 in demo mode (in-memory seeded
data: 20 doctors, 10 departments, 6 clinics, slots for the next 7 days,
sample appointments/payments/reviews). To use MongoDB and the real
integrations, copy `.env.example` to `.env` and fill in values — the database
auto-seeds on first run if it is empty.

## Environment variables

| Variable | Purpose | Default |
|----------|---------|---------|
| `PORT` | Server port | `5000` |
| `CLIENT_URL` | Frontend origin (CORS + payment/OAuth redirects) | `http://localhost:3000` |
| `BETTER_AUTH_SECRET` | BetterAuth secret (sessions + JWT signing keys) | demo fallback (set in production!) |
| `BETTER_AUTH_URL` | This server's own public URL (BetterAuth base URL) | `http://localhost:5000` |
| `MONGODB_URI` | MongoDB connection string; empty = demo mode. DB name falls back to `caresync_db` | — |
| `STRIPE_SECRET_KEY` | Stripe TEST secret key (`sk_test_...`); set = Stripe Checkout | — |
| `STRIPE_WEBHOOK_SECRET` | Optional Stripe webhook signing secret | — |
| `PAYMENT_PROVIDER` | Optional override: `stripe` / `sslcommerz` / `demo` | auto |
| `SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz store credentials (kept ready to enable later) | — |
| `SSLCOMMERZ_IS_LIVE` | `true` for live gateway, otherwise sandbox | `false` |
| `GEMINI_API_KEY` | Gemini API key for AI triage; empty = keyword fallback | — |
| `GEMINI_MODEL` | Gemini model name | `gemini-2.0-flash` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google sign-in via BetterAuth; empty = disabled. Redirect URI: `<BETTER_AUTH_URL>/api/auth/callback/google` | — |

Never commit real secrets — `.env` is git-ignored, only `.env.example` is tracked.

## Features

- **Auth: BetterAuth** (email + password, mounted at `/api/auth/*`) with the
  **JWT plugin** issuing bearer JWTs and the bearer plugin for sessions.
  Roles `admin` / `operator` / `patient` (public sign-up can never self-assign
  admin; Google sign-in = patient), server-side password policy (min 6,
  ≥1 uppercase, ≥1 lowercase, ≥1 special character), Express role middleware
  verifying the BetterAuth JWT (401 unauthenticated, 403 wrong role).
  Operator registration auto-creates a `pending` doctor profile for admin
  verification. Suspended doctors cannot log in. Optional **Google sign-in**
  via BetterAuth's social provider (env-gated). Demo mode uses BetterAuth's
  memory adapter; MongoDB mode uses its MongoDB adapter — the 3 seeded test
  accounts are provisioned into BetterAuth at boot in both modes.
- **Doctors catalogue:** compound search/filter/sort/pagination, featured
  doctors, doctor profile with upcoming slots and reviews, departments with
  live doctor counts, clinics, testimonials, platform stats.
- **Slots:** operators create/edit/delete their own slots (doctor identity is
  injected from the JWT, never from the request body); overlapping slots are
  rejected; booked slots cannot be edited or deleted.
- **Appointments & payments:** booking reserves the slot and starts payment —
  **Stripe Checkout** (test mode) when `STRIPE_SECRET_KEY` is set — session
  creation in BDT, server-side verify on the success page, optional signed
  webhook; **SSLCommerz** sandbox/live stays wired and takes over when its
  keys are set (or `PAYMENT_PROVIDER=sslcommerz`); otherwise a labelled
  demo payment. Provider order: override > Stripe > SSLCommerz > demo.
  Payment retry, patient cancellation (slot released), operator status flow
  Pending → Confirmed → In-Progress → Completed with prescription/notes/
  attendance.
- **Wishlist:** patients save/remove favourite doctors.
- **Analytics:** operator revenue, monthly volume, status breakdown, average
  rating; admin overview with platform revenue, top specialties and monthly
  trend.
- **Admin:** doctor verification (approve/reject/suspend/reactivate/toggle
  verified), user role management, transactions, appointments, department
  CRUD, support tickets from the public contact form.
- **AI symptom triage:** `POST /api/ai/chat` uses Gemini when
  `GEMINI_API_KEY` is set and falls back to a built-in keyword triage
  (chest/heart → Cardiology, headache → Neurology, child → Pediatrics, skin →
  Dermatology, bone/joint → Orthopedics, eye → Ophthalmology, tooth →
  Dentistry, stomach → Gastroenterology, otherwise General Medicine), always
  returning recommended doctors and a medical disclaimer.

## Challenges

1. **Aggregation analytics** — `GET /api/analytics/operator` (and admin
   overview) use real MongoDB aggregation pipelines (`$match` / `$group` /
   `$project`) for revenue, monthly volume and status breakdown; demo mode
   computes the equivalent in memory.
2. **Double-booking prevention** — `POST /api/appointments` rejects with 409
   when the slot is already booked or an active (Pending/Confirmed/In-Progress)
   appointment exists for the same doctor + date + start time.
3. **Role-based access** — BetterAuth JWT-plugin tokens verified by Express
   middleware plus `admin` / `operator` / `patient`
   middleware protects appointments, slot writes, admin and analytics routes;
   operators only ever see/manage their own doctor's data.
4. **Compound filtering + pagination** — `GET /api/doctors` combines search,
   department, location, fee range, sorting and pagination (Mongo path uses
   `.skip()` / `.limit()`; demo path slices equivalently).

## Tech stack

- Node.js (ESM) + Express 4 — single `index.js` file, no TypeScript
- MongoDB native driver (demo mode: in-memory seeded data layer)
- BetterAuth (email/password + Google social provider) with JWT + bearer plugins
- SSLCommerz payment gateway, Google OAuth 2.0, Google Gemini API
- dotenv + cors
