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
