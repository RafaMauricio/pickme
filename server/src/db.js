import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DB_PATH = process.env.DB_PATH || './data/pickme.db';
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS employees (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_number TEXT    NOT NULL UNIQUE,
    name            TEXT    NOT NULL,
    email           TEXT    UNIQUE,
    password_hash   TEXT    NOT NULL,
    role            TEXT    NOT NULL DEFAULT 'employee' CHECK (role IN ('employee', 'admin')),
    active          INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 1,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    last_login_at   TEXT
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS locations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    latitude   REAL    NOT NULL,
    longitude  REAL    NOT NULL,
    radius_m   INTEGER NOT NULL DEFAULT 150,
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS punches (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    type        TEXT    NOT NULL CHECK (type IN ('in', 'break_start', 'break_end', 'out')),
    created_at  TEXT    NOT NULL,              -- hora do servidor (ISO, UTC)
    latitude    REAL    NOT NULL,
    longitude   REAL    NOT NULL,
    accuracy_m  REAL,
    location_id INTEGER NOT NULL REFERENCES locations(id),
    distance_m  REAL    NOT NULL,
    source      TEXT    NOT NULL CHECK (source IN ('web', 'mobile'))
  );
  CREATE INDEX IF NOT EXISTS punches_employee_time ON punches(employee_id, created_at);
`);
