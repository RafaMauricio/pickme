import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const DB_PATH = process.env.DB_PATH || './data/pickme.db';
mkdirSync(dirname(DB_PATH), { recursive: true });

// Repor uma cópia de segurança: coloque o ficheiro em <pasta da base de dados>/restore.db e reinicie o serviço.
// A base de dados atual é guardada em backups/pickme-antes-de-repor-<data>.db antes de ser substituída.
const RESTORE_PATH = join(dirname(DB_PATH), 'restore.db');
if (existsSync(RESTORE_PATH)) {
  let ok = false;
  try {
    const check = new DatabaseSync(RESTORE_PATH, { readOnly: true });
    ok = Object.values(check.prepare('PRAGMA integrity_check').get())[0] === 'ok'
      && !!check.prepare("SELECT 1 FROM sqlite_master WHERE name = 'employees'").get();
    check.close();
  } catch {
    ok = false; // não é um ficheiro SQLite
  }
  if (!ok) {
    console.error('*** restore.db ignorado: não é uma cópia válida da Pickme ***');
    renameSync(RESTORE_PATH, `${RESTORE_PATH}.invalido`);
  } else {
    if (existsSync(DB_PATH)) {
      const dir = join(dirname(DB_PATH), 'backups');
      mkdirSync(dir, { recursive: true });
      const keep = new DatabaseSync(DB_PATH);
      keep.exec(`VACUUM INTO '${join(dir, `pickme-antes-de-repor-${Date.now()}.db`).replace(/'/g, "''")}'`);
      keep.close();
    }
    for (const ext of ['', '-wal', '-shm']) rmSync(DB_PATH + ext, { force: true });
    copyFileSync(RESTORE_PATH, DB_PATH);
    rmSync(RESTORE_PATH);
    console.log('*** Cópia de segurança reposta a partir de restore.db ***');
  }
}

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

// Horários e ausências
db.exec(`
  CREATE TABLE IF NOT EXISTS schedules (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    days_json  TEXT    NOT NULL,              -- { "1": { "start": "09:00", "end": "18:00", "breakMin": 60 }, … } (0 = domingo)
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS absences (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER REFERENCES employees(id),   -- NULL = todos (ex.: feriado)
    type        TEXT    NOT NULL CHECK (type IN ('feriado', 'ferias', 'folga', 'baixa', 'falta_justificada', 'falta_injustificada', 'outro')),
    date_from   TEXT    NOT NULL,                   -- YYYY-MM-DD
    date_to     TEXT    NOT NULL,
    note        TEXT,
    created_by  INTEGER REFERENCES employees(id),
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS absences_dates ON absences(date_from, date_to);
`);
const empCols = db.prepare('PRAGMA table_info(employees)').all().map((c) => c.name);
if (!empCols.includes('schedule_id')) db.exec('ALTER TABLE employees ADD COLUMN schedule_id INTEGER REFERENCES schedules(id)');
// A partir de que dia o horário conta (para não gerar faltas antes de o horário ter sido atribuído)
if (!empCols.includes('schedule_from')) db.exec('ALTER TABLE employees ADD COLUMN schedule_from TEXT');

// Pedidos de férias/folgas feitos pelos funcionários
db.exec(`
  CREATE TABLE IF NOT EXISTS leave_requests (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id   INTEGER NOT NULL REFERENCES employees(id),
    type          TEXT    NOT NULL CHECK (type IN ('ferias', 'folga')),
    date_from     TEXT    NOT NULL,
    date_to       TEXT    NOT NULL,
    days          INTEGER NOT NULL,              -- dias úteis no momento do pedido
    note          TEXT,
    status        TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    decided_by    INTEGER REFERENCES employees(id),
    decided_at    TEXT,
    decision_note TEXT,
    absence_id    INTEGER,                       -- ausência criada ao aprovar
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS leave_requests_emp ON leave_requests(employee_id, date_from);
`);
if (!db.prepare('PRAGMA table_info(employees)').all().some((c) => c.name === 'vacation_days')) {
  db.exec('ALTER TABLE employees ADD COLUMN vacation_days INTEGER'); // NULL = valor por omissão (22)
}

// Notificações (Web Push)
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    endpoint    TEXT    NOT NULL UNIQUE,
    p256dh      TEXT    NOT NULL,
    auth        TEXT    NOT NULL,
    device      TEXT,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS reminder_log (
    employee_id INTEGER NOT NULL,
    day         TEXT    NOT NULL,
    kind        TEXT    NOT NULL,
    sent_at     TEXT    NOT NULL,
    PRIMARY KEY (employee_id, day, kind)
  );
`);
for (const [col, def] of [['remind_in', 1], ['remind_out', 1]]) {
  if (!db.prepare('PRAGMA table_info(employees)').all().some((c) => c.name === col)) {
    db.exec(`ALTER TABLE employees ADD COLUMN ${col} INTEGER NOT NULL DEFAULT ${def}`);
  }
}

// Locais onde cada funcionário pode picar (sem linhas = pode picar em todos)
db.exec(`
  CREATE TABLE IF NOT EXISTS employee_locations (
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    location_id INTEGER NOT NULL REFERENCES locations(id),
    PRIMARY KEY (employee_id, location_id)
  );
`);

// Migração: novo tipo de ausência "falta_injustificada" (a restrição CHECK obriga a recriar a tabela)
{
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'absences'").get()?.sql ?? '';
  if (sql && !sql.includes('falta_injustificada')) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
      BEGIN;
      CREATE TABLE absences_new (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER REFERENCES employees(id),
        type        TEXT    NOT NULL CHECK (type IN ('feriado', 'ferias', 'folga', 'baixa', 'falta_justificada', 'falta_injustificada', 'outro')),
        date_from   TEXT    NOT NULL,
        date_to     TEXT    NOT NULL,
        note        TEXT,
        created_by  INTEGER REFERENCES employees(id),
        created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO absences_new (id, employee_id, type, date_from, date_to, note, created_by, created_at)
        SELECT id, employee_id, type, date_from, date_to, note, created_by, created_at FROM absences;
      DROP TABLE absences;
      ALTER TABLE absences_new RENAME TO absences;
      CREATE INDEX IF NOT EXISTS absences_dates ON absences(date_from, date_to);
      COMMIT;
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }
}
