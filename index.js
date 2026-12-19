// ShebaSlot API — single-file Express server (ESM)
// Auth: BetterAuth (email/password + Google) with the JWT plugin issuing
// bearer JWTs that the Express role middleware verifies (401/403).
// Demo mode: no env needed, runs on in-memory seeded data (BetterAuth
// memory adapter). MongoDB mode: set MONGODB_URI; auto-seeds if empty
// (BetterAuth MongoDB adapter, collections: user/session/account/...).
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { jwt, bearer } from 'better-auth/plugins';
import { toNodeHandler } from 'better-auth/node';

dotenv.config();

const PORT = process.env.PORT || 5000;
const CLIENT_URL = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');
const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET || process.env.JWT_SECRET
  || 'caresync-demo-better-auth-secret-change-me-in-production-0123456789';
const BETTER_AUTH_URL = (process.env.BETTER_AUTH_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const GOOGLE = {
  clientId: process.env.GOOGLE_CLIENT_ID || '',
  clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
};
const SSL = {
  storeId: process.env.SSLCOMMERZ_STORE_ID || '',
  storePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || '',
  isLive: ['true', '1', 'yes'].includes(String(process.env.SSLCOMMERZ_IS_LIVE || '').toLowerCase()),
};
const sslConfigured = () => Boolean(SSL.storeId && SSL.storePassword);
const sslBase = () => (SSL.isLive ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com');
// Stripe Checkout (test mode). SSLCommerz stays wired for later; provider
// selection: PAYMENT_PROVIDER override, else Stripe key > SSLCommerz > demo.
const STRIPE = {
  secretKey: process.env.STRIPE_SECRET_KEY || '',
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  apiBase: (process.env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/$/, ''),
};
const stripeConfigured = () => Boolean(STRIPE.secretKey);
function paymentProvider() {
  const forced = String(process.env.PAYMENT_PROVIDER || '').toLowerCase().trim();
  if (forced === 'stripe' && stripeConfigured()) return 'stripe';
  if (forced === 'sslcommerz' && sslConfigured()) return 'sslcommerz';
  if (forced === 'demo') return 'demo';
  if (stripeConfigured()) return 'stripe';
  if (sslConfigured()) return 'sslcommerz';
  return 'demo';
}
const googleConfigured = () => Boolean(GOOGLE.clientId && GOOGLE.clientSecret);

// ---------------------------------------------------------------- helpers
const todayStr = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};
const monthLabel = (monthKey) => {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short', year: 'numeric' });
};
const lastMonths = (n = 6) => {
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    out.push({ month: key, label: monthLabel(key), count: 0, revenue: 0 });
  }
  return out;
};
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isValidDateStr = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s));
const isValidTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');
const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && aEnd > bStart;
const newTxn = () => `TXN${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------------------------------------------------------------- seed data
const DEPARTMENTS = [
  ['Cardiology', 'HeartPulse', 'Heart, blood pressure and cardiovascular care from specialist cardiologists.'],
  ['Neurology', 'Brain', 'Brain, nerve and spine disorders — headache, migraine, epilepsy and stroke care.'],
  ['Pediatrics', 'Baby', 'Child health, vaccination, growth and development care for infants and children.'],
  ['Dermatology', 'Sparkles', 'Skin, hair and nail treatment — acne, eczema, allergy and cosmetic dermatology.'],
  ['Orthopedics', 'Bone', 'Bone, joint and muscle care — fractures, back pain, arthritis and sports injury.'],
  ['General Medicine', 'Stethoscope', 'Everyday illness, fever, diabetes, hypertension and full-body checkups.'],
  ['Ophthalmology', 'Eye', 'Eye examination, vision correction, cataract and retinal care.'],
  ['Dentistry', 'Smile', 'Dental checkup, filling, root canal, scaling and orthodontic care.'],
  ['Gastroenterology', 'Activity', 'Stomach, liver and digestive system care — gastric, acidity and IBS treatment.'],
  ['Gynecology', 'Heart', "Women's health, pregnancy care, fertility and reproductive health services."],
];


// Online Pexels hospital/clinic photos per seeded clinic (no local files).
const pexels = (id) => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=800`;
const CLINIC_IMAGE_BY_NAME = {
  'ShebaSlot Central Hospital': pexels(1770818), // hospital building aerial
  'Uttara Specialist Clinic': pexels(7108325), // clinic reception
  'Chattogram Health Point': pexels(6473188), // modern clinic building
  'Rajshahi Care Clinic': pexels(8459996), // waiting room
  'Khulna City Hospital': pexels(1692693), // hospital at night
  'Sylhet MediCare Centre': pexels(5203594), // hospital corridor
};

const CLINICS = [
  ['ShebaSlot Central Hospital', 'Dhaka', 'House 12, Road 5, Dhanmondi, Dhaka 1205', '+880 1700-100200', ['Cardiology', 'Neurology', 'General Medicine', 'Gynecology'], 4.9],
  ['Uttara Specialist Clinic', 'Dhaka', 'Sector 11, Uttara, Dhaka 1230', '+880 1700-100201', ['Pediatrics', 'Dermatology', 'Dentistry', 'Ophthalmology'], 4.8],
  ['Chattogram Health Point', 'Chattogram', 'Khulshi, Chattogram 4225', '+880 1700-100202', ['Cardiology', 'Orthopedics', 'General Medicine'], 4.8],
  ['Rajshahi Care Clinic', 'Rajshahi', 'Shaheb Bazar, Rajshahi 6000', '+880 1700-100203', ['General Medicine', 'Pediatrics', 'Gastroenterology'], 4.7],
  ['Khulna City Hospital', 'Khulna', 'KDA Avenue, Khulna 9100', '+880 1700-100204', ['Neurology', 'Orthopedics', 'Dermatology'], 4.7],
  ['Sylhet MediCare Centre', 'Sylhet', 'Zindabazar, Sylhet 3100', '+880 1700-100205', ['Gynecology', 'Ophthalmology', 'Dentistry', 'General Medicine'], 4.8],
];

// [name, department, specialty, fee, rating, reviewsCount, clinicIdx, experience, img, qualifications, status, verified]
const DOCTOR_ROWS = [
  ['Dr. Ariful Islam', 'Cardiology', 'Interventional Cardiologist', 1500, 4.9, 342, 0, '14 years', 12, 'MBBS, MD (Cardiology), FCPS', 'approved', true],
  ['Dr. Nusrat Jahan', 'Cardiology', 'Consultant Cardiologist', 1200, 4.8, 268, 2, '11 years', 47, 'MBBS, FCPS (Cardiology)', 'approved', true],
  ['Dr. Tanvir Ahmed', 'Cardiology', 'Cardiac Electrophysiologist', 1800, 4.9, 401, 0, '16 years', 13, 'MBBS, MD, FACC', 'approved', true],
  ['Dr. Sharmin Akter', 'Neurology', 'Consultant Neurologist', 1400, 4.9, 295, 0, '12 years', 44, 'MBBS, MD (Neurology)', 'approved', true],
  ['Dr. Mahmudul Hasan', 'Neurology', 'Neurophysiologist', 1100, 4.7, 187, 4, '9 years', 51, 'MBBS, FCPS (Neurology)', 'approved', true],
  ['Dr. Farhana Rahman', 'Pediatrics', 'Child Specialist', 800, 5.0, 512, 1, '13 years', 45, 'MBBS, FCPS (Pediatrics), DCH', 'approved', true],
  ['Dr. Imran Hossain', 'Pediatrics', 'Neonatologist', 900, 4.8, 233, 3, '10 years', 53, 'MBBS, MD (Pediatrics)', 'approved', true],
  ['Dr. Sabrina Chowdhury', 'Dermatology', 'Dermatologist & Cosmetologist', 1000, 4.8, 326, 1, '10 years', 26, 'MBBS, DDV, FCPS (Dermatology)', 'approved', true],
  ['Dr. Rakibul Islam', 'Dermatology', 'Skin & Allergy Specialist', 700, 4.6, 154, 4, '7 years', 59, 'MBBS, DDV', 'approved', true],
  ['Dr. Kamrul Hasan', 'Orthopedics', 'Orthopedic Surgeon', 1300, 4.8, 289, 2, '15 years', 52, 'MBBS, MS (Orthopedics)', 'approved', true],
  ['Dr. Shafiqur Rahman', 'Orthopedics', 'Joint Replacement Surgeon', 1600, 4.9, 367, 4, '18 years', 60, 'MBBS, FCPS, MS (Ortho)', 'approved', true],
  ['Dr. Nasrin Sultana', 'General Medicine', 'Internal Medicine Specialist', 600, 4.8, 441, 3, '12 years', 32, 'MBBS, FCPS (Medicine)', 'approved', true],
  ['Dr. Zahidul Karim', 'General Medicine', 'Diabetes & Hypertension Specialist', 500, 4.7, 298, 5, '8 years', 61, 'MBBS, CCD (Diabetology)', 'approved', true],
  ['Dr. Rumana Parvin', 'Ophthalmology', 'Eye Specialist & Phaco Surgeon', 900, 4.8, 214, 1, '11 years', 38, 'MBBS, DO, FCPS (Ophthalmology)', 'approved', true],
  ['Dr. Anisur Rahman', 'Dentistry', 'Dental Surgeon', 700, 4.7, 176, 5, '9 years', 62, 'BDS, PGT (Oral Surgery)', 'approved', true],
  ['Dr. Habibur Rahman', 'Gastroenterology', 'Gastroenterologist & Hepatologist', 1400, 4.9, 258, 3, '14 years', 68, 'MBBS, MD (Gastroenterology)', 'approved', true],
  ['Dr. Taslima Khatun', 'Gynecology', 'Gynecologist & Obstetrician', 1100, 4.9, 389, 0, '15 years', 49, 'MBBS, FCPS (Gynecology & Obstetrics)', 'approved', false],
  ['Dr. Rashedul Alam', 'Cardiology', 'Cardiologist', 1000, 4.5, 12, 0, '6 years', 15, 'MBBS, DTCD, MD (Cardiology)', 'pending', false],
  ['Dr. Priya Das', 'Dermatology', 'Dermatologist', 800, 4.6, 8, 1, '5 years', 31, 'MBBS, DDV', 'pending', false],
  ['Dr. Mehedi Hasan', 'Gynecology', 'Gynecologist', 900, 4.5, 5, 5, '6 years', 17, 'MBBS, MS (Gynecology)', 'pending', false],
];

const TESTIMONIAL_ROWS = [
  ['Fatema Begum', 'Dhaka', 5, 'Booking took two minutes and the doctor saw me right on time. The prescription was saved in my account — very helpful.', 'Dr. Ariful Islam'],
  ['Md. Sumon Ali', 'Chattogram', 5, 'I paid through mobile banking and got confirmation instantly. No more standing in clinic queues.', 'Dr. Kamrul Hasan'],
  ['Ayesha Siddiqua', 'Rajshahi', 4.9, 'The AI assistant pointed me to the right department for my child. Dr. Farhana was wonderful with my baby.', 'Dr. Farhana Rahman'],
  ['Tanmoy Barua', 'Khulna', 4.8, 'Clear fees, verified doctors and easy rescheduling. This is how healthcare booking should work in Bangladesh.', 'Dr. Sharmin Akter'],
  ['Ruma Akter', 'Sylhet', 5, 'I could compare doctors by rating and fee before booking. The online consultation saved me a long trip.', 'Dr. Taslima Khatun'],
  ['Hasan Mahmud', 'Dhaka', 4.9, 'My father\'s cardiology follow-ups are now stress-free. Reminders and reports in one place.', 'Dr. Tanvir Ahmed'],
];

const REVIEW_TEMPLATES = [
  ['Abdul Karim', 5, 'Very attentive doctor. Explained everything clearly and the treatment worked well.'],
  ['Shirin Akter', 5, 'Appointment started on time. Friendly behaviour and clear prescription.'],
  ['Naimul Islam', 4.8, 'Good experience overall. Listened patiently to all my symptoms.'],
  ['Mousumi Das', 5, 'Highly recommended. Professional, punctual and caring.'],
  ['Rafiqul Islam', 4.7, 'Satisfied with the consultation. Follow-up advice was very practical.'],
  ['Tania Rahman', 5, 'Best doctor I have visited in this department. Worth every taka.'],
];

const SLOT_TIMES = [
  ['09:00', '09:30'], ['10:00', '10:30'], ['11:30', '12:00'],
  ['16:00', '16:30'], ['17:30', '18:00'], ['19:00', '19:30'],
];

// Demo test accounts (also listed in the README + login page demo box).
// Provisioned into BetterAuth at boot so they work in demo + Mongo modes.
const SEED_LOGINS = [
  { email: 'admin@shebaslot.com', legacyEmail: 'admin@caresync.com', password: 'Admin@123' },
  { email: 'doctor@shebaslot.com', legacyEmail: 'doctor@caresync.com', password: 'Doctor@123' },
  { email: 'patient@shebaslot.com', legacyEmail: 'patient@caresync.com', password: 'Patient@123' },
];

