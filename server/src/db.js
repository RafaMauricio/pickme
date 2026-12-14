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
    created_at  TEXT    NOT NULL,              -- hora da picagem (ISO, UTC); hora do servidor quando picada por GPS
    latitude    REAL,                          -- NULL em picagens manuais (admin)
    longitude   REAL,
    accuracy_m  REAL,
    location_id INTEGER REFERENCES locations(id),
    distance_m  REAL,
    source      TEXT    NOT NULL CHECK (source IN ('web', 'mobile', 'admin')),
    recorded_at TEXT,                          -- quando o registo foi criado (difere de created_at nas manuais)
    edited      INTEGER NOT NULL DEFAULT 0,
    deleted_at  TEXT                           -- apagadas ficam guardadas (auditoria)
  );
  CREATE INDEX IF NOT EXISTS punches_employee_time ON punches(employee_id, created_at);
`);

// Migração: bases de dados criadas antes da correção de picagens (colunas GPS obrigatórias, sem auditoria)
const punchCols = db.prepare('PRAGMA table_info(punches)').all().map((c) => c.name);
if (!punchCols.includes('deleted_at')) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    ALTER TABLE punches RENAME TO punches_old;
    CREATE TABLE punches (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    type        TEXT    NOT NULL CHECK (type IN ('in', 'break_start', 'break_end', 'out')),
    created_at  TEXT    NOT NULL,              -- hora da picagem (ISO, UTC); hora do servidor quando picada por GPS
    latitude    REAL,                          -- NULL em picagens manuais (admin)
    longitude   REAL,
    accuracy_m  REAL,
    location_id INTEGER REFERENCES locations(id),
    distance_m  REAL,
    source      TEXT    NOT NULL CHECK (source IN ('web', 'mobile', 'admin')),
    recorded_at TEXT,                          -- quando o registo foi criado (difere de created_at nas manuais)
    edited      INTEGER NOT NULL DEFAULT 0,
    deleted_at  TEXT                           -- apagadas ficam guardadas (auditoria)
  );;
    INSERT INTO punches (id, employee_id, type, created_at, latitude, longitude, accuracy_m, location_id, distance_m, source, recorded_at)
      SELECT id, employee_id, type, created_at, latitude, longitude, accuracy_m, location_id, distance_m, source, created_at FROM punches_old;
    DROP TABLE punches_old;
    CREATE INDEX IF NOT EXISTS punches_employee_time ON punches(employee_id, created_at);
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
  console.log('Migração: tabela de picagens atualizada para suportar correções');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS punch_audit (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    punch_id    INTEGER NOT NULL REFERENCES punches(id),
    employee_id INTEGER NOT NULL REFERENCES employees(id),   -- dono da picagem
    admin_id    INTEGER NOT NULL REFERENCES employees(id),   -- quem alterou
    action      TEXT    NOT NULL CHECK (action IN ('create', 'update', 'delete')),
    before_json TEXT,
    after_json  TEXT,
    reason      TEXT    NOT NULL,
    at          TEXT    NOT NULL
  );
  CREATE INDEX IF NOT EXISTS punch_audit_punch ON punch_audit(punch_id);
  CREATE INDEX IF NOT EXISTS punch_audit_employee ON punch_audit(employee_id, at);
`);
