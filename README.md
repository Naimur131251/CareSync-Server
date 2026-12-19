<div align="center">

  <h1><img src="https://raw.githubusercontent.com/Naimur131251/ShebaSlot/main/public/favicon.svg" width="36" height="36" alt="ShebaSlot logo" /> ShebaSlot — Server</h1>
  <p><strong>Your health, in sync with the right doctor.</strong></p>
  <p>Backend API for the BMDC-verified healthcare appointment & telemedicine platform for Bangladesh.</p>

  <!-- Live Links Badges -->
  <p>
    <a href="https://caresync-server-mlr2.onrender.com" target="_blank">
      <img src="https://img.shields.io/badge/%F0%9F%9A%80_Live_API-Render-46E3B7?style=for-the-badge&logo=render&logoColor=black" alt="Live API" />
    </a>
    <a href="https://shebaslot.vercel.app" target="_blank">
      <img src="https://img.shields.io/badge/%F0%9F%8C%90_Live_Client-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Client" />
    </a>
  </p>

  <!-- Tech Stack Badges -->
  <p>
    <img src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/Express_4-000000?style=for-the-badge&logo=express&logoColor=white" alt="Express" />
    <img src="https://img.shields.io/badge/MongoDB-47A248?style=for-the-badge&logo=mongodb&logoColor=white" alt="MongoDB" />
    <img src="https://img.shields.io/badge/BetterAuth-7C3AED?style=for-the-badge&logo=betterauth&logoColor=white" alt="BetterAuth" />
    <img src="https://img.shields.io/badge/Stripe-635BFF?style=for-the-badge&logo=stripe&logoColor=white" alt="Stripe" />
    <img src="https://img.shields.io/badge/Gemini_AI-4285F4?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Gemini AI" />
  </p>

</div>

---

## 📖 Overview

**ShebaSlot** is a doctor appointment booking platform for Bangladesh: patients search verified doctors by department, location and fee, book time slots, pay online, and get AI symptom triage (Bangla, Banglish & English) that recommends the right department. Doctors (operators) manage their own slots, patient queue, prescriptions and analytics, while admins verify doctors and monitor platform revenue.

This repository is the **backend API**: a single-file Express server (`index.js`, ESM) with MongoDB (native driver). It also runs fully in **demo mode** with zero configuration on in-memory seeded data.