function doctorSlug(name) {
  return String(name || '').replace(/^dr\.?\s+/i, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
// Online portrait photos (Pexels, free license) — no local image files.
// Verified 2026-12-18: every URL loads and matches the doctor's gender.
const DOCTOR_PHOTO_ID_BY_NAME = {
  'Dr. Ariful Islam': 19438558,
  'Dr. Nusrat Jahan': 5998465,
  'Dr. Tanvir Ahmed': 19438561,
  'Dr. Sharmin Akter': 5215024,
  'Dr. Mahmudul Hasan': 6129573,
  'Dr. Farhana Rahman': 4173251,
  'Dr. Imran Hossain': 19438562,
  'Dr. Sabrina Chowdhury': 19963166,
  'Dr. Rakibul Islam': 12660379,
  'Dr. Kamrul Hasan': 13156759,
  'Dr. Shafiqur Rahman': 8460090,
  'Dr. Nasrin Sultana': 5722163,
  'Dr. Zahidul Karim': 31842729,
  'Dr. Rumana Parvin': 5722157,
  'Dr. Anisur Rahman': 19438559,
  'Dr. Habibur Rahman': 8460159,
  'Dr. Taslima Khatun': 7904463,
  'Dr. Rashedul Alam': 19438565,
  'Dr. Priya Das': 7904457,
  'Dr. Mehedi Hasan': 15962799,
};
const pexelsPhoto = (id) => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=800`;
const DOCTOR_IMAGE_BY_NAME = Object.fromEntries(
  Object.entries(DOCTOR_PHOTO_ID_BY_NAME).map(([name, id]) => [name, pexelsPhoto(id)])
);

function buildSeed() {
  const departments = DEPARTMENTS.map(([name, icon, description], i) => ({
    id: `dept-${i + 1}`, name, icon, description,
  }));
  const clinics = CLINICS.map(([name, city, address, phone, depts, rating], i) => ({
    id: `clinic-${i + 1}`, name, city, address, phone, departments: depts, rating,
    image: CLINIC_IMAGE_BY_NAME[name] || '', // online Pexels hospital photo
  }));
  const doctors = DOCTOR_ROWS.map((row, i) => {
    const [name, department, specialty, fee, rating, reviewsCount, clinicIdx, experience, img, qualifications, status, verified] = row;
    const clinic = clinics[clinicIdx];
    return {
      id: `doc-${i + 1}`, name, image: DOCTOR_IMAGE_BY_NAME[name] || '', // online Pexels portrait
      department, specialty, qualifications, bmdc: `BMDC-A-${48213 + i * 137}`,
      fee, rating, reviewsCount, clinic: clinic.name, city: clinic.city,
      location: clinic.address, experience,
      about: `${name} is a ${specialty.toLowerCase()} with ${experience} of clinical experience, currently practising at ${clinic.name}, ${clinic.city}. Known for patient-centred care, clear explanations and evidence-based treatment in ${department.toLowerCase()}.`,
      verified, status, userId: i === 0 ? 'user-operator' : null,
    };
  });
  const testimonials = TESTIMONIAL_ROWS.map(([name, location, rating, text, doctorName], i) => ({
    id: `testimonial-${i + 1}`, name, location, rating, text, doctorName,
  }));
  const users = [
    {
      id: 'user-admin', name: 'ShebaSlot Admin', email: 'admin@shebaslot.com',
      authUserId: null, role: 'admin',
      image: '', bio: 'ShebaSlot platform administrator.',
      phone: '+880 1700-000001', doctorId: null,
    },
    {
      id: 'user-operator', name: doctors[0].name, email: 'doctor@shebaslot.com',
      authUserId: null, role: 'operator',
      image: doctors[0].image, bio: doctors[0].about, phone: '+880 1700-000002', doctorId: 'doc-1',
    },
    {
      id: 'user-patient', name: 'Rahim Uddin', email: 'patient@shebaslot.com',
      authUserId: null, role: 'patient',
      image: '', bio: 'ShebaSlot patient from Dhaka.',
      phone: '+880 1700-000003', doctorId: null,
    },
  ];

  // Slots: next 7 days (never past), 3 per day per approved doctor.
  const slots = [];
  doctors.filter((d) => d.status === 'approved').forEach((doctor, di) => {
    for (let day = 1; day <= 7; day++) {
      for (let k = 0; k < 3; k++) {
        const [startTime, endTime] = SLOT_TIMES[(di + day + k * 2) % SLOT_TIMES.length];
        slots.push({
          id: `slot-${doctor.id}-${day}-${k}`, doctorId: doctor.id, doctorName: doctor.name,
          clinic: doctor.clinic, date: todayStr(day), startTime, endTime,
          fee: doctor.fee, mode: (di + day + k) % 3 === 0 ? 'Online' : 'In-Person', status: 'available',
        });
      }
    }
  });

  const reviews = [];
  doctors.forEach((doctor, di) => {
    for (let k = 0; k < 2 + (di % 2); k++) {
      const [patientName, rating, comment] = REVIEW_TEMPLATES[(di + k * 2) % REVIEW_TEMPLATES.length];
      reviews.push({
        id: `review-${doctor.id}-${k + 1}`, doctorId: doctor.id, name: patientName, patientName,
        rating, comment, text: comment, date: todayStr(-(7 + di * 3 + k * 11)),
      });
    }
  });

  // Sample appointments + payments so analytics / history are non-empty.
  const appointments = [];
  const payments = [];
  let seq = 0;
  const addAppointment = ({ patientId, patientName, patientEmail, patientPhone = '+880 1700-000003', doctor, slot = null, date, startTime, endTime, mode, status, paymentStatus, symptoms, prescription = '', notes = '', attendance = '' }) => {
    seq += 1;
    const txn = `TXNSEED${String(seq).padStart(4, '0')}`;
    const appt = {
      id: `appt-seed-${seq}`, patientId, patientName, patientEmail, patientPhone,
      doctorId: doctor.id, doctorName: doctor.name, department: doctor.department,
      clinic: doctor.clinic, bmdc: doctor.bmdc, slotId: slot ? slot.id : null,
      date, startTime, endTime, mode, fee: doctor.fee, status, paymentStatus,
      symptoms, prescription, notes, attendance, transactionId: txn,
      createdAt: `${date}T${startTime}:00.000Z`,
    };
    appointments.push(appt);
    payments.push({
      id: `pay-seed-${seq}`, transactionId: txn, appointmentId: appt.id, patientId, patientName,
      doctorName: doctor.name, doctorId: doctor.id, amount: doctor.fee,
      status: paymentStatus === 'Paid' ? 'Paid' : 'Unpaid', method: 'Demo',
      createdAt: appt.createdAt,
    });
    if (slot) slot.status = 'booked';
    return appt;
  };

  const opDoctor = doctors[0];
  const completedPatients = [
    ['Karim Sheikh', 'karim@example.com'], ['Shirin Akter', 'shirin@example.com'],
    ['Naimul Islam', 'naimul@example.com'], ['Mousumi Das', 'mousumi@example.com'],
    ['Rafiqul Islam', 'rafiqul@example.com'], ['Tania Rahman', 'tania@example.com'],
    ['Sumon Ali', 'sumon@example.com'], ['Fatema Begum', 'fatema@example.com'],
  ];
  [-5, -12, -20, -35, -45, -55, -65, -78].forEach((offset, i) => {
    const [patientName, patientEmail] = completedPatients[i];
    addAppointment({
      patientId: `patient-sample-${i + 1}`, patientName, patientEmail, doctor: opDoctor,
      date: todayStr(offset), startTime: '10:00', endTime: '10:30', mode: i % 2 ? 'Online' : 'In-Person',
      status: 'Completed', paymentStatus: 'Paid', symptoms: 'Chest discomfort and high blood pressure follow-up.',
      prescription: 'Tab. Amlodipine 5mg — 1+0+1 after meal for 30 days. Low-salt diet, daily 30-minute walk.',
      notes: 'BP controlled. Review after one month with lipid profile.', attendance: 'Present',
    });
  });
  // Test patient: 1 Completed (with prescription) with the operator doctor.
  addAppointment({
    patientId: 'user-patient', patientName: 'Rahim Uddin', patientEmail: 'patient@shebaslot.com', doctor: opDoctor,
    date: todayStr(-9), startTime: '11:30', endTime: '12:00', mode: 'In-Person',
    status: 'Completed', paymentStatus: 'Paid', symptoms: 'Occasional palpitations and breathlessness on exertion.',
    prescription: 'Tab. Bisoprolol 2.5mg — 1+0+0 in the morning. ECG and echocardiogram advised.',
    notes: 'ECG normal sinus rhythm. Follow up in 2 weeks.', attendance: 'Present',
  });
  // Upcoming confirmed/pending appointments on real generated slots (marked booked).
  const slotFor = (doctorId, day, k) => slots.find((s) => s.doctorId === doctorId && s.date === todayStr(day) && s.id.endsWith(`-${k}`) && s.status === 'available');
  const patientSlot = slotFor('doc-1', 2, 0);
  addAppointment({
    patientId: 'user-patient', patientName: 'Rahim Uddin', patientEmail: 'patient@shebaslot.com', doctor: opDoctor,
    slot: patientSlot, date: patientSlot.date, startTime: patientSlot.startTime, endTime: patientSlot.endTime,
    mode: patientSlot.mode, status: 'Confirmed', paymentStatus: 'Paid',
    symptoms: 'Follow-up visit for palpitations, bringing ECG report.',
  });
  const queueSlot = slotFor('doc-1', 1, 1);
  addAppointment({
    patientId: 'patient-sample-9', patientName: 'Hasan Mahmud', patientEmail: 'hasan@example.com', doctor: opDoctor,
    slot: queueSlot, date: queueSlot.date, startTime: queueSlot.startTime, endTime: queueSlot.endTime,
    mode: queueSlot.mode, status: 'Confirmed', paymentStatus: 'Paid', symptoms: 'Routine cardiac checkup.',
  });
  const pendingSlot = slotFor('doc-1', 3, 2);
  addAppointment({
    patientId: 'patient-sample-10', patientName: 'Ayesha Siddiqua', patientEmail: 'ayesha@example.com', doctor: opDoctor,
    slot: pendingSlot, date: pendingSlot.date, startTime: pendingSlot.startTime, endTime: pendingSlot.endTime,
    mode: pendingSlot.mode, status: 'Pending', paymentStatus: 'Unpaid', symptoms: 'High blood pressure, needs review.',
  });

  const wishlist = [{ id: 'wish-seed-1', patientId: 'user-patient', doctorId: 'doc-6', createdAt: new Date().toISOString() }];
  const tickets = [
    {
      id: 'ticket-seed-1', name: 'Sumon Ali', email: 'sumon@example.com', subject: 'Payment confirmation delay',
      message: 'I paid for my appointment but confirmation took a few minutes. It is resolved now, just informing you.',
      status: 'Open', createdAt: new Date().toISOString(),
    },
    {
      id: 'ticket-seed-2', name: 'Ruma Akter', email: 'ruma@example.com', subject: 'Request: more Sylhet doctors',
      message: 'Please add more gynecology doctors in Sylhet. Thank you for the great service.',
      status: 'Open', createdAt: new Date().toISOString(),
    },
  ];

  const notifications = [];
  return { users, doctors, departments, clinics, testimonials, slots, reviews, appointments, payments, wishlist, tickets, notifications };
}

// ---------------------------------------------------------------- data layer
// Small abstraction: identical route logic over in-memory arrays (demo) or
// MongoDB collections. Doctors search + analytics use native Mongo features
// (skip/limit, aggregation pipelines) when running on MongoDB.
const COLLECTIONS = ['users', 'doctors', 'departments', 'clinics', 'testimonials', 'slots', 'reviews', 'appointments', 'payments', 'wishlist', 'tickets', 'notifications'];
let mode = 'demo';
let db = null;
let mongoClient = null;
let auth = null; // BetterAuth instance, created in initData()
const authMemory = { user: [], session: [], account: [], verification: [], jwks: [] };
const memory = Object.fromEntries(COLLECTIONS.map((c) => [c, []]));

const toApi = (doc) => {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { id: _id ? _id.toString() : rest.id, ...rest };
};
const mongoId = (id) => (ObjectId.isValid(id) ? new ObjectId(id) : id);
const matches = (doc, query) => Object.entries(query).every(([k, v]) => doc[k] === v);

const store = {
  async all(name) {
    if (mode === 'mongodb') return (await db.collection(name).find({}).toArray()).map(toApi);
    return memory[name].map((d) => structuredClone(d));
  },
  async find(name, query = {}) {
    if (mode === 'mongodb') return (await db.collection(name).find(query).toArray()).map(toApi);
    return memory[name].filter((d) => matches(d, query)).map((d) => structuredClone(d));
  },
  async findOne(name, query = {}) {
    if (mode === 'mongodb') return toApi(await db.collection(name).findOne(query));
    const found = memory[name].find((d) => matches(d, query));
    return found ? structuredClone(found) : null;
  },
  async byId(name, id) {
    if (!id) return null;
    if (mode === 'mongodb') return toApi(await db.collection(name).findOne({ _id: mongoId(id) }));
    const found = memory[name].find((d) => d.id === id);
    return found ? structuredClone(found) : null;
  },
  async insert(name, doc) {
    const { id, ...rest } = doc;
    if (mode === 'mongodb') {
      const result = await db.collection(name).insertOne({ ...rest });
      return { id: result.insertedId.toString(), ...rest };
    }
    const stored = { id: id || crypto.randomUUID(), ...rest };
    memory[name].push(structuredClone(stored));
    return structuredClone(stored);
  },
  async update(name, id, patch) {
    if (mode === 'mongodb') {
      await db.collection(name).updateOne({ _id: mongoId(id) }, { $set: patch });
      return store.byId(name, id);
    }
    const found = memory[name].find((d) => d.id === id);
    if (!found) return null;
    Object.assign(found, patch);
    return structuredClone(found);
  },
  async remove(name, id) {
    if (mode === 'mongodb') {
      const result = await db.collection(name).deleteOne({ _id: mongoId(id) });
      return result.deletedCount > 0;
    }
    const idx = memory[name].findIndex((d) => d.id === id);
    if (idx === -1) return false;
    memory[name].splice(idx, 1);
    return true;
  },
  async count(name, query = {}) {
    if (mode === 'mongodb') return db.collection(name).countDocuments(query);
    return memory[name].filter((d) => matches(d, query)).length;
  },
};


// ---------------------------------------------------------------- notifications
async function notify(userId, { type = 'info', title, message, appointmentId = null, dedupeKey = '' }) {
  if (!userId) return null;
  if (dedupeKey) {
    const existing = await store.findOne('notifications', { userId, dedupeKey });
    if (existing) return existing;
  }
  return store.insert('notifications', {
    userId, type, title, message, appointmentId, dedupeKey,
    read: false, createdAt: new Date().toISOString(),
  });
}
async function operatorUserFor(doctorId) {
  if (!doctorId) return null;
  return store.findOne('users', { doctorId, role: 'operator' });
}
const apptWhen = (a) => `${a.date} at ${a.startTime}`;
async function notifyBookingCreated(appointment) {
  await notify(appointment.patientId, {
    type: 'booking', title: 'Appointment reserved',
    message: `Your appointment with ${appointment.doctorName} on ${apptWhen(appointment)} is reserved. Complete payment to confirm it.`,
    appointmentId: appointment.id, dedupeKey: `booking-created-${appointment.id}`,
  });
  const op = await operatorUserFor(appointment.doctorId);
  if (op) await notify(op.id, {
    type: 'booking', title: 'New appointment booking',
    message: `${appointment.patientName} booked ${apptWhen(appointment)} (${appointment.mode}).`,
    appointmentId: appointment.id, dedupeKey: `booking-created-op-${appointment.id}`,
  });
}
async function notifyAppointmentConfirmed(appointment) {
  if (!appointment) return;
  await notify(appointment.patientId, {
    type: 'confirmed', title: 'Appointment confirmed',
    message: `Payment received. Your appointment with ${appointment.doctorName} on ${apptWhen(appointment)} is confirmed.`,
    appointmentId: appointment.id, dedupeKey: `confirmed-${appointment.id}`,
  });
  const op = await operatorUserFor(appointment.doctorId);
  if (op) await notify(op.id, {
    type: 'confirmed', title: 'Appointment confirmed',
    message: `${appointment.patientName}'s appointment on ${apptWhen(appointment)} is confirmed and paid.`,
    appointmentId: appointment.id, dedupeKey: `confirmed-op-${appointment.id}`,
  });
}
async function generateReminders(user) {
  let appointments = [];
  if (user.role === 'patient') appointments = await store.find('appointments', { patientId: user.id, status: 'Confirmed' });
  else if (user.role === 'operator' && user.doctorId) appointments = await store.find('appointments', { doctorId: user.doctorId, status: 'Confirmed' });
  const now = Date.now();
  for (const a of appointments) {
    const when = new Date(`${a.date}T${a.startTime}:00`).getTime();
    if (Number.isNaN(when)) continue;
    const diff = when - now;
    if (diff > 0 && diff <= 24 * 60 * 60 * 1000) {
      await notify(user.id, {
        type: 'reminder', title: 'Appointment reminder',
        message: user.role === 'operator'
          ? `Reminder: ${a.patientName} has an appointment on ${apptWhen(a)} at ${a.clinic}.`
          : `Reminder: your appointment with ${a.doctorName} is on ${apptWhen(a)} at ${a.clinic}. Please arrive a little early.`,
        appointmentId: a.id, dedupeKey: `reminder-${a.id}-${user.id}`,
      });
    }
  }
}

