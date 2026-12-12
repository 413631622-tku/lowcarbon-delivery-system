'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const User = require('./models/User');

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (_) { /* .env optional */ }

const dbPath = path.resolve(path.join(__dirname, '..'), process.env.DB_PATH || 'data/app.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','user')), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS simulated_orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_no TEXT UNIQUE NOT NULL, store_name TEXT NOT NULL,
  store_lat REAL NOT NULL, store_lng REAL NOT NULL,
  recipient_name TEXT NOT NULL, recipient_lat REAL NOT NULL, recipient_lng REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','assigned','delivered','cancelled')),
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS delivery_drivers(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT, vehicle TEXT,
  current_lat REAL, current_lng REAL,
  status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','busy','offline')),
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS road_network_matrix(
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_lat REAL NOT NULL, from_lng REAL NOT NULL,
  to_lat REAL NOT NULL, to_lng REAL NOT NULL,
  distance_km REAL NOT NULL, duration_min REAL NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_rnm_pair ON road_network_matrix(from_lat, from_lng, to_lat, to_lng);
CREATE TABLE IF NOT EXISTS delivery_routes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, route_no TEXT UNIQUE NOT NULL,
  driver_id INTEGER REFERENCES delivery_drivers(id),
  stop_order TEXT NOT NULL, total_distance_km REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','confirmed','cancelled')),
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS carbon_factors(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, factor_value REAL NOT NULL,
  unit TEXT NOT NULL, source TEXT NOT NULL, effective_date TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS carbon_estimates(
  id INTEGER PRIMARY KEY AUTOINCREMENT, route_id INTEGER UNIQUE NOT NULL REFERENCES delivery_routes(id),
  fuel_used_l REAL NOT NULL, baseline_emission_kg REAL NOT NULL,
  estimated_emission_kg REAL NOT NULL, reduction_kg REAL NOT NULL,
  reduction_rate REAL NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS esg_reports(
  id INTEGER PRIMARY KEY AUTOINCREMENT, report_no TEXT UNIQUE NOT NULL, total_orders INTEGER NOT NULL,
  total_distance_km REAL NOT NULL, total_emission_kg REAL NOT NULL,
  total_reduction_kg REAL NOT NULL, saved_distance_km REAL NOT NULL,
  period_start TEXT, period_end TEXT, created_at TEXT NOT NULL, deleted_at TEXT);
`);

// --- Lightweight migrations (idempotent; safe on fresh and existing DBs) ---
// Part 3: store the OSRM geometry + road flag + driver leg with the route at
// plan time (P1-4), and store the ESG baseline so the reduction rate can be
// shown from the report's own numbers (P1-6).
{
  const routeCols = db.prepare(`PRAGMA table_info(delivery_routes)`).all().map((c) => c.name);
  if (!routeCols.includes('geometry')) db.exec(`ALTER TABLE delivery_routes ADD COLUMN geometry TEXT`);
  if (!routeCols.includes('road_following')) db.exec(`ALTER TABLE delivery_routes ADD COLUMN road_following INTEGER NOT NULL DEFAULT 0`);
  if (!routeCols.includes('driver_leg_km')) db.exec(`ALTER TABLE delivery_routes ADD COLUMN driver_leg_km REAL NOT NULL DEFAULT 0`);
  const esgCols = db.prepare(`PRAGMA table_info(esg_reports)`).all().map((c) => c.name);
  if (!esgCols.includes('baseline_emission_kg')) db.exec(`ALTER TABLE esg_reports ADD COLUMN baseline_emission_kg REAL NOT NULL DEFAULT 0`);
  // Part 6: midterm ESGReport.totalFuelSavedL.
  if (!esgCols.includes('total_fuel_saved_l')) db.exec(`ALTER TABLE esg_reports ADD COLUMN total_fuel_saved_l REAL NOT NULL DEFAULT 0`);
}

// Demo users (idempotent)
User.ensureDemoUsers(db);
// Default carbon factors (idempotent by name) so estimation works on a fresh DB
{
  const Factor = require('./models/CarbonFactor');
  for (const f of Factor.DEFAULTS) {
    if (!db.prepare('SELECT 1 FROM carbon_factors WHERE name=?').get(f.name)) Factor.create(db, f);
  }
}

module.exports = db;