- **Live API:** https://caresync-server-mlr2.onrender.com
- **Live client:** https://shebaslot.vercel.app
- **Health check:** `GET /api/health` → `{ ok: true, service: "ShebaSlot API", mode: "demo" | "mongodb" }`
- **Client repository:** [ShebaSlot](https://github.com/Naimur131251/ShebaSlot)

---

## 🔐 Test Credentials (seeded)

| Role | Email | Password |
| :--- | :--- | :--- |
| 🛡️ **Admin** | `admin@shebaslot.com` | `Admin@123` |
| 👨‍⚕️ **Doctor / Operator** | `doctor@shebaslot.com` | `Doctor@123` |
| 🧑‍💼 **Patient** | `patient@shebaslot.com` | `Patient@123` |

The operator account is linked to the first seeded approved doctor (Dr. Ariful Islam, Cardiology) and has sample appointments/payments so the analytics dashboard is non-empty. Three seeded doctors are `pending` for the admin verification demo.

---

## ✨ Key Features

<details open>
<summary><b>🔑 Authentication & Authorization</b></summary>
<br>

- **BetterAuth** (email + password, mounted at `/api/auth/*`) with the **JWT plugin** issuing bearer JWTs and the bearer plugin for sessions.
- Roles `admin` / `operator` / `patient` — public sign-up can never self-assign admin; Google sign-in = patient.
- Server-side password policy: min 6, ≥1 uppercase, ≥1 lowercase, ≥1 special character.
- Express role middleware verifies the BetterAuth JWT (**401** unauthenticated, **403** wrong role).
- Operator registration auto-creates a `pending` doctor profile for admin verification; suspended doctors cannot log in.
- Optional **Google sign-in** via BetterAuth's social provider (env-gated).
- Demo mode uses BetterAuth's memory adapter; MongoDB mode uses its MongoDB adapter — the 3 seeded test accounts are provisioned into BetterAuth at boot in both modes.

</details>

<details open>
<summary><b>🩺 Doctors, Slots & Appointments</b></summary>
<br>

- **Doctors catalogue:** compound search/filter/sort/pagination, featured doctors, doctor profile with upcoming slots and reviews, departments with live doctor counts, clinics, testimonials, platform stats.
- **Slots:** operators create/edit/delete their own slots (doctor identity is injected from the JWT, never from the request body); overlapping slots are rejected; booked slots cannot be edited or deleted.
- **Appointments:** booking reserves the slot and starts payment; patient cancellation releases the slot; operator status flow `Pending → Confirmed → In-Progress → Completed` with prescription, notes and attendance.
- **Wishlist:** patients save/remove favourite doctors.
- **Reviews:** `POST /api/reviews` (patient only) — own **Completed** appointment only, rating 1–5, one review per appointment (409 on duplicate / not completed, 403 for other patients and operators). Doctor rating/count update; `GET /api/doctors/:id` returns `avgRating` + `reviewCount`.
- **Prescription:** `GET /api/appointments/:id/prescription` for the owning patient, treating operator or admin (403 otherwise, 404 when none yet); the client renders it as a PDF.

</details>

<details open>
<summary><b>💳 Payments</b></summary>
<br>

- **Stripe Checkout** (test mode) when `STRIPE_SECRET_KEY` is set — session creation in BDT, server-side verify on the success page, optional signed webhook.
- **SSLCommerz** sandbox/live stays wired and takes over when its keys are set (or `PAYMENT_PROVIDER=sslcommerz`).
- Otherwise a labelled demo payment. Provider order: override > Stripe > SSLCommerz > demo.
- Payment retry for unpaid bookings; every transaction is recorded with ID, booking reference, Paid/Unpaid status and timestamp.

</details>

<details open>
<summary><b>🤖 AI, Notifications & Admin</b></summary>
<br>

- **AI symptom triage:** `POST /api/ai/chat` uses Gemini when `GEMINI_API_KEY` is set and falls back to a built-in keyword triage in **Bangla, Banglish and English** (chest/heart → Cardiology, headache → Neurology, child → Pediatrics, skin → Dermatology, bone/joint → Orthopedics, eye → Ophthalmology, tooth → Dentistry, stomach → Gastroenterology, otherwise General Medicine), always returning recommended doctors and a medical disclaimer. Emergency symptoms (chest pain, breathing difficulty) trigger a 999 warning.
- **Notifications & reminders:** `GET /api/notifications`, `PUT /api/notifications/:id/read`, `PUT /api/notifications/read-all` (401 without token, own notifications only). Booking/confirmed/status/prescription/cancel/review events notify patient and operator; confirmed appointments within 24 hours generate a deduped reminder on fetch.
- **Analytics:** operator revenue, monthly volume, status breakdown, average rating; admin overview with platform revenue, top specialties and monthly trend.
- **Admin:** doctor verification (approve/reject/suspend/reactivate/toggle verified, certificate document link), user role management, transactions, appointments, department CRUD, support tickets from the public contact form.

</details>

> **Rename note:** the product is now **ShebaSlot**; seeded demo emails are `@shebaslot.com` and existing live databases auto-migrate the seeded accounts from `@caresync.com` on boot. Database name fallback (`caresync_db`) and localStorage keys intentionally keep the old name so data/sessions survive.

---

## 🧩 Engineering Challenges & Solutions

| Challenge | Architectural Solution |
| :--- | :--- |
| **1. Aggregation Analytics** | `GET /api/analytics/operator` (and admin overview) use real MongoDB aggregation pipelines (`$match` / `$group` / `$project`) for revenue, monthly volume and status breakdown; demo mode computes the equivalent in memory. |
| **2. Double-Booking Prevention** | `POST /api/appointments` rejects with `409` when the slot is already booked or an active (Pending/Confirmed/In-Progress) appointment exists for the same doctor + date + start time. |
| **3. Role-Based Access** | BetterAuth JWT-plugin tokens verified by Express middleware; `admin` / `operator` / `patient` guards protect appointments, slot writes, admin and analytics routes (401/403). Operators only ever see/manage their own doctor's data. |
| **4. Compound Filtering + Pagination** | `GET /api/doctors` combines search, department, location, fee range, sorting and pagination (Mongo path uses `.skip()` / `.limit()`; demo path slices equivalently). |

---

## 🛠️ Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Runtime & API** | Node.js (ESM) + Express 4 — single `index.js` file, no TypeScript |
| **Database** | MongoDB native driver (demo mode: in-memory seeded data layer) |
| **Authentication** | BetterAuth (email/password + Google social provider) with JWT + bearer plugins |
| **Payments & AI** | Stripe Checkout, SSLCommerz *(env-ready)*, Google Gemini API |
| **Utilities** | dotenv + cors |

---

## ⚙️ Local Setup & Installation

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/Naimur131251/ShebaSlot-Server.git
cd ShebaSlot-Server
npm install
```

### 2. Run the Server
```bash
npm run dev        # or: npm start
```

With no `.env`, the API starts on port 5000 in **demo mode** (in-memory seeded data: 20 doctors, 10 departments, 6 clinics, slots for the next 7 days, sample appointments/payments/reviews). To use MongoDB and the real integrations, copy `.env.example` to `.env` and fill in values — the database auto-seeds on first run if it is empty.

### 3. Environment Variables

| Variable | Purpose | Default |
| :--- | :--- | :--- |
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

> ⚠️ Never commit real secrets — `.env` is git-ignored, only `.env.example` is tracked.

---

<div align="center">
  <p>Made with ❤️ in Bangladesh · <strong>ShebaSlot © 2026</strong></p>
</div>