async function seedMongoIfEmpty() {
  const userCount = await db.collection('users').countDocuments();
  if (userCount > 0) {
    // Keep bookable slots fresh across restarts: if no upcoming slots remain,
    // generate a new week for approved doctors.
    const upcoming = await db.collection('slots').countDocuments({ date: { $gte: todayStr(0) } });
    if (upcoming === 0) {
      const doctors = (await db.collection('doctors').find({ status: 'approved' }).toArray()).map(toApi);
      const fresh = [];
      doctors.forEach((doctor, di) => {
        for (let day = 1; day <= 7; day++) {
          for (let k = 0; k < 3; k++) {
            const [startTime, endTime] = SLOT_TIMES[(di + day + k * 2) % SLOT_TIMES.length];
            fresh.push({
              doctorId: doctor.id, doctorName: doctor.name, clinic: doctor.clinic,
              date: todayStr(day), startTime, endTime, fee: doctor.fee,
              mode: (di + day + k) % 3 === 0 ? 'Online' : 'In-Person', status: 'available',
            });
          }
        }
      });
      if (fresh.length) await db.collection('slots').insertMany(fresh);
    }
    return;
  }
  const seed = buildSeed();
  // Remap logical seed ids to real Mongo ObjectIds, rewriting cross-references.
  const idMap = new Map();
  for (const name of COLLECTIONS) for (const doc of seed[name]) idMap.set(doc.id, new ObjectId());
  const remapValue = (v) => {
    if (typeof v === 'string' && idMap.has(v)) return idMap.get(v).toString();
    if (Array.isArray(v)) return v.map(remapValue);
    return v;
  };
  for (const name of COLLECTIONS) {
    const docs = seed[name].map((doc) => {
      const { id, ...rest } = doc;
      const out = { _id: idMap.get(id) };
      for (const [k, v] of Object.entries(rest)) out[k] = remapValue(v);
      return out;
    });
    if (docs.length) await db.collection(name).insertMany(docs);
  }
  console.log('ShebaSlot: seeded MongoDB with demo data.');
}


// ShebaSlot rename + doctor-card cleanup for databases seeded before the
// rename: old brand in clinic names / doctor bios, and mismatched stock
// face photos (replaced with online Pexels portraits — no local files).
// Idempotent — safe on every boot, no DB reset needed.
async function migrateLegacyBrand() {
  const fixText = (v) => (typeof v === 'string' && v.includes('CareSync') ? v.split('CareSync').join('ShebaSlot') : v);
  const isStockFace = (v) => typeof v === 'string' && (/pravatar\.cc/i.test(v) || v.startsWith('/doctors/'));
  for (const name of ['clinics', 'doctors', 'slots', 'appointments', 'users']) {
    let rows = [];
    try { rows = await store.all(name); } catch { continue; }
    for (const row of rows) {
      const patch = {};
      for (const field of ['name', 'clinic', 'about', 'bio']) {
        const fixed = fixText(row[field]);
        if (fixed !== row[field]) patch[field] = fixed;
      }
      const isRandomClinicPhoto = name === 'clinics' && typeof row.image === 'string' && /picsum\.photos/i.test(row.image);
      if (isStockFace(row.image) || !row.image || isRandomClinicPhoto) {
        // Seeded doctors/clinics get their online photo; a real uploaded
        // photo (ImgBB/Google URL) is never overwritten.
        const generated = name === 'doctors' ? DOCTOR_IMAGE_BY_NAME[row.name]
          : name === 'clinics' ? CLINIC_IMAGE_BY_NAME[row.name]
          : (row.doctorId === 'doc-1' ? DOCTOR_IMAGE_BY_NAME['Dr. Ariful Islam'] : '');
        if (generated) patch.image = generated;
        else if (isStockFace(row.image)) patch.image = '';
      }
      if (Object.keys(patch).length) await store.update(name, row.id, patch);
    }
  }
}

async function initData() {
  const uri = process.env.MONGODB_URI || '';
  if (!uri) {
    const seed = buildSeed();
    for (const name of COLLECTIONS) memory[name] = seed[name];
    mode = 'demo';
    console.log('ShebaSlot: demo mode (in-memory seeded data). Set MONGODB_URI for MongoDB.');
    createAuth();
    await migrateLegacyBrand();
    await provisionSeedAuthUsers();
    return;
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  mongoClient = client;
  try {
    await client.connect();
  } catch (err) {
    // Local dev safety net: a wrong MONGODB_URI password used to kill the
    // server before it ever listened, so the client only showed
    // "Could not reach the ShebaSlot server". Outside production, fall
    // back to demo mode with a loud warning instead of exiting.
    if (process.env.NODE_ENV === 'production') throw err;
    console.error('ShebaSlot: MongoDB connect failed:', err.message);
    console.error('ShebaSlot: falling back to DEMO mode for local run. Fix MONGODB_URI in server/.env (Atlas password) to use the real database.');
    mongoClient = null;
    const seed = buildSeed();
    for (const name of COLLECTIONS) memory[name] = seed[name];
    mode = 'demo';
    createAuth();
    await migrateLegacyBrand();
    await provisionSeedAuthUsers();
    return;
  }
  let dbName = '';
  try { dbName = new URL(uri).pathname.replace(/^\//, ''); } catch { dbName = ''; }
  db = client.db(dbName || 'caresync_db');
  mode = 'mongodb';
  await seedMongoIfEmpty();
  await Promise.all([
    db.collection('users').createIndex({ email: 1 }, { unique: true }).catch(() => {}),
    db.collection('doctors').createIndex({ status: 1, department: 1 }).catch(() => {}),
    db.collection('slots').createIndex({ doctorId: 1, date: 1 }).catch(() => {}),
    db.collection('appointments').createIndex({ doctorId: 1, date: 1 }).catch(() => {}),
  ]);
  console.log(`ShebaSlot: connected to MongoDB (db: ${db.databaseName}).`);
  createAuth();
  await migrateLegacyBrand();
  await provisionSeedAuthUsers();
}

// ---------------------------------------------------------------- BetterAuth
// BetterAuth owns credentials, sessions and JWT issuing. The app `users`
// collection stays the profile/role source for dashboards, appointments and
// admin user management; rows link to BetterAuth via authUserId + email.
async function baFindUserByEmail(email) {
  if (mode === 'mongodb') return db.collection('user').findOne({ email });
  return authMemory.user.find((u) => u.email === email) || null;
}
async function baUpdateUserByEmail(email, patch) {
  if (mode === 'mongodb') {
    await db.collection('user').updateOne({ email }, { $set: { ...patch, updatedAt: new Date() } });
    return;
  }
  const found = authMemory.user.find((u) => u.email === email);
  if (found) Object.assign(found, patch);
}

function createAuth() {
  const secureCookies = BETTER_AUTH_URL.startsWith('https://');
  auth = betterAuth({
    secret: BETTER_AUTH_SECRET,
    baseURL: BETTER_AUTH_URL,
    database: mode === 'mongodb'
      ? mongodbAdapter(db, { client: mongoClient, transaction: false })
      : memoryAdapter(authMemory),
    emailAndPassword: { enabled: true, minPasswordLength: 6, autoSignIn: true },
    socialProviders: googleConfigured() ? {
      google: { clientId: GOOGLE.clientId, clientSecret: GOOGLE.clientSecret },
    } : {},
    account: { accountLinking: { enabled: true, trustedProviders: ['google'] } },
    user: {
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'patient', input: true },
        phone: { type: 'string', required: false, input: true },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Public sign-up can never self-assign admin (Google = patient).
          before: async (user) => ({
            data: { ...user, role: ['patient', 'operator'].includes(user.role) ? user.role : 'patient' },
          }),
        },
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    trustedOrigins: [CLIENT_URL, 'http://localhost:3000', 'http://127.0.0.1:3000'],
    advanced: secureCookies ? {
      useSecureCookies: true,
      defaultCookieAttributes: { sameSite: 'none', secure: true, httpOnly: true },
    } : {},
    plugins: [
      // Instructor requirement: JWT implemented via the BetterAuth JWT
      // plugin. Clients send it as Authorization: Bearer <jwt>; the Express
      // middleware below verifies it and enforces roles (401/403).
      jwt({
        jwt: {
          expirationTime: '7d',
          definePayload: ({ user }) => ({
            id: user.id, email: user.email, name: user.name,
            image: user.image || '', phone: user.phone || '',
            role: user.role || 'patient',
          }),
        },
      }),
      bearer(),
    ],
  });
  return auth;
}

// Create BetterAuth accounts for the 3 seeded test users (idempotent) and
// link them to the app user rows, so demo-box logins work in both modes.
async function provisionSeedAuthUsers() {
  for (const seedLogin of SEED_LOGINS) {
    let appUser = await store.findOne('users', { email: seedLogin.email });
    if (!appUser && seedLogin.legacyEmail) {
      // ShebaSlot rename: migrate the seeded demo account from its old
      // @caresync.com email so live databases keep working with the new
      // demo-box emails. The old BetterAuth account is left untouched.
      const legacyUser = await store.findOne('users', { email: seedLogin.legacyEmail });
      if (legacyUser) appUser = await store.update('users', legacyUser.id, { email: seedLogin.email, authUserId: null });
    }
    if (!appUser) continue;
    let baUser = await baFindUserByEmail(seedLogin.email);
    if (!baUser) {
      try {
        const created = await auth.api.signUpEmail({
          body: {
            name: appUser.name, email: seedLogin.email, password: seedLogin.password,
            image: appUser.image || undefined, phone: appUser.phone || '',
            role: appUser.role === 'operator' ? 'operator' : 'patient',
          },
        });
        baUser = created.user;
      } catch (err) {
        console.error(`ShebaSlot: could not provision BetterAuth seed user ${seedLogin.email}:`, err.message);
        continue;
      }
    }
    // Admin is only ever assigned server-side, never via public sign-up.
    if (baUser.role !== appUser.role) await baUpdateUserByEmail(seedLogin.email, { role: appUser.role });
    if (appUser.authUserId !== baUser.id) await store.update('users', appUser.id, { authUserId: baUser.id });
  }
}

// ---------------------------------------------------------------- app / auth
const app = express();
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const allowed = origin === CLIENT_URL || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    return callback(null, allowed);
  },
  credentials: true,
}));

