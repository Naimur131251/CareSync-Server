// CareSync API — single-file Express server (ESM)
// Demo mode: no env needed, runs on in-memory seeded data.
// MongoDB mode: set MONGODB_URI; auto-seeds if the database is empty.
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

dotenv.config();

const PORT = process.env.PORT || 5000;
const CLIENT_URL = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');
const JWT_SECRET = process.env.JWT_SECRET || 'caresync-demo-secret-change-me-in-production';
const GOOGLE = {
  clientId: process.env.GOOGLE_CLIENT_ID || '',
  clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  redirectUri: process.env.GOOGLE_REDIRECT_URI || '',
};
const SSL = {
  storeId: process.env.SSLCOMMERZ_STORE_ID || '',
  storePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || '',
  isLive: ['true', '1', 'yes'].includes(String(process.env.SSLCOMMERZ_IS_LIVE || '').toLowerCase()),
};
const sslConfigured = () => Boolean(SSL.storeId && SSL.storePassword);
const sslBase = () => (SSL.isLive ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com');
const googleConfigured = () => Boolean(GOOGLE.clientId && GOOGLE.clientSecret && GOOGLE.redirectUri);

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

const CLINICS = [
  ['CareSync Central Hospital', 'Dhaka', 'House 12, Road 5, Dhanmondi, Dhaka 1205', '+880 1700-100200', ['Cardiology', 'Neurology', 'General Medicine', 'Gynecology'], 4.9],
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