// BetterAuth handler must run before express.json(). Our own /api/auth/*
// wrapper routes (register/login/me/profile/google-status) are defined
// below with the normal JSON body parser, so they bypass this mount.
const CUSTOM_AUTH_PATHS = new Set([
  '/api/auth/register', '/api/auth/login', '/api/auth/me',
  '/api/auth/profile', '/api/auth/google/status',
]);
app.all('/api/auth/*', (req, res, next) => {
  if (CUSTOM_AUTH_PATHS.has(req.path)) return next();
  if (!auth) return res.status(503).json({ message: 'Auth service is starting. Please try again.' });
  return toNodeHandler(auth)(req, res);
});
// Stripe webhook needs the raw body for signature verification, so it is
// mounted before the JSON parser (BetterAuth mount above is unaffected).
app.post('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }), wrap(async (req, res) => {
  if (!STRIPE.webhookSecret) return res.status(501).json({ message: 'Stripe webhook is not configured.' });
  const signature = req.get('stripe-signature') || '';
  const parts = Object.fromEntries(signature.split(',').map((kv) => kv.split('=').map((x) => x.trim())));
  const payload = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  const expected = crypto.createHmac('sha256', STRIPE.webhookSecret)
    .update(`${parts.t}.${payload.toString('utf8')}`).digest('hex');
  const given = Buffer.from(parts.v1 || '');
  const wanted = Buffer.from(expected);
  if (!parts.t || given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
    return res.status(400).json({ message: 'Invalid Stripe webhook signature.' });
  }
  let event;
  try { event = JSON.parse(payload.toString('utf8')); } catch { return res.status(400).json({ message: 'Invalid webhook payload.' }); }
  if (event.type === 'checkout.session.completed') {
    const session = event.data?.object || {};
    if (session.payment_status === 'paid') await markStripeSessionPaid(session).catch(() => null);
  }
  return res.json({ received: true });
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

const publicUser = (user) => (user ? {
  id: user.id, name: user.name, email: user.email, role: user.role,
  image: user.image || '', bio: user.bio || '', phone: user.phone || '', doctorId: user.doctorId || null,
} : null);
const publicPayment = (payment) => {
  if (!payment) return null;
  const { doctorId, ...rest } = payment;
  return rest;
};
// Issue a BetterAuth JWT (JWT plugin) for a BetterAuth session token.
async function issueJwt(sessionToken) {
  const result = await auth.api.getToken({
    headers: new Headers({ authorization: `Bearer ${sessionToken}` }),
  });
  return result.token;
}

async function createOperatorDoctor(user, body = {}) {
  const department = body.department || 'General Medicine';
  const doctor = await store.insert('doctors', {
    name: user.name, image: user.image, department,
    specialty: body.specialty || `${department} Specialist`,
    qualifications: body.qualifications || 'MBBS',
    bmdc: body.bmdc || 'Pending verification',
    fee: Number(body.fee) || 800, rating: 4.5, reviewsCount: 0,
    clinic: body.clinic || 'ShebaSlot Partner Clinic',
    city: body.city || 'Dhaka',
    location: body.location || `${body.city || 'Dhaka'}, Bangladesh`,
    experience: body.experience || '5 years',
    about: body.about || `${user.name} is a ${department.toLowerCase()} specialist on ShebaSlot. Profile pending admin verification.`,
    verified: false, status: 'pending', userId: user.id,
  });
  return store.update('users', user.id, { doctorId: doctor.id });
}

// Find (or provision) the app user row for a verified BetterAuth identity.
// Google sign-ins and direct BetterAuth sign-ups land here as patients
// (operators get a pending doctor profile), never as admin.
async function provisionAppUser(identity) {
  const email = String(identity.email || '').toLowerCase().trim();
  let user = identity.id ? await store.findOne('users', { authUserId: identity.id }) : null;
  if (!user && email) user = await store.findOne('users', { email });
  if (user) {
    if (identity.id && user.authUserId !== identity.id) {
      user = await store.update('users', user.id, { authUserId: identity.id });
    }
    return user;
  }
  const role = identity.role === 'operator' ? 'operator' : 'patient';
  user = await store.insert('users', {
    name: identity.name || email.split('@')[0] || 'ShebaSlot User',
    email, role, authUserId: identity.id || null,
    image: identity.image || '',
    bio: '', phone: identity.phone || '', doctorId: null,
  });
  if (role === 'operator') user = await createOperatorDoctor(user, {});
  return user;
}

// Challenge 3: JWT role middleware. Verifies the BetterAuth JWT plugin
// token; clean 401 without/with an invalid token, 403 handled by
// requireRole below.
const requireAuth = wrap(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Authentication required. Please log in.' });
  let payload = null;
  try {
    const verified = await auth.api.verifyJWT({ body: { token } });
    payload = verified?.payload || null;
  } catch { payload = null; }
  if (!payload || !payload.email) {
    return res.status(401).json({ message: 'Invalid or expired token. Please log in again.' });
  }
  req.user = await provisionAppUser(payload);
  return next();
});
const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ message: `Access denied. This action requires the ${roles.join(' or ')} role.` });
  }
  return next();
};
const validPassword = (pw) => typeof pw === 'string' && pw.length >= 6 && /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[^A-Za-z0-9]/.test(pw);
const PASSWORD_MESSAGE = 'Password must be at least 6 characters with at least 1 uppercase letter, 1 lowercase letter and 1 special character (e.g. @, #, !).';

// ---------------------------------------------------------------- health / auth routes
app.get('/api/health', (req, res) => res.json({ ok: true, service: 'ShebaSlot API', mode, auth: 'better-auth', paymentProvider: paymentProvider() }));

app.post('/api/auth/register', wrap(async (req, res) => {
  const { name, email, password, role = 'patient', image } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ message: 'Name, email and password are required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Please provide a valid email address.' });
  if (!['patient', 'operator'].includes(role)) return res.status(400).json({ message: 'Role must be patient or operator.' });
  if (!validPassword(password)) return res.status(400).json({ message: PASSWORD_MESSAGE });
  const normalizedEmail = String(email).toLowerCase().trim();
  const existing = await store.findOne('users', { email: normalizedEmail });
  if (existing || await baFindUserByEmail(normalizedEmail)) {
    return res.status(409).json({ message: 'An account with this email already exists. Please log in.' });
  }

  // Credentials + session are created by BetterAuth; the app row + pending
  // doctor profile are provisioned here and linked by authUserId.
  let created;
  try {
    created = await auth.api.signUpEmail({
      body: {
        name: String(name).trim(), email: normalizedEmail, password,
        image: image || undefined, phone: req.body.phone || '', role,
      },
    });
  } catch (err) {
    const status = err.status === 'UNPROCESSABLE_ENTITY' ? 409 : 400;
    return res.status(status).json({ message: err.body?.message || 'Could not create the account. Please try again.' });
  }

  let user = await store.insert('users', {
    name: String(name).trim(), email: normalizedEmail, role,
    authUserId: created.user.id,
    image: image || '',
    bio: '', phone: req.body.phone || '', doctorId: null,
  });
  if (role === 'operator') user = await createOperatorDoctor(user, req.body);

  return res.status(201).json({
    token: await issueJwt(created.token), user: publicUser(user),
    message: role === 'operator'
      ? 'Operator account created. Your doctor profile is pending admin approval.'
      : 'Account created successfully. Welcome to ShebaSlot!',
  });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });
  let signedIn;
  try {
    signedIn = await auth.api.signInEmail({
      body: { email: String(email).toLowerCase().trim(), password },
    });
  } catch {
    return res.status(401).json({ message: 'Invalid email or password.' });
  }
  const user = await provisionAppUser(signedIn.user);
  if (user.role === 'operator' && user.doctorId) {
    const doctor = await store.byId('doctors', user.doctorId);
    if (doctor && doctor.status === 'suspended') {
      return res.status(403).json({ message: 'Your doctor account has been suspended. Please contact ShebaSlot support.' });
    }
  }
  return res.json({ token: await issueJwt(signedIn.token), user: publicUser(user) });
}));

app.get('/api/auth/me', requireAuth, wrap(async (req, res) => {
  let doctor = null;
  if (req.user.role === 'operator' && req.user.doctorId) {
    doctor = await store.byId('doctors', req.user.doctorId);
  }
  return res.json({
    user: { ...publicUser(req.user), verificationStatus: doctor ? doctor.status : null, verified: doctor ? !!doctor.verified : null },
    doctor,
  });
}));

// Operator updates own credentials/documents (license, department, fee, clinic…).
app.put('/api/operator/credentials', requireAuth, requireRole('operator'), wrap(async (req, res) => {
  if (!req.user.doctorId) return res.status(404).json({ message: 'Doctor profile not found for this account.' });
  const doctor = await store.byId('doctors', req.user.doctorId);
  if (!doctor) return res.status(404).json({ message: 'Doctor profile not found.' });
  const patch = {};
  for (const field of ['bmdc', 'department', 'clinic', 'city', 'qualifications', 'specialty', 'experience', 'certificateUrl', 'about']) {
    if (req.body[field] !== undefined) patch[field] = String(req.body[field]).trim();
  }
  if (patch.department !== undefined && !patch.department) {
    return res.status(400).json({ message: 'Department cannot be empty.' });
  }
  if (req.body.fee !== undefined) {
    const fee = Number(req.body.fee);
    if (!Number.isFinite(fee) || fee < 0) return res.status(400).json({ message: 'Consultation fee must be a valid amount.' });
    patch.fee = fee;
  }
  if (patch.city) patch.location = `${patch.city}, Bangladesh`;
  // A rejected profile goes back to pending so an admin can re-verify the new documents.
  if (doctor.status === 'rejected') { patch.status = 'pending'; patch.verified = false; }
  const updated = await store.update('doctors', doctor.id, patch);
  return res.json({ doctor: updated, message: 'Credentials updated successfully.' });
}));

app.put('/api/auth/profile', requireAuth, wrap(async (req, res) => {
  const patch = {};
  for (const field of ['name', 'bio', 'phone', 'image']) {
    if (req.body[field] !== undefined) patch[field] = req.body[field];
  }
  const user = await store.update('users', req.user.id, patch);
  const baPatch = {};
  for (const field of ['name', 'phone', 'image']) {
    if (patch[field] !== undefined) baPatch[field] = patch[field];
  }
  if (Object.keys(baPatch).length) await baUpdateUserByEmail(user.email, baPatch);
  return res.json({ user: publicUser(user) });
}));

// Google sign-in runs through BetterAuth's social provider (env-gated):
// client -> POST /api/auth/sign-in/social -> Google ->
// GET /api/auth/callback/google -> client /auth/callback (JWT fetched there).
// New Google users are provisioned as patients by provisionAppUser().
app.get('/api/auth/google/status', (req, res) => res.json({ enabled: googleConfigured() }));

// ---------------------------------------------------------------- public catalogue
app.get('/api/doctors', wrap(async (req, res) => {
  const search = (req.query.search || '').trim();
  const department = (req.query.department || '').trim();
  const location = (req.query.location || '').trim();
  const minFee = req.query.minFee !== undefined && req.query.minFee !== '' ? Number(req.query.minFee) : null;
  const maxFee = req.query.maxFee !== undefined && req.query.maxFee !== '' ? Number(req.query.maxFee) : null;
  const sort = req.query.sort || 'rating';
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 9));

  if (mode === 'mongodb') {
    // Challenge 4 (Mongo path): compound filter + sort + skip/limit pagination.
    const filter = { status: 'approved' };
    if (department) filter.department = { $regex: `^${escapeRegex(department)}$`, $options: 'i' };
    if (minFee !== null || maxFee !== null) {
      filter.fee = {};
      if (minFee !== null) filter.fee.$gte = minFee;
      if (maxFee !== null) filter.fee.$lte = maxFee;
    }
    const and = [];
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' };
      and.push({ $or: [{ name: rx }, { department: rx }, { specialty: rx }, { clinic: rx }, { city: rx }] });
    }
    if (location) {
      const rx = { $regex: escapeRegex(location), $options: 'i' };
      and.push({ $or: [{ city: rx }, { location: rx }, { clinic: rx }] });
    }
    if (and.length) filter.$and = and;
    const sortSpec = { rating: { rating: -1 }, feeAsc: { fee: 1 }, feeDesc: { fee: -1 }, name: { name: 1 } }[sort] || { rating: -1 };
    const total = await db.collection('doctors').countDocuments(filter);
    const doctors = (await db.collection('doctors').find(filter).sort(sortSpec).skip((page - 1) * limit).limit(limit).toArray()).map(toApi);
    return res.json({ doctors, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  }

  // Demo path: equivalent filtering / sorting / slicing in memory.
  let doctors = (await store.all('doctors')).filter((d) => d.status === 'approved');
  if (search) {
    const q = search.toLowerCase();
    doctors = doctors.filter((d) => [d.name, d.department, d.specialty, d.clinic, d.city].some((v) => v.toLowerCase().includes(q)));
  }
  if (department) doctors = doctors.filter((d) => d.department.toLowerCase() === department.toLowerCase());
  if (location) {
    const q = location.toLowerCase();
    doctors = doctors.filter((d) => [d.city, d.location, d.clinic].some((v) => v.toLowerCase().includes(q)));
  }
  if (minFee !== null) doctors = doctors.filter((d) => d.fee >= minFee);
  if (maxFee !== null) doctors = doctors.filter((d) => d.fee <= maxFee);
  const sorters = {
    rating: (a, b) => b.rating - a.rating,
    feeAsc: (a, b) => a.fee - b.fee,
    feeDesc: (a, b) => b.fee - a.fee,
    name: (a, b) => a.name.localeCompare(b.name),
  };
  doctors.sort(sorters[sort] || sorters.rating);
  const total = doctors.length;
  const paged = doctors.slice((page - 1) * limit, page * limit);
  return res.json({ doctors: paged, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));

app.get('/api/doctors/featured', wrap(async (req, res) => {
  const doctors = (await store.find('doctors', { status: 'approved' }))
    .sort((a, b) => b.rating - a.rating || b.reviewsCount - a.reviewsCount)
    .slice(0, 6);
  return res.json({ doctors });
}));

app.get('/api/doctors/:id', wrap(async (req, res) => {
  const doctor = await store.byId('doctors', req.params.id);
  if (!doctor || doctor.status !== 'approved') return res.status(404).json({ message: 'Doctor not found.' });
  const slots = (await store.find('slots', { doctorId: doctor.id, status: 'available' }))
    .filter((s) => s.date >= todayStr(0))
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));
  const reviews = (await store.find('reviews', { doctorId: doctor.id }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const avgRating = reviews.length ? Math.round((reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) / reviews.length) * 10) / 10 : (doctor.rating || 0);
  return res.json({ doctor: { ...doctor, avgRating, reviewCount: reviews.length }, slots, reviews });
}));

app.get('/api/departments', wrap(async (req, res) => {
  const [departments, doctors] = await Promise.all([store.all('departments'), store.find('doctors', { status: 'approved' })]);
  return res.json({
    departments: departments.map((d) => ({ ...d, doctorCount: doctors.filter((doc) => doc.department === d.name).length })),
  });
}));

app.get('/api/clinics', wrap(async (req, res) => res.json({ clinics: await store.all('clinics') })));
app.get('/api/testimonials', wrap(async (req, res) => res.json({ testimonials: await store.all('testimonials') })));

app.get('/api/stats', wrap(async (req, res) => {
  const [doctors, clinics, departments] = await Promise.all([
    store.count('doctors', { status: 'approved' }), store.count('clinics'), store.count('departments'),
  ]);
  return res.json({ consultations: 10240, satisfaction: 98.4, doctors, clinics, departments });
}));

// ---------------------------------------------------------------- slots
const sortSlots = (slots) => slots.sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));

app.get('/api/slots', wrap(async (req, res) => {
  let slots = (await store.find('slots', { status: 'available' })).filter((s) => s.date >= todayStr(0));
  if (req.query.doctorId) slots = slots.filter((s) => s.doctorId === req.query.doctorId);
  if (req.query.date) slots = slots.filter((s) => s.date === req.query.date);
  return res.json({ slots: sortSlots(slots) });
}));

app.get('/api/slots/my', requireAuth, requireRole('operator'), wrap(async (req, res) => {
  if (!req.user.doctorId) return res.json({ slots: [] });
  const slots = (await store.find('slots', { doctorId: req.user.doctorId }))
    .filter((s) => s.date >= todayStr(0));
  return res.json({ slots: sortSlots(slots) });
}));

async function validateSlotInput(body, doctorId, excludeSlotId = null) {
  const { date, startTime, endTime, fee, mode: slotMode } = body;
  if (!isValidDateStr(date)) return { error: 'A valid date (YYYY-MM-DD) is required.' };
  if (date < todayStr(0)) return { error: 'Slot date cannot be in the past.' };
  if (!isValidTime(startTime) || !isValidTime(endTime)) return { error: 'Start and end times must be in HH:MM format.' };
  if (endTime <= startTime) return { error: 'End time must be after start time.' };
  if (fee !== undefined && (Number.isNaN(Number(fee)) || Number(fee) <= 0)) return { error: 'Fee must be a positive amount.' };
  if (slotMode !== undefined && !['In-Person', 'Online'].includes(slotMode)) return { error: 'Mode must be In-Person or Online.' };
  const sameDay = await store.find('slots', { doctorId, date });
  const clash = sameDay.find((s) => s.id !== excludeSlotId && overlaps(startTime, endTime, s.startTime, s.endTime));
  if (clash) return { error: `This overlaps your existing slot ${clash.startTime}–${clash.endTime} on ${date}. Please choose a different time.` };
  return { value: { date, startTime, endTime, fee: fee !== undefined ? Number(fee) : undefined, mode: slotMode } };
}

app.post('/api/slots', requireAuth, requireRole('operator'), wrap(async (req, res) => {
  // doctorId / doctorName / clinic are auto-injected from the JWT user's
  // linked doctor profile — never trusted from the request body.
  const doctor = req.user.doctorId ? await store.byId('doctors', req.user.doctorId) : null;
  if (!doctor) return res.status(403).json({ message: 'No doctor profile is linked to your account yet.' });
  const { error, value } = await validateSlotInput(req.body || {}, doctor.id);
  if (error) return res.status(409).json({ message: error });
  const slot = await store.insert('slots', {
    doctorId: doctor.id, doctorName: doctor.name, clinic: doctor.clinic,
    date: value.date, startTime: value.startTime, endTime: value.endTime,
    fee: value.fee !== undefined ? value.fee : doctor.fee,
    mode: value.mode || 'In-Person', status: 'available',
  });
  return res.status(201).json({ slot, message: 'Slot created successfully.' });
}));

async function loadOwnSlot(req, res) {
  const slot = await store.byId('slots', req.params.id);
  if (!slot) { res.status(404).json({ message: 'Slot not found.' }); return null; }
  if (req.user.role !== 'admin' && slot.doctorId !== req.user.doctorId) {
    res.status(403).json({ message: 'You can only manage your own slots.' }); return null;
  }
  if (slot.status === 'booked') {
    res.status(409).json({ message: 'This slot is already booked and cannot be changed.' }); return null;
  }
  return slot;
}

app.put('/api/slots/:id', requireAuth, requireRole('operator', 'admin'), wrap(async (req, res) => {
  const slot = await loadOwnSlot(req, res);
  if (!slot) return undefined;
  const merged = {
    date: req.body.date ?? slot.date, startTime: req.body.startTime ?? slot.startTime,
    endTime: req.body.endTime ?? slot.endTime, fee: req.body.fee ?? slot.fee,
    mode: req.body.mode ?? slot.mode,
  };
  const { error, value } = await validateSlotInput(merged, slot.doctorId, slot.id);
  if (error) return res.status(409).json({ message: error });
  const updated = await store.update('slots', slot.id, value);
  return res.json({ slot: updated, message: 'Slot updated successfully.' });
}));

app.delete('/api/slots/:id', requireAuth, requireRole('operator', 'admin'), wrap(async (req, res) => {
  const slot = await loadOwnSlot(req, res);
  if (!slot) return undefined;
  await store.remove('slots', slot.id);
  return res.json({ message: 'Slot deleted successfully.' });
}));

// ---------------------------------------------------------------- payments init
async function stripeApi(pathname, options = {}) {
  const response = await fetch(`${STRIPE.apiBase}${pathname}`, {
    ...options,
    headers: { Authorization: `Bearer ${STRIPE.secretKey}`, ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message || `Stripe request failed (${response.status}).`);
  return data;
}

// Idempotent: safe from the verify endpoint, the webhook, and repeats.
async function markStripeSessionPaid(session) {
  const meta = session.metadata || {};
  let payment = meta.transactionId ? await store.findOne('payments', { transactionId: meta.transactionId }) : null;
  if (!payment && session.id) payment = await store.findOne('payments', { stripeSessionId: session.id });
  if (!payment) return null;
  if (meta.appointmentId && String(meta.appointmentId) !== String(payment.appointmentId)) return null;
  if (session.currency && String(session.currency).toLowerCase() !== 'bdt') return null;
  if (Number(session.amount_total) !== Math.round(Number(payment.amount) * 100)) return null;
  const appointment = await store.byId('appointments', payment.appointmentId);
  if (!appointment) return null;
  if (payment.status === 'Paid') return { appointment, payment };
  const updatedPayment = await store.update('payments', payment.id, {
    status: 'Paid', provider: 'stripe', method: 'Stripe',
    stripeSessionId: session.id || payment.stripeSessionId || '',
    stripePaymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent?.id || ''),
  });
  const updatedAppointment = await store.update('appointments', appointment.id, {
    status: 'Confirmed', paymentStatus: 'Paid', transactionId: payment.transactionId,
  });
  await notifyAppointmentConfirmed(updatedAppointment);
  return { appointment: updatedAppointment, payment: updatedPayment };
}

async function initPayment(req, appointment, payment) {
  const provider = paymentProvider();
  if (provider === 'demo') {
    return {
      paymentUrl: `${CLIENT_URL}/payment/demo?txn=${payment.transactionId}&appointment=${appointment.id}`,
      mode: 'demo',
    };
  }
  if (provider === 'stripe') {
    const form = new URLSearchParams({
      mode: 'payment',
      success_url: `${CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}&appointmentId=${appointment.id}&txn=${payment.transactionId}`,
      cancel_url: `${CLIENT_URL}/payment/cancel?appointmentId=${appointment.id}&txn=${payment.transactionId}`,
      customer_email: appointment.patientEmail,
      client_reference_id: payment.transactionId,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'bdt',
      'line_items[0][price_data][unit_amount]': String(Math.round(Number(payment.amount) * 100)),
      'line_items[0][price_data][product_data][name]': `Doctor consultation with ${appointment.doctorName}`,
      'line_items[0][price_data][product_data][description]': `${appointment.department} - ${appointment.date} ${appointment.startTime}`,
      'metadata[appointmentId]': String(appointment.id),
      'metadata[transactionId]': payment.transactionId,
      'metadata[patientId]': String(appointment.patientId),
    });
    const session = await stripeApi('/v1/checkout/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    if (!session.url) throw new Error('Stripe Checkout session creation failed.');
    await store.update('payments', payment.id, { provider: 'stripe', method: 'Stripe', stripeSessionId: session.id });
    return { paymentUrl: session.url, mode: 'stripe' };
  }
  const base = process.env.SERVER_URL || `${req.protocol}://${req.get('host')}`;
  const form = new URLSearchParams({
    store_id: SSL.storeId, store_passwd: SSL.storePassword,
    total_amount: String(payment.amount), currency: 'BDT', tran_id: payment.transactionId,
    success_url: `${base}/api/payments/sslcommerz/success`,
    fail_url: `${base}/api/payments/sslcommerz/fail`,
    cancel_url: `${base}/api/payments/sslcommerz/cancel`,
    cus_name: appointment.patientName, cus_email: appointment.patientEmail,
    cus_add1: 'Dhaka', cus_city: 'Dhaka', cus_country: 'Bangladesh', cus_phone: '01700000000',
    shipping_method: 'NO', num_of_item: '1',
    product_name: `Doctor consultation with ${appointment.doctorName}`,
    product_category: 'Healthcare', product_profile: 'general',
  });
  const response = await fetch(`${sslBase()}/gwprocess/v4/api.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const data = await response.json().catch(() => ({}));
  if (!data.GatewayPageURL) {
    throw new Error(data.failedreason || 'SSLCommerz session initiation failed.');
  }
  return { paymentUrl: data.GatewayPageURL, mode: 'sslcommerz' };
}

async function createPaymentFor(req, appointment) {
  const payment = await store.insert('payments', {
    transactionId: newTxn(), appointmentId: appointment.id,
    patientId: appointment.patientId, patientName: appointment.patientName,
    doctorName: appointment.doctorName, doctorId: appointment.doctorId,
    amount: appointment.fee, status: 'Unpaid',
    method: { stripe: 'Stripe', sslcommerz: 'SSLCommerz', demo: 'Demo' }[paymentProvider()],
    provider: paymentProvider(), createdAt: new Date().toISOString(),
  });
  const updatedAppointment = await store.update('appointments', appointment.id, { transactionId: payment.transactionId });
  const { paymentUrl, mode: payMode } = await initPayment(req, updatedAppointment, payment);
  return { appointment: updatedAppointment, payment: publicPayment(payment), paymentUrl, mode: payMode };
}

// ---------------------------------------------------------------- appointments
app.post('/api/appointments', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const { slotId, symptoms = '' } = req.body || {};
  const patientPhone = String(req.body?.phone || req.body?.patientPhone || '').trim();
  if (!slotId) return res.status(400).json({ message: 'slotId is required.' });
  if (!patientPhone) return res.status(400).json({ message: 'Phone number is required to book an appointment.' });
  if (patientPhone.replace(/\D/g, '').length < 11) return res.status(400).json({ message: 'Please provide a valid phone number (at least 11 digits).' });
  if (!String(symptoms).trim()) return res.status(400).json({ message: 'Please describe your symptoms — this field is required.' });
  const slot = await store.byId('slots', slotId);
  if (!slot) return res.status(404).json({ message: 'Slot not found.' });
  // Challenge 2: double-booking guard.
  const doctorAppointments = await store.find('appointments', { doctorId: slot.doctorId, date: slot.date, startTime: slot.startTime });
  const activeClash = doctorAppointments.some((a) => ['Pending', 'Confirmed', 'In-Progress'].includes(a.status));
  if (slot.status === 'booked' || activeClash || slot.date < todayStr(0)) {
    return res.status(409).json({ message: 'This slot has just been booked by another patient. Please choose another slot.' });
  }
  const doctor = await store.byId('doctors', slot.doctorId);
  if (!doctor) return res.status(404).json({ message: 'Doctor not found.' });
  const appointment = await store.insert('appointments', {
    patientId: req.user.id, patientName: req.user.name, patientEmail: req.user.email, patientPhone,
    doctorId: doctor.id, doctorName: doctor.name, department: doctor.department,
    clinic: slot.clinic || doctor.clinic, bmdc: doctor.bmdc, slotId: slot.id,
    date: slot.date, startTime: slot.startTime, endTime: slot.endTime, mode: slot.mode,
    fee: slot.fee, status: 'Pending', paymentStatus: 'Unpaid',
    symptoms: String(symptoms).trim(), prescription: '', notes: '', attendance: '',
    transactionId: '', createdAt: new Date().toISOString(),
  });
  await store.update('slots', slot.id, { status: 'booked' }); // reserve the slot
  await notifyBookingCreated(appointment);
  try {
    const result = await createPaymentFor(req, appointment);
    return res.status(201).json(result);
  } catch (err) {
    return res.status(502).json({ message: `Appointment reserved but payment initiation failed: ${err.message}`, appointment });
  }
}));

app.post('/api/payments/retry', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const appointment = await store.byId('appointments', req.body.appointmentId);
  if (!appointment) return res.status(404).json({ message: 'Appointment not found.' });
  if (appointment.patientId !== req.user.id) return res.status(403).json({ message: 'This appointment belongs to another patient.' });
  if (appointment.status !== 'Pending' || appointment.paymentStatus !== 'Unpaid') {
    return res.status(409).json({ message: 'Only a pending, unpaid appointment can be retried for payment.' });
  }
  try {
    const result = await createPaymentFor(req, appointment);
    return res.json(result);
  } catch (err) {
    return res.status(502).json({ message: `Payment initiation failed: ${err.message}`, appointment });
  }
}));

app.post('/api/payments/demo/confirm', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const { transactionId, outcome } = req.body || {};
  if (!['success', 'fail', 'cancel'].includes(outcome)) {
    return res.status(400).json({ message: 'Outcome must be success, fail or cancel.' });
  }
  const payment = await store.findOne('payments', { transactionId });
  if (!payment) return res.status(404).json({ message: 'Payment not found.' });
  if (payment.patientId !== req.user.id) return res.status(403).json({ message: 'This payment belongs to another patient.' });
  const appointment = await store.byId('appointments', payment.appointmentId);
  if (!appointment) return res.status(404).json({ message: 'Appointment not found.' });
  if (payment.status === 'Paid') {
    return res.json({ appointment, payment: publicPayment(payment), message: 'Payment already completed.' });
  }
  let updatedPayment;
  let updatedAppointment = appointment;
  let message;
  if (outcome === 'success') {
    updatedPayment = await store.update('payments', payment.id, { status: 'Paid' });
    updatedAppointment = await store.update('appointments', appointment.id, {
      status: 'Confirmed', paymentStatus: 'Paid', transactionId: payment.transactionId,
    });
    message = 'Payment successful. Your appointment is confirmed.';
    await notifyAppointmentConfirmed(updatedAppointment);
  } else if (outcome === 'fail') {
    updatedPayment = await store.update('payments', payment.id, { status: 'Failed' });
    message = 'Payment failed. Your slot is still reserved — please retry payment.';
  } else {
    updatedPayment = await store.update('payments', payment.id, { status: 'Cancelled' });
    message = 'Payment cancelled. Your slot is still reserved — you can pay later from My Appointments.';
  }
  return res.json({ appointment: updatedAppointment, payment: publicPayment(updatedPayment), message });
}));

// Stripe: client success page calls this; server re-checks with Stripe
// before confirming, so a forged success URL cannot mark anything paid.
app.post('/api/payments/stripe/verify', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  if (!stripeConfigured()) return res.status(501).json({ message: 'Stripe is not configured.' });
  const sessionId = String(req.body?.sessionId || req.body?.session_id || '').trim();
  if (!sessionId) return res.status(400).json({ message: 'sessionId is required.' });
  const session = await stripeApi(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
  const meta = session.metadata || {};
  const payment = meta.transactionId ? await store.findOne('payments', { transactionId: meta.transactionId }) : null;
  if (!payment) return res.status(404).json({ message: 'Payment not found for this Stripe session.' });
  if (payment.patientId !== req.user.id) return res.status(403).json({ message: 'This payment belongs to another patient.' });
  if (session.payment_status !== 'paid') {
    return res.status(409).json({ message: 'Stripe payment is not completed yet.', payment: publicPayment(payment) });
  }
  const result = await markStripeSessionPaid(session);
  if (!result) return res.status(409).json({ message: 'Stripe session amount or appointment does not match this booking.' });
  return res.json({
    appointment: result.appointment, payment: publicPayment(result.payment),
    message: 'Payment successful. Your appointment is confirmed.',
  });
}));

// SSLCommerz callbacks (form POST from gateway) -> redirect back to client.
async function sslCallback(req, res, outcome) {
  const tranId = req.body.tran_id || req.body.tranId || req.query.txn || '';
  const payment = tranId ? await store.findOne('payments', { transactionId: tranId }) : null;
  let finalOutcome = outcome;
  if (payment && outcome === 'success') {
    let valid = false;
    try {
      const params = new URLSearchParams({
        val_id: req.body.val_id || '', store_id: SSL.storeId,
        store_passwd: SSL.storePassword, format: 'json',
      });
      const vRes = await fetch(`${sslBase()}/validator/api/validationserverAPI.php?${params.toString()}`);
      const vData = await vRes.json().catch(() => ({}));
      valid = ['VALID', 'VALIDATED'].includes(vData.status)
        && String(vData.tran_id) === String(tranId)
        && Math.abs(Number(vData.amount) - Number(payment.amount)) < 0.01;
    } catch { valid = false; }
    if (valid) {
      await store.update('payments', payment.id, { status: 'Paid' });
      const confirmedAppt = await store.update('appointments', payment.appointmentId, {
        status: 'Confirmed', paymentStatus: 'Paid', transactionId: tranId,
      });
      await notifyAppointmentConfirmed(confirmedAppt);
    } else {
      await store.update('payments', payment.id, { status: 'Failed' });
      finalOutcome = 'fail';
    }
  } else if (payment && outcome === 'fail') {
    await store.update('payments', payment.id, { status: 'Failed' });
  } else if (payment && outcome === 'cancel') {
    await store.update('payments', payment.id, { status: 'Cancelled' });
  }
  return res.redirect(`${CLIENT_URL}/payment/${finalOutcome}?txn=${encodeURIComponent(tranId)}`);
}
app.post('/api/payments/sslcommerz/success', wrap((req, res) => sslCallback(req, res, 'success')));
app.post('/api/payments/sslcommerz/fail', wrap((req, res) => sslCallback(req, res, 'fail')));
app.post('/api/payments/sslcommerz/cancel', wrap((req, res) => sslCallback(req, res, 'cancel')));

app.get('/api/appointments/my', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const appointments = (await store.find('appointments', { patientId: req.user.id }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const myReviews = await store.find('reviews', { patientId: req.user.id });
  const reviewByAppointment = new Map(myReviews.map((r) => [r.appointmentId, r]));
  return res.json({ appointments: appointments.map((a) => ({ ...a, myReview: reviewByAppointment.get(a.id) || null })) });
}));

app.get('/api/appointments/queue', requireAuth, requireRole('operator'), wrap(async (req, res) => {
  if (!req.user.doctorId) return res.json({ appointments: [] });
  const appointments = (await store.find('appointments', { doctorId: req.user.doctorId }))
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));
  return res.json({ appointments });
}));

app.put('/api/appointments/:id/cancel', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const appointment = await store.byId('appointments', req.params.id);
  if (!appointment) return res.status(404).json({ message: 'Appointment not found.' });
  if (appointment.patientId !== req.user.id) return res.status(403).json({ message: 'This appointment belongs to another patient.' });
  if (!['Pending', 'Confirmed'].includes(appointment.status)) {
    return res.status(409).json({ message: `A ${appointment.status} appointment cannot be cancelled.` });
  }
  const updated = await store.update('appointments', appointment.id, { status: 'Cancelled' });
  const cancelOp = await operatorUserFor(appointment.doctorId);
  if (cancelOp) await notify(cancelOp.id, { type: 'cancelled', title: 'Appointment cancelled', message: `${appointment.patientName} cancelled the appointment on ${apptWhen(appointment)}.`, appointmentId: appointment.id, dedupeKey: `cancelled-op-${appointment.id}` });
  if (appointment.slotId) await store.update('slots', appointment.slotId, { status: 'available' });
  return res.json({ appointment: updated, message: 'Appointment cancelled and slot released.' });
}));

app.put('/api/appointments/:id/status', requireAuth, requireRole('operator'), wrap(async (req, res) => {
  const appointment = await store.byId('appointments', req.params.id);
  if (!appointment) return res.status(404).json({ message: 'Appointment not found.' });
  if (appointment.doctorId !== req.user.doctorId) return res.status(403).json({ message: 'This appointment belongs to another doctor.' });
  const { status, attendance, prescription, notes } = req.body || {};
  const patch = {};
  if (status !== undefined && status !== appointment.status) {
    const rank = { Pending: 0, Confirmed: 1, 'In-Progress': 2, Completed: 3 };
    if (!(status in rank)) return res.status(400).json({ message: 'Status must be Pending, Confirmed, In-Progress or Completed.' });
    if (appointment.status === 'Cancelled' || rank[status] < rank[appointment.status]) {
      return res.status(409).json({ message: `Cannot move appointment from ${appointment.status} to ${status}.` });
    }
    patch.status = status;
  }
  if (attendance !== undefined) patch.attendance = attendance;
  if (prescription !== undefined) patch.prescription = prescription;
  if (notes !== undefined) patch.notes = notes;
  const updated = await store.update('appointments', appointment.id, patch);
  if (patch.status && patch.status !== appointment.status) {
    await notify(appointment.patientId, { type: 'status', title: 'Appointment update', message: `Your appointment with ${appointment.doctorName} on ${apptWhen(appointment)} is now ${patch.status}.`, appointmentId: appointment.id, dedupeKey: `status-${appointment.id}-${patch.status}` });
  }
  if (patch.prescription && patch.prescription !== appointment.prescription) {
    await notify(appointment.patientId, { type: 'prescription', title: 'Prescription ready', message: `${appointment.doctorName} added a prescription for your ${appointment.date} visit. You can download it from your dashboard.`, appointmentId: appointment.id, dedupeKey: `prescription-${appointment.id}-${Date.now()}` });
  }
  return res.json({ appointment: updated, message: 'Appointment updated successfully.' });
}));

app.get('/api/payments/my', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const payments = (await store.find('payments', { patientId: req.user.id }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(publicPayment);
  return res.json({ payments });
}));


// ---------------------------------------------------------------- notifications API
app.get('/api/notifications', requireAuth, wrap(async (req, res) => {
  await generateReminders(req.user);
  const notifications = (await store.find('notifications', { userId: req.user.id }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return res.json({ notifications, unreadCount: notifications.filter((n) => !n.read).length });
}));
app.put('/api/notifications/read-all', requireAuth, wrap(async (req, res) => {
  const mine = await store.find('notifications', { userId: req.user.id });
  for (const n of mine.filter((x) => !x.read)) await store.update('notifications', n.id, { read: true });
  return res.json({ message: 'All notifications marked as read.', unreadCount: 0 });
}));
app.put('/api/notifications/:id/read', requireAuth, wrap(async (req, res) => {
  const notification = await store.byId('notifications', req.params.id);
  if (!notification) return res.status(404).json({ message: 'Notification not found.' });
  if (notification.userId !== req.user.id) return res.status(403).json({ message: 'This notification belongs to another user.' });
  const updated = await store.update('notifications', notification.id, { read: true });
  return res.json({ notification: updated });
}));

// ---------------------------------------------------------------- reviews
app.post('/api/reviews', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const { appointmentId, comment = '' } = req.body || {};
  const rating = Number(req.body?.rating);
  if (!appointmentId) return res.status(400).json({ message: 'appointmentId is required.' });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ message: 'Rating must be a whole number between 1 and 5.' });
  }
  const appointment = await store.byId('appointments', appointmentId);
  if (!appointment) return res.status(404).json({ message: 'Appointment not found.' });
  if (appointment.patientId !== req.user.id) return res.status(403).json({ message: 'You can only review your own appointments.' });
  if (appointment.status !== 'Completed') {
    return res.status(409).json({ message: 'You can review a doctor only after the appointment is completed.' });
  }
  const existing = await store.findOne('reviews', { appointmentId: appointment.id });
  if (existing) return res.status(409).json({ message: 'You have already reviewed this appointment.' });
  const review = await store.insert('reviews', {
    doctorId: appointment.doctorId, patientId: req.user.id, appointmentId: appointment.id,
    name: req.user.name, patientName: req.user.name, rating,
    comment: String(comment).trim(), text: String(comment).trim(),
    date: todayStr(0), createdAt: new Date().toISOString(),
  });
  const doctor = await store.byId('doctors', appointment.doctorId);
  if (doctor) {
    const count = Number(doctor.reviewsCount || 0);
    const newRating = Math.round((((Number(doctor.rating || 0) * count) + rating) / (count + 1)) * 10) / 10;
    await store.update('doctors', doctor.id, { rating: newRating, reviewsCount: count + 1 });
  }
  const op = await operatorUserFor(appointment.doctorId);
  if (op) await notify(op.id, { type: 'review', title: 'New patient review', message: `${req.user.name} rated you ${rating}/5 after the ${appointment.date} visit.`, appointmentId: appointment.id, dedupeKey: `review-${review.id}` });
  return res.status(201).json({ review, message: 'Thank you! Your review has been published.' });
}));

// ---------------------------------------------------------------- prescription
app.get('/api/appointments/:id/prescription', requireAuth, wrap(async (req, res) => {
  const appointment = await store.byId('appointments', req.params.id);
  if (!appointment) return res.status(404).json({ message: 'Appointment not found.' });
  const allowed = req.user.role === 'admin'
    || (req.user.role === 'patient' && appointment.patientId === req.user.id)
    || (req.user.role === 'operator' && appointment.doctorId === req.user.doctorId);
  if (!allowed) return res.status(403).json({ message: 'This prescription belongs to another patient.' });
  if (!String(appointment.prescription || '').trim()) {
    return res.status(404).json({ message: 'No prescription has been added for this appointment yet.' });
  }
  return res.json({
    prescription: {
      appointmentId: appointment.id, patientName: appointment.patientName,
      patientPhone: appointment.patientPhone || '', doctorName: appointment.doctorName,
      department: appointment.department, clinic: appointment.clinic, bmdc: appointment.bmdc || '',
      date: appointment.date, startTime: appointment.startTime, mode: appointment.mode,
      symptoms: appointment.symptoms || '', prescription: appointment.prescription,
      notes: appointment.notes || '',
    },
  });
}));

// ---------------------------------------------------------------- wishlist
app.get('/api/wishlist', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const entries = await store.find('wishlist', { patientId: req.user.id });
  const doctorIds = entries.map((e) => e.doctorId);
  const doctors = [];
  for (const id of doctorIds) {
    const doctor = await store.byId('doctors', id);
    if (doctor) doctors.push(doctor);
  }
  return res.json({ doctorIds, doctors });
}));

app.post('/api/wishlist/:doctorId', requireAuth, requireRole('patient'), wrap(async (req, res) => {
  const doctor = await store.byId('doctors', req.params.doctorId);
  if (!doctor || doctor.status !== 'approved') return res.status(404).json({ message: 'Doctor not found.' });
  const existing = (await store.find('wishlist', { patientId: req.user.id }))
    .find((e) => e.doctorId === doctor.id);
  let saved;
  if (existing) { await store.remove('wishlist', existing.id); saved = false; } else {
    await store.insert('wishlist', { patientId: req.user.id, doctorId: doctor.id, createdAt: new Date().toISOString() });
    saved = true;
  }
  const doctorIds = (await store.find('wishlist', { patientId: req.user.id })).map((e) => e.doctorId);
  return res.json({ saved, doctorIds, message: saved ? 'Doctor saved to your wishlist.' : 'Doctor removed from your wishlist.' });
}));

// ---------------------------------------------------------------- analytics (Challenge 1)
app.get('/api/analytics/operator', requireAuth, requireRole('operator'), wrap(async (req, res) => {
  const doctorId = req.user.doctorId;
  if (!doctorId) {
    return res.json({ totalAppointments: 0, revenue: 0, avgRating: 0, completedCount: 0, monthlyVolume: lastMonths(6), statusBreakdown: [] });
  }
  const months = lastMonths(6);
  const startMonth = months[0].month;

  if (mode === 'mongodb') {
    // Real aggregation pipelines: $match / $group / $project.
    const [statusAgg, revenueAgg, monthlyCountAgg, monthlyRevenueAgg, ratingAgg] = await Promise.all([
      db.collection('appointments').aggregate([
        { $match: { doctorId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { _id: 0, status: '$_id', count: 1 } },
      ]).toArray(),
      db.collection('payments').aggregate([
        { $match: { doctorId, status: 'Paid' } },
        { $group: { _id: null, revenue: { $sum: '$amount' } } },
        { $project: { _id: 0, revenue: 1 } },
      ]).toArray(),
      db.collection('appointments').aggregate([
        { $match: { doctorId, date: { $gte: `${startMonth}-01` } } },
        { $group: { _id: { $substr: ['$date', 0, 7] }, count: { $sum: 1 } } },
        { $project: { _id: 0, month: '$_id', count: 1 } },
      ]).toArray(),
      db.collection('payments').aggregate([
        { $match: { doctorId, status: 'Paid', createdAt: { $gte: `${startMonth}-01` } } },
        { $group: { _id: { $substr: ['$createdAt', 0, 7] }, revenue: { $sum: '$amount' } } },
        { $project: { _id: 0, month: '$_id', revenue: 1 } },
      ]).toArray(),
      db.collection('reviews').aggregate([
        { $match: { doctorId } },
        { $group: { _id: null, avgRating: { $avg: '$rating' } } },
        { $project: { _id: 0, avgRating: { $round: ['$avgRating', 1] } } },
      ]).toArray(),
    ]);
    for (const row of monthlyCountAgg) {
      const bucket = months.find((m) => m.month === row.month);
      if (bucket) bucket.count = row.count;
    }
    for (const row of monthlyRevenueAgg) {
      const bucket = months.find((m) => m.month === row.month);
      if (bucket) bucket.revenue = row.revenue;
    }
    const doctor = await store.byId('doctors', doctorId);
    return res.json({
      totalAppointments: statusAgg.reduce((sum, r) => sum + r.count, 0),
      revenue: revenueAgg[0]?.revenue || 0,
      avgRating: ratingAgg[0]?.avgRating || doctor?.rating || 0,
      completedCount: statusAgg.find((r) => r.status === 'Completed')?.count || 0,
      monthlyVolume: months,
      statusBreakdown: statusAgg,
    });
  }

  // Demo mode: equivalent computation over in-memory data.
  const appointments = await store.find('appointments', { doctorId });
  const payments = (await store.find('payments', { doctorId })).filter((p) => p.status === 'Paid');
  const reviews = await store.find('reviews', { doctorId });
  const doctor = await store.byId('doctors', doctorId);
  const statusMap = new Map();
  for (const a of appointments) statusMap.set(a.status, (statusMap.get(a.status) || 0) + 1);
  for (const a of appointments) {
    const bucket = months.find((m) => m.month === String(a.date).slice(0, 7));
    if (bucket) bucket.count += 1;
  }
  for (const p of payments) {
    const bucket = months.find((m) => m.month === String(p.createdAt).slice(0, 7));
    if (bucket) bucket.revenue += p.amount;
  }
  return res.json({
    totalAppointments: appointments.length,
    revenue: payments.reduce((sum, p) => sum + p.amount, 0),
    avgRating: reviews.length
      ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10
      : (doctor?.rating || 0),
    completedCount: appointments.filter((a) => a.status === 'Completed').length,
    monthlyVolume: months,
    statusBreakdown: [...statusMap.entries()].map(([status, count]) => ({ status, count })),
  });
}));

// ---------------------------------------------------------------- admin
app.get('/api/admin/overview', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const months = lastMonths(6);
  const startMonth = months[0].month;
  let totalRevenue; let topSpecialties;
  if (mode === 'mongodb') {
    const [revenueAgg, specialtyAgg, monthlyCountAgg, monthlyRevenueAgg] = await Promise.all([
      db.collection('payments').aggregate([
        { $match: { status: 'Paid' } },
        { $group: { _id: null, revenue: { $sum: '$amount' } } },
        { $project: { _id: 0, revenue: 1 } },
      ]).toArray(),
      db.collection('appointments').aggregate([
        { $group: { _id: '$department', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 5 },
        { $project: { _id: 0, department: '$_id', count: 1 } },
      ]).toArray(),
      db.collection('appointments').aggregate([
        { $match: { date: { $gte: `${startMonth}-01` } } },
        { $group: { _id: { $substr: ['$date', 0, 7] }, count: { $sum: 1 } } },
        { $project: { _id: 0, month: '$_id', count: 1 } },
      ]).toArray(),
      db.collection('payments').aggregate([
        { $match: { status: 'Paid', createdAt: { $gte: `${startMonth}-01` } } },
        { $group: { _id: { $substr: ['$createdAt', 0, 7] }, revenue: { $sum: '$amount' } } },
        { $project: { _id: 0, month: '$_id', revenue: 1 } },
      ]).toArray(),
    ]);
    totalRevenue = revenueAgg[0]?.revenue || 0;
    topSpecialties = specialtyAgg;
    for (const row of monthlyCountAgg) { const b = months.find((m) => m.month === row.month); if (b) b.count = row.count; }
    for (const row of monthlyRevenueAgg) { const b = months.find((m) => m.month === row.month); if (b) b.revenue = row.revenue; }
  } else {
    const [appointments, payments] = await Promise.all([store.all('appointments'), store.all('payments')]);
    const paid = payments.filter((p) => p.status === 'Paid');
    totalRevenue = paid.reduce((s, p) => s + p.amount, 0);
    const deptMap = new Map();
    for (const a of appointments) deptMap.set(a.department, (deptMap.get(a.department) || 0) + 1);
    topSpecialties = [...deptMap.entries()].map(([department, count]) => ({ department, count }))
      .sort((a, b) => b.count - a.count).slice(0, 5);
    for (const a of appointments) { const b = months.find((m) => m.month === String(a.date).slice(0, 7)); if (b) b.count += 1; }
    for (const p of paid) { const b = months.find((m) => m.month === String(p.createdAt).slice(0, 7)); if (b) b.revenue += p.amount; }
  }
  const [totalUsers, totalDoctors, pendingDoctors, totalAppointments, appointments] = await Promise.all([
    store.count('users'), store.count('doctors'), store.count('doctors', { status: 'pending' }),
    store.count('appointments'), store.all('appointments'),
  ]);
  return res.json({
    totalRevenue, totalUsers, totalDoctors, pendingDoctors,
    activeAppointments: appointments.filter((a) => ['Pending', 'Confirmed', 'In-Progress'].includes(a.status)).length,
    totalAppointments, topSpecialties, monthly: months,
  });
}));

app.get('/api/admin/doctors', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const status = req.query.status || 'all';
  let doctors = await store.all('doctors');
  if (status !== 'all') doctors = doctors.filter((d) => d.status === status);
  return res.json({ doctors });
}));

app.put('/api/admin/doctors/:id/verify', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const doctor = await store.byId('doctors', req.params.id);
  if (!doctor) return res.status(404).json({ message: 'Doctor not found.' });
  const { action } = req.body || {};
  const patches = {
    approve: { status: 'approved', verified: true },
    reject: { status: 'rejected', verified: false },
    suspend: { status: 'suspended' },
    reactivate: { status: 'approved', verified: true },
    toggleVerified: { verified: !doctor.verified },
  };
  if (!patches[action]) return res.status(400).json({ message: 'Action must be approve, reject, suspend, reactivate or toggleVerified.' });
  const updated = await store.update('doctors', doctor.id, patches[action]);
  return res.json({ doctor: updated, message: `Doctor ${action} successful.` });
}));

app.get('/api/admin/users', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const users = (await store.all('users')).map(publicUser);
  return res.json({ users });
}));

app.put('/api/admin/users/:id/role', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const { role } = req.body || {};
  if (!['admin', 'operator', 'patient'].includes(role)) return res.status(400).json({ message: 'Role must be admin, operator or patient.' });
  const user = await store.byId('users', req.params.id);
  if (!user) return res.status(404).json({ message: 'User not found.' });
  const updated = await store.update('users', user.id, { role });
  await baUpdateUserByEmail(user.email, { role });
  return res.json({ user: publicUser(updated), message: 'User role updated.' });
}));

app.get('/api/admin/transactions', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const payments = (await store.all('payments'))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(publicPayment);
  return res.json({ payments });
}));

app.get('/api/admin/appointments', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const appointments = (await store.all('appointments'))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return res.json({ appointments });
}));

app.post('/api/admin/departments', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const { name, description = '', icon = 'Stethoscope' } = req.body || {};
  if (!name) return res.status(400).json({ message: 'Department name is required.' });
  const existing = (await store.all('departments')).find((d) => d.name.toLowerCase() === String(name).toLowerCase());
  if (existing) return res.status(409).json({ message: 'A department with this name already exists.' });
  const department = await store.insert('departments', { name: String(name).trim(), description, icon });
  return res.status(201).json({ department: { ...department, doctorCount: 0 }, message: 'Department created.' });
}));

app.delete('/api/admin/departments/:id', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const removed = await store.remove('departments', req.params.id);
  if (!removed) return res.status(404).json({ message: 'Department not found.' });
  return res.json({ message: 'Department deleted.' });
}));

app.get('/api/admin/tickets', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const tickets = (await store.all('tickets'))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return res.json({ tickets });
}));

app.post('/api/contact', wrap(async (req, res) => {
  const { name, email, subject, message } = req.body || {};
  if (!name || !email || !subject || !message) {
    return res.status(400).json({ message: 'Name, email, subject and message are all required.' });
  }
  const ticket = await store.insert('tickets', {
    name, email, subject, message, status: 'Open', createdAt: new Date().toISOString(),
  });
  return res.status(201).json({ ticket, message: 'Thank you! Your message has been received. We will reply soon.' });
}));

// ---------------------------------------------------------------- AI symptom triage
const DISCLAIMER = 'ShebaSlot AI provides general guidance only and does not replace professional medical advice, diagnosis or treatment. Always consult a qualified doctor for your condition.';

const TRIAGE_RULES = [
  { department: 'Cardiology', keywords: ['buke betha','buk betha','sas kosto','shas kosto','buk dhorfor','heart betha', 'chest', 'heart', 'breath', 'palpitation', 'blood pressure', 'bp ', 'বুক ব্যথা', 'বুকে ব্যথা', 'বুক ধড়ফড়', 'শ্বাসকষ্ট', 'হার্ট', 'রক্তচাপ'], emergency: true },
  { department: 'Neurology', keywords: ['matha betha','matha ghora','khichuni','migraine ache', 'headache', 'migraine', 'seizure', 'numb', 'dizziness', 'memory', 'nerve', 'মাথা ব্যথা', 'মাথাব্যথা', 'মাইগ্রেন', 'মাথা ঘোরা', 'খিঁচুনি', 'অবশ'] },
  { department: 'Pediatrics', keywords: ['baccha','shishu','amar chele','amar meye','nobojatok', 'child', 'baby', 'kid', 'infant', 'toddler', 'my son', 'my daughter', 'বাচ্চা', 'শিশু', 'আমার ছেলে', 'আমার মেয়ে', 'নবজাতক'] },
  { department: 'Dermatology', keywords: ['chulkani','rash utheche','bron','chamra','chul pora','skin e', 'skin', 'rash', 'acne', 'itch', 'eczema', 'hair fall', 'চুলকানি', 'র‍্যাশ', 'ব্রণ', 'চামড়া', 'ত্বক', 'চুল পড়া'] },
  { department: 'Orthopedics', keywords: ['hatu betha','komor betha','pith betha','ghar betha','har betha','joint betha', 'bone', 'joint', 'knee', 'back pain', 'fracture', 'shoulder', 'neck pain', 'হাঁটু ব্যথা', 'কোমর ব্যথা', 'পিঠ ব্যথা', 'ঘাড় ব্যথা', 'হাড়', 'জয়েন্ট', 'ভাঙা'] },
  { department: 'Ophthalmology', keywords: ['chokh betha','chokhe','jhabsa dekhi','chokh lal', 'eye', 'vision', 'blurry', 'cataract', 'চোখ', 'দৃষ্টি', 'ঝাপসা'] },
  { department: 'Dentistry', keywords: ['dat betha','daat betha','mari betha','dat e betha', 'tooth', 'dental', 'gum', 'teeth', 'দাঁত ব্যথা', 'দাঁত', 'মাড়ি'] },
  { department: 'Gastroenterology', keywords: ['pete betha','pet betha','bomi','gastric','acidity hocche','diarrhea','patla paykhana','pet kharap', 'stomach', 'gastric', 'acidity', 'digestion', 'liver', 'abdomen', 'পেট ব্যথা', 'পেটে ব্যথা', 'গ্যাস্ট্রিক', 'অ্যাসিডিটি', 'বমি', 'ডায়রিয়া', 'লিভার'] },
  { department: 'Gynecology', keywords: ['gorbhoboti','masik','period hocche na','period e', 'pregnan', 'period', 'menstrual', 'gyne', 'fertility', 'গর্ভবতী', 'গর্ভাবস্থা', 'মাসিক', 'পিরিয়ড'] },
  { department: 'General Medicine', keywords: ['jor','kashi','sordi','shorir betha','durbol lage','thanda legeche','ga betha', 'fever', 'cough', 'cold', 'flu', 'weak', 'tired', 'জ্বর', 'কাশি', 'সর্দি', 'শরীর ব্যথা', 'দুর্বল', 'ঠান্ডা লাগা'] },
];

const DEPARTMENT_BN = {
  Cardiology: 'কার্ডিওলজি (হৃদরোগ)', Neurology: 'নিউরোলজি (স্নায়ু/মস্তিষ্ক)', Pediatrics: 'পেডিয়াট্রিকস (শিশু)',
  Dermatology: 'ডার্মাটোলজি (চর্ম)', Orthopedics: 'অর্থোপেডিকস (হাড়/জয়েন্ট)', Ophthalmology: 'অফথালমোলজি (চোখ)',
  Dentistry: 'ডেন্টিস্ট্রি (দাঁত)', Gastroenterology: 'গ্যাস্ট্রোএন্টারোলজি (পেট/লিভার)',
  Gynecology: 'গাইনোকোলজি (স্ত্রীরোগ)', 'General Medicine': 'জেনারেল মেডিসিন (সাধারণ চিকিৎসা)',
};
const DISCLAIMER_BN = 'ShebaSlot AI শুধু সাধারণ ধারণা দেয় — এটি পেশাদার চিকিৎসা পরামর্শ, রোগ নির্ণয় বা চিকিৎসার বিকল্প নয়। আপনার অবস্থার জন্য অবশ্যই একজন যোগ্য ডাক্তারের পরামর্শ নিন।';
const isBangla = (text) => /[\u0980-\u09FF]/.test(String(text || ''));
const isBanglish = (text) => /\b(amar|ami|hocche|hoche|ache|lagche|lage|betha|jor|kashi|sordi|bomi|pete|buke|matha|shorir|dhore|kore|na|nai|khub|onek|din)\b/i.test(String(text || '')) && /\b(betha|jor|kashi|sordi|bomi|hocche|lagche|amar)\b/i.test(String(text || ''));

function triageFallback(message) {
  const text = ` ${String(message).toLowerCase()} `;
  const rule = TRIAGE_RULES.find((r) => r.keywords.some((k) => text.includes(k)));
  const department = rule ? rule.department : 'General Medicine';
  if (isBangla(message) || isBanglish(message)) {
    const emergency = rule?.emergency
      ? '⚠️ বুক ব্যথা বা শ্বাসকষ্ট জরুরি অবস্থা হতে পারে। ব্যথা বেশি হলে, হাত/চোয়ালে ছড়ালে বা মাথা ঘুরলে দেরি না করে 999 নম্বরে কল করুন অথবা কাছের হাসপাতালের জরুরি বিভাগে যান — অনলাইন অ্যাপয়েন্টমেন্টের জন্য অপেক্ষা করবেন না। '
      : '';
    const reply = `আপনার কষ্টের কথা শুনে খারাপ লাগছে — উপসর্গগুলো জানানোর জন্য ধন্যবাদ। ${emergency}আপনার বর্ণনা অনুযায়ী ${DEPARTMENT_BN[department] || department} বিভাগের একজন বিশেষজ্ঞ ডাক্তার দেখানোই ঠিক হবে। এর মধ্যে পর্যাপ্ত বিশ্রাম নিন, পানি পান করুন, নিজে নিজে অ্যান্টিবায়োটিক বা শক্তিশালী ব্যথার ওষুধ খাবেন না, আর উপসর্গ কবে থেকে শুরু হয়েছে ও কিসে বাড়ে/কমে তা নোট করে রাখুন — এতে ডাক্তারের সুবিধা হবে। নিচে ${department} বিভাগের প্রস্তাবিত ডাক্তারদের তালিকা দিলাম; সবচেয়ে কাছের খালি স্লটটি বুক করতে পারেন। উপসর্গ হঠাৎ বেড়ে গেলে দ্রুত সরাসরি জরুরি চিকিৎসা নিন।`;
    return { reply, department };
  }
  const emergency = rule?.emergency
    ? '⚠️ Chest pain or breathing difficulty can be a medical emergency. If the pain is severe, spreading to your arm/jaw, or you feel faint, please call 999 or go to the nearest hospital emergency department immediately — do not wait for an online appointment. '
    : '';
  const reply = `I'm sorry you're feeling unwell — thank you for describing your symptoms. ${emergency}Based on what you shared, a ${department} specialist would be the right doctor to examine you properly. In the meantime, rest well, stay hydrated, avoid self-medicating with antibiotics or strong painkillers, and note when the symptoms started and anything that makes them better or worse — that helps the doctor a lot. I've listed recommended ${department} doctors below; you can book the earliest available slot. If symptoms suddenly worsen, seek in-person emergency care right away.`;
  return { reply, department };
}

async function geminiChat(message) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const deptNames = DEPARTMENTS.map(([name]) => name).join(', ');
  const prompt = `You are ShebaSlot AI, a friendly medical triage assistant for a Bangladesh doctor-booking platform. A patient says: "${message}". Respond with ONLY a JSON object: {"reply": "...", "department": "..."}. IMPORTANT: reply in the same language the patient used — if the patient wrote in Bangla (বাংলা), the whole reply must be in Bangla; if English, reply in English; if Banglish, reply in Bangla. The reply must be empathetic, give safe general triage guidance (no definitive diagnosis, no specific prescription), recommend seeing a doctor, include a short safety disclaimer in the same language, and include an emergency warning if symptoms sound urgent (e.g. chest pain, breathing difficulty). Department must be exactly one of: ${deptNames}.`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      },
    );
    if (!response.ok) return null;
    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    const validDepts = DEPARTMENTS.map(([name]) => name);
    if (!parsed.reply || !validDepts.includes(parsed.department)) return null;
    return { reply: String(parsed.reply), department: parsed.department };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

app.post('/api/ai/chat', wrap(async (req, res) => {
  const { message } = req.body || {};
  if (!message || !String(message).trim()) return res.status(400).json({ message: 'Please describe your symptoms in the message field.' });
  let result = await geminiChat(String(message));
  let aiMode = 'gemini';
  if (!result) { result = triageFallback(message); aiMode = 'fallback'; }
  const doctors = (await store.find('doctors', { status: 'approved', department: result.department }))
    .sort((a, b) => b.rating - a.rating).slice(0, 3);
  return res.json({
    reply: result.reply, department: result.department, doctors,
    disclaimer: (isBangla(message) || isBanglish(message)) ? DISCLAIMER_BN : DISCLAIMER, mode: aiMode,
  });
}));

// ---------------------------------------------------------------- errors / boot
app.use((req, res) => res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: 'Something went wrong on the server. Please try again.' });
});

initData()
  .then(() => {
    app.listen(PORT, () => console.log(`ShebaSlot API running on port ${PORT} (mode: ${mode})`));
  })
  .catch((err) => {
    console.error('Failed to start ShebaSlot API:', err);
    process.exit(1);
  });
